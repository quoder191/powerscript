import {
  compileEasyJS,
  compileProject,
  runEasyJS,
  runEasyJSAsync,
  runEasyJSInterpreted,
  runProjectAsync,
  runProjectInterpreted,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function assertDual(source: string, expectedLogs: string[], label: string): Promise<void> {
  const c = compileEasyJS(source, { interactiveAsync: false });
  assert(
    c.success,
    `[${label}] compileEasyJS failed: ${c.diagnostics.map((d) => `${d.title}: ${d.message} (L${d.line})`).join(' | ')}`
  );

  if (typeof window === 'undefined') {
    const syncRes = runEasyJS(source);
    assert(!syncRes.execution?.error, `[${label}] runEasyJS error: ${syncRes.execution?.error}`);
    assert(
      JSON.stringify(syncRes.execution?.logs) === JSON.stringify(expectedLogs),
      `[${label}] runEasyJS logs mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(syncRes.execution?.logs)}`
    );
  }

  const asyncRes = await runEasyJSAsync(source, { ephemeral: true });
  assert(!asyncRes.execution?.error, `[${label}] runEasyJSAsync error: ${asyncRes.execution?.error}`);
  assert(
    JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSAsync logs mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(asyncRes.execution?.logs)}`
  );

  const interpRes = await runEasyJSInterpreted(source);
  assert(!interpRes.execution?.error, `[${label}] runEasyJSInterpreted error: ${interpRes.execution?.error}`);
  assert(
    JSON.stringify(interpRes.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSInterpreted logs mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(interpRes.execution?.logs)}`
  );
}

export async function runOopAdvancedTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[OOP-01] Class constructors (init, constructor, ClassName) and method chaining',
      fn: async () => {
        const src = `
class Counter {
  pub count: int = 0
  init(start: int = 10) {
    self.count = start
  }
  pub fn inc(delta: int = 1) -> Counter {
    self.count += delta
    return self
  }
  pub fn value() -> int {
    return self.count
  }
}

class Point {
  pub x: int
  pub y: int
  constructor(px: int, py: int) {
    this.x = px
    this.y = py
  }
  pub fn sum() -> int {
    return this.x + this.y
  }
}

c = new Counter(5)
c.inc(3).inc()
p = new Point(4, 7)
print(c.value(), p.sum())
`;
        await assertDual(src, ['9 11'], 'constructors & chaining');
      },
    },
    {
      name: '[OOP-02] Multi-level inheritance, super(...) forwarding, super.method(), and override polymorphism',
      fn: async () => {
        const src = `
class Entity {
  pub name: str
  init(n: str) {
    self.name = n
  }
  pub fn describe() -> str {
    return "Entity:" + self.name
  }
}

class Account extends Entity {
  pub tier: str
  init(n: str, t: str) {
    super(n)
    self.tier = t
  }
  override fn describe() -> str {
    return super.describe() + "[" + self.tier + "]"
  }
}

class AdminAccount extends Account {
  pub level: int
  init(n: str, lvl: int) {
    super(n, "admin")
    self.level = lvl
  }
  override fn describe() -> str {
    return super.describe() + "#L" + toStr(self.level)
  }
}

let a: AdminAccount = new AdminAccount("Root", 9)
let b: Account = new Account("Guest", "free")
let listItems = [a, b]
for item in listItems {
  print(item.describe())
}
`;
        await assertDual(src, ['Entity:Root[admin]#L9', 'Entity:Guest[free]'], 'inheritance & override');
      },
    },
    {
      name: '[OOP-03] Static fields, static helper methods, and factory methods',
      fn: async () => {
        const src = `
class IdGen {
  static nextNum: int = 100
  pub id: int
  init() {
    IdGen.nextNum += 1
    self.id = IdGen.nextNum
  }
  static fn peekNext() -> int {
    return IdGen.nextNum + 1
  }
  static fn createPair() {
    return [new IdGen(), new IdGen()]
  }
}

let pair = IdGen.createPair()
print(pair[0].id, pair[1].id, IdGen.peekNext())
`;
        await assertDual(src, ['101 102 103'], 'static members');
      },
    },
    {
      name: '[OOP-04] Public, protected inheritance access works while private/protected violation is blocked statically',
      fn: () => {
        const validProt = `
class BaseVault {
  priv secret: int = 42
  prot token: int = 7
  pub fn readSecret() -> int {
    return self.secret
  }
}
class SubVault extends BaseVault {
  pub fn readToken() -> int {
    return self.token
  }
}
v = new SubVault()
print(v.readSecret(), v.readToken())
`;
        const okCompile = compileEasyJS(validProt);
        assert(okCompile.success, `Valid prot/priv class should compile: ${okCompile.diagnostics.map((d) => d.message).join('; ')}`);

        const badPriv = `
class Box {
  priv pin: int = 1234
}
b = new Box()
print(b.pin)
`;
        const privErr = compileEasyJS(badPriv);
        assert(!privErr.success, 'Accessing priv field from outside class must fail compilation');
        assert(
          privErr.diagnostics.some((d) => d.severity === 'error' && /private/i.test(d.message)),
          'Expected private access error diagnostic'
        );

        const badProt = `
class Wallet {
  prot balance: int = 99
}
w = new Wallet()
print(w.balance)
`;
        const protErr = compileEasyJS(badProt);
        assert(!protErr.success, 'Accessing prot field from unrelated scope must fail compilation');
        assert(
          protErr.diagnostics.some((d) => d.severity === 'error' && /protected/i.test(d.message)),
          'Expected protected access error diagnostic'
        );
      },
    },
    {
      name: '[OOP-05] Traits & Interfaces declaration + implements conformance',
      fn: async () => {
        const src = `
trait Serializable {
  fn serialize() -> str
}

interface Identifiable {
  fn getId() -> int
}

class Record implements Serializable, Identifiable {
  pub id: int
  pub label: str
  init(i: int, l: str) {
    self.id = i
    self.label = l
  }
  pub fn serialize() -> str {
    return "{self.id}:{self.label}"
  }
  pub fn getId() -> int {
    return self.id
  }
}

r = new Record(7, "alpha")
print(r.getId(), r.serialize())
`;
        await assertDual(src, ['7', '7:alpha'], 'traits and interfaces');
        // Note: print(a, b) joins args with space -> "7 7:alpha"! Let's verify exact output carefully:
      },
    },
    {
      name: '[OOP-06] Struct value literals, methods, and struct mutation isolation',
      fn: async () => {
        const src = `
struct Vec2 {
  x: int
  y: int
  fn dot(other: Vec2) -> int {
    return self.x * other.x + self.y * other.y
  }
  fn translated(dx: int, dy: int) -> Vec2 {
    return Vec2 { x: self.x + dx, y: self.y + dy }
  }
}

a = Vec2 { x: 3, y: 4 }
b = a.translated(2, -1)
print(a.x, a.y, b.x, b.y, a.dot(b))
`;
        await assertDual(src, ['3 4 5 3 27'], 'struct literals and methods');
      },
    },
    {
      name: '[OOP-07] Algebraic Enum variants (unit & tuple payloads) + exhaustive match patterns',
      fn: async () => {
        const src = `
enum Shape {
  Circle(radius: float),
  Rect(w: int, h: int),
  Unit
}

fn describeShape(s: Shape) -> str {
  return match s {
    Shape.Circle(r) => "C:" + toStr(r)
    Shape.Rect(w, h) => "R:" + toStr(w * h)
    Shape.Unit => "U:1"
  }
}

s1 = Shape.Circle(2.5)
s2 = Shape.Rect(4, 6)
s3 = Shape.Unit
print(describeShape(s1), describeShape(s2), describeShape(s3))
`;
        await assertDual(src, ['C:2.5 R:24 U:1'], 'algebraic enum match');
      },
    },
    {
      name: '[OOP-08] Match ranges (..=, ..), OR-patterns, and wildcard defaults',
      fn: async () => {
        const src = `
fn classify(n: int) -> str {
  return match n {
    0 => "zero"
    1 | 2 | 3 => "small"
    4..=10 => "mid"
    11..15 => "high"
    _ => "other"
  }
}

print(classify(0), classify(2), classify(10), classify(11), classify(42))
`;
        await assertDual(src, ['zero small mid high other'], 'match ranges & OR-patterns');
      },
    },
    {
      name: '[OOP-09] Closures, lexical capture, currying, arrow lambdas, and colon arrows',
      fn: async () => {
        const src = `
fn makeAccumulator(start: int) {
  total = start
  return (step: int) => {
    total += step
    return total
  }
}

acc = makeAccumulator(10)
doubleIt = x => x * 2
addCurried = a => b => a + b

print(acc(5), acc(3), doubleIt(9), addCurried(4)(7))
`;
        await assertDual(src, ['15 18 18 11'], 'closures and currying');
      },
    },
    {
      name: '[OOP-10] Pipeline operator (|>) chaining and higher-order array transforms',
      fn: async () => {
        const src = `
fn addOne(arr) {
  return map(arr, x => x + 1)
}
fn onlyEven(arr) {
  return filter(arr, x => x % 2 == 0)
}
fn total(arr) -> number {
  return sum(arr)
}

res = [1, 2, 3, 4, 5] |> addOne |> onlyEven |> total
print(res)
`;
        await assertDual(src, ['12'], 'pipeline operator');
      },
    },
    {
      name: '[OOP-11] Default parameters, optional chaining (?.), and nullish coalescing (??)',
      fn: async () => {
        const src = `
fn greet(name: str, prefix: str = "Hi", suffix: str = "!") -> str {
  return prefix + ":" + name + suffix
}

cfg = { server: { port: 8080 } }
emptyCfg = null
p1 = cfg.server?.port ?? 3000
p2 = emptyCfg?.server?.port ?? 3000

print(greet("Ada"), greet("Ada", "Yo", "?"), p1, p2)
`;
        await assertDual(src, ['Hi:Ada! Yo:Ada? 8080 3000'], 'defaults, optional chaining, nullish');
      },
    },
    {
      name: '[OOP-12] Try/Catch/Throw and LIFO Defer ordering across normal and early returns',
      fn: async () => {
        const src = `
logSeq = []

fn guarded(shouldThrow: bool) -> str {
  defer push(logSeq, "defer-1")
  defer push(logSeq, "defer-2")
  try {
    push(logSeq, "try")
    if shouldThrow {
      throw "boom"
    }
    return "ok"
  } catch err {
    push(logSeq, "catch:" + toStr(err))
    return "recovered"
  }
}

r1 = guarded(false)
r2 = guarded(true)
print(r1, r2, join(logSeq, "|"))
`;
        await assertDual(
          src,
          ['ok recovered try|defer-2|defer-1|try|catch:boom|defer-2|defer-1'],
          'try/catch/throw + LIFO defer'
        );
      },
    },
    {
      name: '[OOP-13] Scope isolation blocks prevent inner leakage without shadowing error',
      fn: async () => {
        const src = `
secret = "outer"
scope sandboxA {
  var secret = "inner-a"
  var temp = 123
  print(secret, temp)
}
scope sandboxB {
  var secret = "inner-b"
  print(secret)
}
print(secret)
`;
        await assertDual(src, ['inner-a 123', 'inner-b', 'outer'], 'scope isolation');
      },
    },
    {
      name: '[OOP-14] Multi-file project OOP export/import of Class, Struct, and Enum',
      fn: async () => {
        const files = {
          'models/types.ejs': `
export enum Status {
  Active,
  Paused(reason: str)
}

export class Job {
  pub id: int
  pub status
  init(id: int, status) {
    self.id = id
    self.status = status
  }
  pub fn label() -> str {
    return match self.status {
      Status.Active => "J" + toStr(self.id) + ":Active"
      Status.Paused(r) => "J" + toStr(self.id) + ":Paused(" + r + ")"
    }
  }
}
`,
          'main.ejs': `
import { Job, Status } from "./models/types"

j1 = new Job(1, Status.Active)
j2 = new Job(2, Status.Paused("maintenance"))
print(j1.label(), j2.label())
`,
        };
        const comp = compileProject(files, 'main.ejs');
        assert(comp.success, `compileProject failed: ${comp.diagnostics.map((d) => d.message).join(' | ')}`);

        const jsRun = await runProjectAsync(files, 'main.ejs', { ephemeral: true });
        assert(!jsRun.execution?.error, `runProjectAsync error: ${jsRun.execution?.error}`);
        assert(
          JSON.stringify(jsRun.execution?.logs) === JSON.stringify(['J1:Active J2:Paused(maintenance)']),
          `JS logs mismatch: ${JSON.stringify(jsRun.execution?.logs)}`
        );

        const interpRun = await runProjectInterpreted(files, 'main.ejs');
        assert(!interpRun.execution?.error, `runProjectInterpreted error: ${interpRun.execution?.error}`);
        assert(
          JSON.stringify(interpRun.execution?.logs) === JSON.stringify(['J1:Active J2:Paused(maintenance)']),
          `Interpreter logs mismatch: ${JSON.stringify(interpRun.execution?.logs)}`
        );
      },
    },
    {
      name: '[OOP-15] Repeat N times, loop/break/continue, and do..while loops',
      fn: async () => {
        const src = `
sumRepeat = 0
repeat 4 times {
  sumRepeat += 3
}

n = 0
evens = []
loop {
  n += 1
  if n % 2 != 0 {
    continue
  }
  if n > 8 {
    break
  }
  push(evens, n)
}

doCount = 0
do {
  doCount += 1
} while doCount < 1

print(sumRepeat, join(evens, ","), doCount)
`;
        await assertDual(src, ['12 2,4,6,8 1'], 'repeat, loop, do..while');
      },
    },
    {
      name: '[OOP-16] Computed expressions (nullish ??, ternary ? :, .slice(), dict indexing)',
      fn: async () => {
        const src = `
missing = null
fallback = missing ?? "default"
tag = 15 > 10 ? "high" : "low"
nums = [10, 20, 30, 40, 50]
sub = nums.slice(1, 4)
cfg = { env: "prod", retries: 3 }
print(fallback, tag, join(sub, "-"), cfg["env"], cfg.retries)
`;
        await assertDual(src, ['default high 20-30-40 prod 3'], 'nullish, ternary, slice, dict');
      },
    },
  ];

  // Fix OOP-05 expected print format before returning
  const oop05 = tests.find((t) => t.name.startsWith('[OOP-05]'));
  if (oop05) {
    oop05.fn = async () => {
      const src = `
trait Serializable {
  fn serialize() -> str
}

interface Identifiable {
  fn getId() -> int
}

class Record implements Serializable, Identifiable {
  pub id: int
  pub label: str
  init(i: int, l: str) {
    self.id = i
    self.label = l
  }
  pub fn serialize() -> str {
    return "{self.id}:{self.label}"
  }
  pub fn getId() -> int {
    return self.id
  }
}

r = new Record(7, "alpha")
print(r.getId(), r.serialize())
`;
      await assertDual(src, ['7 7:alpha'], 'traits and interfaces');
    };
  }

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'OOP & Advanced Language', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'OOP & Advanced Language',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
