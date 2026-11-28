import {
  compileEasyJS,
  createEasyJSDebugger,
  runEasyJS,
  runEasyJSAsync,
  runEasyJSInterpreted,
  type DebugSnapshot,
} from '../src/compiler/index.ts';
import { YourGuiEngine } from '../src/compiler/stdlib/yourgui/index.ts';
import {
  decodeHtmlEntities,
  isAllowedYourGuiTag,
  isSafeYourGuiAttrName,
  normalizeYourGuiTag,
  sanitizeYourGuiCssText,
  sanitizeYourGuiHtmlString,
  sanitizeYourGuiStyleValue,
  sanitizeYourGuiUrl,
} from '../src/compiler/stdlib/yourgui/sanitizer.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

export async function runInterpreterDebuggerTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[DBG-01] ASTInterpreter startPaused + step() captures accurate line, variables, and callStack snapshots',
      fn: async () => {
        const src = `
fn doubleVal(n: int) -> int {
  res = n * 2
  return res
}
x = 7
y = doubleVal(x)
print(y)
`;
        const snapshots: DebugSnapshot[] = [];
        let seenLine6 = false;
        let seenInsideFn = false;

        const { compileResult, debuggerInstance } = createEasyJSDebugger(src, {
          startPaused: true,
          onPause: (snap) => {
            snapshots.push(snap);
            if (snap.status === 'paused') {
              if (snap.variables.some((v) => v.name === 'x' && v.value === '7')) {
                seenLine6 = true;
              }
              if (snap.callStack.some((f) => f.name === 'doubleVal') && snap.variables.some((v) => v.name === 'n')) {
                seenInsideFn = true;
              }
              queueMicrotask(() => debuggerInstance?.step());
            }
          },
        });

        assert(compileResult.success && debuggerInstance, 'Debugger must initialize cleanly');
        const exec = await debuggerInstance.execute(compileResult.transformedAst);
        assert(!exec.error, `Debugger execution error: ${exec.error}`);
        assert(JSON.stringify(exec.logs) === JSON.stringify(['14']), `Expected ['14'], got ${JSON.stringify(exec.logs)}`);
        assert(seenLine6, 'Snapshot must capture top-level variable x = 7');
        assert(seenInsideFn, 'Snapshot must capture doubleVal frame on callStack with parameter n');
        assert(snapshots.some((s) => s.status === 'completed'), 'Final snapshot status must be completed');
      },
    },
    {
      name: '[DBG-02] ASTInterpreter breakpoints + continue() and stop() abort handling',
      fn: async () => {
        const src = `
a = 1
b = 2
c = a + b
print("done", c)
`;
        const pausedLines: number[] = [];
        const { compileResult, debuggerInstance } = createEasyJSDebugger(src, {
          startPaused: false,
          breakpoints: [3],
          onPause: (snap) => {
            if (snap.status === 'paused') {
              if (snap.currentLine !== null) pausedLines.push(snap.currentLine);
              queueMicrotask(() => debuggerInstance?.continue());
            }
          },
        });
        assert(compileResult.success && debuggerInstance, 'Debugger init failed');
        const res = await debuggerInstance.execute(compileResult.transformedAst);
        assert(!res.error, `Breakpoint run failed: ${res.error}`);
        assert(pausedLines.includes(3), `Expected pause at line 3, saw ${JSON.stringify(pausedLines)}`);
        assert(JSON.stringify(res.logs) === JSON.stringify(['done 3']), 'Expected completion output after continue()');

        // Test stop() immediately halts execution with haltedByExit
        const dbgStop = createEasyJSDebugger('x = 1\nx = 2\nprint(x)', {
          startPaused: true,
          onPause: (snap) => {
            if (snap.status === 'paused') {
              queueMicrotask(() => dbgStop.debuggerInstance?.stop());
            }
          },
        });
        const stoppedRes = await dbgStop.debuggerInstance!.execute(dbgStop.compileResult.transformedAst);
        assert(stoppedRes.haltedByExit === true, 'Stopping debugger must set haltedByExit = true');
        assert(stoppedRes.logs.length === 0, 'Stopped debugger must not print statements after abort');
      },
    },
    {
      name: '[DBG-03] ASTInterpreter enforces infinite-loop op-budget guard & recursion depth guard',
      fn: async () => {
        const infSrc = `
i = 0
while true {
  i += 1
}
`;
        const infRes = await runEasyJSInterpreted(infSrc);
        assert(
          Boolean(infRes.execution?.error && /budget|time limit|operations/i.test(infRes.execution.error)),
          `Expected op-budget guard error on infinite loop, got: ${infRes.execution?.error}`
        );

        const recSrc = `
fn dive(n: int) -> int {
  return dive(n + 1)
}
print(dive(0))
`;
        const recRes = await runEasyJSInterpreted(recSrc);
        assert(
          Boolean(recRes.execution?.error && /call depth|recursion|stack/i.test(recRes.execution.error)),
          `Expected max call depth error, got: ${recRes.execution?.error}`
        );
      },
    },
    {
      name: '[DBG-04] ASTInterpreter stdin queue consumption & interactive input/echo callbacks',
      fn: async () => {
        const src = `
user = input("Name:")
num = inputInt("Age:")
print(user, num + 1)
`;
        const echoes: Array<{ p: string; v: string }> = [];
        const res = await runEasyJSInterpreted(src, {
          stdin: ['Morgan', '29'],
          onEcho: (p, v) => echoes.push({ p, v }),
        });
        assert(!res.execution?.error, `Stdin interpreter error: ${res.execution?.error}`);
        assert(
          JSON.stringify(res.execution?.logs) === JSON.stringify(['Morgan 30']),
          `Unexpected stdin logs: ${JSON.stringify(res.execution?.logs)}`
        );
        assert(echoes.length === 2 && echoes[0].v === 'Morgan', 'Expected echoed input callbacks');
      },
    },
    {
      name: '[DBG-05] ASTInterpreter exit() / stop() halts cleanly without error',
      fn: async () => {
        const src = `
print("before")
exit()
print("after")
`;
        if (typeof window === 'undefined') {
          const sync = runEasyJS(src);
          assert(sync.execution?.haltedByExit === true, 'runEasyJS should mark haltedByExit');
          assert(JSON.stringify(sync.execution?.logs) === JSON.stringify(['before']), 'Sync must stop at exit()');
        }

        const async = await runEasyJSAsync(src, { ephemeral: true });
        assert(async.execution?.haltedByExit === true, 'runEasyJSAsync should mark haltedByExit');
        assert(JSON.stringify(async.execution?.logs) === JSON.stringify(['before']), 'Async must stop at exit()');

        const interp = await runEasyJSInterpreted(src);
        assert(interp.execution?.haltedByExit === true, 'Interpreter should mark haltedByExit');
        assert(JSON.stringify(interp.execution?.logs) === JSON.stringify(['before']), 'Interpreter must stop at exit()');
      },
    },
    {
      name: '[YGUI-01] YourGuiEngine DOM building, style, event dispatching, class/visibility helpers, and state stack',
      fn: async () => {
        const emitted: unknown[] = [];
        let clicked = 0;
        const engine = new YourGuiEngine({
          formatVal: (v) => String(v ?? ''),
          invokeCallback: async (fn, args) => {
            if (typeof fn === 'function') return (fn as (...a: unknown[]) => unknown)(...args);
            return undefined;
          },
          onVisualUpdate: (item) => emitted.push(item),
        });
        const ns = engine.createNamespace() as Record<string, (...args: unknown[]) => unknown>;
        ns.title('Demo App');
        ns.css('body { padding: 12px; }');
        const heading = ns.heading('#hdr', 'Welcome', 2) as { setText: (s: string) => void; textContent: string };
        const btn = ns.button('#go', 'Click Me', () => {
          clicked += 1;
          heading.setText(`Clicks: ${clicked}`);
        }) as {
          __guiId: string;
          addClass: (c: string) => void;
          removeClass: (c: string) => void;
          toggleClass: (c: string) => void;
          hide: () => void;
          show: () => void;
          push: (s: string) => number;
          pop: () => unknown;
          className: string;
          style: Record<string, string>;
        };
        btn.addClass('primary active');
        btn.removeClass('active');
        btn.toggleClass('outline');
        assert(btn.className.includes('primary') && btn.className.includes('outline'), 'Class manipulation works');
        btn.hide();
        assert(btn.style.display === 'none', 'hide() sets display:none');
        btn.show();
        assert(btn.style.display === undefined, 'show() restores visibility');

        btn.push('Step A');
        assert(btn.pop() === 'Step A', 'Element push/pop history works');

        await engine.dispatchEvent(btn.__guiId, 'click');
        assert(clicked === 1 && heading.textContent === 'Clicks: 1', 'Click event updates DOM state');
        const snap = engine.getSnapshot();
        assert(snap.kind === 'yourgui' && snap.title === 'Demo App' && snap.nodes.length >= 2, 'Snapshot structure valid');
        assert(emitted.length >= 1, 'Visual updates emitted');
      },
    },
    {
      name: '[YGUI-02] YourGUI sanitizer drops script/svg/iframe subtrees, event handlers, CSS expressions, and entity-encoded XSS URLs',
      fn: () => {
        const dirty = '<div onclick="alert(1)"><script>steal()</script><svg onload="x()"><path/></svg><iframe src="https://evil.test"></iframe><a href="&#x6a;avascript:alert(1)" target="_blank">link</a><b>safe</b></div>';
        const clean = sanitizeYourGuiHtmlString(dirty);
        assert(!/script|svg|iframe|onclick|javascript:/i.test(clean), `Unsafe payload survived sanitization: ${clean}`);
        assert(clean.includes('<b>safe</b>') && clean.includes('rel="noopener noreferrer"'), `Safe content missing: ${clean}`);

        assert(decodeHtmlEntities('&#x6a;&#97;vascript&colon;') === 'javascript:', 'HTML entity decode handles hex/dec/named entities');
        assert(sanitizeYourGuiUrl('  java\tscript:alert(1) ') === '#', 'Whitespace-obfuscated JS URL must be blocked');
        assert(sanitizeYourGuiUrl('//evil.com/x') === '#', 'Protocol-relative URL must be blocked');
        assert(sanitizeYourGuiUrl('https://example.com/ok') === 'https://example.com/ok', 'HTTPS URL preserved');

        const dirtyCss = 'div { color: red; background: url(https://evil.test/x); behavior: url(x.htc); } @import "evil.css";';
        const cleanCss = sanitizeYourGuiCssText(dirtyCss);
        assert(!cleanCss.includes('https://evil.test') && !cleanCss.includes('@import'), `Unsafe CSS survived: ${cleanCss}`);
        assert(sanitizeYourGuiStyleValue('expression(alert(1))') === '', 'CSS expression() must be emptied');
        assert(isAllowedYourGuiTag('div') && !isAllowedYourGuiTag('script'), 'Tag allowlist enforced');
        assert(normalizeYourGuiTag('marquee') === 'div', 'Disallowed tag normalizes to div');
        assert(isSafeYourGuiAttrName('aria-label') && !isSafeYourGuiAttrName('onmouseover') && !isSafeYourGuiAttrName('srcdoc'), 'Attribute safety policy enforced');
      },
    },
    {
      name: '[YGUI-03] YourGUI script runs end-to-end inside both ASTInterpreter and compiled sandbox generating valid VNode tree',
      fn: async () => {
        const src = `
import yourgui from "stdlib/yourgui"

style {
  .card { padding: 10px; }
}

title("Counter Page")
section("root", { className: "card" }, root => {
  heading("#h", "Count: 0", 1)
  button("#inc", "Add", () => {
    dom("#h").setText("Count: 1")
  })
})
`;
        let capturedGuiCount = 0;
        const interp = await runEasyJSInterpreted(src, {
          onVisual: (v) => {
            if (v.kind === 'yourgui') capturedGuiCount += 1;
          },
        });
        assert(!interp.execution?.error, `YourGUI interpreted failed: ${interp.execution?.error}`);
        const guiOut = interp.execution?.visualOutputs?.find((v) => v.kind === 'yourgui');
        assert(guiOut && guiOut.kind === 'yourgui' && guiOut.nodes.length === 1, 'Expected root section visual node');
        assert(capturedGuiCount >= 1, 'Expected onVisual callback');

        const compiled = await runEasyJSAsync(src, { ephemeral: true });
        assert(!compiled.execution?.error, `YourGUI compiled failed: ${compiled.execution?.error}`);
        const compiledGui = compiled.execution?.visualOutputs?.find((v) => v.kind === 'yourgui');
        assert(compiledGui && compiledGui.kind === 'yourgui' && compiledGui.title === 'Counter Page', 'Compiled YourGUI title mismatch');
      },
    },
    {
      name: '[DBG-06] ASTInterpreter cyclic object formatting does not crash inspect/print/snapshot',
      fn: async () => {
        const src = `
import { LinkedList } from "stdlib/collections"
ll = new LinkedList()
ll.pushBack(10)
ll.pushBack(20)
print(ll)
cyc = { label: "root" }
cyc["self"] = cyc
print(cyc)
`;
        const comp = compileEasyJS(src);
        assert(comp.success, 'LinkedList and cyclic dict should compile cleanly');
        const res = await runEasyJSInterpreted(src);
        assert(!res.execution?.error, `Cyclic instance print must not throw: ${res.execution?.error}`);
        assert(res.execution?.logs.length === 2, 'Expected 2 formatted log lines');
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Interpreter, Debugger & YourGUI', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Interpreter, Debugger & YourGUI',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
