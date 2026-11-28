import {
  RealTimeDatabase,
  MemoryStorage,
  createRealtimeDatabase,
  getGlobalRealtimeDb,
  evaluateFilter,
  type RealTimeDbEvent,
} from '../src/compiler/stdlib/realtimeDb.ts';
import { runEasyJS, runEasyJSAsync, runEasyJSInterpreted } from '../src/compiler/index.ts';

export interface TestCaseResult {
  suite: string;
  name: string;
  passed: boolean;
  error?: string;
}

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(msg);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export async function runRealtimeDatabaseTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [
    {
      name: '[RTDB-01] Persistent Storage Adapter: Saves, retrieves, and keys correctly',
      fn: () => {
        const storage = new MemoryStorage();
        storage.setItem('powerscript_db_v1:test', 'hello');
        assertEqual(storage.getItem('powerscript_db_v1:test'), 'hello', 'getItem');
        assert(storage.keys().includes('powerscript_db_v1:test'), 'keys includes key');
        storage.removeItem('powerscript_db_v1:test');
        assertEqual(storage.getItem('powerscript_db_v1:test'), null, 'removeItem');
      },
    },
    {
      name: '[RTDB-02] Basic CRUD & auto-generated ID/timestamps',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        const user = db.save('users', { name: 'Alice', age: 30 });
        assertEqual(user.name, 'Alice', 'user.name');
        assertEqual(user.age, 30, 'user.age');
        assertEqual(user.id, 1, 'auto ID 1');
        assert(typeof user.created_at === 'string', 'created_at generated');
        assert(typeof user.updated_at === 'string', 'updated_at generated');

        const all = db.all('users');
        assertEqual(all.length, 1, 'all length');
        const found = db.findById('users', 1);
        assert(found !== null, 'findById exists');
        assertEqual(found?.name, 'Alice', 'findById name');

        const updated = db.update('users', 1, { age: 31 });
        assertEqual(updated?.age, 31, 'updated age');
        assertEqual(updated?.name, 'Alice', 'unchanged name');

        const deleted = db.delete('users', 1);
        assertEqual(deleted, true, 'delete returns true');
        assertEqual(db.count('users'), 0, 'count after delete');
      },
    },
    {
      name: '[RTDB-03] Bulk operations: saveMany, insertMany & count',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        const items = [
          { sku: 'A1', price: 10 },
          { sku: 'A2', price: 20 },
          { sku: 'A3', price: 30 },
        ];
        const saved = db.saveMany('products', items);
        assertEqual(saved.length, 3, 'saved count');
        assertEqual(saved[0].id, 1, 'first id');
        assertEqual(saved[2].id, 3, 'third id');
        assertEqual(db.count('products'), 3, 'db count');
      },
    },
    {
      name: '[RTDB-04] Query operators: $gt, $gte, $lt, $lte, $ne, $in, $nin',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.saveMany('inventory', [
          { item: 'apple', qty: 5, category: 'fruit' },
          { item: 'banana', qty: 15, category: 'fruit' },
          { item: 'carrot', qty: 25, category: 'vegetable' },
          { item: 'date', qty: 35, category: 'fruit' },
        ]);

        const gt15 = db.find('inventory', { qty: { $gt: 15 } });
        assertEqual(gt15.length, 2, 'qty > 15'); // carrot (25), date (35)

        const lte15 = db.find('inventory', { qty: { $lte: 15 } });
        assertEqual(lte15.length, 2, 'qty <= 15'); // apple (5), banana (15)

        const neFruit = db.find('inventory', { category: { $ne: 'fruit' } });
        assertEqual(neFruit.length, 1, 'category != fruit');
        assertEqual(neFruit[0].item, 'carrot', 'ne item');

        const inItems = db.find('inventory', { item: { $in: ['apple', 'date'] } });
        assertEqual(inItems.length, 2, 'in list');

        const ninItems = db.find('inventory', { item: { $nin: ['apple', 'banana', 'date'] } });
        assertEqual(ninItems.length, 1, 'nin list');
        assertEqual(ninItems[0].item, 'carrot', 'nin item');
      },
    },
    {
      name: '[RTDB-05] Text & regex operators: $contains, $startsWith, $endsWith, $regex',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.saveMany('articles', [
          { title: 'Learn PowerScript Compiler', tag: 'dev' },
          { title: 'Intro to High Performance Algorithms', tag: 'cs' },
          { title: 'Building Real-Time Databases', tag: 'db' },
        ]);

        const containsScript = db.find('articles', { title: { $contains: 'powerscript' } });
        assertEqual(containsScript.length, 1, 'contains powerscript');

        const startsWithLearn = db.find('articles', { title: { $startsWith: 'Learn' } });
        assertEqual(startsWithLearn.length, 1, 'startsWith Learn');

        const endsWithDatabases = db.find('articles', { title: { $endsWith: 'Databases' } });
        assertEqual(endsWithDatabases.length, 1, 'endsWith Databases');

        const regexMatch = db.find('articles', { title: { $regex: '^[A-Z][a-z]+ to' } });
        assertEqual(regexMatch.length, 1, 'regex match');
        assertEqual(regexMatch[0].tag, 'cs', 'matched cs article');
      },
    },
    {
      name: '[RTDB-06] Logical operators: $or, $and, $not',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.saveMany('tasks', [
          { title: 'T1', priority: 'high', done: false },
          { title: 'T2', priority: 'low', done: true },
          { title: 'T3', priority: 'high', done: true },
          { title: 'T4', priority: 'medium', done: false },
        ]);

        const orResult = db.find('tasks', {
          $or: [{ priority: 'high' }, { done: false }],
        });
        // T1 (high, false), T3 (high, true), T4 (medium, false) -> 3
        assertEqual(orResult.length, 3, '$or result count');

        const andResult = db.find('tasks', {
          $and: [{ priority: 'high' }, { done: true }],
        });
        assertEqual(andResult.length, 1, '$and result count');
        assertEqual(andResult[0].title, 'T3', '$and matched title');

        const notResult = db.find('tasks', {
          $not: { done: true },
        });
        assertEqual(notResult.length, 2, '$not result count');
      },
    },
    {
      name: '[RTDB-07] Query options: sorting, offset, limit, and select projection',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.saveMany('scores', [
          { name: 'Carol', score: 85, rank: 'B' },
          { name: 'Alice', score: 95, rank: 'A' },
          { name: 'Bob', score: 90, rank: 'A' },
          { name: 'Dave', score: 70, rank: 'C' },
        ]);

        // Sort score desc, limit 2
        const top2 = db.query('scores', {
          sort: 'score desc',
          limit: 2,
        });
        assertEqual(top2.length, 2, 'limit 2');
        assertEqual(top2[0].name, 'Alice', 'highest score Alice');
        assertEqual(top2[1].name, 'Bob', 'second highest Bob');

        // Offset 1, limit 2
        const paged = db.query('scores', {
          sort: 'score desc',
          offset: 1,
          limit: 2,
        });
        assertEqual(paged.length, 2, 'offset 1 limit 2');
        assertEqual(paged[0].name, 'Bob', 'first in page');
        assertEqual(paged[1].name, 'Carol', 'second in page');

        // Select projection
        const projected = db.query('scores', {
          limit: 1,
          select: ['name', 'score'],
        });
        assertEqual(Object.keys(projected[0]).sort().join(','), 'name,score', 'select fields only');
      },
    },
    {
      name: '[RTDB-08] Aggregations: sum, avg, min, max, distinct, groupBy',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.saveMany('sales', [
          { rep: 'Ada', amount: 100, region: 'East' },
          { rep: 'Ada', amount: 200, region: 'East' },
          { rep: 'Bob', amount: 150, region: 'West' },
          { rep: 'Bob', amount: 250, region: 'West' },
          { rep: 'Cal', amount: 300, region: 'East' },
        ]);

        assertEqual(db.sum('sales', 'amount'), 1000, 'sum amount');
        assertEqual(db.avg('sales', 'amount'), 200, 'avg amount');
        assertEqual(db.min('sales', 'amount'), 100, 'min amount');
        assertEqual(db.max('sales', 'amount'), 300, 'max amount');

        const regions = db.distinct('sales', 'region');
        assertEqual(regions.length, 2, 'distinct regions count');
        assert(regions.includes('East') && regions.includes('West'), 'distinct values');

        const grouped = db.groupBy('sales', 'region');
        assertEqual(grouped['East']?.length, 3, 'East sales count');
        assertEqual(grouped['West']?.length, 2, 'West sales count');
      },
    },
    {
      name: '[RTDB-09] Mutations: updateWhere, upsert, deleteWhere, seed, clear',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.saveMany('orders', [
          { status: 'pending', total: 50 },
          { status: 'pending', total: 75 },
          { status: 'shipped', total: 100 },
        ]);

        const updatedCount = db.updateWhere('orders', { status: 'pending' }, { status: 'processing' });
        assertEqual(updatedCount, 2, 'updateWhere affected count');
        assertEqual(db.count('orders', { status: 'processing' }), 2, 'new status count');

        // Upsert existing
        const up1 = db.upsert('orders', { status: 'shipped' }, { total: 120 });
        assertEqual(up1.upserted, false, 'upsert existing returned false');
        assertEqual(up1.record.total, 120, 'updated existing record');

        // Upsert non-existing
        const up2 = db.upsert('orders', { status: 'cancelled' }, { total: 0 });
        assertEqual(up2.upserted, true, 'upsert non-existing returned true');
        assertEqual(db.count('orders'), 4, 'total orders count');

        // Delete where
        const deletedCount = db.deleteWhere('orders', { status: 'processing' });
        assertEqual(deletedCount, 2, 'deletedWhere count');
        assertEqual(db.count('orders'), 2, 'count after deleteWhere');

        // Clear
        db.clear('orders');
        assertEqual(db.count('orders'), 0, 'count after clear');

        // Seed
        const seeded = db.seed('orders', [{ status: 'seeded', total: 10 }]);
        assertEqual(seeded, 1, 'seed count when empty');
        const reseed = db.seed('orders', [{ status: 'ignored' }]);
        assertEqual(reseed, 0, 'seed returns 0 if table already has rows');
      },
    },
    {
      name: '[RTDB-10] Atomic Transactions: Commits on success, rolls back on error',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.save('accounts', { id: 'A', balance: 500 });
        db.save('accounts', { id: 'B', balance: 200 });

        // Successful transaction
        db.transaction((tx) => {
          tx.update('accounts', 'A', { balance: 400 });
          tx.update('accounts', 'B', { balance: 300 });
        });
        assertEqual(db.findById('accounts', 'A')?.balance, 400, 'A balance committed');
        assertEqual(db.findById('accounts', 'B')?.balance, 300, 'B balance committed');

        // Failing transaction rolls back
        let failed = false;
        try {
          db.transaction((tx) => {
            tx.update('accounts', 'A', { balance: 100 });
            tx.update('accounts', 'B', { balance: 600 });
            throw new Error('Simulated network/constraint failure');
          });
        } catch {
          failed = true;
        }
        assertEqual(failed, true, 'transaction threw error');
        assertEqual(db.findById('accounts', 'A')?.balance, 400, 'A balance rolled back');
        assertEqual(db.findById('accounts', 'B')?.balance, 300, 'B balance rolled back');
      },
    },
    {
      name: '[RTDB-11] Real-time Subscriptions & Live Queries',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        const events: RealTimeDbEvent[] = [];
        const unsub = db.subscribe('messages', (evt) => {
          events.push(evt);
        });

        db.save('messages', { text: 'Hello' });
        db.update('messages', 1, { text: 'Hello World' });
        db.delete('messages', 1);

        assertEqual(events.length, 3, 'received 3 events');
        assertEqual(events[0].type, 'insert', 'insert event');
        assertEqual(events[1].type, 'update', 'update event');
        assertEqual(events[2].type, 'delete', 'delete event');

        unsub();
        db.save('messages', { text: 'After unsub' });
        assertEqual(events.length, 3, 'no events after unsub');

        // Live query test
        let latestRows: unknown[] = [];
        const unsubLive = db.liveQuery('notes', { pinned: true }, (rows) => {
          latestRows = rows;
        });

        assertEqual(latestRows.length, 0, 'initial live query empty');
        db.save('notes', { title: 'N1', pinned: true });
        assertEqual(latestRows.length, 1, 'live query updated on save');
        db.save('notes', { title: 'N2', pinned: false });
        assertEqual(latestRows.length, 1, 'live query unpinned ignored');
        unsubLive();
      },
    },
    {
      name: '[RTDB-12] Metadata, Schema, Stats & Export/Import',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.save('customers', { name: 'Acme Corp', tier: 'enterprise' });
        db.save('invoices', { number: 'INV-001', amount: 5000 });

        const tables = db.tables();
        assert(tables.includes('customers'), 'has customers table');
        assert(tables.includes('invoices'), 'has invoices table');

        const schema = db.schema('customers');
        assertEqual(schema.rowCount, 1, 'schema row count');
        assert(schema.fields.includes('name'), 'schema includes name field');
        assert(schema.fields.includes('tier'), 'schema includes tier field');

        const stats = db.stats();
        assertEqual(stats.totalTables, 2, 'stats total tables');
        assertEqual(stats.totalRows, 2, 'stats total rows');

        const exported = db.export('customers');
        assert(Array.isArray(exported['customers']), 'exported table array');

        db.dropTable('customers');
        assertEqual(db.tables().includes('customers'), false, 'customers dropped');

        // Import back
        db.import('customers', exported['customers']);
        assertEqual(db.count('customers'), 1, 'imported count');
      },
    },
    {
      name: '[RTDB-13] PowerScript Dual Parity: Full DB API in compiled JS & AST Interpreter',
      fn: async () => {
        const src = `
# Real-Time DB Program
db.clear("items")
db.saveMany("items", [
    { name: "Pen", price: 2, cat: "office" },
    { name: "Notebook", price: 5, cat: "office" },
    { name: "Mug", price: 12, cat: "kitchen" }
])

totalItems = db.count("items")
officeSum = db.sum("items", "price", { cat: "office" })
cheapItems = db.find("items", { price: { $lt: 10 } })
kitchen = db.findOne("items", { cat: "kitchen" })

db.updateWhere("items", { name: "Pen" }, { price: 3 })
newPen = db.findOne("items", { name: "Pen" })

print(totalItems, officeSum, length(cheapItems), kitchen.name, newPen.price)
`;
        const syncRes = runEasyJS(src, { ephemeral: true });
        assert(!syncRes.execution?.error, `Sync JS execution error: ${syncRes.execution?.error}`);
        assertEqual(syncRes.execution?.logs[0], '3 7 2 Mug 3', 'Compiled JS execution output');

        const asyncRes = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRes.execution?.error, `Async JS execution error: ${asyncRes.execution?.error}`);
        assertEqual(asyncRes.execution?.logs[0], '3 7 2 Mug 3', 'Async JS execution output');

        const interpRes = await runEasyJSInterpreted(src);
        assert(!interpRes.execution?.error, `Interpreter execution error: ${interpRes.execution?.error}`);
        assertEqual(interpRes.execution?.logs[0], '3 7 2 Mug 3', 'Interpreter execution output');
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Real-Time Database', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Real-Time Database',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
