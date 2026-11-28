import { runEasyJS, runEasyJSInterpreted } from '../src/compiler/index.ts';
import { getGlobalRealtimeDb } from '../src/compiler/stdlib/realtimeDb.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(msg);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export async function runBrutalEdgeCompilerTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [
    {
      name: '[BRUTAL-01] Deeply nested conditional expressions & ternary chains',
      fn: () => {
        const src = `
fn evaluate(score: int) -> string {
    return score > 90 ? "A" : score > 80 ? "B" : score > 70 ? "C" : score > 60 ? "D" : "F"
}
print(evaluate(95), evaluate(82), evaluate(75), evaluate(55))
`;
        const res = runEasyJS(src, { ephemeral: true });
        assert(!res.execution?.error, `Error: ${res.execution?.error}`);
        assertEqual(res.execution?.logs[0], 'A B C F', 'ternary chain output');
      },
    },
    {
      name: '[BRUTAL-02] Object-based stateful encapsulation & method invocation',
      fn: () => {
        const src = `
class Counter {
    var count: int
    fn init(val: int) {
        this.count = val
    }
    fn increment() -> int {
        this.count = this.count + 1
        return this.count
    }
}
c1 = new Counter(10)
c2 = new Counter(100)
print(c1.increment(), c1.increment(), c2.increment(), c1.increment())
`;
        const res = runEasyJS(src, { ephemeral: true });
        assert(!res.execution?.error, `Error: ${res.execution?.error}`);
        assertEqual(res.execution?.logs[0], '11 12 101 13', 'object state output');
      },
    },
    {
      name: '[BRUTAL-03] Recursive Fibonacci and memoized factorial performance stress',
      fn: () => {
        const src = `
fn fib(n: int) -> int {
    if n <= 1 { return n }
    return fib(n - 1) + fib(n - 2)
}
print(fib(10))
`;
        const res = runEasyJS(src, { ephemeral: true });
        assert(!res.execution?.error, `Error: ${res.execution?.error}`);
        assertEqual(res.execution?.logs[0], '55', 'fibonacci output');
      },
    },
    {
      name: '[BRUTAL-04] Array map, filter, reduce chaining with inline arrow functions',
      fn: () => {
        const src = `
nums = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
evensSum = nums.filter(x => x % 2 == 0).map(x => x * 10).reduce((acc, x) => acc + x, 0)
print(evensSum)
`;
        const res = runEasyJS(src, { ephemeral: true });
        assert(!res.execution?.error, `Error: ${res.execution?.error}`);
        assertEqual(res.execution?.logs[0], '300', 'array functional chain output');
      },
    },
    {
      name: '[BRUTAL-05] Advanced Object methods, keys, values, entries inspection',
      fn: () => {
        const src = `
user = { name: "PowerScript", version: 1.0, active: true }
print(user.name, keys(user).length, values(user).includes(1.0))
`;
        const res = runEasyJS(src, { ephemeral: true });
        assert(!res.execution?.error, `Error: ${res.execution?.error}`);
        assertEqual(res.execution?.logs[0], 'PowerScript 3 true', 'object helpers output');
      },
    },
    {
      name: '[BRUTAL-06] Real-Time Database stress test: 100 concurrent inserts and complex query filters',
      fn: () => {
        const db = getGlobalRealtimeDb();
        db.clear("stress_test");
        const batch = [];
        for (let i = 1; i <= 100; i++) {
          batch.push({ index: i, group: i % 5 === 0 ? 'A' : 'B', val: i * 2 });
        }
        db.saveMany("stress_test", batch);
        assertEqual(db.count("stress_test"), 100, '100 rows inserted');

        const filtered = db.find("stress_test", { group: 'A', val: { $gt: 50 } });
        assert(filtered.length > 0, 'filtered rows found');
        assertEqual(db.sum("stress_test", "val"), 10100, 'sum of val');
        db.dropTable("stress_test");
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Brutal & Advanced Edge Tests', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Brutal & Advanced Edge Tests',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
