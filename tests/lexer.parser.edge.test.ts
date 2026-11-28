import {
  compileEasyJS,
  EasyJSCompilerError,
  formatDiagnosticTitle,
  formatDiagnosticWithCaret,
  parse,
  runEasyJS,
  runEasyJSAsync,
  runEasyJSInterpreted,
  tokenize,
  TokenType,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

export async function runLexerParserEdgeTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[LEX-EDGE-01] Triple-quoted strings, interpolation expressions, f-strings, and escape characters',
      fn: async () => {
        const src = `
who = "World"
escaped = "A\\nB\\t\\"Q\\""
multi = """Line1
Line2 {who}"""
fstr = f"Calc={2 + 3 * 4}"
print(length(escaped) > 5, contains(multi, "Line2 World"), fstr)
`;
        if (typeof window === 'undefined') {
          const sync = runEasyJS(src);
          assert(!sync.execution?.error, `Sync error: ${sync.execution?.error}`);
          assert(
            JSON.stringify(sync.execution?.logs) === JSON.stringify(['true true Calc=14']),
            `Unexpected sync output: ${JSON.stringify(sync.execution?.logs)}`
          );
        }
        const asyncRes = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRes.execution?.error, `Async error: ${asyncRes.execution?.error}`);
        assert(
          JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(['true true Calc=14']),
          `Unexpected async output: ${JSON.stringify(asyncRes.execution?.logs)}`
        );
        const interp = await runEasyJSInterpreted(src);
        assert(!interp.execution?.error, `Interp error: ${interp.execution?.error}`);
        assert(
          JSON.stringify(interp.execution?.logs) === JSON.stringify(['true true Calc=14']),
          `Unexpected interp output: ${JSON.stringify(interp.execution?.logs)}`
        );
      },
    },
    {
      name: '[LEX-EDGE-02] Hash (#), double-slash (//), and block (/* */) comments are stripped accurately without eating adjacent code',
      fn: async () => {
        const src = `
x = 10 # trailing hash
// full line slash
/* inline */ y = 20 /* end */
print(x + y)
`;
        if (typeof window === 'undefined') {
          const res = runEasyJS(src);
          assert(!res.execution?.error && JSON.stringify(res.execution?.logs) === JSON.stringify(['30']), 'Comments stripped cleanly');
        }
        const asyncRes = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRes.execution?.error && JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(['30']), 'Comments stripped cleanly (async)');
        const interpRes = await runEasyJSInterpreted(src);
        assert(!interpRes.execution?.error && JSON.stringify(interpRes.execution?.logs) === JSON.stringify(['30']), 'Comments stripped cleanly (interp)');
      },
    },
    {
      name: '[LEX-EDGE-03] Numeric literal edge formats (hex, binary, floats, exponent) tokenize accurately',
      fn: () => {
        const lex = tokenize('a = 0xFF\nb = 0b1010\nc = 1.5e2\nd = 0.001');
        assert(lex.diagnostics.length === 0, `Unexpected lexer diagnostics: ${lex.diagnostics.map((d) => d.message).join('; ')}`);
        const numLiterals = lex.tokens
          .filter((t) => t.type === TokenType.IntLiteral || t.type === TokenType.FloatLiteral)
          .map((t) => t.literal);
        assert(
          JSON.stringify(numLiterals) === JSON.stringify([255, 10, 150, 0.001]),
          `Unexpected numeric literals: ${JSON.stringify(numLiterals)}`
        );
      },
    },
    {
      name: '[LEX-EDGE-04] Unterminated string and unknown character emit clear lexical errors',
      fn: () => {
        const unterminated = tokenize('x = "oops');
        assert(unterminated.diagnostics.some((d) => d.severity === 'error'), 'Expected error on unterminated string');

        const weirdChar = tokenize('let x = 1 @ 2');
        assert(weirdChar.diagnostics.length >= 1, 'Expected diagnostic on stray character');
      },
    },
    {
      name: '[PRS-EDGE-01] Operator precedence (** > */% > +- > <<>> > comparisons > and/or > ??) matches spec',
      fn: async () => {
        const src = `
v1 = 2 + 3 * 4 ** 2
v2 = 1 + 2 == 3 and not false
v3 = null ?? 5 * 3
print(v1, v2, v3)
`;
        if (typeof window === 'undefined') {
          const sync = runEasyJS(src);
          assert(!sync.execution?.error && JSON.stringify(sync.execution?.logs) === JSON.stringify(['50 true 15']), 'Precedence sync mismatch');
        }
        const asyncRes = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRes.execution?.error && JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(['50 true 15']), 'Precedence async mismatch');
        const interp = await runEasyJSInterpreted(src);
        assert(!interp.execution?.error && JSON.stringify(interp.execution?.logs) === JSON.stringify(['50 true 15']), 'Precedence interp mismatch');
      },
    },
    {
      name: '[PRS-EDGE-02] Python-style colon indentation blocks vs C-style braces both parse and execute identically',
      fn: async () => {
        const src = `
fn grade(score: int) -> str:
  if score >= 90:
    return "A"
  elif score >= 80:
    return "B"
  else:
    return "C"

total = 0
for i in 1..4 {
  total += i
}
print(grade(95), grade(84), grade(60), total)
`;
        if (typeof window === 'undefined') {
          const sync = runEasyJS(src);
          assert(!sync.execution?.error && JSON.stringify(sync.execution?.logs) === JSON.stringify(['A B C 6']), 'Colon blocks sync mismatch');
        }
        const asyncRes = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRes.execution?.error && JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(['A B C 6']), 'Colon blocks async mismatch');
        const interp = await runEasyJSInterpreted(src);
        assert(!interp.execution?.error && JSON.stringify(interp.execution?.logs) === JSON.stringify(['A B C 6']), 'Colon blocks interp mismatch');
      },
    },
    {
      name: '[PRS-EDGE-03] Parser error recovery collects diagnostics without throwing uncaught exceptions',
      fn: () => {
        const broken = `
let = 123
fn ok() -> int {
  return 7
}
if {
  print("broken")
}
`;
        const p = parse(tokenize(broken).tokens);
        assert(p.diagnostics.some((d) => d.severity === 'error'), 'Expected parser error diagnostics');
        assert(Array.isArray(p.ast.body), 'Parser must still return a partial ProgramNode after recovery');
      },
    },
    {
      name: '[PRS-EDGE-04] Diagnostic formatting utilities produce line, caret pointer, title, and hint',
      fn: () => {
        const err = new EasyJSCompilerError(
          'parser',
          'Unexpected token',
          2,
          5,
          'Check missing parenthesis',
          'Syntax Fault'
        );
        const diag = err.toDiagnostic();
        assert(diag.phase === 'parser' && diag.line === 2 && diag.column === 5, 'toDiagnostic fields preserved');
        assert(formatDiagnosticTitle('lexer') === 'Lexical Error', 'Default lexer title');
        const rendered = formatDiagnosticWithCaret(diag, 'a = 1\nlet ? = 2');
        assert(rendered.includes('Syntax Fault:'), 'Caret formatting includes title');
        assert(rendered.includes('Line 2:'), 'Caret formatting includes line label');
        assert(rendered.includes('    ^'), 'Caret points to column 5');
        assert(rendered.includes('Hint: Check missing parenthesis'), 'Caret formatting includes hint');
      },
    },
    {
      name: '[PRS-EDGE-05] Compiler diagnostics block missing closing brace in compileEasyJS safely',
      fn: () => {
        const c = compileEasyJS('fn broken() {\n  x = 1\n');
        assert(!c.success && !c.securityVerdict.approved, 'Unclosed block must fail compilation cleanly');
        assert(c.diagnostics.some((d) => d.severity === 'error'), 'Expected error diagnostic');
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Lexer & Parser Edge Cases', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Lexer & Parser Edge Cases',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
