/**
 * PowerScript Real-Time Persistent Database Engine
 *
 * Implements real-time reactive subscriptions, live queries, query operators,
 * secondary & primary indexes, ACID-style transactions with savepoints & async mutex
 * isolation, strict storage error propagation, and true persistence adapters.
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
  indexes?: string[];
}

export interface DatabaseStats {
  totalTables: number;
  totalRows: number;
  totalBytes: number;
  tables: Array<{ name: string; count: number; sizeBytes: number; updatedAt: string | null }>;
}

// ---------------------------------------------------------------------------
// Typed Database Errors (explicit propagation, never silently swallowed)
// ---------------------------------------------------------------------------

export class DatabaseError extends Error {
  readonly code: string;
  readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(`${code}: ${message}`);
    this.name = 'DatabaseError';
    this.code = code;
    this.cause = cause;
  }
}

export class DatabaseStorageError extends DatabaseError {
  constructor(message: string, code = 'STORAGE_ERROR', cause?: unknown) {
    super(code, message, cause);
    this.name = 'DatabaseStorageError';
  }
}

export class DatabaseQuotaError extends DatabaseStorageError {
  constructor(message: string, cause?: unknown) {
    super(message, 'QUOTA_EXCEEDED', cause);
    this.name = 'DatabaseQuotaError';
  }
}

export class DatabaseCorruptionError extends DatabaseError {
  readonly key?: string;
  readonly backupPath?: string;

  constructor(message: string, options?: { key?: string; backupPath?: string; cause?: unknown }) {
    super('CORRUPTED_DATA', message, options?.cause);
    this.name = 'DatabaseCorruptionError';
    this.key = options?.key;
    this.backupPath = options?.backupPath;
  }
}

export class DatabaseValidationError extends DatabaseError {
  constructor(message: string, code = 'VALIDATION_ERROR', cause?: unknown) {
    super(code, message, cause);
    this.name = 'DatabaseValidationError';
  }
}

export class DatabaseSecurityError extends DatabaseError {
  constructor(message: string, code = 'SecurityError', cause?: unknown) {
    super(code, message, cause);
    this.name = 'DatabaseSecurityError';
  }
}

export class DatabaseTransactionError extends DatabaseError {
  constructor(message: string, code = 'TRANSACTION_ERROR', cause?: unknown) {
    super(code, message, cause);
    this.name = 'DatabaseTransactionError';
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  if (err instanceof DatabaseQuotaError) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (e.code === 22 || e.code === 1014 || e.code === 'ENOSPC' || e.code === 'EDQUOT' || e.code === 'QUOTA_EXCEEDED') {
    return true;
  }
  if (typeof e.message === 'string' && /quota|space left on device|disk full/i.test(e.message)) {
    return true;
  }
  return false;
}

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STORAGE_PREFIX = 'powerscript_db_v1:';
const BROADCAST_CHANNEL_NAME = 'powerscript_db_realtime_v1';
const MAX_TABLES = 128;
const MAX_ROWS_PER_TABLE = 10_000;

export class MemoryStorage implements DatabaseStorage {
  private readonly store = new Map<string, string>();
  private readonly maxBytes: number | null;

  constructor(options?: { maxBytes?: number }) {
    this.maxBytes =
      typeof options?.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes > 0
        ? options.maxBytes
        : null;
  }

  getItem(key: string): string | null {
    if (typeof key !== 'string' || !key || key.includes('\0')) {
      throw new DatabaseValidationError('Storage key must be a non-empty string without null bytes.');
    }
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (typeof key !== 'string' || !key || key.includes('\0')) {
      throw new DatabaseValidationError('Storage key must be a non-empty string without null bytes.');
    }
    const strVal = String(value);
    if (this.maxBytes !== null) {
      let total = strVal.length;
      for (const [k, v] of this.store.entries()) {
        if (k !== key) total += v.length;
      }
      if (total > this.maxBytes) {
        throw new DatabaseQuotaError(
          `MemoryStorage quota exceeded (${total} > ${this.maxBytes} bytes) while writing key '${key}'.`
        );
      }
    }
    this.store.set(key, strVal);
  }

  removeItem(key: string): void {
    if (typeof key !== 'string' || !key || key.includes('\0')) {
      throw new DatabaseValidationError('Storage key must be a non-empty string without null bytes.');
    }
    this.store.delete(key);
  }

  keys(): string[] {
    return Array.from(this.store.keys());
  }
}

export class LocalStorageAdapter implements DatabaseStorage {
  private getBackend(): Storage {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
      if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
        const ls = (globalThis as { localStorage?: Storage }).localStorage;
        if (ls) return ls;
      }
    } catch (err) {
      throw new DatabaseStorageError(
        'Browser localStorage is blocked or inaccessible due to storage permissions.',
        'STORAGE_UNAVAILABLE',
        err
      );
    }
    throw new DatabaseStorageError(
      'Browser localStorage is unavailable in the current runtime environment.',
      'STORAGE_UNAVAILABLE'
    );
  }

  getItem(key: string): string | null {
    if (typeof key !== 'string' || !key || key.includes('\0')) {
      throw new DatabaseValidationError('Storage key must be a non-empty string without null bytes.');
    }
    const storage = this.getBackend();
    try {
      return storage.getItem(key);
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to read key '${key}' from localStorage: ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_READ_FAILED',
        err
      );
    }
  }

  setItem(key: string, value: string): void {
    if (typeof key !== 'string' || !key || key.includes('\0')) {
      throw new DatabaseValidationError('Storage key must be a non-empty string without null bytes.');
    }
    const storage = this.getBackend();
    try {
      storage.setItem(key, String(value));
    } catch (err) {
      if (isQuotaExceededError(err)) {
        throw new DatabaseQuotaError(
          `Browser localStorage quota exceeded while writing key '${key}'.`,
          err
        );
      }
      throw new DatabaseStorageError(
        `Failed to write key '${key}' to localStorage: ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_WRITE_FAILED',
        err
      );
    }
  }

  removeItem(key: string): void {
    if (typeof key !== 'string' || !key || key.includes('\0')) {
      throw new DatabaseValidationError('Storage key must be a non-empty string without null bytes.');
    }
    const storage = this.getBackend();
    try {
      storage.removeItem(key);
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to remove key '${key}' from localStorage: ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_DELETE_FAILED',
        err
      );
    }
  }

  keys(): string[] {
    const storage = this.getBackend();
    try {
      if (typeof storage.length === 'number' && typeof storage.key === 'function') {
        const result: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (k !== null) result.push(k);
        }
        return result;
      }
      return Object.keys(storage);
    } catch (err) {
      throw new DatabaseStorageError(
        `Failed to enumerate localStorage keys: ${err instanceof Error ? err.message : String(err)}`,
        'STORAGE_READ_FAILED',
        err
      );
    }
  }
}

function resolveDefaultStorage(): DatabaseStorage {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined' && window.localStorage !== null) {
      return new LocalStorageAdapter();
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const ls = (globalThis as { localStorage?: Storage }).localStorage;
      if (ls) {
        return new LocalStorageAdapter();
      }
    }
  } catch {
    return new LocalStorageAdapter();
  }
  return new MemoryStorage();
}

export function sanitizeTableKey(rawName: unknown): string {
  const s = String(rawName ?? '').trim();
  if (
    !s ||
    BLOCKED_KEYS.has(s) ||
    s.length > 96 ||
    s.includes('..') ||
    s.includes('/') ||
    s.includes('\\') ||
    s.includes('\0') ||
    s.startsWith('.') ||
    s.endsWith('.') ||
    !/^[a-zA-Z0-9_\-.:]+$/.test(s)
  ) {
    throw new DatabaseSecurityError(`Invalid or dangerous database table name '${s}'`);
  }
  return s;
}

function assertSerializableValue(val: unknown, seen = new WeakSet<object>(), path = 'root'): void {
  if (val === null || val === undefined) return;
  const t = typeof val;
  if (t === 'string' || t === 'number' || t === 'boolean') return;
  if (t === 'function' || t === 'symbol' || t === 'bigint') {
    throw new DatabaseValidationError(
      `Cannot serialize non-JSON ${t} value at '${path}'.`,
      'SERIALIZATION_ERROR'
    );
  }
  if (t === 'object') {
    const obj = val as object;
    if (seen.has(obj)) {
      throw new DatabaseValidationError(
        `Circular reference detected at '${path}' during database serialization.`,
        'SERIALIZATION_ERROR'
      );
    }
    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) {
          assertSerializableValue(obj[i], seen, `${path}[${i}]`);
        }
      } else if (obj instanceof Date) {
        if (Number.isNaN(obj.getTime())) {
          throw new DatabaseValidationError(
            `Invalid Date value at '${path}' cannot be serialized safely.`,
            'SERIALIZATION_ERROR'
          );
        }
      } else {
        for (const [k, v] of Object.entries(obj)) {
          if (BLOCKED_KEYS.has(k)) {
            throw new DatabaseSecurityError(`Blocked prototype key '${k}' inside record at '${path}'.`);
          }
          assertSerializableValue(v, seen, `${path}.${k}`);
        }
      }
    } finally {
      seen.delete(obj);
    }
  }
}

export function serializeJsonSafe(value: unknown, label: string): string {
  assertSerializableValue(value, new WeakSet<object>(), label);
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') {
      throw new DatabaseValidationError(
        `Failed to serialize '${label}' to valid JSON string.`,
        'SERIALIZATION_ERROR'
      );
    }
    return json;
  } catch (err) {
    if (err instanceof DatabaseError) throw err;
    throw new DatabaseValidationError(
      `Serialization failure for '${label}': ${err instanceof Error ? err.message : String(err)}`,
      'SERIALIZATION_ERROR',
      err
    );
  }
}

function deepCloneJsonSafe<T>(value: T): T {
  const serialized = serializeJsonSafe(value, 'clone');
  return JSON.parse(serialized) as T;
}

export function cloneCleanRecord(rec: unknown): Record<string, unknown> {
  if (typeof rec === 'function' || typeof rec === 'symbol' || typeof rec === 'bigint') {
    throw new DatabaseValidationError(
      `Invalid database record type '${typeof rec}'. Expected an object or JSON primitive.`,
      'SERIALIZATION_ERROR'
    );
  }
  if (typeof rec !== 'object' || rec === null || Array.isArray(rec)) {
    assertSerializableValue(rec, new WeakSet<object>(), 'value');
    return { value: rec };
  }
  assertSerializableValue(rec, new WeakSet<object>(), 'record');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (BLOCKED_KEYS.has(k)) {
      throw new DatabaseSecurityError(`Blocked prototype key '${k}' in database record.`);
    }
    if (v !== undefined) {
      out[k] = deepCloneJsonSafe(v);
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

// ---------------------------------------------------------------------------
// Internal Transaction Frame & Public Transaction Handle
// ---------------------------------------------------------------------------

interface IndexBundle {
  primaryById: Map<unknown, number>;
  fields: string[];
  secondary: Map<string, Map<unknown, Set<number>>>;
}

interface TransactionFrame {
  overlay: Map<string, string | null>;
  tableCache: Map<string, Array<Record<string, unknown>>>;
  indexCache: Map<string, IndexBundle>;
  pendingEvents: RealTimeDbEvent[];
  settled: boolean;
}

export interface DbTransactionSession {
  save(table: string, record: unknown): Record<string, unknown>;
  insert(table: string, record: unknown): Record<string, unknown>;
  saveMany(table: string, records: unknown[]): Array<Record<string, unknown>>;
  insertMany(table: string, records: unknown[]): Array<Record<string, unknown>>;
  all(table: string): Array<Record<string, unknown>>;
  find(table: string, queryOrFn?: unknown): Array<Record<string, unknown>>;
  findOne(table: string, queryOrFn: unknown): Record<string, unknown> | null;
  findById(table: string, id: unknown): Record<string, unknown> | null;
  where(table: string, field: string, op: string, val: unknown): Array<Record<string, unknown>>;
  query(table: string, options?: QueryOptions): Array<Record<string, unknown>>;
  update(table: string, id: unknown, patch: unknown): Record<string, unknown> | null;
  updateWhere(table: string, filter: unknown, patch: unknown): number;
  upsert(table: string, query: unknown, record: unknown): { record: Record<string, unknown>; upserted: boolean };
  delete(table: string, id: unknown): boolean;
  remove(table: string, id: unknown): boolean;
  deleteWhere(table: string, filter: unknown): number;
  clear(table: string): boolean;
  truncate(table: string): boolean;
  count(table: string, filter?: unknown): number;
  exists(table: string, filter?: unknown): boolean;
  sum(table: string, field: string, filter?: unknown): number;
  avg(table: string, field: string, filter?: unknown): number;
  min(table: string, field: string, filter?: unknown): number | null;
  max(table: string, field: string, filter?: unknown): number | null;
  distinct(table: string, field: string): unknown[];
  groupBy(table: string, field: string): Record<string, Array<Record<string, unknown>>>;
  seed(table: string, records: unknown[]): number;
  tables(): string[];
  listTables(): string[];
  dropTable(table: string): boolean;
  schema(table: string): TableSchemaInfo;
  describe(table: string): TableSchemaInfo;
  stats(): DatabaseStats;
  export(table?: string): Record<string, unknown>;
  import(table: string, data: unknown, options?: { mode?: 'replace' | 'append' }): number;
  createIndex(table: string, field: string): string[];
  dropIndex(table: string, field: string): boolean;
  indexes(table: string): string[];
  transaction<T>(action: (tx: DbTransactionSession) => T): T;
}

function isPromiseLike<T = unknown>(val: unknown): val is PromiseLike<T> {
  return (
    val !== null &&
    (typeof val === 'object' || typeof val === 'function') &&
    typeof (val as { then?: unknown }).then === 'function'
  );
}

export class RealTimeDatabase implements DbTransactionSession {
  private readonly storage: DatabaseStorage;
  private readonly namespace: string;
  private readonly cache = new Map<string, Array<Record<string, unknown>>>();
  private readonly indexCache = new Map<string, IndexBundle>();
  private readonly listeners = new Map<string, Set<DbSubscription>>();
  private broadcastChannel: BroadcastChannel | null = null;
  private storageListener: ((e: StorageEvent) => void) | null = null;
  private isDestroyed = false;

  // Transaction synchronization & savepoint state
  private txMutexLocked = false;
  private readonly txWaitQueue: Array<() => void> = [];
  private activeSyncFrame: TransactionFrame | null = null;

  constructor(options?: { storage?: DatabaseStorage; namespace?: string }) {
    this.storage = options?.storage ?? resolveDefaultStorage();
    if (options?.namespace !== undefined) {
      const cleanNs = String(options.namespace).trim();
      if (!cleanNs || cleanNs.includes('\0') || cleanNs.includes('..')) {
        throw new DatabaseSecurityError(`Invalid database namespace '${cleanNs}'.`);
      }
      this.namespace = cleanNs.endsWith(':') ? cleanNs : `${cleanNs}:`;
    } else {
      this.namespace = STORAGE_PREFIX;
    }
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
      this.storageListener = (e: StorageEvent) => {
        if (this.isDestroyed || !e.key || !e.key.startsWith(this.namespace)) return;
        const subKey = e.key.slice(this.namespace.length);
        if (subKey.startsWith('table:')) {
          const table = subKey.slice('table:'.length);
          this.cache.delete(table);
          this.indexCache.delete(table);
          this.notifyListeners(
            {
              type: 'batch',
              table,
              timestamp: Date.now(),
            },
            false
          );
        }
      };
      window.addEventListener('storage', this.storageListener);
    }
  }

  private tableStorageKey(table: string): string {
    return `${this.namespace}table:${table}`;
  }

  private metaStorageKey(table: string): string {
    return `${this.namespace}meta:${table}`;
  }

  private indexStorageKey(table: string): string {
    return `${this.namespace}index:${table}`;
  }

  private knownTablesStorageKey(): string {
    return `${this.namespace}__tables__`;
  }

  private assertNotDestroyed(): void {
    if (this.isDestroyed) {
      throw new DatabaseStorageError('Database instance has been destroyed.', 'STORAGE_UNAVAILABLE');
    }
  }

  private wrapStorageOp<T>(op: 'read' | 'write' | 'delete', key: string, fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof DatabaseError) {
        throw err;
      }
      if (isQuotaExceededError(err)) {
        throw new DatabaseQuotaError(
          `Database storage quota exceeded during ${op} for '${key}': ${err instanceof Error ? err.message : String(err)}`,
          err
        );
      }
      const code =
        op === 'read'
          ? 'STORAGE_READ_FAILED'
          : op === 'write'
            ? 'STORAGE_WRITE_FAILED'
            : 'STORAGE_DELETE_FAILED';
      throw new DatabaseStorageError(
        `Storage ${op} failed for '${key}': ${err instanceof Error ? err.message : String(err)}`,
        code,
        err
      );
    }
  }

  private rawGet(key: string, frame?: TransactionFrame | null): string | null {
    if (frame && frame.overlay.has(key)) {
      return frame.overlay.get(key) ?? null;
    }
    return this.wrapStorageOp('read', key, () => this.storage.getItem(key));
  }

  private parseJsonStrictly<T>(raw: string, key: string): T {
    try {
      return JSON.parse(raw) as T;
    } catch (err) {
      throw new DatabaseCorruptionError(
        `Corrupted JSON stored at key '${key}': ${err instanceof Error ? err.message : String(err)}`,
        { key, cause: err }
      );
    }
  }

  private getKnownTables(frame?: TransactionFrame | null): Set<string> {
    const key = this.knownTablesStorageKey();
    const raw = this.rawGet(key, frame);
    if (raw === null || raw === '') {
      return new Set<string>();
    }
    const parsed = this.parseJsonStrictly<unknown>(raw, key);
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
      throw new DatabaseCorruptionError(
        `Corrupted table registry at '${key}': expected array of table names.`,
        { key }
      );
    }
    return new Set(parsed);
  }

  private loadIndexFields(table: string, frame?: TransactionFrame | null): string[] {
    const key = this.indexStorageKey(table);
    const raw = this.rawGet(key, frame);
    if (raw === null || raw === '') return [];
    const parsed = this.parseJsonStrictly<unknown>(raw, key);
    if (!Array.isArray(parsed) || !parsed.every((f) => typeof f === 'string' && !BLOCKED_KEYS.has(f))) {
      throw new DatabaseCorruptionError(
        `Corrupted index metadata for table '${table}' at '${key}'.`,
        { key }
      );
    }
    return Array.from(new Set(parsed));
  }

  private buildIndexBundle(rows: Array<Record<string, unknown>>, fields: string[]): IndexBundle {
    const primaryById = new Map<unknown, number>();
    const secondary = new Map<string, Map<unknown, Set<number>>>();
    for (const f of fields) {
      secondary.set(f, new Map());
    }
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.id !== undefined) {
        primaryById.set(row.id, i);
      }
      for (const f of fields) {
        const val = row[f];
        if (val !== undefined) {
          const buckets = secondary.get(f)!;
          let set = buckets.get(val);
          if (!set) {
            set = new Set<number>();
            buckets.set(val, set);
          }
          set.add(i);
        }
      }
    }
    return { primaryById, fields: [...fields], secondary };
  }

  private getOrBuildIndexBundle(
    table: string,
    rows: Array<Record<string, unknown>>,
    frame?: TransactionFrame | null
  ): IndexBundle {
    const cacheTarget = frame ? frame.indexCache : this.indexCache;
    const existing = cacheTarget.get(table);
    if (existing) return existing;
    const fields = this.loadIndexFields(table, frame);
    const built = this.buildIndexBundle(rows, fields);
    cacheTarget.set(table, built);
    return built;
  }

  private loadTableRows(table: string, frame?: TransactionFrame | null): Array<Record<string, unknown>> {
    this.assertNotDestroyed();
    const cleanTable = sanitizeTableKey(table);
    const tableCache = frame ? frame.tableCache : this.cache;
    if (tableCache.has(cleanTable)) {
      return tableCache.get(cleanTable)!;
    }

    const key = this.tableStorageKey(cleanTable);
    const raw = this.rawGet(key, frame);
    if (raw === null || raw === '') {
      const empty: Array<Record<string, unknown>> = [];
      tableCache.set(cleanTable, empty);
      return empty;
    }

    const parsed = this.parseJsonStrictly<unknown>(raw, key);
    if (!Array.isArray(parsed)) {
      throw new DatabaseCorruptionError(
        `Corrupted data for table '${cleanTable}': expected a JSON array of row objects.`,
        { key }
      );
    }

    const validated: Array<Record<string, unknown>> = [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        throw new DatabaseCorruptionError(
          `Corrupted row at index ${i} in table '${cleanTable}': expected a JSON object.`,
          { key }
        );
      }
      const cleanRow: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(item)) {
        if (BLOCKED_KEYS.has(k)) {
          throw new DatabaseCorruptionError(
            `Forbidden prototype key '${k}' found in stored table '${cleanTable}'.`,
            { key }
          );
        }
        cleanRow[k] = v;
      }
      validated.push(cleanRow);
    }

    tableCache.set(cleanTable, validated);
    this.getOrBuildIndexBundle(cleanTable, validated, frame);
    return validated;
  }

  private writeAtomicNonTxKeys(updates: Map<string, string | null>): void {
    const backup = new Map<string, string | null>();
    for (const key of updates.keys()) {
      backup.set(key, this.wrapStorageOp('read', key, () => this.storage.getItem(key)));
    }
    const writtenKeys: string[] = [];
    try {
      for (const [key, val] of updates.entries()) {
        if (val === null) {
          this.wrapStorageOp('delete', key, () => this.storage.removeItem(key));
        } else {
          this.wrapStorageOp('write', key, () => this.storage.setItem(key, val));
        }
        writtenKeys.push(key);
      }
    } catch (writeErr) {
      const rollbackErrors: unknown[] = [];
      for (let i = writtenKeys.length - 1; i >= 0; i--) {
        const key = writtenKeys[i];
        const prev = backup.get(key) ?? null;
        try {
          if (prev === null) {
            this.wrapStorageOp('delete', key, () => this.storage.removeItem(key));
          } else {
            this.wrapStorageOp('write', key, () => this.storage.setItem(key, prev));
          }
        } catch (rbErr) {
          rollbackErrors.push(rbErr);
        }
      }
      if (rollbackErrors.length > 0) {
        throw new DatabaseTransactionError(
          `Storage write failed AND rollback encountered errors (${rollbackErrors.map((e) => (e instanceof Error ? e.message : String(e))).join('; ')}). Original error: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`,
          'ROLLBACK_FAILED',
          writeErr
        );
      }
      throw writeErr;
    }
  }

  private persistTableRows(
    table: string,
    rows: Array<Record<string, unknown>>,
    frame?: TransactionFrame | null
  ): void {
    this.assertNotDestroyed();
    const cleanTable = sanitizeTableKey(table);
    const known = this.getKnownTables(frame);
    if (!known.has(cleanTable)) {
      if (known.size >= MAX_TABLES) {
        throw new DatabaseSecurityError(`Maximum database table limit (${MAX_TABLES}) reached.`);
      }
      known.add(cleanTable);
    }

    const serializedRows = serializeJsonSafe(rows, `table:${cleanTable}`);
    const existingFields = this.loadIndexFields(cleanTable, frame);
    const nextIndexBundle = this.buildIndexBundle(rows, existingFields);
    const serializedMeta = serializeJsonSafe(
      {
        updatedAt: new Date().toISOString(),
        rowCount: rows.length,
        sizeBytes: serializedRows.length,
      },
      `meta:${cleanTable}`
    );
    const serializedTables = serializeJsonSafe(Array.from(known), '__tables__');

    const updates = new Map<string, string | null>();
    updates.set(this.tableStorageKey(cleanTable), serializedRows);
    updates.set(this.metaStorageKey(cleanTable), serializedMeta);
    updates.set(this.knownTablesStorageKey(), serializedTables);
    if (existingFields.length > 0) {
      updates.set(this.indexStorageKey(cleanTable), serializeJsonSafe(existingFields, `index:${cleanTable}`));
    }

    if (frame) {
      for (const [k, v] of updates.entries()) {
        frame.overlay.set(k, v);
      }
      frame.tableCache.set(cleanTable, rows);
      frame.indexCache.set(cleanTable, nextIndexBundle);
    } else {
      this.writeAtomicNonTxKeys(updates);
      this.cache.set(cleanTable, rows);
      this.indexCache.set(cleanTable, nextIndexBundle);
    }
  }

  private emitOrQueueEvent(event: RealTimeDbEvent, frame?: TransactionFrame | null): void {
    if (frame) {
      frame.pendingEvents.push(event);
      return;
    }
    this.notifyListeners(event, true);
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
        // Channel closed
      }
    }
  }

  private handleRemoteEvent(event: RealTimeDbEvent): void {
    this.cache.delete(event.table);
    this.indexCache.delete(event.table);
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
    callback(this.find(cleanTable, queryOrFn));

    return this.subscribe(cleanTable, () => {
      callback(this.find(cleanTable, queryOrFn));
    });
  }

  // --- Indexes ---

  createIndex(table: string, field: string): string[] {
    return this.createIndexInternal(table, field, this.activeSyncFrame);
  }

  private createIndexInternal(table: string, field: string, frame?: TransactionFrame | null): string[] {
    const cleanTable = sanitizeTableKey(table);
    const cleanField = String(field ?? '').trim();
    if (!cleanField || BLOCKED_KEYS.has(cleanField)) {
      throw new DatabaseSecurityError(`Invalid index field '${cleanField}'.`);
    }
    const rows = this.loadTableRows(cleanTable, frame);
    const existingFields = this.loadIndexFields(cleanTable, frame);
    if (!existingFields.includes(cleanField)) {
      existingFields.push(cleanField);
    }
    const serialized = serializeJsonSafe(existingFields, `index:${cleanTable}`);
    const known = this.getKnownTables(frame);
    if (!known.has(cleanTable)) {
      if (known.size >= MAX_TABLES) {
        throw new DatabaseSecurityError(`Maximum database table limit (${MAX_TABLES}) reached.`);
      }
      known.add(cleanTable);
    }
    const updates = new Map<string, string | null>([
      [this.indexStorageKey(cleanTable), serialized],
      [this.knownTablesStorageKey(), serializeJsonSafe(Array.from(known), '__tables__')],
    ]);

    const rebuilt = this.buildIndexBundle(rows, existingFields);
    if (frame) {
      for (const [k, v] of updates.entries()) frame.overlay.set(k, v);
      frame.indexCache.set(cleanTable, rebuilt);
    } else {
      this.writeAtomicNonTxKeys(updates);
      this.indexCache.set(cleanTable, rebuilt);
    }
    return [...existingFields];
  }

  dropIndex(table: string, field: string): boolean {
    return this.dropIndexInternal(table, field, this.activeSyncFrame);
  }

  private dropIndexInternal(table: string, field: string, frame?: TransactionFrame | null): boolean {
    const cleanTable = sanitizeTableKey(table);
    const cleanField = String(field ?? '').trim();
    if (!cleanField || BLOCKED_KEYS.has(cleanField)) return false;

    const existingFields = this.loadIndexFields(cleanTable, frame);
    const nextFields = existingFields.filter((f) => f !== cleanField);
    if (nextFields.length === existingFields.length) return false;

    const rows = this.loadTableRows(cleanTable, frame);
    const serialized = nextFields.length > 0 ? serializeJsonSafe(nextFields, `index:${cleanTable}`) : null;
    const updates = new Map<string, string | null>([[this.indexStorageKey(cleanTable), serialized]]);
    const rebuilt = this.buildIndexBundle(rows, nextFields);

    if (frame) {
      for (const [k, v] of updates.entries()) frame.overlay.set(k, v);
      frame.indexCache.set(cleanTable, rebuilt);
    } else {
      this.writeAtomicNonTxKeys(updates);
      this.indexCache.set(cleanTable, rebuilt);
    }
    return true;
  }

  indexes(table: string): string[] {
    return this.indexesInternal(table, this.activeSyncFrame);
  }

  private indexesInternal(table: string, frame?: TransactionFrame | null): string[] {
    const cleanTable = sanitizeTableKey(table);
    return this.loadIndexFields(cleanTable, frame);
  }

  // --- CRUD Operations (with internal frame routing for strict isolation) ---

  save(table: string, record: unknown): Record<string, unknown> {
    return this.saveInternal(table, record, this.activeSyncFrame);
  }

  private saveInternal(table: string, record: unknown, frame?: TransactionFrame | null): Record<string, unknown> {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame).map((r) => ({ ...r }));
    if (rows.length >= MAX_ROWS_PER_TABLE) {
      throw new DatabaseSecurityError(`Row limit (${MAX_ROWS_PER_TABLE}) exceeded for table '${cleanTable}'.`);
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
    this.persistTableRows(cleanTable, rows, frame);

    this.emitOrQueueEvent(
      {
        type: 'insert',
        table: cleanTable,
        record: { ...copy },
        id: copy.id,
        timestamp: Date.now(),
      },
      frame
    );

    return deepCloneJsonSafe(copy);
  }

  insert(table: string, record: unknown): Record<string, unknown> {
    return this.save(table, record);
  }

  saveMany(table: string, records: unknown[]): Array<Record<string, unknown>> {
    return this.saveManyInternal(table, records, this.activeSyncFrame);
  }

  private saveManyInternal(
    table: string,
    records: unknown[],
    frame?: TransactionFrame | null
  ): Array<Record<string, unknown>> {
    const cleanTable = sanitizeTableKey(table);
    if (!Array.isArray(records)) {
      throw new DatabaseValidationError(`saveMany expects an array of records for table '${cleanTable}'.`);
    }
    const rows = this.loadTableRows(cleanTable, frame).map((r) => ({ ...r }));
    if (rows.length + records.length > MAX_ROWS_PER_TABLE) {
      throw new DatabaseSecurityError(`Row limit (${MAX_ROWS_PER_TABLE}) exceeded for table '${cleanTable}'.`);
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

    this.persistTableRows(cleanTable, rows, frame);
    this.emitOrQueueEvent(
      {
        type: 'batch',
        table: cleanTable,
        records: saved.map((r) => ({ ...r })),
        timestamp: Date.now(),
      },
      frame
    );

    return saved.map((r) => deepCloneJsonSafe(r));
  }

  insertMany(table: string, records: unknown[]): Array<Record<string, unknown>> {
    return this.saveMany(table, records);
  }

  all(table: string): Array<Record<string, unknown>> {
    return this.allInternal(table, this.activeSyncFrame);
  }

  private allInternal(table: string, frame?: TransactionFrame | null): Array<Record<string, unknown>> {
    const cleanTable = sanitizeTableKey(table);
    return this.loadTableRows(cleanTable, frame).map((r) => deepCloneJsonSafe(r));
  }

  find(table: string, queryOrFn: unknown = undefined): Array<Record<string, unknown>> {
    return this.findInternal(table, queryOrFn, this.activeSyncFrame);
  }

  private findInternal(
    table: string,
    queryOrFn: unknown = undefined,
    frame?: TransactionFrame | null
  ): Array<Record<string, unknown>> {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame);
    if (queryOrFn === undefined || queryOrFn === null) {
      return rows.map((r) => deepCloneJsonSafe(r));
    }

    // Fast path using secondary index for plain single-field equality filter
    if (
      typeof queryOrFn === 'object' &&
      !Array.isArray(queryOrFn) &&
      queryOrFn !== null
    ) {
      const entries = Object.entries(queryOrFn as Record<string, unknown>);
      if (entries.length === 1) {
        const [field, expected] = entries[0];
        if (
          !field.startsWith('$') &&
          !BLOCKED_KEYS.has(field) &&
          (typeof expected !== 'object' || expected === null)
        ) {
          const bundle = this.getOrBuildIndexBundle(cleanTable, rows, frame);
          if (field === 'id') {
            const idx = bundle.primaryById.get(expected);
            return idx !== undefined && rows[idx] ? [deepCloneJsonSafe(rows[idx])] : [];
          }
          const sec = bundle.secondary.get(field);
          if (sec) {
            const matches = sec.get(expected);
            if (!matches) return [];
            const out: Array<Record<string, unknown>> = [];
            for (const idx of matches) {
              if (rows[idx]) out.push(deepCloneJsonSafe(rows[idx]));
            }
            return out;
          }
        }
      }
    }

    return rows.filter((r) => evaluateFilter(r, queryOrFn)).map((r) => deepCloneJsonSafe(r));
  }

  findOne(table: string, queryOrFn: unknown): Record<string, unknown> | null {
    const rows = this.findInternal(table, queryOrFn, this.activeSyncFrame);
    return rows[0] ?? null;
  }

  private findOneInternal(
    table: string,
    queryOrFn: unknown,
    frame?: TransactionFrame | null
  ): Record<string, unknown> | null {
    const rows = this.findInternal(table, queryOrFn, frame);
    return rows[0] ?? null;
  }

  findById(table: string, id: unknown): Record<string, unknown> | null {
    return this.findByIdInternal(table, id, this.activeSyncFrame);
  }

  private findByIdInternal(
    table: string,
    id: unknown,
    frame?: TransactionFrame | null
  ): Record<string, unknown> | null {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame);
    const bundle = this.getOrBuildIndexBundle(cleanTable, rows, frame);
    const idx = bundle.primaryById.get(id);
    if (idx !== undefined && rows[idx] && rows[idx].id === id) {
      return deepCloneJsonSafe(rows[idx]);
    }
    const found = rows.find((r) => r.id === id);
    return found ? deepCloneJsonSafe(found) : null;
  }

  where(table: string, field: string, op: string, val: unknown): Array<Record<string, unknown>> {
    return this.whereInternal(table, field, op, val, this.activeSyncFrame);
  }

  private whereInternal(
    table: string,
    field: string,
    op: string,
    val: unknown,
    frame?: TransactionFrame | null
  ): Array<Record<string, unknown>> {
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
    return this.findInternal(table, { [cleanField]: { [opKey]: val } }, frame);
  }

  query(table: string, options: QueryOptions = {}): Array<Record<string, unknown>> {
    return this.queryInternal(table, options, this.activeSyncFrame);
  }

  private queryInternal(
    table: string,
    options: QueryOptions = {},
    frame?: TransactionFrame | null
  ): Array<Record<string, unknown>> {
    let results = this.findInternal(table, options.filter, frame);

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

    const offset = typeof options.offset === 'number' && options.offset > 0 ? options.offset : 0;
    if (offset > 0) {
      results = results.slice(offset);
    }
    if (typeof options.limit === 'number' && options.limit >= 0) {
      results = results.slice(0, options.limit);
    }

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
    return this.updateInternal(table, id, patch, this.activeSyncFrame);
  }

  private updateInternal(
    table: string,
    id: unknown,
    patch: unknown,
    frame?: TransactionFrame | null
  ): Record<string, unknown> | null {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame).map((r) => ({ ...r }));
    const idx = rows.findIndex((r) => r.id === id);
    if (idx === -1) return null;

    const oldRecord = deepCloneJsonSafe(rows[idx]);
    const cleanPatch = cloneCleanRecord(patch);
    delete cleanPatch.id;
    delete cleanPatch.created_at;
    cleanPatch.updated_at = new Date().toISOString();

    const updated = { ...oldRecord, ...cleanPatch };
    rows[idx] = updated;
    this.persistTableRows(cleanTable, rows, frame);

    this.emitOrQueueEvent(
      {
        type: 'update',
        table: cleanTable,
        record: deepCloneJsonSafe(updated),
        oldRecord,
        id,
        timestamp: Date.now(),
      },
      frame
    );

    return deepCloneJsonSafe(updated);
  }

  updateWhere(table: string, filter: unknown, patch: unknown): number {
    return this.updateWhereInternal(table, filter, patch, this.activeSyncFrame);
  }

  private updateWhereInternal(
    table: string,
    filter: unknown,
    patch: unknown,
    frame?: TransactionFrame | null
  ): number {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame).map((r) => ({ ...r }));
    const cleanPatch = cloneCleanRecord(patch);
    delete cleanPatch.id;
    delete cleanPatch.created_at;
    cleanPatch.updated_at = new Date().toISOString();

    let updatedCount = 0;
    const updatedRecords: Array<Record<string, unknown>> = [];

    for (let i = 0; i < rows.length; i++) {
      if (evaluateFilter(rows[i], filter)) {
        rows[i] = { ...rows[i], ...deepCloneJsonSafe(cleanPatch) };
        updatedRecords.push(deepCloneJsonSafe(rows[i]));
        updatedCount += 1;
      }
    }

    if (updatedCount > 0) {
      this.persistTableRows(cleanTable, rows, frame);
      this.emitOrQueueEvent(
        {
          type: 'batch',
          table: cleanTable,
          records: updatedRecords,
          timestamp: Date.now(),
        },
        frame
      );
    }

    return updatedCount;
  }

  upsert(
    table: string,
    query: unknown,
    record: unknown
  ): { record: Record<string, unknown>; upserted: boolean } {
    return this.upsertInternal(table, query, record, this.activeSyncFrame);
  }

  private upsertInternal(
    table: string,
    query: unknown,
    record: unknown,
    frame?: TransactionFrame | null
  ): { record: Record<string, unknown>; upserted: boolean } {
    const existing = this.findOneInternal(table, query, frame);
    if (existing) {
      const updated = this.updateInternal(table, existing.id, record, frame);
      return { record: updated ?? existing, upserted: false };
    }
    const combined = {
      ...(typeof query === 'object' && query !== null ? (query as Record<string, unknown>) : {}),
      ...(typeof record === 'object' && record !== null ? (record as Record<string, unknown>) : {}),
    };
    const saved = this.saveInternal(table, combined, frame);
    return { record: saved, upserted: true };
  }

  delete(table: string, id: unknown): boolean {
    return this.deleteInternal(table, id, this.activeSyncFrame);
  }

  private deleteInternal(table: string, id: unknown, frame?: TransactionFrame | null): boolean {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame);
    const target = rows.find((r) => r.id === id);
    if (!target) return false;

    const remaining = rows.filter((r) => r.id !== id).map((r) => ({ ...r }));
    this.persistTableRows(cleanTable, remaining, frame);

    this.emitOrQueueEvent(
      {
        type: 'delete',
        table: cleanTable,
        record: deepCloneJsonSafe(target),
        id,
        timestamp: Date.now(),
      },
      frame
    );

    return true;
  }

  remove(table: string, id: unknown): boolean {
    return this.delete(table, id);
  }

  deleteWhere(table: string, filter: unknown): number {
    return this.deleteWhereInternal(table, filter, this.activeSyncFrame);
  }

  private deleteWhereInternal(table: string, filter: unknown, frame?: TransactionFrame | null): number {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame);
    const remaining: Array<Record<string, unknown>> = [];
    const deleted: Array<Record<string, unknown>> = [];

    for (const r of rows) {
      if (evaluateFilter(r, filter)) {
        deleted.push(deepCloneJsonSafe(r));
      } else {
        remaining.push({ ...r });
      }
    }

    if (deleted.length > 0) {
      this.persistTableRows(cleanTable, remaining, frame);
      this.emitOrQueueEvent(
        {
          type: 'batch',
          table: cleanTable,
          records: deleted,
          timestamp: Date.now(),
        },
        frame
      );
    }

    return deleted.length;
  }

  clear(table: string): boolean {
    return this.clearInternal(table, this.activeSyncFrame);
  }

  private clearInternal(table: string, frame?: TransactionFrame | null): boolean {
    const cleanTable = sanitizeTableKey(table);
    this.persistTableRows(cleanTable, [], frame);
    this.emitOrQueueEvent(
      {
        type: 'clear',
        table: cleanTable,
        timestamp: Date.now(),
      },
      frame
    );
    return true;
  }

  truncate(table: string): boolean {
    return this.clear(table);
  }

  count(table: string, filter?: unknown): number {
    return this.findInternal(table, filter, this.activeSyncFrame).length;
  }

  exists(table: string, filter?: unknown): boolean {
    return this.findInternal(table, filter, this.activeSyncFrame).length > 0;
  }

  // --- Aggregations ---

  sum(table: string, field: string, filter?: unknown): number {
    return this.sumInternal(table, field, filter, this.activeSyncFrame);
  }

  private sumInternal(
    table: string,
    field: string,
    filter?: unknown,
    frame?: TransactionFrame | null
  ): number {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return 0;
    const rows = this.findInternal(table, filter, frame);
    return rows.reduce((acc, r) => acc + (Number(r[cleanField]) || 0), 0);
  }

  avg(table: string, field: string, filter?: unknown): number {
    return this.avgInternal(table, field, filter, this.activeSyncFrame);
  }

  private avgInternal(
    table: string,
    field: string,
    filter?: unknown,
    frame?: TransactionFrame | null
  ): number {
    const rows = this.findInternal(table, filter, frame);
    if (rows.length === 0) return 0;
    return this.sumInternal(table, field, filter, frame) / rows.length;
  }

  min(table: string, field: string, filter?: unknown): number | null {
    return this.minInternal(table, field, filter, this.activeSyncFrame);
  }

  private minInternal(
    table: string,
    field: string,
    filter?: unknown,
    frame?: TransactionFrame | null
  ): number | null {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return null;
    const rows = this.findInternal(table, filter, frame);
    if (rows.length === 0) return null;
    let minVal = Infinity;
    for (const r of rows) {
      const v = Number(r[cleanField]);
      if (!Number.isNaN(v) && v < minVal) minVal = v;
    }
    return minVal === Infinity ? null : minVal;
  }

  max(table: string, field: string, filter?: unknown): number | null {
    return this.maxInternal(table, field, filter, this.activeSyncFrame);
  }

  private maxInternal(
    table: string,
    field: string,
    filter?: unknown,
    frame?: TransactionFrame | null
  ): number | null {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return null;
    const rows = this.findInternal(table, filter, frame);
    if (rows.length === 0) return null;
    let maxVal = -Infinity;
    for (const r of rows) {
      const v = Number(r[cleanField]);
      if (!Number.isNaN(v) && v > maxVal) maxVal = v;
    }
    return maxVal === -Infinity ? null : maxVal;
  }

  distinct(table: string, field: string): unknown[] {
    return this.distinctInternal(table, field, this.activeSyncFrame);
  }

  private distinctInternal(table: string, field: string, frame?: TransactionFrame | null): unknown[] {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return [];
    const rows = this.loadTableRows(table, frame);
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
    return this.groupByInternal(table, field, this.activeSyncFrame);
  }

  private groupByInternal(
    table: string,
    field: string,
    frame?: TransactionFrame | null
  ): Record<string, Array<Record<string, unknown>>> {
    const cleanField = String(field ?? '').trim();
    if (BLOCKED_KEYS.has(cleanField)) return {};
    const rows = this.loadTableRows(table, frame);
    const groups: Record<string, Array<Record<string, unknown>>> = {};
    for (const r of rows) {
      const key = String(r[cleanField] ?? 'null');
      if (!groups[key]) groups[key] = [];
      groups[key].push(deepCloneJsonSafe(r));
    }
    return groups;
  }

  seed(table: string, records: unknown[]): number {
    return this.seedInternal(table, records, this.activeSyncFrame);
  }

  private seedInternal(table: string, records: unknown[], frame?: TransactionFrame | null): number {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame);
    if (rows.length > 0) return 0;
    this.saveManyInternal(cleanTable, records, frame);
    return Array.isArray(records) ? records.length : 0;
  }

  // --- Metadata & Diagnostics ---

  tables(): string[] {
    return this.tablesInternal(this.activeSyncFrame);
  }

  private tablesInternal(frame?: TransactionFrame | null): string[] {
    return Array.from(this.getKnownTables(frame)).sort();
  }

  listTables(): string[] {
    return this.tables();
  }

  dropTable(table: string): boolean {
    return this.dropTableInternal(table, this.activeSyncFrame);
  }

  private dropTableInternal(table: string, frame?: TransactionFrame | null): boolean {
    this.assertNotDestroyed();
    const cleanTable = sanitizeTableKey(table);
    const known = this.getKnownTables(frame);
    known.delete(cleanTable);

    const updates = new Map<string, string | null>([
      [this.tableStorageKey(cleanTable), null],
      [this.metaStorageKey(cleanTable), null],
      [this.indexStorageKey(cleanTable), null],
      [this.knownTablesStorageKey(), serializeJsonSafe(Array.from(known), '__tables__')],
    ]);

    if (frame) {
      for (const [k, v] of updates.entries()) frame.overlay.set(k, v);
      frame.tableCache.delete(cleanTable);
      frame.indexCache.delete(cleanTable);
    } else {
      this.writeAtomicNonTxKeys(updates);
      this.cache.delete(cleanTable);
      this.indexCache.delete(cleanTable);
    }

    this.emitOrQueueEvent(
      {
        type: 'clear',
        table: cleanTable,
        timestamp: Date.now(),
      },
      frame
    );
    return true;
  }

  schema(table: string): TableSchemaInfo {
    return this.schemaInternal(table, this.activeSyncFrame);
  }

  private schemaInternal(table: string, frame?: TransactionFrame | null): TableSchemaInfo {
    const cleanTable = sanitizeTableKey(table);
    const rows = this.loadTableRows(cleanTable, frame);
    const fieldsSet = new Set<string>();
    for (const r of rows) {
      for (const k of Object.keys(r)) {
        if (!BLOCKED_KEYS.has(k)) fieldsSet.add(k);
      }
    }

    let updatedAt: string | null = null;
    let sizeBytes = 0;
    const metaKey = this.metaStorageKey(cleanTable);
    const metaRaw = this.rawGet(metaKey, frame);
    if (metaRaw !== null && metaRaw !== '') {
      const m = this.parseJsonStrictly<Record<string, unknown>>(metaRaw, metaKey);
      if (typeof m !== 'object' || m === null || Array.isArray(m)) {
        throw new DatabaseCorruptionError(`Corrupted metadata object at '${metaKey}'.`, { key: metaKey });
      }
      updatedAt = typeof m.updatedAt === 'string' ? m.updatedAt : null;
      sizeBytes = Number(m.sizeBytes ?? 0);
      if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
        throw new DatabaseCorruptionError(`Corrupted sizeBytes in metadata at '${metaKey}'.`, { key: metaKey });
      }
    }

    return {
      table: cleanTable,
      rowCount: rows.length,
      fields: Array.from(fieldsSet),
      updatedAt,
      sizeBytes,
      indexes: this.indexesInternal(cleanTable, frame),
    };
  }

  describe(table: string): TableSchemaInfo {
    return this.schema(table);
  }

  stats(): DatabaseStats {
    return this.statsInternal(this.activeSyncFrame);
  }

  private statsInternal(frame?: TransactionFrame | null): DatabaseStats {
    const tableNames = this.tablesInternal(frame);
    let totalRows = 0;
    let totalBytes = 0;
    const tableStats = tableNames.map((name) => {
      const s = this.schemaInternal(name, frame);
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
    return this.exportInternal(table, this.activeSyncFrame);
  }

  private exportInternal(table?: string, frame?: TransactionFrame | null): Record<string, unknown> {
    if (table) {
      const cleanTable = sanitizeTableKey(table);
      return { [cleanTable]: this.allInternal(cleanTable, frame) };
    }
    const out: Record<string, unknown> = {};
    for (const t of this.tablesInternal(frame)) {
      out[t] = this.allInternal(t, frame);
    }
    return out;
  }

  import(table: string, data: unknown, options?: { mode?: 'replace' | 'append' }): number {
    return this.importInternal(table, data, options, this.activeSyncFrame);
  }

  private importInternal(
    table: string,
    data: unknown,
    options?: { mode?: 'replace' | 'append' },
    frame?: TransactionFrame | null
  ): number {
    const cleanTable = sanitizeTableKey(table);
    const mode = options?.mode ?? 'replace';
    if (!Array.isArray(data)) {
      throw new DatabaseValidationError(
        `Invalid import data for table '${cleanTable}': expected an array of objects.`
      );
    }

    // Wrap non-transactional import inside a transaction so partial failures (e.g. validation
    // error on item #5 after replace cleared the table) roll back completely!
    if (!frame) {
      return this.transaction((tx) => tx.import(cleanTable, data, options));
    }

    if (mode === 'replace') {
      this.clearInternal(cleanTable, frame);
    }
    this.saveManyInternal(cleanTable, data, frame);
    return data.length;
  }

  // --- Transactions (ACID Atomicity, Complete Rollback, Isolation, Savepoints, Async Safety) ---

  private acquireMutex(): Promise<void> {
    if (!this.txMutexLocked) {
      this.txMutexLocked = true;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.txWaitQueue.push(resolve);
    });
  }

  private releaseMutex(): void {
    const next = this.txWaitQueue.shift();
    if (next) {
      next();
    } else {
      this.txMutexLocked = false;
    }
  }

  private cloneIndexBundle(bundle: IndexBundle): IndexBundle {
    const secondary = new Map<string, Map<unknown, Set<number>>>();
    for (const [f, buckets] of bundle.secondary.entries()) {
      const nextBuckets = new Map<unknown, Set<number>>();
      for (const [val, set] of buckets.entries()) {
        nextBuckets.set(val, new Set(set));
      }
      secondary.set(f, nextBuckets);
    }
    return {
      primaryById: new Map(bundle.primaryById),
      fields: [...bundle.fields],
      secondary,
    };
  }

  private createScopedTxHandle(frame: TransactionFrame, localGuard: { settled: boolean }): DbTransactionSession {
    const assertOpen = () => {
      if (frame.settled || localGuard.settled) {
        throw new DatabaseTransactionError(
          'Cannot use transaction handle after transaction has already settled (ensure all async operations inside transaction are awaited).'
        );
      }
    };

    const handle: DbTransactionSession = {
      save: (t, r) => { assertOpen(); return this.saveInternal(t, r, frame); },
      insert: (t, r) => { assertOpen(); return this.saveInternal(t, r, frame); },
      saveMany: (t, rs) => { assertOpen(); return this.saveManyInternal(t, rs, frame); },
      insertMany: (t, rs) => { assertOpen(); return this.saveManyInternal(t, rs, frame); },
      all: (t) => { assertOpen(); return this.allInternal(t, frame); },
      find: (t, q) => { assertOpen(); return this.findInternal(t, q, frame); },
      findOne: (t, q) => { assertOpen(); return this.findOneInternal(t, q, frame); },
      findById: (t, id) => { assertOpen(); return this.findByIdInternal(t, id, frame); },
      where: (t, f, op, v) => { assertOpen(); return this.whereInternal(t, f, op, v, frame); },
      query: (t, opts) => { assertOpen(); return this.queryInternal(t, opts, frame); },
      update: (t, id, p) => { assertOpen(); return this.updateInternal(t, id, p, frame); },
      updateWhere: (t, f, p) => { assertOpen(); return this.updateWhereInternal(t, f, p, frame); },
      upsert: (t, q, r) => { assertOpen(); return this.upsertInternal(t, q, r, frame); },
      delete: (t, id) => { assertOpen(); return this.deleteInternal(t, id, frame); },
      remove: (t, id) => { assertOpen(); return this.deleteInternal(t, id, frame); },
      deleteWhere: (t, f) => { assertOpen(); return this.deleteWhereInternal(t, f, frame); },
      clear: (t) => { assertOpen(); return this.clearInternal(t, frame); },
      truncate: (t) => { assertOpen(); return this.clearInternal(t, frame); },
      count: (t, f) => { assertOpen(); return this.findInternal(t, f, frame).length; },
      exists: (t, f) => { assertOpen(); return this.findInternal(t, f, frame).length > 0; },
      sum: (t, f, flt) => { assertOpen(); return this.sumInternal(t, f, flt, frame); },
      avg: (t, f, flt) => { assertOpen(); return this.avgInternal(t, f, flt, frame); },
      min: (t, f, flt) => { assertOpen(); return this.minInternal(t, f, flt, frame); },
      max: (t, f, flt) => { assertOpen(); return this.maxInternal(t, f, flt, frame); },
      distinct: (t, f) => { assertOpen(); return this.distinctInternal(t, f, frame); },
      groupBy: (t, f) => { assertOpen(); return this.groupByInternal(t, f, frame); },
      seed: (t, rs) => { assertOpen(); return this.seedInternal(t, rs, frame); },
      tables: () => { assertOpen(); return this.tablesInternal(frame); },
      listTables: () => { assertOpen(); return this.tablesInternal(frame); },
      dropTable: (t) => { assertOpen(); return this.dropTableInternal(t, frame); },
      schema: (t) => { assertOpen(); return this.schemaInternal(t, frame); },
      describe: (t) => { assertOpen(); return this.schemaInternal(t, frame); },
      stats: () => { assertOpen(); return this.statsInternal(frame); },
      export: (t) => { assertOpen(); return this.exportInternal(t, frame); },
      import: (t, d, o) => { assertOpen(); return this.importInternal(t, d, o, frame); },
      createIndex: (t, f) => { assertOpen(); return this.createIndexInternal(t, f, frame); },
      dropIndex: (t, f) => { assertOpen(); return this.dropIndexInternal(t, f, frame); },
      indexes: (t) => { assertOpen(); return this.indexesInternal(t, frame); },
      transaction: <T>(nestedAction: (tx: DbTransactionSession) => T): T => {
        assertOpen();
        return this.runSavepointTransaction(frame, nestedAction);
      },
    };
    return handle;
  }

  private runSavepointTransaction<T>(
    frame: TransactionFrame,
    action: (tx: DbTransactionSession) => T
  ): T {
    const savedOverlay = new Map(frame.overlay);
    const savedTableCache = new Map<string, Array<Record<string, unknown>>>();
    for (const [t, rows] of frame.tableCache.entries()) {
      savedTableCache.set(t, rows.map((r) => deepCloneJsonSafe(r)));
    }
    const savedIndexCache = new Map<string, IndexBundle>();
    for (const [t, bundle] of frame.indexCache.entries()) {
      savedIndexCache.set(t, this.cloneIndexBundle(bundle));
    }
    const savedPendingCount = frame.pendingEvents.length;

    const restoreSavepoint = () => {
      frame.overlay = savedOverlay;
      frame.tableCache = savedTableCache;
      frame.indexCache = savedIndexCache;
      frame.pendingEvents.length = savedPendingCount;
    };

    const childGuard = { settled: false };
    const childHandle = this.createScopedTxHandle(frame, childGuard);

    const prevSyncFrame = this.activeSyncFrame;
    this.activeSyncFrame = frame;
    let rawResult: T;
    try {
      rawResult = action(childHandle);
    } catch (err) {
      this.activeSyncFrame = prevSyncFrame;
      childGuard.settled = true;
      restoreSavepoint();
      throw err;
    }
    this.activeSyncFrame = prevSyncFrame;

    if (isPromiseLike(rawResult)) {
      return Promise.resolve(rawResult).then(
        (resolved) => {
          childGuard.settled = true;
          return resolved;
        },
        (err) => {
          childGuard.settled = true;
          restoreSavepoint();
          throw err;
        }
      ) as unknown as T;
    }

    childGuard.settled = true;
    return rawResult;
  }

  private commitRootFrame(frame: TransactionFrame): void {
    const preCommitBackup = new Map<string, string | null>();
    for (const key of frame.overlay.keys()) {
      preCommitBackup.set(key, this.wrapStorageOp('read', key, () => this.storage.getItem(key)));
    }

    const writtenKeys: string[] = [];
    try {
      for (const [key, val] of frame.overlay.entries()) {
        if (val === null) {
          this.wrapStorageOp('delete', key, () => this.storage.removeItem(key));
        } else {
          this.wrapStorageOp('write', key, () => this.storage.setItem(key, val));
        }
        writtenKeys.push(key);
      }
    } catch (commitErr) {
      const rollbackErrors: unknown[] = [];
      for (let i = writtenKeys.length - 1; i >= 0; i--) {
        const key = writtenKeys[i];
        const prev = preCommitBackup.get(key) ?? null;
        try {
          if (prev === null) {
            this.wrapStorageOp('delete', key, () => this.storage.removeItem(key));
          } else {
            this.wrapStorageOp('write', key, () => this.storage.setItem(key, prev));
          }
        } catch (rbErr) {
          rollbackErrors.push(rbErr);
        }
      }
      this.cache.clear();
      this.indexCache.clear();
      frame.settled = true;
      frame.pendingEvents.length = 0;

      if (rollbackErrors.length > 0) {
        throw new DatabaseTransactionError(
          `Transaction commit failed AND storage rollback encountered errors: ${rollbackErrors.map((e) => (e instanceof Error ? e.message : String(e))).join('; ')}. Commit error: ${commitErr instanceof Error ? commitErr.message : String(commitErr)}`,
          'ROLLBACK_FAILED',
          commitErr
        );
      }
      throw commitErr;
    }

    // Apply committed state into persistent memory cache & indexes
    const tablePrefix = `${this.namespace}table:`;
    const indexPrefix = `${this.namespace}index:`;
    for (const [key, val] of frame.overlay.entries()) {
      if (key.startsWith(tablePrefix)) {
        const tableName = key.slice(tablePrefix.length);
        if (val === null) {
          this.cache.delete(tableName);
          this.indexCache.delete(tableName);
        } else {
          const cachedRows = frame.tableCache.get(tableName);
          if (cachedRows) {
            this.cache.set(tableName, cachedRows.map((r) => deepCloneJsonSafe(r)));
          } else {
            this.cache.delete(tableName);
          }
        }
      } else if (key.startsWith(indexPrefix)) {
        const tableName = key.slice(indexPrefix.length);
        if (val === null) {
          this.indexCache.delete(tableName);
        } else {
          const cachedIdx = frame.indexCache.get(tableName);
          if (cachedIdx) {
            this.indexCache.set(tableName, this.cloneIndexBundle(cachedIdx));
          } else {
            this.indexCache.delete(tableName);
          }
        }
      }
    }
    for (const [t, bundle] of frame.indexCache.entries()) {
      if (!this.indexCache.has(t) && frame.tableCache.has(t)) {
        this.indexCache.set(t, this.cloneIndexBundle(bundle));
      }
    }

    const eventsToEmit = [...frame.pendingEvents];
    frame.pendingEvents.length = 0;
    frame.settled = true;

    for (const evt of eventsToEmit) {
      this.notifyListeners(evt, true);
    }
  }

  private rollbackRootFrame(frame: TransactionFrame): void {
    frame.settled = true;
    frame.overlay.clear();
    frame.tableCache.clear();
    frame.indexCache.clear();
    frame.pendingEvents.length = 0;
  }

  private executeRootTransactionBody<T>(action: (tx: DbTransactionSession) => T): T {
    const frame: TransactionFrame = {
      overlay: new Map(),
      tableCache: new Map(),
      indexCache: new Map(),
      pendingEvents: [],
      settled: false,
    };
    const rootGuard = { settled: false };
    const txHandle = this.createScopedTxHandle(frame, rootGuard);

    const prevSyncFrame = this.activeSyncFrame;
    this.activeSyncFrame = frame;
    let rawResult: T;
    try {
      rawResult = action(txHandle);
    } catch (err) {
      this.activeSyncFrame = prevSyncFrame;
      rootGuard.settled = true;
      this.rollbackRootFrame(frame);
      this.releaseMutex();
      throw err;
    }
    this.activeSyncFrame = prevSyncFrame;

    if (isPromiseLike(rawResult)) {
      return Promise.resolve(rawResult).then(
        (resolved) => {
          try {
            rootGuard.settled = true;
            this.commitRootFrame(frame);
            return resolved;
          } finally {
            this.releaseMutex();
          }
        },
        (err) => {
          try {
            rootGuard.settled = true;
            this.rollbackRootFrame(frame);
            throw err;
          } finally {
            this.releaseMutex();
          }
        }
      ) as unknown as T;
    }

    try {
      rootGuard.settled = true;
      this.commitRootFrame(frame);
      return rawResult;
    } finally {
      this.releaseMutex();
    }
  }

  transaction<T>(action: (tx: DbTransactionSession) => T): T {
    this.assertNotDestroyed();
    if (typeof action !== 'function') {
      throw new DatabaseTransactionError('transaction() requires a callback function.');
    }

    // Re-entrant synchronous nested call (e.g., db.transaction(() => db.transaction(...)))
    if (this.activeSyncFrame) {
      return this.runSavepointTransaction(this.activeSyncFrame, action);
    }

    // Fast synchronous path when mutex is uncontended (maintains backward compatibility
    // with synchronous db.transaction(tx => ...) callers while upgrading seamlessly
    // to async Promise settlement if the callback returns a Promise)
    if (!this.txMutexLocked) {
      this.txMutexLocked = true;
      return this.executeRootTransactionBody(action);
    }

    // Contended path: another async transaction holds the mutex; queue sequentially in FIFO order
    return this.acquireMutex().then(() =>
      this.executeRootTransactionBody(action)
    ) as unknown as T;
  }

  clearCache(): void {
    this.cache.clear();
    this.indexCache.clear();
  }

  destroy(): void {
    this.isDestroyed = true;
    this.listeners.clear();
    this.cache.clear();
    this.indexCache.clear();
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.close();
      } catch {
        // ignore
      }
      this.broadcastChannel = null;
    }
    if (this.storageListener && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', this.storageListener);
      this.storageListener = null;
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
