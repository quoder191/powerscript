import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  JsonFileDatabaseStorage,
  ServerDatabaseManager,
  writeFileAtomic,
} from '../server/jsonDbStorage.ts';
import { GitHubOAuthStateStore, ServerWorkspaceStore } from '../server/oauthSession.ts';
import { resolveListenPort, ServerConfigurationError } from '../server.ts';
import {
  DatabaseCorruptionError,
  DatabaseQuotaError,
  DatabaseSecurityError,
  DatabaseStorageError,
  RealTimeDatabase,
} from '../src/compiler/stdlib/realtimeDb.ts';

export interface TestCaseResult {
  suite: string;
  name: string;
  passed: boolean;
  error?: string;
}

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(msg);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'powerscript-srvdb-test-'));
  return Promise.resolve(fn(dir)).finally(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  });
}

export async function runServerDatabaseTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [
    {
      name: '[SRVDB-01] Server JSON-file persistence: CRUD survives simulated restarts',
      fn: async () => {
        await withTempDir((dir) => {
          const mgr1 = new ServerDatabaseManager({ rootDir: dir });
          const { db: db1 } = mgr1.openDatabase('user1', 'main');
          const inserted = db1.save('projects', { title: 'Compiler Core', stars: 42 });
          db1.createIndex('projects', 'title');
          db1.update('projects', inserted.id, { stars: 99 });
          mgr1.closeAll();

          // Simulated server restart: brand-new manager & storage reading same directory
          const mgr2 = new ServerDatabaseManager({ rootDir: dir });
          const { db: db2 } = mgr2.openDatabase('user1', 'main');
          const rows = db2.all('projects');
          assertEqual(rows.length, 1, 'Reloaded row count');
          assertEqual(rows[0].title, 'Compiler Core', 'Reloaded row title');
          assertEqual(rows[0].stars, 99, 'Reloaded updated stars');
          assertEqual(db2.indexes('projects').includes('title'), true, 'Secondary index persisted across restart');
          mgr2.closeAll();
        });
      },
    },
    {
      name: '[SRVDB-02] Atomic writes & .bak backups: zero leftover temp files & quota protection',
      fn: async () => {
        await withTempDir((dir) => {
          const storage = new JsonFileDatabaseStorage({
            rootDir: dir,
            userId: 'u_atomic',
            databaseId: 'app',
            maxTotalBytes: 2500,
          });
          const db = new RealTimeDatabase({ storage, namespace: 'atomic:' });
          db.save('items', { label: 'v1' });
          db.update('items', 1, { label: 'v2' });

          const files = readdirSync(storage.dbDir);
          assert(files.some((f) => f.endsWith('.json.bak')), 'Backup .bak file created on overwrite');
          assert(!files.some((f) => f.includes('.tmp.')), 'Zero leftover temporary files after atomic writes');

          // Force quota exceeded on large write: original file & .bak remain completely intact
          let quotaErr = false;
          try {
            db.save('items', { label: 'X'.repeat(5000) });
          } catch (err) {
            quotaErr = err instanceof DatabaseQuotaError;
          }
          assert(quotaErr, 'Throws DatabaseQuotaError when exceeding disk byte budget');

          const afterFiles = readdirSync(storage.dbDir);
          assert(!afterFiles.some((f) => f.includes('.tmp.')), 'No leftover temp files after failed write');

          const reloaded = new RealTimeDatabase({ storage, namespace: 'atomic:' });
          assertEqual(reloaded.count('items'), 1, 'Previous valid data preserved after quota failure');
          assertEqual(reloaded.findById('items', 1)?.label, 'v2', 'Previous v2 label intact');
        });
      },
    },
    {
      name: '[SRVDB-03] Corrupted disk files: Checksum/JSON verification, refusal to overwrite, & recovery',
      fn: async () => {
        await withTempDir((dir) => {
          const storage = new JsonFileDatabaseStorage({ rootDir: dir, userId: 'u1', databaseId: 'recover' });
          const db = new RealTimeDatabase({ storage, namespace: 'rec:' });
          db.save('orders', { item: 'v1', qty: 1 });
          db.update('orders', 1, { item: 'v2', qty: 2 }); // Ensures .bak exists with v1!

          // Tamper with the actual table .json file on disk
          const tableJsonFile = readdirSync(storage.dbDir).find(
            (f) => f.includes('table_orders') && f.endsWith('.json')
          );
          assert(Boolean(tableJsonFile), 'Found table_orders envelope file on disk');
          const fullPath = path.join(storage.dbDir, tableJsonFile!);
          const parsed = JSON.parse(readFileSync(fullPath, 'utf8'));
          parsed.value[0].qty = 99999; // Tamper without recomputing sha256
          writeFileSync(fullPath, JSON.stringify(parsed), 'utf8');

          const freshDb = new RealTimeDatabase({ storage, namespace: 'rec:' });
          let readTampered = false;
          try {
            freshDb.all('orders');
          } catch (err) {
            readTampered = err instanceof DatabaseCorruptionError;
          }
          assert(readTampered, 'Detects tampered checksum with DatabaseCorruptionError');

          // Saving new row must REFUSE to silently overwrite corrupted file
          let writeRefused = false;
          try {
            freshDb.save('orders', { item: 'overwrite', qty: 3 });
          } catch (err) {
            writeRefused = err instanceof DatabaseCorruptionError;
          }
          assert(writeRefused, 'Refuses to silently overwrite corrupted file on disk');

          const healthBefore = storage.inspectHealth();
          assertEqual(healthBefore.ok, false, 'inspectHealth reports unhealthy database');
          assert(healthBefore.corruptFiles.length >= 1, 'inspectHealth lists corrupt file');

          // Quarantine & restore from valid .bak
          const recovery = storage.quarantineCorruptFiles();
          assertEqual(recovery.length, 1, 'Quarantined 1 corrupt file');
          assertEqual(recovery[0].restoredFromBackup, true, 'Restored valid backup file');

          const recoveredDb = new RealTimeDatabase({ storage, namespace: 'rec:' });
          assertEqual(recoveredDb.all('orders')[0].item, 'v1', 'Recovered valid backup payload');
          assertEqual(storage.inspectHealth().ok, true, 'Health report clean after recovery');
        });
      },
    },
    {
      name: '[SRVDB-04] User & Database Isolation: Separate users and database IDs remain isolated',
      fn: async () => {
        await withTempDir((dir) => {
          const mgr = new ServerDatabaseManager({ rootDir: dir });
          const { db: aliceMain } = mgr.openDatabase('alice', 'main');
          const { db: aliceNotes } = mgr.openDatabase('alice', 'notes');
          const { db: bobMain } = mgr.openDatabase('bob', 'main');

          aliceMain.save('secrets', { owner: 'alice', db: 'main' });
          aliceNotes.save('secrets', { owner: 'alice', db: 'notes' });
          bobMain.save('secrets', { owner: 'bob', db: 'main' });

          assertEqual(aliceMain.all('secrets')[0].db, 'main', 'alice/main isolated');
          assertEqual(aliceNotes.all('secrets')[0].db, 'notes', 'alice/notes isolated');
          assertEqual(bobMain.all('secrets')[0].owner, 'bob', 'bob/main isolated');
          assertEqual(aliceMain.count('secrets'), 1, 'alice/main count is 1');
          assertEqual(bobMain.count('secrets'), 1, 'bob/main count is 1');

          mgr.closeAll();
        });
      },
    },
    {
      name: '[SRVDB-05] Path Security: Path traversal, dangerous keys, & symlink escapes rejected',
      fn: async () => {
        await withTempDir((dir) => {
          const mgr = new ServerDatabaseManager({ rootDir: dir });

          for (const badId of ['../etc', 'a/b', 'a\\b', '__proto__', 'constructor', 'prototype', '.', '..']) {
            let blocked = false;
            try {
              mgr.openDatabase(badId, 'main');
            } catch (err) {
              blocked = err instanceof DatabaseSecurityError;
            }
            assert(blocked, `Blocked dangerous userId '${badId}'`);
          }

          const { storage } = mgr.openDatabase('safeuser', 'safedb');
          let keyBlocked = false;
          try {
            storage.setItem('../../escape', 'evil');
          } catch (err) {
            keyBlocked = err instanceof DatabaseSecurityError;
          }
          assert(keyBlocked, 'Blocked path traversal in storage key');

          // Symlink directory attack rejected
          const outsideDir = path.join(dir, 'outside_target');
          writeFileAtomic(path.join(dir, 'dummy.txt'), 'ok');
          const symRoot = path.join(dir, 'symlink_db_root');
          try {
            symlinkSync(dir, symRoot);
            let symBlocked = false;
            try {
              new ServerDatabaseManager({ rootDir: symRoot });
            } catch (err) {
              symBlocked = err instanceof DatabaseSecurityError;
            }
            assert(symBlocked, 'Rejected symlink database root directory');
          } catch {
            // Skip symlink creation if platform denies unprivileged symlinks
          }
          void outsideDir;
          mgr.closeAll();
        });
      },
    },
    {
      name: '[SRVDB-06] Server Transactions & Restart Consistency: Rollbacks never touch persistent restart state',
      fn: async () => {
        await withTempDir(async (dir) => {
          const mgr1 = new ServerDatabaseManager({ rootDir: dir });
          const { db: db1 } = mgr1.openDatabase('bank', 'ledger');
          db1.save('accounts', { id: 'A', bal: 1000 });

          await db1.transaction(async (tx) => {
            await Promise.resolve();
            tx.update('accounts', 'A', { bal: 750 });
            tx.save('transfers', { to: 'B', amount: 250 });
          });

          try {
            await db1.transaction(async (tx) => {
              tx.update('accounts', 'A', { bal: 0 });
              tx.save('rogue_table', { corrupt: true });
              await Promise.resolve();
              throw new Error('Crash mid-transaction');
            });
          } catch {
            // expected rollback
          }
          mgr1.closeAll();

          const mgr2 = new ServerDatabaseManager({ rootDir: dir });
          const { db: db2 } = mgr2.openDatabase('bank', 'ledger');
          assertEqual(db2.findById('accounts', 'A')?.bal, 750, 'Committed balance survived restart');
          assertEqual(db2.count('transfers'), 1, 'Committed transfer survived restart');
          assertEqual(db2.tables().includes('rogue_table'), false, 'Rolled-back table absent after restart');
          mgr2.closeAll();
        });
      },
    },
    {
      name: '[SRVDB-07] ServerDatabaseManager startup error checks: Invalid rootDir file rejected',
      fn: async () => {
        await withTempDir((dir) => {
          const fileInsteadOfDir = path.join(dir, 'not-a-directory.txt');
          writeFileSync(fileInsteadOfDir, 'blocking file');
          let failed = false;
          try {
            new ServerDatabaseManager({ rootDir: fileInsteadOfDir });
          } catch (err) {
            failed = err instanceof DatabaseStorageError;
          }
          assert(failed, 'ServerDatabaseManager fails explicitly when rootDir is a file');
        });
      },
    },
    {
      name: '[SRVDB-08] ServerWorkspaceStore: Atomic writes & explicit failure on corrupted workspace JSON',
      fn: async () => {
        await withTempDir((dir) => {
          const store = new ServerWorkspaceStore(dir);
          const saved = store.saveProject(42, {
            id: 'proj_1',
            name: 'App One',
            entryFile: 'main.ejs',
            activeFile: 'main.ejs',
            files: { 'main.ejs': { content: 'print("hi")', language: 'powerscript' } },
          });
          assert(saved.ok === true, 'saveProject succeeded');
          if (saved.ok) {
            assertEqual(saved.project.revision, 1, 'First workspace revision');
          }
          assertEqual(store.listProjects(42).length, 1, 'Lists 1 project');

          // Corrupt the saved project file on disk
          const userDir = path.join(dir, 'github_42');
          const projFile = readdirSync(userDir).find((f) => f.endsWith('.json'));
          assert(Boolean(projFile), 'Workspace project json exists');
          writeFileSync(path.join(userDir, projFile!), '{CORRUPTED_JSON', 'utf8');

          let listFailed = false;
          try {
            store.listProjects(42);
          } catch {
            listFailed = true;
          }
          assert(listFailed, 'listProjects explicitly throws on corrupted workspace JSON');

          const overwriteResult = store.saveProject(42, {
            id: 'proj_1',
            name: 'Overwrite',
            entryFile: 'main.ejs',
            activeFile: 'main.ejs',
            files: { 'main.ejs': { content: 'print("overwrite")' } },
          });
          assertEqual(overwriteResult.ok, false, 'saveProject refuses to silently overwrite corrupted workspace JSON');
          if (!overwriteResult.ok) {
            assertEqual(overwriteResult.status, 500, 'Returns HTTP 500 status on corrupted file');
          }
        });
      },
    },
    {
      name: '[SRVDB-09] GitHubOAuthStateStore: Explicit initialization failure when storageDir is invalid',
      fn: async () => {
        await withTempDir((dir) => {
          const blockingFile = path.join(dir, 'state-file-blocker');
          writeFileSync(blockingFile, 'x');
          let threw = false;
          try {
            new GitHubOAuthStateStore('oauth-secret-at-least-32-chars-long!', blockingFile);
          } catch (err) {
            threw = err instanceof DatabaseStorageError || err instanceof Error;
          }
          assert(threw, 'Explicit storageDir failure throws during initialization');
        });
      },
    },
    {
      name: '[SRVDB-10] Startup configuration validation: resolveListenPort catches invalid PORT & DEFAULT_APP_PORT',
      fn: () => {
        const origPort = process.env.PORT;
        const origNginx = process.env.NGINX_PORT;
        const origDefault = process.env.DEFAULT_APP_PORT;
        try {
          delete process.env.NGINX_PORT;
          process.env.PORT = 'not-a-number';
          let threwPort = false;
          try {
            resolveListenPort();
          } catch (err) {
            threwPort = err instanceof ServerConfigurationError;
          }
          assert(threwPort, 'Throws ServerConfigurationError on non-numeric PORT');

          process.env.PORT = '70000';
          let threwRange = false;
          try {
            resolveListenPort();
          } catch (err) {
            threwRange = err instanceof ServerConfigurationError;
          }
          assert(threwRange, 'Throws ServerConfigurationError on out-of-range PORT');

          delete process.env.PORT;
          process.env.DEFAULT_APP_PORT = '0';
          let threwDefault = false;
          try {
            resolveListenPort();
          } catch (err) {
            threwDefault = err instanceof ServerConfigurationError;
          }
          assert(threwDefault, 'Throws ServerConfigurationError on invalid DEFAULT_APP_PORT');

          process.env.DEFAULT_APP_PORT = '4123';
          assertEqual(resolveListenPort(), 4123, 'Resolves valid DEFAULT_APP_PORT');
        } finally {
          if (origPort === undefined) delete process.env.PORT;
          else process.env.PORT = origPort;
          if (origNginx === undefined) delete process.env.NGINX_PORT;
          else process.env.NGINX_PORT = origNginx;
          if (origDefault === undefined) delete process.env.DEFAULT_APP_PORT;
          else process.env.DEFAULT_APP_PORT = origDefault;
        }
      },
    },
    {
      name: '[SRVDB-11] Production Startup Reliability: package.json start script uses tsx and invalid PORT fails explicitly',
      fn: async () => {
        const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
        assertEqual(pkg.scripts?.start, 'tsx server.ts', 'package.json start script uses tsx server.ts');

        const child = spawn(process.execPath, [path.resolve(process.cwd(), 'node_modules/.bin/tsx'), 'server.ts'], {
          cwd: process.cwd(),
          env: {
            ...process.env,
            NODE_ENV: 'production',
            PORT: 'invalid_port',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += String(chunk); });
        const exitCode = await new Promise<number | null>((resolve) => {
          child.once('exit', (code) => resolve(code));
          setTimeout(() => {
            child.kill('SIGKILL');
            resolve(-1);
          }, 8000);
        });
        assert(exitCode !== 0, 'Invalid PORT exits non-zero');
        assert(stderr.includes('ServerConfigurationError') || stderr.includes('Invalid PORT'), 'Logs clear configuration error');
      },
    },
    {
      name: '[SRVDB-12] End-to-End Server Process Startup & DB Directory Initialization under npm run start',
      fn: async () => {
        await withTempDir(async (dir) => {
          const testPort = await new Promise<number>((resolve, reject) => {
            const srv = net.createServer();
            srv.once('error', reject);
            srv.listen(0, '127.0.0.1', () => {
              const addr = srv.address();
              const port = typeof addr === 'object' && addr ? addr.port : 0;
              srv.close((err) => (err ? reject(err) : resolve(port)));
            });
          });
          const dbDir = path.join(dir, 'prod-db');
          const hasDist = existsSync(path.resolve(process.cwd(), 'dist/index.html'));

          const child = spawn('npm', ['run', 'start'], {
            cwd: process.cwd(),
            detached: true,
            env: {
              ...process.env,
              NODE_ENV: 'production',
              PORT: String(testPort),
              POWERSCRIPT_DB_DIR: dbDir,
              POWERSCRIPT_ALLOW_MISSING_DIST: hasDist ? 'false' : 'true',
              POWERSCRIPT_ALLOW_DEGRADED_SANDBOX: 'true',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          });

          let logs = '';
          child.stdout.on('data', (chunk) => { logs += String(chunk); });
          child.stderr.on('data', (chunk) => { logs += String(chunk); });

          try {
            const ready = await new Promise<boolean>((resolve) => {
              const check = () => {
                if (logs.includes(`Listening on http://0.0.0.0:${testPort}`)) {
                  resolve(true);
                }
              };
              child.stdout.on('data', check);
              child.once('exit', () => resolve(false));
              setTimeout(() => resolve(false), 10000);
            });
            assert(ready, `Production server failed to listen on port ${testPort}. Logs:\n${logs}`);
            assert(existsSync(path.join(dbDir, 'users')), 'Startup initialized persistent db root users directory');

            const resp = await fetch(`http://127.0.0.1:${testPort}/api/auth/providers`);
            assertEqual(resp.status, 200, 'GET /api/auth/providers status 200');
            const body = (await resp.json()) as { googleEnabled?: boolean; githubConfigured?: boolean };
            assertEqual(body.googleEnabled, true, 'API provider response googleEnabled=true');
            assertEqual(typeof body.githubConfigured, 'boolean', 'API provider response includes githubConfigured boolean');

            if (hasDist) {
              const homeResp = await fetch(`http://127.0.0.1:${testPort}/`);
              assertEqual(homeResp.status, 200, 'Production static dist/index.html serves 200');
            }
          } finally {
            const pgid = child.pid;
            if (pgid) {
              try {
                process.kill(-pgid, 'SIGTERM');
              } catch {
                try { child.kill('SIGTERM'); } catch {}
              }
            }
            await new Promise<void>((resolve) => {
              const t = setTimeout(() => {
                if (pgid) {
                  try { process.kill(-pgid, 'SIGKILL'); } catch {}
                }
                try { child.kill('SIGKILL'); } catch {}
                resolve();
              }, 3000);
              child.once('exit', () => {
                clearTimeout(t);
                resolve();
              });
            });
          }
        });
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Server Database & Startup Reliability', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Server Database & Startup Reliability',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
