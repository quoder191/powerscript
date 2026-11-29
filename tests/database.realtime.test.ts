import {
  RealTimeDatabase,
  MemoryStorage,
  createRealtimeDatabase,
  getGlobalRealtimeDb,
  evaluateFilter,
  DatabaseQuotaError,
  DatabaseCorruptionError,
  DatabaseStorageError,
  DatabaseValidationError,
  DatabaseSecurityError,
  DatabaseTransactionError,
  type DatabaseStorage,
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

        const top2 = db.query('scores', {
          sort: 'score desc',
          limit: 2,
        });
        assertEqual(top2.length, 2, 'limit 2');
        assertEqual(top2[0].name, 'Alice', 'highest score Alice');
        assertEqual(top2[1].name, 'Bob', 'second highest Bob');

        const paged = db.query('scores', {
          sort: 'score desc',
          offset: 1,
          limit: 2,
        });
        assertEqual(paged.length, 2, 'offset 1 limit 2');
        assertEqual(paged[0].name, 'Bob', 'first in page');
        assertEqual(paged[1].name, 'Carol', 'second in page');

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

        const up1 = db.upsert('orders', { status: 'shipped' }, { total: 120 });
        assertEqual(up1.upserted, false, 'upsert existing returned false');
        assertEqual(up1.record.total, 120, 'updated existing record');

        const up2 = db.upsert('orders', { status: 'cancelled' }, { total: 0 });
        assertEqual(up2.upserted, true, 'upsert non-existing returned true');
        assertEqual(db.count('orders'), 4, 'total orders count');

        const deletedCount = db.deleteWhere('orders', { status: 'processing' });
        assertEqual(deletedCount, 2, 'deletedWhere count');
        assertEqual(db.count('orders'), 2, 'count after deleteWhere');

        db.clear('orders');
        assertEqual(db.count('orders'), 0, 'count after clear');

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

        db.transaction((tx) => {
          tx.update('accounts', 'A', { balance: 400 });
          tx.update('accounts', 'B', { balance: 300 });
        });
        assertEqual(db.findById('accounts', 'A')?.balance, 400, 'A balance committed');
        assertEqual(db.findById('accounts', 'B')?.balance, 300, 'B balance committed');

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
    {
      name: '[RTDB-14] Error Propagation: Quota exceeded, unavailable storage, circular/non-serializable payloads, & security keys',
      fn: () => {
        // 1. MemoryStorage byte quota exceeded propagates DatabaseQuotaError without corrupting existing data
        const quotaStorage = new MemoryStorage({ maxBytes: 700 });
        const dbQuota = new RealTimeDatabase({ storage: quotaStorage, namespace: 'quota_test:' });
        dbQuota.save('notes', { title: 'small' });

        let caughtQuota: unknown = null;
        try {
          dbQuota.save('notes', { title: 'x'.repeat(2000) });
        } catch (err) {
          caughtQuota = err;
        }
        assert(caughtQuota instanceof DatabaseQuotaError, 'Throws DatabaseQuotaError on MemoryStorage cap');
        assertEqual(dbQuota.count('notes'), 1, 'Previous valid row intact after quota failure');

        // 2. Storage unavailable error propagates DatabaseStorageError
        const brokenStorage: DatabaseStorage = {
          getItem() { throw new Error('Disk offline'); },
          setItem() { throw new Error('Disk offline'); },
          removeItem() { throw new Error('Disk offline'); },
          keys() { throw new Error('Disk offline'); },
        };
        const dbBroken = new RealTimeDatabase({ storage: brokenStorage, namespace: 'broken:' });
        let caughtStorageErr = false;
        try {
          dbBroken.save('items', { name: 'a' });
        } catch (err) {
          caughtStorageErr = err instanceof DatabaseStorageError;
        }
        assert(caughtStorageErr, 'Throws DatabaseStorageError instead of swallowing');

        // 3. Circular reference, function, symbol, BigInt rejected cleanly
        const dbValid = createRealtimeDatabase({ ephemeral: true });
        const circular: Record<string, unknown> = { name: 'loop' };
        circular.self = circular;
        let caughtCircular = false;
        try {
          dbValid.save('items', circular);
        } catch (err) {
          caughtCircular = err instanceof DatabaseValidationError;
        }
        assert(caughtCircular, 'Rejects circular object with DatabaseValidationError');

        let caughtFn = false;
        try {
          dbValid.save('items', { handler: () => 42 });
        } catch (err) {
          caughtFn = err instanceof DatabaseValidationError;
        }
        assert(caughtFn, 'Rejects non-serializable function value');

        // 4. Path traversal & prototype pollution table names rejected
        let caughtSec = false;
        try {
          dbValid.save('../evil', { a: 1 });
        } catch (err) {
          caughtSec = err instanceof DatabaseSecurityError || err instanceof DatabaseValidationError;
        }
        assert(caughtSec, 'Rejects traversal table name');
      },
    },
    {
      name: '[RTDB-15] Corrupted Data Detection: Malformed table, manifest, index, or metadata throws without overwriting',
      fn: () => {
        const storage = new MemoryStorage();
        const ns = 'corrupt_ns:';
        const db = new RealTimeDatabase({ storage, namespace: ns });
        db.save('users', { name: 'Alice', role: 'admin' });

        // Corrupt the table JSON directly in storage and instantiate a fresh DB (simulating reload)
        const tableKey = `${ns}table:users`;
        const corruptRaw = '{not valid json!![';
        storage.setItem(tableKey, corruptRaw);

        const reloaded = new RealTimeDatabase({ storage, namespace: ns });
        let readCorrupt = false;
        try {
          reloaded.all('users');
        } catch (err) {
          readCorrupt = err instanceof DatabaseCorruptionError;
        }
        assert(readCorrupt, 'all() throws DatabaseCorruptionError on invalid JSON');

        // Attempting to save into corrupted table must ALSO refuse rather than silently overwriting!
        let writeCorrupt = false;
        try {
          reloaded.save('users', { name: 'OverwriteAttempt' });
        } catch (err) {
          writeCorrupt = err instanceof DatabaseCorruptionError;
        }
        assert(writeCorrupt, 'save() throws DatabaseCorruptionError instead of overwriting corrupted data');
        assertEqual(storage.getItem(tableKey), corruptRaw, 'Corrupted storage payload preserved untouched');

        // Corrupt __tables__ manifest on another instance
        const storage2 = new MemoryStorage();
        storage2.setItem(`${ns}__tables__`, '{"not":"an array"}');
        const dbManifestCorrupt = new RealTimeDatabase({ storage: storage2, namespace: ns });
        let manifestErr = false;
        try {
          dbManifestCorrupt.tables();
        } catch (err) {
          manifestErr = err instanceof DatabaseCorruptionError;
        }
        assert(manifestErr, 'tables() throws DatabaseCorruptionError on invalid manifest structure');
      },
    },
    {
      name: '[RTDB-16] Partial Storage Write Rollback: Failed multi-key non-tx persistence leaves storage consistent',
      fn: () => {
        const backing = new Map<string, string>();
        let failOnMetaWrite = false;
        const flakyStorage: DatabaseStorage = {
          getItem: (k) => backing.get(k) ?? null,
          setItem: (k, v) => {
            if (failOnMetaWrite && k.includes(':meta:')) {
              throw new DatabaseQuotaError('Simulated quota failure during metadata write');
            }
            backing.set(k, v);
          },
          removeItem: (k) => { backing.delete(k); },
          keys: () => Array.from(backing.keys()),
        };

        const db = new RealTimeDatabase({ storage: flakyStorage, namespace: 'flaky:' });
        db.save('items', { name: 'Initial' });

        failOnMetaWrite = true;
        let failed = false;
        try {
          db.save('items', { name: 'ShouldRollBack' });
        } catch (err) {
          failed = err instanceof DatabaseQuotaError;
        }
        assert(failed, 'Quota failure during metadata write propagated');
        failOnMetaWrite = false;

        // Re-read both from live DB and fresh DB instance: second record must NOT have persisted
        assertEqual(db.count('items'), 1, 'In-memory cache remained at 1 record');
        const reloaded = new RealTimeDatabase({ storage: flakyStorage, namespace: 'flaky:' });
        assertEqual(reloaded.count('items'), 1, 'Storage table rolled back to 1 record');
        assertEqual(reloaded.all('items')[0].name, 'Initial', 'Original record preserved');
      },
    },
    {
      name: '[RTDB-17] Complete Transaction Rollback: Records, new tables, metadata, stats & secondary indexes',
      fn: () => {
        const storage = new MemoryStorage();
        const db = new RealTimeDatabase({ storage, namespace: 'full_rb:' });
        db.save('accounts', { id: 'A', balance: 100, tier: 'gold' });
        db.createIndex('accounts', 'tier');
        const beforeStats = db.stats();
        const beforeSchema = db.schema('accounts');

        let failed = false;
        try {
          db.transaction((tx) => {
            tx.update('accounts', 'A', { balance: 999, tier: 'platinum' });
            tx.createIndex('accounts', 'balance');
            tx.save('audit_log', { action: 'transfer', delta: 899 }); // Brand-new table inside tx
            assertEqual(tx.tables().includes('audit_log'), true, 'New table visible inside active tx');
            assertEqual(tx.find('accounts', { tier: 'platinum' }).length, 1, 'Updated index visible inside tx');
            throw new Error('Abort entire transaction');
          });
        } catch {
          failed = true;
        }

        assert(failed, 'Transaction aborted');
        assertEqual(db.findById('accounts', 'A')?.balance, 100, 'Record balance restored');
        assertEqual(db.find('accounts', { tier: 'gold' }).length, 1, 'Gold secondary index restored');
        assertEqual(db.find('accounts', { tier: 'platinum' }).length, 0, 'Platinum secondary index removed');
        assertEqual(db.indexes('accounts').join(','), 'tier', 'Extra index created inside tx rolled back');
        assertEqual(db.tables().includes('audit_log'), false, 'Newly created table removed from tables()');
        assertEqual(storage.keys().some((k) => k.includes('audit_log')), false, 'Newly created table keys absent in storage');
        assertEqual(db.stats().totalTables, beforeStats.totalTables, 'Stats totalTables restored');
        assertEqual(db.stats().totalRows, beforeStats.totalRows, 'Stats totalRows restored');
        assertEqual(db.schema('accounts').updatedAt, beforeSchema.updatedAt, 'Metadata updatedAt restored');
      },
    },
    {
      name: '[RTDB-18] Deferred Commit Notifications: Zero events before commit or on rollback; exact events after commit',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        const events: RealTimeDbEvent[] = [];
        const liveSnapshots: number[] = [];

        db.subscribe('ledger', (e) => events.push(e));
        db.liveQuery('ledger', undefined, (rows) => liveSnapshots.push(rows.length));
        assertEqual(liveSnapshots.length, 1, 'Initial liveQuery snapshot fired');

        // 1. Failed tx emits zero events
        try {
          db.transaction((tx) => {
            tx.save('ledger', { entry: 'uncommitted-1' });
            assertEqual(events.length, 0, 'Zero events while uncommitted inside tx');
            throw new Error('Rollback before commit');
          });
        } catch {
          // expected
        }
        assertEqual(events.length, 0, 'Zero events emitted after rollback');
        assertEqual(liveSnapshots.length, 1, 'LiveQuery snapshot count unchanged after rollback');

        // 2. Successful tx emits events ONLY after commit returns
        db.transaction((tx) => {
          tx.save('ledger', { entry: 'committed-1' });
          tx.save('ledger', { entry: 'committed-2' });
          assertEqual(events.length, 0, 'Zero events during active transaction before commit');
        });
        assertEqual(events.length, 2, 'Both events delivered after successful commit');
        assertEqual(events[0].record?.entry, 'committed-1', 'Event 1 order preserved');
        assertEqual(events[1].record?.entry, 'committed-2', 'Event 2 order preserved');
        assertEqual(liveSnapshots[liveSnapshots.length - 1], 2, 'LiveQuery reflects 2 committed rows');
      },
    },
    {
      name: '[RTDB-19] Storage Commit Failure Rollback: Mid-commit storage failure restores pre-commit state cleanly',
      fn: () => {
        const backing = new Map<string, string>();
        let writeCounter = 0;
        let failAtWriteNumber = -1;
        const storage: DatabaseStorage = {
          getItem: (k) => backing.get(k) ?? null,
          setItem: (k, v) => {
            writeCounter += 1;
            if (failAtWriteNumber > 0 && writeCounter === failAtWriteNumber) {
              throw new DatabaseStorageError('Disk I/O error mid-commit', 'STORAGE_WRITE_FAILED');
            }
            backing.set(k, v);
          },
          removeItem: (k) => { backing.delete(k); },
          keys: () => Array.from(backing.keys()),
        };

        const db = new RealTimeDatabase({ storage, namespace: 'midfail:' });
        db.save('wallets', { id: 'W1', amount: 100 });
        const events: RealTimeDbEvent[] = [];
        db.subscribe('*', (e) => events.push(e));

        writeCounter = 0;
        failAtWriteNumber = 2; // Fail after first key in commit succeeds!
        let threw = false;
        try {
          db.transaction((tx) => {
            tx.update('wallets', 'W1', { amount: 500 });
            tx.save('receipts', { ref: 'R1', amount: 400 });
          });
        } catch (err) {
          threw = err instanceof DatabaseStorageError;
        }
        assert(threw, 'Commit I/O error propagated');
        failAtWriteNumber = -1;

        assertEqual(events.length, 0, 'No notifications emitted on failed commit');
        assertEqual(db.findById('wallets', 'W1')?.amount, 100, 'W1 rolled back cleanly');
        assertEqual(db.tables().includes('receipts'), false, 'Receipts table rolled back cleanly');

        const reloaded = new RealTimeDatabase({ storage, namespace: 'midfail:' });
        assertEqual(reloaded.findById('wallets', 'W1')?.amount, 100, 'Storage W1 intact after reload');
        assertEqual(reloaded.tables().includes('receipts'), false, 'Storage receipts absent after reload');
      },
    },
    {
      name: '[RTDB-20] Concurrent Async Transaction Isolation: Async mutex serializes overlapping transactions safely',
      fn: async () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.save('counter', { id: 'c1', value: 0 });

        const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const executionOrder: string[] = [];

        const p1 = db.transaction(async (tx) => {
          executionOrder.push('tx1:start');
          const cur = Number(tx.findById('counter', 'c1')?.value ?? 0);
          await delay(25);
          tx.update('counter', 'c1', { value: cur + 10 });
          executionOrder.push('tx1:end');
          return cur + 10;
        });

        const p2 = db.transaction(async (tx) => {
          executionOrder.push('tx2:start');
          const cur = Number(tx.findById('counter', 'c1')?.value ?? 0);
          await delay(5);
          tx.update('counter', 'c1', { value: cur + 5 });
          executionOrder.push('tx2:end');
          return cur + 5;
        });

        // Third concurrent tx fails: must NOT rollback tx1 or tx2!
        const p3 = db.transaction(async (tx) => {
          executionOrder.push('tx3:start');
          tx.update('counter', 'c1', { value: -999 });
          await delay(5);
          throw new Error('tx3 failed intentionally');
        }).catch(() => 'rolled_back');

        const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
        assertEqual(r1, 10, 'tx1 computed 0 + 10');
        assertEqual(r2, 15, 'tx2 observed committed tx1 value and computed 10 + 5');
        assertEqual(r3, 'rolled_back', 'tx3 caught rejection');
        assertEqual(db.findById('counter', 'c1')?.value, 15, 'Final value preserved after serialized commits & tx3 rollback');
        assertEqual(
          executionOrder.slice(0, 4).join(','),
          'tx1:start,tx1:end,tx2:start,tx2:end',
          'Transactions strictly serialized without interleaving'
        );
      },
    },
    {
      name: '[RTDB-21] Nested Transactions & Savepoints: Inner rollback preserves outer state; outer rollback undoes inner commit',
      fn: () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        const events: RealTimeDbEvent[] = [];
        db.subscribe('docs', (e) => events.push(e));
        db.save('docs', { id: 'd0', title: 'initial' });
        events.length = 0;

        // Case A: Inner fails, outer catches and succeeds -> only outer writes commit & notify
        db.transaction((outerTx) => {
          outerTx.save('docs', { id: 'd1', title: 'outer-before' });
          try {
            outerTx.transaction((innerTx) => {
              innerTx.save('docs', { id: 'd2', title: 'inner-should-undo' });
              innerTx.update('docs', 'd0', { title: 'inner-mutated' });
              throw new Error('inner savepoint fail');
            });
          } catch {
            // recover in outer tx
          }
          assertEqual(outerTx.findById('docs', 'd2'), null, 'Inner save undone immediately on savepoint rollback');
          assertEqual(outerTx.findById('docs', 'd0')?.title, 'initial', 'Outer mutation reverted cleanly');
          outerTx.save('docs', { id: 'd3', title: 'outer-after' });
          assertEqual(events.length, 0, 'Still zero notifications until outermost commit');
        });
        assertEqual(db.count('docs'), 3, 'd0, d1, d3 committed');
        assertEqual(db.findById('docs', 'd2'), null, 'd2 absent after commit');
        assertEqual(events.length, 2, 'Two outer events emitted on commit');

        // Case B: Inner commits, outer fails -> inner commit ALSO rolled back!
        events.length = 0;
        try {
          db.transaction((outerTx) => {
            outerTx.transaction((innerTx) => {
              innerTx.save('docs', { id: 'd4', title: 'inner-committed-then-outer-abort' });
            });
            assertEqual(outerTx.findById('docs', 'd4')?.title, 'inner-committed-then-outer-abort', 'Inner visible in outer');
            throw new Error('outer aborts everything');
          });
        } catch {
          // expected
        }
        assertEqual(db.findById('docs', 'd4'), null, 'Inner savepoint undone when outer aborted');
        assertEqual(events.length, 0, 'Zero events emitted when outer aborted');
      },
    },
    {
      name: '[RTDB-22] Async Safety: Async rejection rolls back & stale post-settlement tx handle throws DatabaseTransactionError',
      fn: async () => {
        const db = createRealtimeDatabase({ ephemeral: true });
        db.save('jobs', { id: 'j1', status: 'queued' });

        let capturedStaleHandle: { save: (t: string, r: Record<string, unknown>) => unknown } | null = null;
        let asyncFailed = false;
        try {
          await db.transaction(async (tx) => {
            capturedStaleHandle = tx;
            tx.update('jobs', 'j1', { status: 'running' });
            await Promise.resolve();
            throw new Error('async failure');
          });
        } catch {
          asyncFailed = true;
        }
        assert(asyncFailed, 'Async tx rejection propagated');
        assertEqual(db.findById('jobs', 'j1')?.status, 'queued', 'Async rollback restored status');

        const staleRef1 = capturedStaleHandle as { save: (t: string, r: Record<string, unknown>) => unknown } | null;
        assert(staleRef1 !== null, 'Captured transaction handle before async rejection');
        let staleErr = false;
        try {
          staleRef1!.save('jobs', { id: 'j2', status: 'rogue' });
        } catch (err) {
          staleErr = err instanceof DatabaseTransactionError;
        }
        assert(staleErr, 'Using tx handle after async rollback throws DatabaseTransactionError');

        // Also test using stale handle after successful commit
        let committedHandle: { save: (t: string, r: Record<string, unknown>) => unknown } | null = null;
        await db.transaction(async (tx) => {
          committedHandle = tx;
          await Promise.resolve();
          tx.update('jobs', 'j1', { status: 'done' });
        });
        const staleRef2 = committedHandle as { save: (t: string, r: Record<string, unknown>) => unknown } | null;
        assert(staleRef2 !== null, 'Captured committed transaction handle');
        let staleAfterCommit = false;
        try {
          staleRef2!.save('jobs', { id: 'j3', status: 'dangling' });
        } catch (err) {
          staleAfterCommit = err instanceof DatabaseTransactionError;
        }
        assert(staleAfterCommit, 'Using tx handle after async commit throws DatabaseTransactionError');
        assertEqual(db.count('jobs'), 1, 'Dangling write did not mutate table');
      },
    },
    {
      name: '[RTDB-23] Primary & Secondary Indexes: createIndex, dropIndex, accelerated lookup & restart reload',
      fn: () => {
        const storage = new MemoryStorage();
        const db1 = new RealTimeDatabase({ storage, namespace: 'idx_ns:' });
        db1.saveMany('users', [
          { id: 'u1', email: 'a@example.com', role: 'admin' },
          { id: 'u2', email: 'b@example.com', role: 'user' },
          { id: 'u3', email: 'c@example.com', role: 'admin' },
        ]);
        const idxList = db1.createIndex('users', 'role');
        assertEqual(idxList.includes('role'), true, 'createIndex registered role');

        // Reload in new instance over same storage
        const db2 = new RealTimeDatabase({ storage, namespace: 'idx_ns:' });
        assertEqual(db2.indexes('users').includes('role'), true, 'Secondary index persisted across restart');
        assertEqual(db2.find('users', { role: 'admin' }).length, 2, 'Indexed query matches both admins');
        assertEqual(db2.findById('users', 'u2')?.email, 'b@example.com', 'Primary index lookup matches u2');

        assertEqual(db2.dropIndex('users', 'role'), true, 'dropIndex returns true');
        assertEqual(db2.indexes('users').length, 0, 'Indexes empty after dropIndex');
      },
    },
    {
      name: '[RTDB-24] PowerScript Dual Parity: Transactions, nested tx rollback & deferred events in compiled JS & Interpreter',
      fn: async () => {
        const src = `
db.clear("bank")
db.save("bank", { id: "A", bal: 100 })
db.save("bank", { id: "B", bal: 50 })

evCount = 0
db.subscribe("bank", (ev) => {
    evCount = evCount + 1
})

try:
    db.transaction((tx) => {
        tx.update("bank", "A", { bal: 25 })
        tx.save("audit", { note: "bad" })
        throw "abort_tx"
    })
catch err:
    caught = true

afterRollbackBal = db.findById("bank", "A").bal
auditExists = db.tables().indexOf("audit") != -1
evAfterRollback = evCount

db.transaction((tx) => {
    tx.update("bank", "A", { bal: 70 })
    tx.update("bank", "B", { bal: 80 })
})

print(afterRollbackBal, auditExists, evAfterRollback, db.findById("bank", "A").bal, db.findById("bank", "B").bal, evCount)
`;
        const syncRes = runEasyJS(src, { ephemeral: true });
        assert(!syncRes.execution?.error, `Sync JS error: ${syncRes.execution?.error}`);
        assertEqual(syncRes.execution?.logs[0], '100 false 0 70 80 2', 'Compiled Sync JS tx & rollback');

        const asyncRes = await runEasyJSAsync(src, { ephemeral: true });
        assert(!asyncRes.execution?.error, `Async JS error: ${asyncRes.execution?.error}`);
        assertEqual(asyncRes.execution?.logs[0], '100 false 0 70 80 2', 'Compiled Async JS tx & rollback');

        const interpRes = await runEasyJSInterpreted(src);
        assert(!interpRes.execution?.error, `Interpreter error: ${interpRes.execution?.error}`);
        assertEqual(interpRes.execution?.logs[0], '100 false 0 70 80 2', 'Interpreter tx & rollback');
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
