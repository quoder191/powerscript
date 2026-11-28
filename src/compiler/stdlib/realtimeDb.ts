/**
 * PowerScript Real-Time Persistent Database Engine
 *
 * Implements real-time reactive subscriptions, live queries, query operators,
 * transactions, aggregations, schema metadata, and true persistence in
 * browser localStorage or filesystem-backed storage.
 */

export interface RealTimeDbEvent {
  type: 'insert' | 'update' | 'delete' | 'clear' | 'upsert' | 'batch';
  table: string;
  record?: Record<string, unknown>;
  records?: Record<string, unknown>[];
  oldRecord?: Record<string, unknown>;
  id?: unknown;
  timestamp: number;
}

export type DbSubscription = (event: RealTimeDbEvent) => void;
export type LiveQueryCallback = (rows: Record<string, unknown>[]) => void;

export interface DatabaseStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

export interface QueryOptions {
  filter?: unknown;
  sort?: string | Record<string, 'asc' | 'desc' | 1 | -1> | { field: string; order?: 'asc' | 'desc' };
  limit?: number;
  offset?: number;
  select?: string[];
}

export interface TableSchemaInfo {
  table: string;
  rowCount: number;
  fields: string[];
  updatedAt: string | null;
  sizeBytes: number;
}

export interface DatabaseStats {
  totalTables: number;
  totalRows: number;
  totalBytes: number;
  tables: Array<{ name: string; count: number; sizeBytes: number; updatedAt: string | null }>;
}

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STORAGE_PREFIX = 'powerscript_db_v1:';
const META_TABLES_KEY = `${STORAGE_PREFIX}__tables__`;
const BROADCAST_CHANNEL_NAME = 'powerscript_db_realtime_v1';
const MAX_TABLES = 128;
const MAX_ROWS_PER_TABLE = 10_000;

export class MemoryStorage implements DatabaseStorage {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  keys(): string[] {
    return Array.from(this.store.keys());
  }
}

export class LocalStorageAdapter implements DatabaseStorage {
  getItem(key: string): string | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(key);
      }
    } catch {
      // Fallback if blocked
    }
    return null;
  }

  setItem(key: string, value: string): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Fallback
    }
  }

  removeItem(key: string): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Fallback
    }
  }

  keys(): string[] {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return Object.keys(window.localStorage);
      }
    } catch {
      // Fallback
    }
    return [];
  }
}

function resolveDefaultStorage(): DatabaseStorage {
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem('__test_probe__', '1');
      window.localStorage.removeItem('__test_probe__');
      return new LocalStorageAdapter();
    } catch {
      // Storage restricted, fallback to in-memory
    }
  }
  return new MemoryStorage();
}

export function sanitizeTableKey(rawName: unknown): string {
  const s = String(rawName ?? '').trim();
  if (!s || BLOCKED_KEYS.has(s) || s.length > 96 || !/^[a-zA-Z0-9_\-.:]+$/.test(s)) {
    throw new Error(`SecurityError: Invalid or dangerous database table name '${s}'`);
  }
  return s;
}

export function cloneCleanRecord(rec: unknown): Record<string, unknown> {
  if (typeof rec !== 'object' || rec === null) {
    return { value: rec };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (BLOCKED_KEYS.has(k)) continue;
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export function evaluateFilter(row: Record<string, unknown>, filter: unknown): boolean {
  if (filter === undefined || filter === null) return true;
  if (typeof filter === 'function') {
    try {
      return Boolean(filter(row));
    } catch {
      return false;
    }
  }
  if (typeof filter !== 'object' || filter === null) {
    return row.id === filter;
  }

  const queryObj = filter as Record<string, unknown>;

  // Logical operators
  if (Array.isArray(queryObj.$or)) {
    return queryObj.$or.some((subQuery) => evaluateFilter(row, subQuery));
  }
  if (Array.isArray(queryObj.$and)) {
    return queryObj.$and.every((subQuery) => evaluateFilter(row, subQuery));
  }
  if (queryObj.$not !== undefined) {
    return !evaluateFilter(row, queryObj.$not);
  }

  for (const [key, expected] of Object.entries(queryObj)) {
    if (BLOCKED_KEYS.has(key)) continue;
    if (key.startsWith('$')) continue;

    const actual = row[key];

    if (expected !== null && typeof expected === 'object' && !Array.isArray(expected)) {
      const ops = expected as Record<string, unknown>;
      for (const [op, opVal] of Object.entries(ops)) {
        switch (op) {
          case '$eq':
            if (actual !== opVal) return false;
            break;
          case '$ne':
            if (actual === opVal) return false;
            break;
          case '$gt':
            if (!(Number(actual) > Number(opVal))) return false;
            break;
          case '$gte':
            if (!(Number(actual) >= Number(opVal))) return false;
            break;
          case '$lt':
            if (!(Number(actual) < Number(opVal))) return false;
            break;
          case '$lte':
            if (!(Number(actual) <= Number(opVal))) return false;
            break;
          case '$in':
            if (!Array.isArray(opVal) || !opVal.includes(actual)) return false;
            break;
          case '$nin':
            if (Array.isArray(opVal) && opVal.includes(actual)) return false;
            break;
          case '$contains': {
            const actStr = String(actual ?? '').toLowerCase();
            const expStr = String(opVal ?? '').toLowerCase();
            if (!actStr.includes(expStr)) return false;
            break;
          }
          case '$startsWith':
            if (!String(actual ?? '').startsWith(String(opVal ?? ''))) return false;
            break;
          case '$endsWith':
            if (!String(actual ?? '').endsWith(String(opVal ?? ''))) return false;
            break;
          case '$regex': {
            try {
              const reg = new RegExp(String(opVal), 'i');
              if (!reg.test(String(actual ?? ''))) return false;
            } catch {
              return false;
            }
            break;
          }
          case '$exists': {
            const hasProp = actual !== undefined && actual !== null;
            if (Boolean(opVal) !== hasProp) return false;
            break;
          }
          default:
            if (actual !== opVal) return false;
        }
      }
    } else {
      if (actual !== expected) return false;
    }
  }

  return true;
}

export class RealTimeDatabase {
  private readonly storage: DatabaseStorage;
  private readonly namespace: string;
  private readonly cache = new Map<string, Array<Record<string, unknown>>>();
  private readonly listeners = new Map<string, Set<DbSubscription>>();
  private broadcastChannel: BroadcastChannel | null = null;
  private isDestroyed = false;

  constructor(options?: { storage?: DatabaseStorage; namespace?: string }) {
    this.storage = options?.storage ?? resolveDefaultStorage();
    this.namespace = options?.namespace ? `${options.namespace}:` : STORAGE_PREFIX;
    this.initBroadcast();
  }

  private initBroadcast(): void {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.broadcastChannel.onmessage = (event) => {
          if (this.isDestroyed || !event.data || typeof event.data !== 'object') return;
          const msg = event.data as { namespace?: string; event?: RealTimeDbEvent };
          if (msg.namespace === this.namespace && msg.event) {
            this.handleRemoteEvent(msg.event);
          }
        };
      } catch {
        this.broadcastChannel = null;
      }
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (e: StorageEvent) => {
        if (!e.key || !e.key.startsWith(this.namespace)) return;
        const subKey = e.key.slice(this.namespace.length);
        if (subKey.startsWith('table:')) {
          const table = subKey.slice('table:'.length);
          this.cache.delete(table);
          this.notifyListeners({
            type: 'batch',
            table,
            timestamp: Date.now(),
          }, false);
        }
      });
    }
  }

  private tableStorageKey(table: string): string {
    return `${this.namespace}table:${table}`;
  }

  private metaStorageKey(table: string): string {
    return `${this.namespace}meta:${table}`;
  }

  private getKnownTables(): Set<string> {
    try {
      const raw = this.storage.getItem(`${this.namespace}__tables__`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.map(String));
        }
      }
    } catch {
      // Fallback
    }
    return new Set<string>();
  }

  private setKnownTables(tables: Set<string>): void {
    try {
      this.storage.setItem(`${this.namespace}__tables__`, JSON.stringify(Array.from(tables)));
    } catch {
      // Quota or storage restriction
    }
  }

  private registerTable(table: string): void {
    const set = this.getKnownTables();
    if (!set.has(table)) {
      if (set.size >= MAX_TABLES) {
        throw new Error(`SecurityError: Maximum database table limit (${MAX_TABLES}) reached.`);
      }
      set.add(table);
      this.setKnownTables(set);
    }
  }

  private unregisterTable(table: string): void {
    const set = this.getKnownTables();
    if (set.delete(table)) {
      this.setKnownTables(set);
    }
  }

  private loadTableRows(table: string): Array<Record<string, unknown>> {
    const cleanTable = sanitizeTableKey(table);
    if (this.cache.has(cleanTable)) {
      return this.cache.get(cleanTable)!;
    }
    try {
      const raw = this.storage.getItem(this.tableStorageKey(cleanTable));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.cache.set(cleanTable, parsed);
          return parsed;
        }
      }
    } catch {
      // Fallback to empty
    }
    const empty: Array<Record<string, unknown>> = [];
    this.cache.set(cleanTable, empty);
    return empty;
  }

  private persistTableRows(table: string, rows: Array<Record<string, unknown>>): void {
    const cleanTable = sanitizeTableKey(table);
    this.cache.set(cleanTable, rows);
    this.registerTable(cleanTable);
    const serialized = JSON.stringify(rows);
    this.storage.setItem(this.tableStorageKey(cleanTable), serialized);
    try {
      this.storage.setItem(
        this.metaStorageKey(cleanTable),
        JSON.stringify({
          updatedAt: new Date().toISOString(),
          rowCount: rows.length,
          sizeBytes: serialized.length,
        })
      );
    } catch {
      // Ignore meta quota error
    }
  }

  private notifyListeners(event: RealTimeDbEvent, broadcast = true): void {
    const specific = this.listeners.get(event.table);
    if (specific) {
      for (const listener of Array.from(specific)) {
        try {
          listener(event);
        } catch (err) {
          console.error(`[RealTimeDatabase] Listener error on '${event.table}':`, err);
        }
      }
    }
    const wildcard = this.listeners.get('*');
    if (wildcard) {
      for (const listener of Array.from(wildcard)) {
        try {
          listener(event);
        } catch (err) {
          console.error(`[RealTimeDatabase] Wildcard listener error:`, err);
        }
      }
    }
    if (broadcast && this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({ namespace: this.namespace, event });
      } catch {
        // Closed or unavailable
      }
    }
  }

  private handleRemoteEvent(event: RealTimeDbEvent): void {
    this.cache.delete(event.table);
    this.notifyListeners(event, false);
  }

  // --- Real-time Subscriptions ---

  subscribe(table: string, listener: DbSubscription): () => void {
    const target = table === '*' ? '*' : sanitizeTableKey(table);
    if (!this.listeners.has(target)) {
      this.listeners.set(target, new Set());
    }
    this.listeners.get(target)!.add(listener);

    return () => {
      const set = this.listeners.get(target);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          this.listeners.delete(target);
        }
      }
    };
  }

  on(table: string, listener: DbSubscription): () => void {
    return this.subscribe(table, listener);
  }

  unsubscribe(table: string, listener: DbSubscription): void {
    const target = table === '*' ? '*' : sanitizeTableKey(table);
    const set = this.listeners.get(target);
    if (set) {
      set.delete(listener);
      if (set.size === 0) {
        this.listeners.delete(target);
      }
    }
  }

  off(table: string, listener: DbSubscription): void {
    this.unsubscribe(table, listener);
  }

  liveQuery(
    table: string,
    queryOrFn: unknown,
    callback: LiveQueryCallback
  ): () => void {
    const cleanTable = sanitizeTableKey(table);
    // Initial emit
    try {
      callback(this.find(cleanTable, queryOrFn));
    } catch {
      callback([]);
    }

    const unsub = this.subscribe(cleanTable, () => {
      try {
        callback(this.find(cleanTable, queryOrFn));
      } catch {
        callback([]);
      }
    });

    return unsub;
  }

  // --- CRUD Operations ---

  save(table: string, record: unknown): Record<string, unknown> {
    const cleanTable = sanitizeTableKey(table);
    const rows = [...this.loadTableRows(cleanTable)];
    if (rows.length >= MAX_ROWS_PER_TABLE) {
      throw new Error(`SecurityError: Row limit (${MAX_ROWS_PER_TABLE}) exceeded for table '${cleanTable}'`);
    }

    const copy = cloneCleanRecord(record);
    const nowIso = new Date().toISOString();

    if (copy.id === undefined) {
      let maxId = 0;
      for (const r of rows) {
        if (typeof r.id === 'number' && r.id > maxId) maxId = r.id;
      }
      copy.id = maxId + 1;
    }
    if (copy.created_at === undefined) {
      copy.created_at = nowIso;
    }
    copy.updated_at = nowIso;

    rows.push(copy);
    this.persistTableRows(cleanTable, rows);

    this.notifyListeners({
      type: 'insert',
      table: cleanTable,
      record: copy,
      id: copy.id,
      timestamp: Date.now(),
    });

    return { ...copy };
  }

  insert(table: string, record: unknown): Record<string, unknown> {
    return this.save(table, record);
  }

  saveMany(table: string, records: unknown[]): Array<Record<string, unknown>> {
    const cleanTable = sanitizeTableKey(table);
    if (!Array.isArray(records)) return [];
    const rows = [...this.loadTableRows(cleanTable)];
    if (rows.length + records.length > MAX_ROWS_PER_TABLE) {
      throw new Error(`SecurityError: Row limit (${MAX_ROWS_PER_TABLE}) exceeded for table '${cleanTable}'`);
    }

    const saved: Array<Record<string, unknown>> = [];
    const nowIso = new Date().toISOString();
    let maxId = 0;
    for (const r of rows) {
      if (typeof r.id === 'number' && r.id > maxId) maxId = r.id;
    }

    for (const item of records) {
      const copy = cloneCleanRecord(item);
      if (copy.id === undefined) {
        copy.id = ++maxId;
      }
      if (copy.created_at === undefined) {
        copy.created_at = nowIso;
      }
      copy.updated_at = nowIso;
      rows.push(copy);
      saved.push(copy);
    }

    this.persistTableRows(cleanTable, rows);
    this.notifyListeners({
      type: 'batch',
      table: cleanTable,
      records: saved,
      timestamp: Date.now(),
    });

    return saved.map((r) => ({ ...r }));
  }

  insertMany(table: string, records: unknown[]): Array<Record<string, unknown>> {
    return this.saveMany(table, records);
  }

  all(table: string): Array<Record<string, unknown>> {
    const cleanTable = sanitizeTableKey(table);
    return this.loadTableRows(cleanTable).map((r) => ({ ...r }));
  }

  find(table: string, queryOrFn: unknown = undefined): Array<Record<string, unknown>> {
    const rows = this.loadTableRows(table);
    if (queryOrFn === undefined || queryOrFn === null) {
      return rows.map((r) => ({ ...r }));
    }
    return rows.filter((r) => evaluateFilter(r, queryOrFn)).map((r) => ({ ...r }));
  }

  findOne(table: string, queryOrFn: unknown): Record<string, unknown> | null {
    const rows = this.find(table, queryOrFn);
    return rows[0] ?? null;
  }

  findById(table: string, id: unknown): Record<string, unknown> | null {
    const rows = this.loadTableRows(table);
    const found = rows.find((r) => r.id === id);
    return found ? { ...found } : null;
  }

  where(table: string, field: string, op: string, val: unknown): Array<Record<string, unknown>> {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return [];
    let opKey = '$eq';
    switch (op) {
      case '==':
      case '=':
        opKey = '$eq';
        break;
      case '!=':
      case '<>':
        opKey = '$ne';
        break;
      case '>':
        opKey = '$gt';
        break;
      case '>=':
        opKey = '$gte';
        break;
      case '<':
        opKey = '$lt';
        break;
      case '<=':
        opKey = '$lte';
        break;
      case 'in':
        opKey = '$in';
        break;
      case 'contains':
      case 'like':
        opKey = '$contains';
        break;
      default:
        opKey = '$eq';
    }
    return this.find(table, { [cleanField]: { [opKey]: val } });
  }

  query(table: string, options: QueryOptions = {}): Array<Record<string, unknown>> {
    let results = this.find(table, options.filter);

    // Sorting
    if (options.sort) {
      const sortConf: Array<{ field: string; desc: boolean }> = [];
      if (typeof options.sort === 'string') {
        const parts = options.sort.split(',').map((s) => s.trim());
        for (const p of parts) {
          if (p.startsWith('-')) {
            sortConf.push({ field: p.slice(1), desc: true });
          } else if (p.endsWith(' desc') || p.endsWith(' DESC')) {
            sortConf.push({ field: p.slice(0, -5).trim(), desc: true });
          } else {
            sortConf.push({ field: p.replace(/\s+(asc|ASC)$/, ''), desc: false });
          }
        }
      } else if (typeof options.sort === 'object') {
        if ('field' in options.sort && typeof (options.sort as { field: string }).field === 'string') {
          const s = options.sort as { field: string; order?: 'asc' | 'desc' };
          sortConf.push({ field: s.field, desc: s.order === 'desc' });
        } else {
          for (const [k, dir] of Object.entries(options.sort as Record<string, unknown>)) {
            sortConf.push({ field: k, desc: dir === 'desc' || dir === -1 });
          }
        }
      }

      if (sortConf.length > 0) {
        results.sort((a, b) => {
          for (const { field, desc } of sortConf) {
            const va = a[field];
            const vb = b[field];
            if (va === vb) continue;
            if (va === undefined || va === null) return desc ? 1 : -1;
            if (vb === undefined || vb === null) return desc ? -1 : 1;
            if (typeof va === 'number' && typeof vb === 'number') {
              return desc ? vb - va : va - vb;
            }
            const cmp = String(va).localeCompare(String(vb));
            if (cmp !== 0) return desc ? -cmp : cmp;
          }
          return 0;
        });
      }
    }

    // Offset & Limit
    const offset = typeof options.offset === 'number' && options.offset > 0 ? options.offset : 0;
    if (offset > 0) {
      results = results.slice(offset);
    }
    if (typeof options.limit === 'number' && options.limit >= 0) {
      results = results.slice(0, options.limit);
    }

    // Select projection
    if (Array.isArray(options.select) && options.select.length > 0) {
      const allowed = new Set(options.select.filter((k) => !BLOCKED_KEYS.has(k)));
      results = results.map((row) => {
        const projected: Record<string, unknown> = {};
        for (const k of allowed) {
          if (k in row) projected[k] = row[k];
        }
        return projected;
      });
    }

    return results;
  }

  update(table: string, id: unknown, patch: unknown): Record<string, unknown> | null {
    const cleanTable = sanitizeTableKey(table);
    const rows = [...this.loadTableRows(cleanTable)];
    const idx = rows.findIndex((r) => r.id === id);
    if (idx === -1) return null;

    const oldRecord = { ...rows[idx] };
    const cleanPatch = cloneCleanRecord(patch);
    delete cleanPatch.id;
    delete cleanPatch.created_at;
    cleanPatch.updated_at = new Date().toISOString();

    const updated = { ...oldRecord, ...cleanPatch };
    rows[idx] = updated;
    this.persistTableRows(cleanTable, rows);

    this.notifyListeners({
      type: 'update',
      table: cleanTable,
      record: updated,
      oldRecord,
      id,
      timestamp: Date.now(),
    });

    return { ...updated };
  }

  updateWhere(table: string, filter: unknown, patch: unknown): number {
    const cleanTable = sanitizeTableKey(table);
    const rows = [...this.loadTableRows(cleanTable)];
    const cleanPatch = cloneCleanRecord(patch);
    delete cleanPatch.id;
    delete cleanPatch.created_at;
    const nowIso = new Date().toISOString();
    cleanPatch.updated_at = nowIso;

    let updatedCount = 0;
    const updatedRecords: Array<Record<string, unknown>> = [];

    for (let i = 0; i < rows.length; i++) {
      if (evaluateFilter(rows[i], filter)) {
        rows[i] = { ...rows[i], ...cleanPatch };
        updatedRecords.push(rows[i]);
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) {
      this.persistTableRows(cleanTable, rows);
      this.notifyListeners({
        type: 'batch',
        table: cleanTable,
        records: updatedRecords,
        timestamp: Date.now(),
      });
    }

    return updatedCount;
  }

  upsert(
    table: string,
    query: unknown,
    record: unknown
  ): { record: Record<string, unknown>; upserted: boolean } {
    const existing = this.findOne(table, query);
    if (existing) {
      const updated = this.update(table, existing.id, record);
      return { record: updated ?? existing, upserted: false };
    }
    const combined = {
      ...(typeof query === 'object' && query !== null ? query : {}),
      ...(typeof record === 'object' && record !== null ? record : {}),
    };
    const saved = this.save(table, combined);
    return { record: saved, upserted: true };
  }

  delete(table: string, id: unknown): boolean {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable);
    const target = rows.find((r) => r.id === id);
    if (!target) return false;

    const remaining = rows.filter((r) => r.id !== id);
    this.persistTableRows(cleanTable, remaining);

    this.notifyListeners({
      type: 'delete',
      table: cleanTable,
      record: target,
      id,
      timestamp: Date.now(),
    });

    return true;
  }

  remove(table: string, id: unknown): boolean {
    return this.delete(table, id);
  }

  deleteWhere(table: string, filter: unknown): number {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable);
    const remaining: Array<Record<string, unknown>> = [];
    const deleted: Array<Record<string, unknown>> = [];

    for (const r of rows) {
      if (evaluateFilter(r, filter)) {
        deleted.push(r);
      } else {
        remaining.push(r);
      }
    }

    if (deleted.length > 0) {
      this.persistTableRows(cleanTable, remaining);
      this.notifyListeners({
        type: 'batch',
        table: cleanTable,
        records: deleted,
        timestamp: Date.now(),
      });
    }

    return deleted.length;
  }

  clear(table: string): boolean {
    const cleanTable = sanitizeTableKey(table);
    this.persistTableRows(cleanTable, []);
    this.notifyListeners({
      type: 'clear',
      table: cleanTable,
      timestamp: Date.now(),
    });
    return true;
  }

  truncate(table: string): boolean {
    return this.clear(table);
  }

  count(table: string, filter?: unknown): number {
    return this.find(table, filter).length;
  }

  exists(table: string, filter?: unknown): boolean {
    return this.find(table, filter).length > 0;
  }

  // --- Aggregations ---

  sum(table: string, field: string, filter?: unknown): number {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return 0;
    const rows = this.find(table, filter);
    return rows.reduce((acc, r) => acc + (Number(r[cleanField]) || 0), 0);
  }

  avg(table: string, field: string, filter?: unknown): number {
    const rows = this.find(table, filter);
    if (rows.length === 0) return 0;
    return this.sum(table, field, filter) / rows.length;
  }

  min(table: string, field: string, filter?: unknown): number | null {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return null;
    const rows = this.find(table, filter);
    if (rows.length === 0) return null;
    let minVal = Infinity;
    for (const r of rows) {
      const v = Number(r[cleanField]);
      if (!Number.isNaN(v) && v < minVal) minVal = v;
    }
    return minVal === Infinity ? null : minVal;
  }

  max(table: string, field: string, filter?: unknown): number | null {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return null;
    const rows = this.find(table, filter);
    if (rows.length === 0) return null;
    let maxVal = -Infinity;
    for (const r of rows) {
      const v = Number(r[cleanField]);
      if (!Number.isNaN(v) && v > maxVal) maxVal = v;
    }
    return maxVal === -Infinity ? null : maxVal;
  }

  distinct(table: string, field: string): unknown[] {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return [];
    const rows = this.loadTableRows(table);
    const set = new Set();
    const out: unknown[] = [];
    for (const r of rows) {
      const v = r[cleanField];
      if (v !== undefined && !set.has(v)) {
        set.add(v);
        out.push(v);
      }
    }
    return out;
  }

  groupBy(table: string, field: string): Record<string, Array<Record<string, unknown>>> {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return {};
    const rows = this.loadTableRows(table);
    const groups: Record<string, Array<Record<string, unknown>>> = {};
    for (const r of rows) {
      const key = String(r[cleanField] ?? 'null');
      if (!groups[key]) groups[key] = [];
      groups[key].push({ ...r });
    }
    return groups;
  }

  seed(table: string, records: unknown[]): number {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable);
    if (rows.length > 0) return 0;
    this.saveMany(cleanTable, records);
    return records.length;
  }

  // --- Transactions ---

  transaction<T>(action: (tx: RealTimeDatabase) => T): T {
    // Take snapshot of in-memory cache
    const snapshotKeys = Array.from(this.cache.keys());
    const snapshot: Record<string, string> = {};
    for (const k of snapshotKeys) {
      snapshot[k] = JSON.stringify(this.cache.get(k));
    }

    try {
      return action(this);
    } catch (err) {
      // Rollback
      for (const [k, serialized] of Object.entries(snapshot)) {
        try {
          const parsed = JSON.parse(serialized);
          this.persistTableRows(k, parsed);
        } catch {
          // ignore
        }
      }
      throw err;
    }
  }

  // --- Metadata & Diagnostics ---

  tables(): string[] {
    return Array.from(this.getKnownTables()).sort();
  }

  listTables(): string[] {
    return this.tables();
  }

  dropTable(table: string): boolean {
    const cleanTable = sanitizeTableKey(table);
    this.storage.removeItem(this.tableStorageKey(cleanTable));
    this.storage.removeItem(this.metaStorageKey(cleanTable));
    this.cache.delete(cleanTable);
    this.unregisterTable(cleanTable);
    this.notifyListeners({
      type: 'clear',
      table: cleanTable,
      timestamp: Date.now(),
    });
    return true;
  }

  schema(table: string): TableSchemaInfo {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable);
    const fieldsSet = new Set<string>();
    for (const r of rows) {
      for (const k of Object.keys(r)) {
        if (!BLOCKED_KEYS.has(k)) fieldsSet.add(k);
      }
    }

    let updatedAt: string | null = null;
    let sizeBytes = 0;
    try {
      const metaRaw = this.storage.getItem(this.metaStorageKey(cleanTable));
      if (metaRaw) {
        const m = JSON.parse(metaRaw);
        updatedAt = m.updatedAt ?? null;
        sizeBytes = Number(m.sizeBytes ?? 0);
      }
    } catch {
      // ignore
    }

    return {
      table: cleanTable,
      rowCount: rows.length,
      fields: Array.from(fieldsSet),
      updatedAt,
      sizeBytes,
    };
  }

  describe(table: string): TableSchemaInfo {
    return this.schema(table);
  }

  stats(): DatabaseStats {
    const tableNames = this.tables();
    let totalRows = 0;
    let totalBytes = 0;
    const tableStats = tableNames.map((name) => {
      const s = this.schema(name);
      totalRows += s.rowCount;
      totalBytes += s.sizeBytes;
      return {
        name,
        count: s.rowCount,
        sizeBytes: s.sizeBytes,
        updatedAt: s.updatedAt,
      };
    });

    return {
      totalTables: tableNames.length,
      totalRows,
      totalBytes,
      tables: tableStats,
    };
  }

  export(table?: string): Record<string, unknown> {
    if (table) {
      const cleanTable = sanitizeTableKey(table);
      return { [cleanTable]: this.all(cleanTable) };
    }
    const out: Record<string, unknown> = {};
    for (const t of this.tables()) {
      out[t] = this.all(t);
    }
    return out;
  }

  import(table: string, data: unknown, options?: { mode?: 'replace' | 'append' }): number {
    const cleanTable = sanitizeTableKey(table);
    const mode = options?.mode ?? 'replace';
    if (!Array.isArray(data)) {
      throw new Error(`Invalid import data for table '${cleanTable}': expected an array of objects.`);
    }
    if (mode === 'replace') {
      this.clear(cleanTable);
    }
    this.saveMany(cleanTable, data);
    return data.length;
  }

  destroy(): void {
    this.isDestroyed = true;
    this.listeners.clear();
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.close();
      } catch {
        // ignore
      }
      this.broadcastChannel = null;
    }
  }
}

// Global persistent instance for current runtime context
let globalDbInstance: RealTimeDatabase | null = null;

export function getGlobalRealtimeDb(): RealTimeDatabase {
  if (!globalDbInstance) {
    globalDbInstance = new RealTimeDatabase();
  }
  return globalDbInstance;
}

export function createRealtimeDatabase(options?: {
  storage?: DatabaseStorage;
  namespace?: string;
  ephemeral?: boolean;
}): RealTimeDatabase {
  if (options?.ephemeral) {
    return new RealTimeDatabase({
      storage: new MemoryStorage(),
      namespace: `ephemeral_${Math.random().toString(36).slice(2, 8)}:`,
    });
  }
  return new RealTimeDatabase(options);
}
