import {
  compileEasyJS,
  runEasyJS,
  runEasyJSAsync,
  runEasyJSInterpreted,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function assertDual(source: string, expectedLogs: string[], label: string): Promise<void> {
  const c = compileEasyJS(source, { interactiveAsync: false });
  assert(
    c.success,
    `[${label}] compile failed: ${c.diagnostics.map((d) => `${d.title}: ${d.message} (L${d.line})`).join(' | ')}`
  );

  if (typeof window === 'undefined') {
    const syncRes = runEasyJS(source);
    assert(!syncRes.execution?.error, `[${label}] runEasyJS error: ${syncRes.execution?.error}`);
    assert(
      JSON.stringify(syncRes.execution?.logs) === JSON.stringify(expectedLogs),
      `[${label}] runEasyJS mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(syncRes.execution?.logs)}`
    );
  }

  const asyncRes = await runEasyJSAsync(source, { ephemeral: true });
  assert(!asyncRes.execution?.error, `[${label}] runEasyJSAsync error: ${asyncRes.execution?.error}`);
  assert(
    JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSAsync mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(asyncRes.execution?.logs)}`
  );

  const interpRes = await runEasyJSInterpreted(source);
  assert(!interpRes.execution?.error, `[${label}] runEasyJSInterpreted error: ${interpRes.execution?.error}`);
  assert(
    JSON.stringify(interpRes.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSInterpreted mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(interpRes.execution?.logs)}`
  );
}

export async function runCoreStdlibTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[STD-01] String helpers (uppercase, lowercase, trim, replace, split, join, reverse, capitalize, slugify, truncate)',
      fn: async () => {
        const src = `
s = "  PowerScript Engine  "
print(uppercase("abc"), lowercase("XYZ"), trim(s))
print(replace("foo-bar-foo", "foo", "baz"))
parts = split("a,b,c", ",")
print(join(parts, "|"), reverse("abcd"), capitalize("hello world"))
print(slugify("Hello PowerScript 2026!"), truncate("abcdefghij", 6))
`;
        await assertDual(
          src,
          [
            'ABC xyz PowerScript Engine',
            'baz-bar-baz',
            'a|b|c dcba Hello world',
            'hello-powerscript-2026 abc...',
          ],
          'string stdlib'
        );
      },
    },
    {
      name: '[STD-02] Array & functional combinators (range, map, filter, reduce, unique, flat, chunk, zip, take, sum, avg)',
      fn: async () => {
        const src = `
nums = range(1, 7)
doubled = map(nums, x => x * 2)
evens = filter(nums, x => x % 2 == 0)
total = reduce(nums, (acc, x) => acc + x, 0)
uniq = unique([1, 2, 2, 3, 1, 4])
flat = [[1, 2], [3, 4]].flat()
chunks = chunk([1, 2, 3, 4, 5], 2)
zipped = zip(["a", "b"], [10, 20])
print(length(nums), sum(evens), avg([10, 20, 30]), total)
print(join(uniq, ","), join(flat, "-"), length(chunks), length(zipped), join(take(doubled, 3), ","))
`;
        await assertDual(
          src,
          ['6 12 20 21', '1,2,3,4 1-2-3-4 3 2 2,4,6'],
          'array & functional stdlib'
        );
      },
    },
    {
      name: '[STD-03] Object/Dict helpers (keys, values, entries, .has/.get/.delete, stack.dict, stack.merge)',
      fn: async () => {
        const src = `
cfg = stack.dict(["host", "port", "debug"], ["api.dev", 8080, false])
merged = stack.merge(cfg, { env: "prod", port: 9000 })
merged.delete("debug")
print(length(keys(merged)), length(values(merged)), length(entries(merged)), merged.get("port"), merged.has("env"))
`;
        await assertDual(src, ['3 3 3 9000 true'], 'dict & stack namespace');
      },
    },
    {
      name: '[STD-04] Built-in data structures: Stack, Queue, Set, Dict',
      fn: async () => {
        const src = `
st = Stack()
st.push("a")
st.push("b")
top = st.pop()

q = Queue()
q.enqueue(10)
q.enqueue(20)
front = q.dequeue()

uniqSet = Set()
uniqSet.add(1)
uniqSet.add(2)
uniqSet.add(1)

d = Dict()
d.set("k", 42)
print(top, st.size(), front, q.size(), uniqSet.has(2), uniqSet.size(), d.get("k"))
`;
        await assertDual(src, ['b 1 10 1 true 2 42'], 'Stack, Queue, Set, Dict');
      },
    },
    {
      name: '[STD-05] Virtual file system & db stdlib (writeFile, readFile, deleteFile, db.save/find/all)',
      fn: async () => {
        const src = `
okW = writeFile("notes/todo.txt", "ship-tests")
content = readFile("notes/todo.txt")
okD = deleteFile("notes/todo.txt")
missingAfter = false
try {
  readFile("notes/todo.txt")
} catch err {
  missingAfter = true
}

r1 = db.save("users", { name: "Ada", role: "admin" })
r2 = db.save("users", { name: "Lin", role: "user" })
admins = db.find("users", { role: "admin" })
allUsers = db.all("users")
print(okW, content, okD, missingAfter, length(admins), admins[0].name, length(allUsers))
`;
        await assertDual(src, ['true ship-tests true true 1 Ada 2'], 'fs + db stdlib');
      },
    },
    {
      name: '[STD-06] Math, conversion, formatting & character helpers (sqrt, pow, clamp, min, max, round, ord, chr, formatCurrency, percent)',
      fn: async () => {
        const src = `
print(sqrt(81), pow(2, 10), clamp(150, 0, 100), min(4, 9, 2), max(4, 9, 2))
print(round(3.6), floor(3.9), ceil(3.1), abs(-42), ord("A"), chr(66))
print(toInt("42"), toFloat("3.5"), toBool(""), toBool("nonempty"), toStr(99))
print(formatCurrency(1234.5, "$"), percent(25.6, 100))
`;
        await assertDual(
          src,
          ['9 1024 100 2 9', '4 3 4 42 65 B', '42 3.5 false true 99', '$1234.50 25.6%'],
          'math & formatting stdlib'
        );
      },
    },
    {
      name: '[STD-07] Crypto & assertion builtins (assert, uuid, base64Encode/base64Decode, hash)',
      fn: async () => {
        const src = `
import { uuid, hash, base64Encode, base64Decode } from "stdlib/crypto"

assert(2 + 2 == 4, "math intact")
enc = base64Encode("PowerScript")
dec = base64Decode(enc)
h1 = hash("hello")
h2 = hash("hello")
print(dec, h1 == h2, typeOf(uuid()))
`;
        await assertDual(src, ['PowerScript true text'], 'base64/hash/uuid');
      },
    },
    {
      name: '[STD-08] Route & server registration (server.get, server.post, server.start) emits registeredRoutes metadata',
      fn: async () => {
        const src = `
server.get("/health", () => ({ ok: true }))
server.post("/items", () => ({ created: true }))
server.start(4000)
`;
        if (typeof window === 'undefined') {
          const sync = runEasyJS(src);
          assert(!sync.execution?.error, `Sync server route error: ${sync.execution?.error}`);
          assert(
            (sync.execution?.registeredRoutes?.length ?? 0) === 2,
            `Expected 2 registeredRoutes in sync run, got ${JSON.stringify(sync.execution?.registeredRoutes)}`
          );
        }

        const asyncRun = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRun.execution?.error, `Async server route error: ${asyncRun.execution?.error}`);
        assert(
          (asyncRun.execution?.registeredRoutes?.length ?? 0) === 2,
          `Expected 2 registeredRoutes in async run, got ${JSON.stringify(asyncRun.execution?.registeredRoutes)}`
        );

        const interp = await runEasyJSInterpreted(src);
        assert(!interp.execution?.error, `Interpreter server route error: ${interp.execution?.error}`);
        assert(
          (interp.execution?.registeredRoutes?.length ?? 0) === 2,
          `Expected 2 registeredRoutes in interpreter, got ${JSON.stringify(interp.execution?.registeredRoutes)}`
        );
      },
    },
    {
      name: '[STD-09] Collection edge helpers (first, last, contains, find, .some, .every, sort)',
      fn: async () => {
        const src = `
arr = [5, 1, 9, 3]
print(first(arr), last(arr), contains(arr, 9), contains(arr, 99))
print(find(arr, x => x > 4), arr.some(x => x == 1), arr.every(x => x > 0))
print(join(sort(arr), ","))
`;
        await assertDual(src, ['5 3 true false', '5 true true', '1,3,5,9'], 'collection helpers');
      },
    },
    {
      name: '[STD-10] Math module trig, log & constants (sin, cos, log, PI, E)',
      fn: async () => {
        const src = `
import { sin, cos, log, PI, E } from "stdlib/math"

print(round(sin(0)), round(cos(0)), round(log(E)), round(PI * 100), round(E * 100))
`;
        await assertDual(src, ['0 1 1 314 272'], 'math constants & trig');
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Core Stdlib & Runtime', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Core Stdlib & Runtime',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
