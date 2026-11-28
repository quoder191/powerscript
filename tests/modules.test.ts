import {
  buildFolderTree,
  compileProject,
  runProjectAsync,
  runProjectInterpreted,
  toJsOutputPath,
  validateVirtualPath,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

export async function runModuleSystemTests(): Promise<TestCaseResult[]> {
  const cases: Array<{ name: string; fn: () => void | Promise<void> }> = [
    {
      name: 'Validates nested paths up to 32 levels and blocks traversal/drive/prototype segments',
      fn: () => {
        const okNested = validateVirtualPath('src/components/nodes/main.js');
        assert(okNested.ok && okNested.path === 'src/components/nodes/main.js', 'Nested path should pass');

        const deep32 = Array.from({ length: 31 }, (_, i) => `d${i}`).join('/') + '/leaf.ejs';
        assert(validateVirtualPath(deep32).ok, '32-level path should pass');

        const tooDeep = Array.from({ length: 33 }, (_, i) => `d${i}`).join('/') + '/leaf.ejs';
        assert(!validateVirtualPath(tooDeep).ok, '34-segment path should fail depth limit');

        assert(!validateVirtualPath('../secret.ejs').ok, 'Should block parent traversal');
        assert(!validateVirtualPath('src/__proto__/evil.js').ok, 'Should block __proto__');
        assert(!validateVirtualPath('C:\\Windows\\win.ini').ok, 'Should block Windows drive paths');
        assert(toJsOutputPath('src/components/Button.ejs') === 'src/components/Button.js', 'Maps .ejs to .js preserving folder');
        const tree = buildFolderTree(['src/a/one.ejs', 'src/b/two.js', 'main.ejs']);
        assert(tree.length === 2 && tree[0].type === 'folder' && tree[0].name === 'src', 'Builds nested folder tree');
      },
    },
    {
      name: 'Resolves same-folder extensionless bare imports before root or external',
      fn: async () => {
        const files = {
          'src/main.ejs': `import { greet, VERSION } from "helper"
print(greet("World"), VERSION)
`,
          'src/helper.ejs': `export const VERSION = 2
export fn greet(who: str) -> str {
  return "Hi " + who
}
`,
          'helper.ejs': `export const VERSION = 999
export fn greet(who: str) -> str {
  return "WRONG ROOT " + who
}
`,
        };

        const compiled = compileProject(files, 'src/main.ejs');
        assert(compiled.success, `Expected compile success: ${compiled.diagnostics.map((d) => d.message).join('; ')}`);
        assert(
          compiled.compiledFiles['src/main.js']?.includes('./helper.js'),
          `Expected ./helper.js ESM specifier in src/main.js, got:\n${compiled.compiledFiles['src/main.js']}`
        );

        const asyncRun = await runProjectAsync(files, 'src/main.ejs', { ephemeral: true });
        assert(asyncRun.execution && !asyncRun.execution.error, `Async run failed: ${asyncRun.execution?.error}`);
        assert(asyncRun.execution?.logs.join('|') === 'Hi World 2', `Unexpected async logs: ${asyncRun.execution?.logs.join('|')}`);

        const interpRun = await runProjectInterpreted(files, 'src/main.ejs');
        assert(interpRun.execution && !interpRun.execution.error, `Interp run failed: ${interpRun.execution?.error}`);
        assert(interpRun.execution?.logs.join('|') === 'Hi World 2', `Unexpected interp logs: ${interpRun.execution?.logs.join('|')}`);
      },
    },
    {
      name: 'Supports explicit nested cross-folder paths, relative ../ paths, index resolution, and JSON imports',
      fn: async () => {
        const files = {
          'main.ejs': `import { renderNode } from "src/components/nodes/main.js"
import cfg from "./config/settings"
print(renderNode(cfg.label))
`,
          'config/settings.json': `{"label": "CoreNode", "count": 3}`,
          'src/components/nodes/main.js': `import { clamp } from "../../shared/math"
import tag from "./meta"
export fn renderNode(name: str) -> str {
  return tag + ":" + name + ":" + clamp(15, 0, 10)
}
`,
          'src/components/nodes/meta/index.ejs': `export default "NODE"`,
          'src/shared/math.ejs': `export fn clamp(v: int, lo: int, hi: int) -> int {
  if v < lo:
    return lo
  if v > hi:
    return hi
  return v
}
`,
        };

        const compiled = compileProject(files, 'main.ejs');
        assert(compiled.success, `Compile errors: ${compiled.diagnostics.map((d) => d.message).join('; ')}`);
        assert(Boolean(compiled.compiledFiles['src/components/nodes/main.js']), 'Preserved nested output path');
        assert(Boolean(compiled.compiledFiles['src/shared/math.js']), 'Preserved shared math output path');
        assert(
          compiled.compiledFiles['src/components/nodes/main.js'].includes('../../shared/math.js'),
          'Emits accurate relative ESM import specifier across nested folders'
        );

        const asyncRun = await runProjectAsync(files, 'main.ejs', { ephemeral: true });
        assert(asyncRun.execution?.logs.join('|') === 'NODE:CoreNode:10', `Async mismatch: ${asyncRun.execution?.logs.join('|')}`);

        const interpRun = await runProjectInterpreted(files, 'main.ejs');
        assert(interpRun.execution?.logs.join('|') === 'NODE:CoreNode:10', `Interp mismatch: ${interpRun.execution?.logs.join('|')}`);
      },
    },
    {
      name: 'Supports named, aliased, default, namespace, classes, constants, and re-exports across engines',
      fn: async () => {
        const files = {
          'app.ejs': `import DefaultCalc, { add as sumTwo, PI_VAL, Greeter, counter } from "barrel"
import * as ops from "ops"
c = new DefaultCalc(10)
g = new Greeter("Ada")
print(c.double(), sumTwo(4, 5), PI_VAL, g.hi(), counter, ops.mul(3, 4))
`,
          'barrel.ejs': `export { add, PI_VAL, Greeter, counter } from "./impl"
export { default } from "./impl"
`,
          'impl.ejs': `export const PI_VAL = 3
export var counter = 7
export fn add(a: int, b: int) -> int {
  return a + b
}
export class Greeter {
  pub name: str
  init(name: str) {
    self.name = name
  }
  pub fn hi() -> str {
    return "Hello " + self.name
  }
}
export default class Calc {
  pub n: int
  init(n: int) {
    self.n = n
  }
  pub fn double() -> int {
    return self.n * 2
  }
}
`,
          'ops.ejs': `export fn mul(a: int, b: int) -> int {
  return a * b
}
`,
        };

        const asyncRun = await runProjectAsync(files, 'app.ejs', { ephemeral: true });
        assert(asyncRun.execution && !asyncRun.execution.error, `Async error: ${asyncRun.execution?.error}`);
        assert(
          asyncRun.execution?.logs.join('|') === '20 9 3 Hello Ada 7 12',
          `Unexpected async output: ${asyncRun.execution?.logs.join('|')}`
        );

        const interpRun = await runProjectInterpreted(files, 'app.ejs');
        assert(interpRun.execution && !interpRun.execution.error, `Interp error: ${interpRun.execution?.error}`);
        assert(
          interpRun.execution?.logs.join('|') === '20 9 3 Hello Ada 7 12',
          `Unexpected interp output: ${interpRun.execution?.logs.join('|')}`
        );
      },
    },
    {
      name: 'Preserves external library imports declared in package.json or known registry without missing-module failure',
      fn: () => {
        const files = {
          'package.json': JSON.stringify({ dependencies: { 'custom-acme-sdk': '^1.0.0' } }),
          'main.ejs': `import _ from "lodash"
import { client } from "custom-acme-sdk"
export fn run(x) {
  return client(x)
}
`,
        };

        const compiled = compileProject(files, 'main.ejs');
        assert(compiled.success, `External imports should compile cleanly: ${compiled.diagnostics.map((d) => d.message).join('; ')}`);
        assert(compiled.compiledFiles['main.js'].includes('from "lodash"'), 'Preserves lodash ESM import');
        assert(compiled.compiledFiles['main.js'].includes('from "custom-acme-sdk"'), 'Preserves package.json dependency ESM import');
      },
    },
    {
      name: 'Detects circular dependencies and reports clear missing-module/export errors',
      fn: () => {
        const circularFiles = {
          'a.ejs': `import { bFn } from "b"
export fn aFn() { return 1 }
`,
          'b.ejs': `import { aFn } from "a"
export fn bFn() { return 2 }
`,
        };
        const circCompiled = compileProject(circularFiles, 'a.ejs');
        assert(!circCompiled.success, 'Circular dependency should fail compilation under default error policy');
        assert(circCompiled.circularDependencies.length > 0, 'Reports cycle chains');
        assert(
          circCompiled.diagnostics.some((d) => d.message.toLowerCase().includes('circular dependency')),
          'Includes clear circular dependency error message'
        );

        const missingFiles = {
          'main.ejs': `import { nope } from "does-not-exist"
print(nope())
`,
        };
        const missingCompiled = compileProject(missingFiles, 'main.ejs');
        assert(!missingCompiled.success, 'Missing module should fail compilation');
        assert(
          missingCompiled.diagnostics.some((d) => d.message.includes('does-not-exist')),
          'Reports missing module specifier clearly'
        );

        const badExportFiles = {
          'main.ejs': `import { missingSymbol } from "mod"
print(missingSymbol)
`,
          'mod.ejs': `export const realSymbol = 1`,
        };
        const badExportCompiled = compileProject(badExportFiles, 'main.ejs');
        assert(!badExportCompiled.success, 'Missing named export should fail compilation');
        assert(
          badExportCompiled.diagnostics.some((d) => d.message.includes('missingSymbol')),
          'Reports missing export symbol clearly'
        );
      },
    },
    {
      name: 'Blocks root-escaping relative traversal in nested folders via SEC105',
      fn: () => {
        const escapeFiles = {
          'src/components/nodes/main.ejs': `import secret from "../../../../etc/passwd"
print(secret)
`,
        };
        const escaped = compileProject(escapeFiles, 'src/components/nodes/main.ejs');
        assert(!escaped.success, 'Root-escaping traversal import should fail compilation');
        assert(
          escaped.diagnostics.some((d) => Boolean(d.title?.includes('SEC105'))),
          `Expected SEC105 diagnostic, got: ${escaped.diagnostics.map((d) => d.title ?? d.message).join(', ')}`
        );
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const tc of cases) {
    try {
      await tc.fn();
      results.push({ suite: 'Module System', name: tc.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Module System',
        name: tc.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
