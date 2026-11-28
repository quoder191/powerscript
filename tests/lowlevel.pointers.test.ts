import {
  BorrowKind,
  compileEasyJS,
  DiagnosticBag,
  OwnerKind,
  OwnerState,
  OwnershipModel,
  BorrowChecker,
  PowerScriptSecurityEngine,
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

function assertCompileError(source: string, codeOrRegex: RegExp, label: string): void {
  const c = compileEasyJS(source);
  assert(!c.success || !c.securityVerdict.approved, `[${label}] expected compilation failure`);
  const diagText = c.diagnostics.map((d) => `${d.title}: ${d.message}`).join(' | ');
  assert(
    codeOrRegex.test(diagText),
    `[${label}] expected diagnostic matching ${codeOrRegex}, got: ${diagText}`
  );
}

export async function runLowLevelPointerTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[LOW-01] C++-style raw pointers (int* p = &x, deref *p, write-through *p = val, multi-level **pp)',
      fn: async () => {
        const src = `
int x = 10
int* p = &x
int** pp = &p
print(*p, **pp)
*p = 25
print(x, *p, **pp)
**pp = 99
print(x, *p)
`;
        await assertDual(src, ['10 10', '25 25 25', '99 99'], 'raw pointers & multi-level');
      },
    },
    {
      name: '[LOW-02] C++ pass-by-reference (int& alias and fn(int& out)) mutates caller state',
      fn: async () => {
        const src = `
int total = 100
int& alias = total
alias += 50
print(total)

fn swapInts(int& a, int& b) {
  tmp = a
  a = b
  b = tmp
}

int left = 1
int right = 9
swapInts(left, right)
print(left, right)
`;
        await assertDual(src, ['150', '9 1'], 'cpp pass-by-ref');
      },
    },
    {
      name: '[LOW-03] Pointer member access (->), indexing (p[i]), pointer arithmetic, and new T[n] / delete[]',
      fn: async () => {
        const src = `
let buf = new int[4]
buf[0] = 11
buf[1] = 22
buf[2] = 33
let head = buf
let second = head + 1
print(buf[0], *second, buf[2])
delete[] buf

obj = { hp: 80, shield: 20 }
ptr op = &obj
print(op->hp, op->shield)
`;
        await assertDual(src, ['11 22 33', '80 20'], 'pointer arithmetic, new[], arrow');
      },
    },
    {
      name: '[LOW-04] Smart pointers: unique_ptr / make_unique move semantics and ref_ptr',
      fn: async () => {
        const src = `
let u1 = make_unique(555)
let u2 = move u1
print(*u2)
drop u2
`;
        await assertDual(src, ['555'], 'make_unique + move + drop');
      },
    },
    {
      name: '[LOW-05] Smart pointers: make_shared, refCount increments/decrements, weak_ptr.lock() lifecycle',
      fn: async () => {
        const src = `
let s1 = make_shared("payload")
let s2 = s1.clone()
let w = weak_ptr(s1)
print(refCount(s1), w.expired())
let locked = w.lock()
print(*locked)
drop locked
drop s2
print(refCount(s1), w.expired())
drop s1
print(w.expired())
`;
        await assertDual(src, ['2 false', 'payload', '1 false', 'true'], 'shared_ptr + weak_ptr');
      },
    },
    {
      name: '[LOW-06] Own / Ref / Borrow / Move / Drop with lexical scope cleanup before owner drop',
      fn: async () => {
        const src = `
own vault = "gold"
if true {
  ref reader = borrow vault
  print(*reader)
}
own movedVault = move vault
print(*movedVault)
drop movedVault
`;
        await assertDual(src, ['gold', 'gold'], 'own/borrow/move/drop lexical release');
      },
    },
    {
      name: '[LOW-07] sizeof(type/value) & pointer addr/location metadata',
      fn: async () => {
        const src = `
int n = 42
int* p = &n
print(sizeof(int), sizeof(float), sizeof(double), p != null)
`;
        await assertDual(src, ['4 4 8 true'], 'sizeof & null compare');
        const c = compileEasyJS('int n = 7\nint* p = &n\nprint(p.addr, p.location)');
        assert(c.success, 'p.addr and p.location should compile');
        const r = await runEasyJSInterpreted('int n = 7\nint* p = &n\nprint(p.addr, p.location)');
        assert(!r.execution?.error && r.execution?.logs.length === 1, 'Expected interpreter address log');
        assert(r.execution!.logs[0].includes('0x'), `Expected hex address in output, got ${r.execution!.logs[0]}`);
      },
    },
    {
      name: '[LOW-08] Compile-time rejection: Use after move (OWN003)',
      fn: () => {
        assertCompileError(
          `
own a = "secret"
own b = move a
print(*a)
`,
          /OWN003|after move/i,
          'use-after-move'
        );
      },
    },
    {
      name: '[LOW-09] Compile-time rejection: Double move (OWN003 / OWN006)',
      fn: () => {
        assertCompileError(
          `
own a = "item"
own b = move a
own c = move a
`,
          /OWN003|OWN006|move/i,
          'double-move'
        );
      },
    },
    {
      name: '[LOW-10] Compile-time rejection: Use after drop & double drop (OWN004 / OWN008)',
      fn: () => {
        assertCompileError(
          `
own a = "data"
drop a
print(*a)
`,
          /OWN004|after drop/i,
          'use-after-drop'
        );
        assertCompileError(
          `
own a = "data"
drop a
drop a
`,
          /OWN008|already been dropped|after drop/i,
          'double-drop'
        );
      },
    },
    {
      name: '[LOW-11] Compile-time rejection: Drop while active borrow exists (OWN011)',
      fn: () => {
        assertCompileError(
          `
own data = "locked"
ref r = &data
drop data
print(*r)
`,
          /OWN011|while borrowed|borrow/i,
          'drop-while-borrowed'
        );
      },
    },
    {
      name: '[LOW-12] Compile-time rejection: Returning reference/address to local variable escapes stack frame (SEC002/BOR)',
      fn: () => {
        assertCompileError(
          `
fn dangling() {
  int local = 55
  return &local
}
print(dangling())
`,
          /SEC002|escape|local|dangling|borrow/i,
          'return-local-ref'
        );
      },
    },
    {
      name: '[LOW-13] Compile-time rejection: Multiple mutable aliases / shared+mutable aliasing (BOR002 / BOR004)',
      fn: () => {
        const diag1 = new DiagnosticBag();
        const model1 = new OwnershipModel(diag1);
        const bc1 = new BorrowChecker(model1, diag1);
        model1.createOwner('o1', 'buf', 'root', { line: 1, column: 1 }, 0, OwnerKind.UNIQUE);
        assert(bc1.checkMutableBorrow('o1'), 'First mutable borrow check should pass');
        assert(
          model1.borrowOwner('o1', 'b1', BorrowKind.MUTABLE, 'root', { line: 2, column: 1 }, 0),
          'Register mutable borrow'
        );
        assert(!bc1.checkSharedBorrow('o1'), 'Shared borrow while mutable borrow active must fail (BOR002)');
        assert(
          diag1.getErrors().some((d) => d.code === 'BOR002'),
          'Expected BOR002 diagnostic'
        );

        const diag2 = new DiagnosticBag();
        const model2 = new OwnershipModel(diag2);
        const bc2 = new BorrowChecker(model2, diag2);
        model2.createOwner('o2', 'buf2', 'root', { line: 1, column: 1 }, 0, OwnerKind.UNIQUE);
        assert(bc2.checkSharedBorrow('o2'), 'First shared borrow check should pass');
        model2.borrowOwner('o2', 's1', BorrowKind.SHARED, 'root', { line: 2, column: 1 }, 0);
        assert(bc2.checkSharedBorrow('o2'), 'Second shared borrow should succeed');
        assert(!bc2.checkMutableBorrow('o2'), 'Mutable borrow while shared borrow active must fail (BOR004)');
        assert(
          diag2.getErrors().some((d) => d.code === 'BOR004'),
          'Expected BOR004 diagnostic'
        );
      },
    },
    {
      name: '[LOW-14] OwnershipModel direct state transitions: owner mutation under borrow (BOR006) & scope exit cleanup',
      fn: () => {
        const engine = new PowerScriptSecurityEngine();
        engine.createOwner('x#1', 'x', 's0', { line: 1, column: 1 }, 0, OwnerKind.UNIQUE);
        const borrowed = engine.borrowShared('x#1', 'b#1', 's1', { line: 2, column: 1 }, 1);
        assert(borrowed, 'Shared borrow should succeed in inner scope s1');
        const mutatedWhileBorrowed = engine.borrowChecker.checkOwnerMutation('x#1', { line: 3, column: 1 });
        assert(!mutatedWhileBorrowed, 'Mutation while borrowed must fail (BOR006)');
        assert(engine.diagnostics.getErrors().some((d) => d.code === 'BOR006'), 'Expected BOR006');

        // Clear errors and end inner scope borrows -> mutation allowed again!
        engine.diagnostics.clear();
        engine.ownership.exitScope('s1');
        assert(
          engine.borrowChecker.checkOwnerMutation('x#1', { line: 4, column: 1 }),
          'After inner scope ends borrows, owner mutation should succeed'
        );
      },
    },
    {
      name: '[LOW-15] OwnershipModel Shared Owner cloning & refCount lifecycle without use-after-move on shared',
      fn: () => {
        const diag = new DiagnosticBag();
        const model = new OwnershipModel(diag);
        model.createOwner('sp#1', 'cfg', 's0', { line: 1, column: 1 }, 0, OwnerKind.SHARED);
        assert(model.cloneSharedOwner('sp#1', 'sp#2', 'cfg2', 's0', 0), 'Shared owner clone succeeds');
        assert(model.getOwner('sp#1')?.state === OwnerState.ACTIVE, 'Original shared owner stays ACTIVE');
        assert(model.getOwner('sp#2')?.state === OwnerState.ACTIVE, 'Cloned shared owner is ACTIVE');
        model.dropOwner('sp#1');
        model.dropOwner('sp#2');
        assert(model.getOwner('sp#2')?.state === OwnerState.DROPPED, 'Dropped shared owner becomes DROPPED');
        assert(!diag.hasErrors(), `Unexpected errors: ${diag.getErrors().map((e) => e.message).join('; ')}`);
      },
    },
    {
      name: '[LOW-16] Bitwise & binary low-level arithmetic equivalence via stdlib/bits (shl, bitOr, bitXor, ushr, bitAnd)',
      fn: async () => {
        const src = `
import { shl, bitOr, bitXor, ushr, bitAnd, fromBinaryString } from "stdlib/bits"

let mask = bitOr(shl(1, 5), shl(1, 2))
let toggled = bitXor(mask, fromBinaryString("100100"))
let shifted = ushr(255, 3)
let masked = bitAnd(255, 15)
print(mask, toggled, shifted, masked)
`;
        await assertDual(src, ['36 0 31 15'], 'low-level bitwise via stdlib/bits');
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Low-Level & Pointers', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Low-Level & Pointers',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
