import {
  buildLexicallyIsolatedInvocation,
  CapabilitySecurityManager,
  compileEasyJS,
  escapeInlineScriptTag,
  formatEasyJS,
  optimizeAST,
  parse,
  SANDBOX_SHADOWED_GLOBALS,
  tokenize,
  transform,
  TypeChecker,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function typeCheckSource(source: string) {
  const lex = tokenize(source);
  const p = parse(lex.tokens);
  const tr = transform(p.ast);
  const tc = new TypeChecker();
  return tc.check(tr.ast);
}

export function runTypeCheckerOptimizerTests(): TestCaseResult[] {
  const tests: Array<{ name: string; fn: () => void }> = [
    {
      name: '[TYPE-01] Enforces strict return type mismatch and missing definite return paths',
      fn: () => {
        const badReturn = typeCheckSource(`
fn getAge() -> int {
  return "twenty"
}
`);
        assert(
          badReturn.diagnostics.some((d) => d.severity === 'error' && /return|type|int|string/i.test(d.message)),
          'Expected error for returning string from int function'
        );

        const missingReturn = typeCheckSource(`
fn maybeVal(flag: bool) -> int {
  if flag {
    return 1
  }
}
`);
        assert(
          missingReturn.diagnostics.some((d) => /return|path/i.test(d.message)),
          'Expected diagnostic for missing return path in typed function'
        );
      },
    },
    {
      name: '[TYPE-02] Validates function call arity (too few / too many args) while respecting defaults',
      fn: () => {
        const okDefaults = typeCheckSource(`
fn connect(host: str, port: int = 8080) -> str {
  return host + ":" + toStr(port)
}
a = connect("localhost")
b = connect("localhost", 443)
`);
        assert(
          okDefaults.diagnostics.filter((d) => d.severity === 'error').length === 0,
          `Expected zero errors with optional default param: ${okDefaults.diagnostics.map((d) => d.message).join('; ')}`
        );

        const wrongArity = typeCheckSource(`
fn pair(a: int, b: int) -> int {
  return a + b
}
x = pair(1)
y = pair(1, 2, 3)
`);
        const errors = wrongArity.diagnostics.filter((d) => d.severity === 'error');
        assert(errors.length >= 2, `Expected 2 arity errors, got ${errors.length}`);
      },
    },
    {
      name: '[TYPE-03] Validates union types (int or str) and nullable narrowing (if x != null)',
      fn: () => {
        const unionOk = typeCheckSource(`
var id: int or string = "USR-1"
id = 42
var maybeName: string? = null
maybeName = "Ada"
if maybeName != null {
  print(uppercase(maybeName))
}
`);
        assert(
          unionOk.diagnostics.filter((d) => d.severity === 'error').length === 0,
          `Unexpected type error for valid union & nullable flow: ${unionOk.diagnostics.map((d) => d.message).join('; ')}`
        );

        const unionBad = typeCheckSource(`
var id: int or string = "USR-1"
id = [1, 2, 3]
`);
        assert(
          unionBad.diagnostics.some((d) => d.severity === 'error'),
          'Assigning array to (int or string) must produce type error'
        );
      },
    },
    {
      name: '[TYPE-04] Blocks constant reassignment and break/continue outside loops',
      fn: () => {
        const constErr = typeCheckSource(`
const MAX: int = 10
MAX = 20
`);
        assert(
          constErr.diagnostics.some((d) => d.severity === 'error' && /const|reassign/i.test(d.message)),
          'Reassigning const must error'
        );

        const loopErr = typeCheckSource(`
fn bad() {
  break
  continue
}
`);
        assert(
          loopErr.diagnostics.filter((d) => d.severity === 'error').length >= 2,
          'break and continue outside loops must error'
        );
      },
    },
    {
      name: '[TYPE-05] Validates struct unknown field rejection',
      fn: () => {
        const badStruct = typeCheckSource(`
struct Point {
  x: int
  y: int
}
p = Point { x: 1, z: 2 }
`);
        assert(
          badStruct.diagnostics.some((d) => d.severity === 'error' && /field|z|y/i.test(d.message)),
          'Struct initialization with wrong/missing field should error'
        );
      },
    },
    {
      name: '[TYPE-06] Emits warning for unreachable statements after return',
      fn: () => {
        const unreachable = typeCheckSource(`
fn testFn() -> int {
  return 10
  x = 20
  print(x)
}
`);
        assert(
          unreachable.diagnostics.some((d) => d.severity === 'warning' && /unreachable/i.test(d.message)),
          'Expected unreachable statement warning after return'
        );
      },
    },
    {
      name: '[OPT-01] ASTOptimizer folds constant arithmetic, booleans, and string concatenation',
      fn: () => {
        const src = `
a = 2 + 3 * 4
b = (10 > 3) and (true or false)
s = "Power" + "Script"
print(a, b, s)
`;
        const ast = parse(tokenize(src).tokens).ast;
        const opt = optimizeAST(ast);
        assert(opt.report.foldedConstants >= 3, `Expected >= 3 constant folds, got ${opt.report.foldedConstants}`);

        const c = compileEasyJS(src);
        assert(c.success && c.optimization.foldedConstants >= 3, 'compileEasyJS should preserve optimization report');
        assert(c.code.includes('14') && c.code.includes('PowerScript'), 'Optimized JS should contain folded constants');
      },
    },
    {
      name: '[OPT-02] ASTOptimizer eliminates dead branches (if false, while false, repeat 0) & dead code after return',
      fn: () => {
        const src = `
fn compute() -> int {
  if false {
    print("dead-if")
  }
  while false {
    print("dead-while")
  }
  repeat 0 times {
    print("dead-repeat")
  }
  return 99
  print("dead-after-return")
}
print(compute())
`;
        const ast = parse(tokenize(src).tokens).ast;
        const opt = optimizeAST(ast);
        assert(
          opt.report.eliminatedBranches >= 1,
          `Expected dead branch elimination >= 1, got ${opt.report.eliminatedBranches}`
        );
        assert(
          opt.report.removedDeadStatements >= 1,
          `Expected dead statement removal >= 1, got ${opt.report.removedDeadStatements}`
        );

        const c = compileEasyJS(src);
        assert(!c.code.includes('dead-if'), 'Dead if-false branch should be removed');
        assert(!c.code.includes('dead-while'), 'Dead while-false loop should be removed');
        assert(!c.code.includes('dead-after-return'), 'Dead code after return should be removed');
      },
    },
    {
      name: '[OPT-03] ASTOptimizer tree-shakes unreferenced non-exported helper functions',
      fn: () => {
        const src = `
fn unusedAlpha() -> int {
  return 12345
}
fn usedHelper() -> int {
  return 77
}
print(usedHelper())
`;
        const c = compileEasyJS(src);
        assert(c.success, 'Program should compile cleanly');
        assert(
          c.optimization.shakenFunctions.includes('unusedAlpha'),
          `Expected 'unusedAlpha' in shakenFunctions, got ${JSON.stringify(c.optimization.shakenFunctions)}`
        );
        assert(
          !c.code.includes('12345'),
          'Tree-shaken function body should not appear in compiled output'
        );
      },
    },
    {
      name: '[FMT-01] formatEasyJS normalizes brace indentation, collapses extra blank lines, and keeps strings/comments intact',
      fn: () => {
        const messy = `
fn   add(a,   b)   {
x   =   "hello    world"   # keep   spacing in comment



return   a + b
}
`;
        const formatted = formatEasyJS(messy);
        assert(formatted.includes('  x = "hello    world"'), 'Should indent body by 2 spaces and keep string literal intact');
        assert(formatted.includes('  return a + b'), 'Should collapse extra spaces in code outside strings');
        assert(!formatted.includes('\n\n\n'), 'Should collapse multiple consecutive blank lines');
        assert(formatted.endsWith('\n'), 'Formatted code must end with a single newline');
      },
    },
    {
      name: '[FMT-02] formatEasyJS preserves colon-indented blocks and style { } CSS blocks cleanly',
      fn: () => {
        const src = `
style {
body {
padding: 20px;
}
}
if true:
    print("ok")
else:
    print("no")
`;
        const formatted = formatEasyJS(src);
        assert(formatted.includes('style {\n  body {\n    padding: 20px;\n  }\n}'), `Unexpected style format:\n${formatted}`);
        assert(formatted.includes('if true:\n  print("ok")\nelse:\n  print("no")'), `Unexpected colon format:\n${formatted}`);
      },
    },
    {
      name: '[SEC-MOD-01] CapabilitySecurityManager blocks prototype pollution, window/process escape, and unsafe dynamic props',
      fn: () => {
        const risky = [
          'obj = {}\nobj["__proto__"] = { admin: true }',
          'let p = process\nprint(p)',
          'let w = window.location\nprint(w)',
          'let k = "proto" + "type"\nprint([][k])',
        ];
        for (const src of risky) {
          const ast = transform(parse(tokenize(src).tokens).ast).ast;
          const cap = new CapabilitySecurityManager().analyze(ast);
          assert(!cap.success && cap.errorCount > 0, `CapabilitySecurityManager should block: ${src}`);
        }
      },
    },
    {
      name: '[SEC-MOD-02] BuilderEngine escapes </script> breakouts, shadows critical host globals, and omits with(...)',
      fn: () => {
        const escaped = escapeInlineScriptTag('var s = "</script><script>alert(1)</script><!--boom";');
        assert(!escaped.includes('</script>'), 'Must escape </script>');
        assert(!escaped.includes('<!--'), 'Must escape HTML comment opener');

        const wrapped = buildLexicallyIsolatedInvocation({
          code: 'console.log("hi");',
          globalThisMode: 'disabled',
          asyncExecution: true,
        });
        assert(!/\bwith\s*\(/.test(wrapped), 'Lexical unit must never use with(...)');
        for (const g of ['window', 'document', 'process', 'require', 'Proxy', 'Reflect', 'WebAssembly']) {
          assert(
            SANDBOX_SHADOWED_GLOBALS.includes(g as (typeof SANDBOX_SHADOWED_GLOBALS)[number]),
            `Missing shadowed global: ${g}`
          );
          assert(wrapped.includes(g), `Invocation wrapper missing shadowed parameter ${g}`);
        }
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      t.fn();
      results.push({ suite: 'TypeChecker, Optimizer & Formatter', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'TypeChecker, Optimizer & Formatter',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
