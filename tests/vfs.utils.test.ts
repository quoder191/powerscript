import {
  basenameVirtual,
  buildFolderTree,
  dirnameVirtual,
  isSafeVirtualPath,
  joinVirtualPath,
  normalizeVirtualPath,
  resolveRelativeVirtualPath,
  toJsOutputPath,
  toRelativeEsmSpecifier,
  validateVirtualPath,
} from '../src/compiler/module-fs.ts';
import {
  createSavedFileRecord,
  createWorkspaceProject,
  loadActiveFileId,
  loadProjectsWorkspace,
  loadSavedFiles,
  persistActiveFileId,
  persistProjectsWorkspace,
  persistSavedFiles,
  sanitizeFileName,
  sanitizeProjectId,
  toProjectFileMap,
} from '../src/utils/fileStorage.ts';
import {
  JsonResponseError,
  safeParseJsonResponse,
  tryParseJsonResponse,
} from '../src/utils/http.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function createMockStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

export async function runVfsUtilsTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[VFS-01] validateVirtualPath blocks traversal, null bytes, Windows drives, oversized paths, and __proto__',
      fn: () => {
        assert(validateVirtualPath('').ok === false, 'Empty path must fail');
        assert(validateVirtualPath('../secret.ejs').ok === false, 'Traversal must fail');
        assert(validateVirtualPath('src/../../etc/passwd').ok === false, 'Nested traversal must fail');
        assert(validateVirtualPath('bad\0file.ejs').ok === false, 'Null byte must fail');
        assert(validateVirtualPath('C:\\users\\main.ejs').ok === false, 'Drive path must fail');
        assert(validateVirtualPath('src/__proto__/pollute.ejs').ok === false, '__proto__ must fail');
        assert(validateVirtualPath('src/constructor/x.ejs').ok === false, 'constructor must fail');
        assert(validateVirtualPath('a/'.repeat(35) + 'leaf.ejs').ok === false, 'Excessive nesting depth must fail');

        const clean = validateVirtualPath('/src//./utils\\math.ejs');
        assert(clean.ok && clean.path === 'src/utils/math.ejs', `Expected normalized path, got ${JSON.stringify(clean)}`);
        assert(normalizeVirtualPath('/main.ejs') === 'main.ejs', 'normalizeVirtualPath strips leading slashes');
        assert(isSafeVirtualPath('app/routes.ejs') === true, 'Valid path returns true');
        assert(isSafeVirtualPath('../evil') === false, 'Unsafe path returns false');
      },
    },
    {
      name: '[VFS-02] dirnameVirtual, basenameVirtual, joinVirtualPath, resolveRelativeVirtualPath, and toRelativeEsmSpecifier',
      fn: () => {
        assert(dirnameVirtual('src/lib/helper.ejs') === 'src/lib', 'dirnameVirtual nested');
        assert(dirnameVirtual('main.ejs') === '', 'dirnameVirtual root');
        assert(basenameVirtual('src/lib/helper.ejs') === 'helper.ejs', 'basenameVirtual nested');
        assert(joinVirtualPath('src/', '/utils/', 'math.ejs') === 'src/utils/math.ejs', 'joinVirtualPath');

        const up = resolveRelativeVirtualPath('src/features/auth.ejs', '../shared/hash.ejs');
        assert(up.ok && up.path === 'src/shared/hash.ejs', `Unexpected relative resolution: ${JSON.stringify(up)}`);

        const escaped = resolveRelativeVirtualPath('src/auth.ejs', '../../outside.ejs');
        assert(!escaped.ok, 'Escaping virtual project root must fail');

        const spec = toRelativeEsmSpecifier('src/app/main.js', 'src/lib/util.js');
        assert(spec === '../lib/util.js', `Expected '../lib/util.js', got '${spec}'`);

        const jsPath = toJsOutputPath('src/helper.ejs');
        assert(jsPath === 'src/helper.js', `Expected 'src/helper.js', got '${jsPath}'`);
      },
    },
    {
      name: '[VFS-03] buildFolderTree produces sorted folder-first hierarchical tree',
      fn: () => {
        const tree = buildFolderTree(['z.ejs', 'src/b.ejs', 'src/a.ejs', 'a.ejs', 'src/nested/c.ejs']);
        assert(tree[0].type === 'folder' && tree[0].name === 'src', 'Folders sort before root files');
        const srcChildren = tree[0].children ?? [];
        assert(srcChildren[0].type === 'folder' && srcChildren[0].name === 'nested', 'Nested folders sort first');
        assert(tree[1].name === 'a.ejs' && tree[2].name === 'z.ejs', 'Files sort alphabetically');
      },
    },
    {
      name: '[HTTP-01] safeParseJsonResponse & tryParseJsonResponse detect HTML error pages, empty bodies, invalid JSON, and valid JSON',
      fn: async () => {
        const htmlRes = new Response('<!DOCTYPE html><html><body>502</body></html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        });
        let caughtHtml = false;
        try {
          await safeParseJsonResponse(htmlRes.clone(), '/api/auth/github/url');
        } catch (err) {
          caughtHtml = err instanceof JsonResponseError && err.isHtml && err.status === 502 && err.message.includes('/api/auth/github/url');
        }
        assert(caughtHtml, 'HTML response must throw JsonResponseError with isHtml=true and endpoint label');
        assert((await tryParseJsonResponse(htmlRes)) === null, 'tryParseJsonResponse returns null on HTML');

        const emptyErrRes = new Response('', { status: 500 });
        let caughtEmpty = false;
        try {
          await safeParseJsonResponse(emptyErrRes, '/api/sandbox');
        } catch (err) {
          caughtEmpty = err instanceof JsonResponseError && !err.isHtml && err.status === 500;
        }
        assert(caughtEmpty, 'Empty non-ok response throws JsonResponseError');

        const emptyOkRes = new Response(null, { status: 204 });
        const emptyOkParsed = await safeParseJsonResponse(emptyOkRes);
        assert(Object.keys(emptyOkParsed).length === 0, 'Empty 204 returns {}');

        const badJsonRes = new Response('{not json', { status: 200, headers: { 'content-type': 'application/json' } });
        assert((await tryParseJsonResponse(badJsonRes)) === null, 'Malformed JSON returns null via tryParseJsonResponse');

        const goodJsonRes = new Response(JSON.stringify({ ok: true, count: 4 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
        const parsed = await safeParseJsonResponse<{ ok: boolean; count: number }>(goodJsonRes);
        assert(parsed.ok === true && parsed.count === 4, 'Valid JSON parses cleanly');
      },
    },
    {
      name: '[STORE-01] sanitizeFileName, sanitizeProjectId, createSavedFileRecord, and toProjectFileMap',
      fn: () => {
        assert(sanitizeFileName('helper') === 'helper.ejs', 'Adds .ejs extension when missing');
        assert(sanitizeFileName('src/utils/math.ejs') === 'src/utils/math.ejs', 'Preserves valid virtual path');
        assert(!sanitizeFileName('bad<>file').includes('<'), 'Sanitizes forbidden filesystem characters');

        assert(/^[a-zA-Z0-9_-]+$/.test(sanitizeProjectId('my proj!@#')), 'Sanitizes project ID characters');
        assert(sanitizeProjectId('').startsWith('proj_'), 'Generates fallback project ID');

        const rec = createSavedFileRecord('demo', 'print(1)');
        assert(rec.name === 'demo.ejs' && rec.content === 'print(1)' && rec.id.startsWith('file_'), 'File record fields valid');

        const proj = createWorkspaceProject('API', { 'main.ejs': 'print(1)', '../bad.ejs': 'hack' }, 'main.ejs');
        const fileMap = toProjectFileMap(proj);
        assert(fileMap['main.ejs'] === 'print(1)' && !('../bad.ejs' in fileMap), 'Unsafe paths filtered in createWorkspaceProject');
      },
    },
    {
      name: '[STORE-02] Workspace localStorage persistence, active project restoration, and legacy flat-file auto-migration',
      fn: () => {
        const mockStorage = createMockStorage();
        const originalWindow = (globalThis as { window?: unknown }).window;
        (globalThis as { window: { localStorage: ReturnType<typeof createMockStorage> } }).window = {
          localStorage: mockStorage,
        };

        try {
          // 1. Fresh boot creates default workspace + helper.ejs
          const boot = loadProjectsWorkspace('print("starter")');
          assert(boot.projects.length === 1 && boot.projects[0].files['helper.ejs'] !== undefined, 'Starter workspace includes helper.ejs');

          // 2. Persist updated multi-project state and reload
          const p2 = createWorkspaceProject('CLI Tool', { 'cli.ejs': 'print("cli")' }, 'cli.ejs', { id: 'cli_proj' });
          assert(persistProjectsWorkspace([boot.projects[0], p2], 'cli_proj'), 'persistProjectsWorkspace succeeds');
          const reloaded = loadProjectsWorkspace('ignored');
          assert(reloaded.projects.length === 2 && reloaded.activeProjectId === 'cli_proj', 'Active project ID restored');

          // 3. Test legacy saved files migration
          mockStorage.clear();
          const legacyRec = createSavedFileRecord('legacy', 'print("from-v0")');
          persistSavedFiles([legacyRec]);
          persistActiveFileId(legacyRec.id);
          assert(loadSavedFiles().length === 1 && loadActiveFileId() === legacyRec.id, 'Legacy file persisted');
          const migrated = loadProjectsWorkspace('default');
          assert(
            migrated.projects.length === 1 &&
              migrated.projects[0].files['legacy.ejs']?.content === 'print("from-v0")',
            'Legacy flat files auto-migrated into workspace project'
          );
        } finally {
          if (originalWindow === undefined) {
            delete (globalThis as { window?: unknown }).window;
          } else {
            (globalThis as { window?: unknown }).window = originalWindow;
          }
        }
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'VFS, HTTP & Storage Utils', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'VFS, HTTP & Storage Utils',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
