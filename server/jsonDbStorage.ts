import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';
import {
  DatabaseCorruptionError,
  DatabaseQuotaError,
  DatabaseSecurityError,
  DatabaseStorageError,
  DatabaseValidationError,
  RealTimeDatabase,
  type DatabaseStorage,
} from '../src/compiler/stdlib/realtimeDb.ts';

const ENVELOPE_VERSION = 1;
const BLOCKED_SEGMENTS = new Set([
  '.',
  '..',
  '__proto__',
  'constructor',
  'prototype',
  'con',
  'prn',
  'aux',
  'nul',
]);

export interface JsonEnvelope {
  version: number;
  key: string;
  format: 'json' | 'raw';
  sha256: string;
  updatedAt: string;
  value: unknown;
}

export interface JsonFileStorageHealthReport {
  ok: boolean;
  dbDir: string;
  totalFiles: number;
  totalBytes: number;
  corruptFiles: Array<{ file: string; reason: string }>;
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function assertNoSymlinkInSubpath(rootDir: string, targetPath: string): void {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new DatabaseSecurityError(`Path traversal blocked: '${targetPath}' escapes '${rootDir}'.`);
  }

  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (!relative) {
    if (existsSync(resolvedRoot) && lstatSync(resolvedRoot).isSymbolicLink()) {
      throw new DatabaseSecurityError(`SecurityError: Symlink root directory rejected: '${resolvedRoot}'.`);
    }
    return;
  }

  const parts = relative.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) {
    throw new DatabaseSecurityError(`SecurityError: Symlink directory rejected: '${cursor}'.`);
  }
  for (const part of parts) {
    cursor = path.join(cursor, part);
    if (existsSync(cursor)) {
      const st = lstatSync(cursor);
      if (st.isSymbolicLink()) {
        throw new DatabaseSecurityError(`SecurityError: Symlink path segment rejected: '${cursor}'.`);
      }
    }
  }
}

export function assertSafeDbIdentifier(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new DatabaseValidationError(`${label} must be a non-empty string.`);
  }
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > 64 ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    BLOCKED_SEGMENTS.has(trimmed.toLowerCase()) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(trimmed)
  ) {
    throw new DatabaseSecurityError(
      `Invalid ${label} '${trimmed}': contains disallowed characters or path traversal segments.`
    );
  }
  return trimmed;
}

export function ensureSecureDirectory(dirPath: string): string {
  if (typeof dirPath !== 'string' || !dirPath.trim() || dirPath.includes('\0')) {
    throw new DatabaseValidationError('Database directory path must be a valid non-empty string.');
  }
  const resolved = path.resolve(dirPath.trim());
  if (existsSync(resolved)) {
    const lst = lstatSync(resolved);
    if (lst.isSymbolicLink()) {
      throw new DatabaseSecurityError(`SecurityError: Database directory cannot be a symlink: '${resolved}'.`);
    }
    const st = statSync(resolved);
    if (!st.isDirectory()) {
      throw new DatabaseStorageError(
        `Configured database path '${resolved}' exists and is not a directory.`,
        'STORAGE_UNAVAILABLE'
      );
    }
  } else {
    try {
      mkdirSync(resolved, { recursive: true, mode: 0o700 });
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to initialize database directory '${resolved}': ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_UNAVAILABLE',
        err
      );
    }
  }
  return resolved;
}

export function writeFileAtomic(targetPath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpName = `.${base}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  const tmpPath = path.join(dir, tmpName);

  let fd: number | null = null;
  try {
    const buf = Buffer.from(content, 'utf8');
    fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode);
    let offset = 0;
    while (offset < buf.length) {
      offset += writeSync(fd, buf, offset, buf.length - offset);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close cleanup error
      }
    }
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore temp cleanup error
    }
    const code = (err as { code?: string })?.code;
    if (code === 'ENOSPC' || code === 'EDQUOT') {
      throw new DatabaseQuotaError(
        `Disk quota or device space exceeded while writing '${targetPath}'.`,
        err
      );
    }
    if (err instanceof DatabaseQuotaError || err instanceof DatabaseStorageError || err instanceof DatabaseSecurityError) {
      throw err;
    }
    throw new DatabaseStorageError(
      `Atomic file write failed for '${targetPath}': ${err instanceof Error ? err.message : String(err)}`,
      'STORAGE_WRITE_FAILED',
      err
    );
  }
}

export interface JsonFileDatabaseStorageOptions {
  rootDir: string;
  userId?: string;
  databaseId?: string;
  maxTotalBytes?: number;
  keepBackup?: boolean;
}

export class JsonFileDatabaseStorage implements DatabaseStorage {
  readonly rootDir: string;
  readonly userId: string;
  readonly databaseId: string;
  readonly dbDir: string;
  private readonly maxTotalBytes: number;
  private readonly keepBackup: boolean;

  constructor(options: JsonFileDatabaseStorageOptions) {
    this.rootDir = ensureSecureDirectory(options.rootDir);
    this.userId = assertSafeDbIdentifier(options.userId ?? 'default', 'userId');
    this.databaseId = assertSafeDbIdentifier(options.databaseId ?? 'default', 'databaseId');
    this.maxTotalBytes =
      typeof options.maxTotalBytes === 'number' &&
      Number.isFinite(options.maxTotalBytes) &&
      options.maxTotalBytes > 0
        ? options.maxTotalBytes
        : 64 * 1024 * 1024;
    this.keepBackup = options.keepBackup ?? true;

    const usersDir = ensureSecureDirectory(path.join(this.rootDir, 'users'));
    assertNoSymlinkInSubpath(this.rootDir, usersDir);
    const userDir = ensureSecureDirectory(path.join(usersDir, this.userId));
    assertNoSymlinkInSubpath(this.rootDir, userDir);
    const dbsDir = ensureSecureDirectory(path.join(userDir, 'dbs'));
    assertNoSymlinkInSubpath(this.rootDir, dbsDir);
    this.dbDir = ensureSecureDirectory(path.join(dbsDir, this.databaseId));
    assertNoSymlinkInSubpath(this.rootDir, this.dbDir);
  }

  private assertValidStorageKey(key: string): string {
    if (typeof key !== 'string' || !key || key.length > 256 || key.includes('\0')) {
      throw new DatabaseValidationError('Database storage key must be a non-empty string without null bytes.');
    }
    if (key.includes('..') || key.includes('/') || key.includes('\\')) {
      throw new DatabaseSecurityError(`Path traversal characters are forbidden in storage key '${key}'.`);
    }
    return key;
  }

  private resolveKeyFilePath(key: string): string {
    const cleanKey = this.assertValidStorageKey(key);
    const safePrefix = cleanKey
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'key';
    const digest = sha256Hex(cleanKey).slice(0, 16);
    const target = path.resolve(this.dbDir, `${safePrefix}__${digest}.json`);
    assertNoSymlinkInSubpath(this.dbDir, target);
    return target;
  }

  private backupPathFor(targetPath: string): string {
    const bak = `${targetPath}.bak`;
    assertNoSymlinkInSubpath(this.dbDir, bak);
    return bak;
  }

  private computeTotalBytes(excludeFilePath?: string): number {
    let total = 0;
    const entries = readdirSync(this.dbDir);
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry.startsWith('.')) continue;
      const fullPath = path.resolve(this.dbDir, entry);
      if (excludeFilePath && fullPath === excludeFilePath) continue;
      assertNoSymlinkInSubpath(this.dbDir, fullPath);
      const st = statSync(fullPath);
      if (st.isFile()) {
        total += st.size;
      }
    }
    return total;
  }

  private serializeEnvelope(key: string, value: string): string {
    let format: 'json' | 'raw' = 'raw';
    let storedValue: unknown = value;
    try {
      storedValue = JSON.parse(value);
      format = 'json';
    } catch {
      storedValue = value;
      format = 'raw';
    }

    const checksumPayload = JSON.stringify({ key, format, value: storedValue });
    const envelope: JsonEnvelope = {
      version: ENVELOPE_VERSION,
      key,
      format,
      sha256: sha256Hex(checksumPayload),
      updatedAt: new Date().toISOString(),
      value: storedValue,
    };
    return JSON.stringify(envelope, null, 2);
  }

  private readAndVerifyEnvelope(filePath: string, expectedKey?: string): { key: string; rawValue: string } {
    assertNoSymlinkInSubpath(this.dbDir, filePath);
    let rawText: string;
    try {
      rawText = readFileSync(filePath, 'utf8');
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to read database file '${path.basename(filePath)}': ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_READ_FAILED',
        err
      );
    }

    if (!rawText.trim()) {
      throw new DatabaseCorruptionError(
        `Database file '${path.basename(filePath)}' is empty or truncated.`,
        { key: expectedKey }
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new DatabaseCorruptionError(
        `Invalid JSON in database file '${path.basename(filePath)}': ${err instanceof Error ? err.message : String(err)}`,
        { key: expectedKey, cause: err }
      );
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new DatabaseCorruptionError(
        `Corrupted envelope structure in '${path.basename(filePath)}'.`,
        { key: expectedKey }
      );
    }

    const env = parsed as Partial<JsonEnvelope>;
    if (
      env.version !== ENVELOPE_VERSION ||
      typeof env.key !== 'string' ||
      (env.format !== 'json' && env.format !== 'raw') ||
      typeof env.sha256 !== 'string' ||
      !('value' in env)
    ) {
      throw new DatabaseCorruptionError(
        `Missing or invalid metadata fields in '${path.basename(filePath)}'.`,
        { key: expectedKey }
      );
    }

    if (expectedKey !== undefined && env.key !== expectedKey) {
      throw new DatabaseCorruptionError(
        `Key mismatch in '${path.basename(filePath)}': expected '${expectedKey}', found '${env.key}'.`,
        { key: expectedKey }
      );
    }

    const expectedSha = sha256Hex(
      JSON.stringify({ key: env.key, format: env.format, value: env.value })
    );
    if (env.sha256 !== expectedSha) {
      throw new DatabaseCorruptionError(
        `Checksum verification failed in '${path.basename(filePath)}' (data corrupted on disk).`,
        { key: env.key }
      );
    }

    const rawValue = env.format === 'json' ? JSON.stringify(env.value) : String(env.value ?? '');
    return { key: env.key, rawValue };
  }

  getItem(key: string): string | null {
    const filePath = this.resolveKeyFilePath(key);
    if (!existsSync(filePath)) {
      return null;
    }
    const { rawValue } = this.readAndVerifyEnvelope(filePath, key);
    return rawValue;
  }

  setItem(key: string, value: string): void {
    const filePath = this.resolveKeyFilePath(key);
    const serializedEnvelope = this.serializeEnvelope(key, String(value));
    const byteLength = Buffer.byteLength(serializedEnvelope, 'utf8');
    const existingBytes = this.computeTotalBytes(filePath);
    if (existingBytes + byteLength > this.maxTotalBytes) {
      throw new DatabaseQuotaError(
        `Database storage quota exceeded (${existingBytes + byteLength} > ${this.maxTotalBytes} bytes) for '${this.userId}/${this.databaseId}'.`
      );
    }

    // Preserve previous valid file as backup before atomic replacement (and verify existing file isn't corrupt)
    if (existsSync(filePath)) {
      // Check integrity of existing file only if keepBackup is enabled and it wasn't intentionally replaced by restore
      if (this.keepBackup) {
        try {
          this.readAndVerifyEnvelope(filePath, key);
          copyFileSync(filePath, this.backupPathFor(filePath));
        } catch (err) {
          if (err instanceof DatabaseCorruptionError) {
            // Never silently overwrite corrupted database file on disk!
            throw new DatabaseCorruptionError(
              `Refusing to overwrite corrupted file '${path.basename(filePath)}' for key '${key}'. Recover or quarantine explicitly first.`,
              { key, cause: err }
            );
          }
          throw err;
        }
      }
    }

    writeFileAtomic(filePath, serializedEnvelope, 0o600);
  }

  removeItem(key: string): void {
    const filePath = this.resolveKeyFilePath(key);
    try {
      if (existsSync(filePath)) {
        rmSync(filePath, { force: true });
      }
      const bakPath = this.backupPathFor(filePath);
      if (existsSync(bakPath)) {
        rmSync(bakPath, { force: true });
      }
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to delete database file for key '${key}': ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_DELETE_FAILED',
        err
      );
    }
  }

  keys(): string[] {
    let entries: string[];
    try {
      entries = readdirSync(this.dbDir);
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to list database files in '${this.dbDir}': ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_READ_FAILED',
        err
      );
    }

    const keys: string[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry.startsWith('.')) continue;
      const fullPath = path.resolve(this.dbDir, entry);
      const { key } = this.readAndVerifyEnvelope(fullPath);
      keys.push(key);
    }
    return keys;
  }

  inspectHealth(): JsonFileStorageHealthReport {
    let entries: string[];
    try {
      entries = readdirSync(this.dbDir);
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to inspect database directory '${this.dbDir}': ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_READ_FAILED',
        err
      );
    }

    let totalFiles = 0;
    let totalBytes = 0;
    const corruptFiles: Array<{ file: string; reason: string }> = [];

    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry.startsWith('.')) continue;
      const fullPath = path.resolve(this.dbDir, entry);
      totalFiles += 1;
      try {
        assertNoSymlinkInSubpath(this.dbDir, fullPath);
        totalBytes += statSync(fullPath).size;
        this.readAndVerifyEnvelope(fullPath);
      } catch (err) {
        corruptFiles.push({
          file: entry,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      ok: corruptFiles.length === 0,
      dbDir: this.dbDir,
      totalFiles,
      totalBytes,
      corruptFiles,
    };
  }

  restoreFromBackup(key: string): boolean {
    const filePath = this.resolveKeyFilePath(key);
    const bakPath = this.backupPathFor(filePath);
    if (!existsSync(bakPath)) {
      return false;
    }
    // Verify backup itself is intact before restoring
    this.readAndVerifyEnvelope(bakPath, key);
    if (existsSync(filePath)) {
      const quarantinePath = `${filePath}.corrupt.${Date.now()}`;
      renameSync(filePath, quarantinePath);
    }
    const backupContent = readFileSync(bakPath, 'utf8');
    writeFileAtomic(filePath, backupContent, 0o600);
    return true;
  }

  quarantineCorruptFiles(): Array<{ original: string; quarantinedTo: string; restoredFromBackup: boolean }> {
    const report = this.inspectHealth();
    const results: Array<{ original: string; quarantinedTo: string; restoredFromBackup: boolean }> = [];
    for (const item of report.corruptFiles) {
      const src = path.resolve(this.dbDir, item.file);
      assertNoSymlinkInSubpath(this.dbDir, src);
      const dest = `${src}.corrupt.${Date.now()}`;
      renameSync(src, dest);
      const bak = `${src}.bak`;
      let restoredFromBackup = false;
      if (existsSync(bak)) {
        try {
          this.readAndVerifyEnvelope(bak);
          const bakContent = readFileSync(bak, 'utf8');
          writeFileAtomic(src, bakContent, 0o600);
          restoredFromBackup = true;
        } catch {
          restoredFromBackup = false;
        }
      }
      results.push({ original: item.file, quarantinedTo: path.basename(dest), restoredFromBackup });
    }
    return results;
  }
}

export class ServerDatabaseManager {
  readonly rootDir: string;
  private readonly defaultMaxTotalBytes: number;
  private readonly instances = new Map<string, { db: RealTimeDatabase; storage: JsonFileDatabaseStorage }>();

  constructor(options: { rootDir?: string; maxTotalBytesPerDb?: number } = {}) {
    const rawRoot = options.rootDir ?? path.join(process.cwd(), '.powerscript-db');
    this.rootDir = ensureSecureDirectory(rawRoot);
    ensureSecureDirectory(path.join(this.rootDir, 'users'));
    this.defaultMaxTotalBytes =
      typeof options.maxTotalBytesPerDb === 'number' && options.maxTotalBytesPerDb > 0
        ? options.maxTotalBytesPerDb
        : 64 * 1024 * 1024;
  }

  verifyWritable(): void {
    const probeFile = path.join(this.rootDir, `.startup-probe.${process.pid}.${randomBytes(4).toString('hex')}`);
    try {
      writeFileAtomic(probeFile, 'ok', 0o600);
    } finally {
      try {
        rmSync(probeFile, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  openDatabase(
    userId = 'default',
    databaseId = 'default',
    options?: { maxTotalBytes?: number; keepBackup?: boolean }
  ): { db: RealTimeDatabase; storage: JsonFileDatabaseStorage } {
    const cleanUser = assertSafeDbIdentifier(userId, 'userId');
    const cleanDb = assertSafeDbIdentifier(databaseId, 'databaseId');
    const cacheKey = `${cleanUser}::${cleanDb}`;
    const existing = this.instances.get(cacheKey);
    if (existing) {
      return existing;
    }

    const storage = new JsonFileDatabaseStorage({
      rootDir: this.rootDir,
      userId: cleanUser,
      databaseId: cleanDb,
      maxTotalBytes: options?.maxTotalBytes ?? this.defaultMaxTotalBytes,
      keepBackup: options?.keepBackup ?? true,
    });
    const db = new RealTimeDatabase({
      storage,
      namespace: `ps_db_${cleanUser}_${cleanDb}:`,
    });
    const entry = { db, storage };
    this.instances.set(cacheKey, entry);
    return entry;
  }

  closeDatabase(userId = 'default', databaseId = 'default'): void {
    const cleanUser = assertSafeDbIdentifier(userId, 'userId');
    const cleanDb = assertSafeDbIdentifier(databaseId, 'databaseId');
    const cacheKey = `${cleanUser}::${cleanDb}`;
    const entry = this.instances.get(cacheKey);
    if (entry) {
      entry.db.destroy();
      this.instances.delete(cacheKey);
    }
  }

  closeAll(): void {
    for (const entry of this.instances.values()) {
      entry.db.destroy();
    }
    this.instances.clear();
  }
}
