export const MODULES_STDLIB_SOURCE = `
  const BLOCKED_MOD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const MAX_DB_TABLES = 128;
  const MAX_DB_ROWS = 10000;
  const MAX_ROUTES = 64;
  const MAX_VISUALS = 50;
  const DB_STORAGE_PREFIX = "powerscript_db_v1:";
  const DB_TABLES_META_KEY = DB_STORAGE_PREFIX + "__tables__";
  const DB_BROADCAST_CHANNEL = "powerscript_db_realtime_v1";

  const isDbQuotaError = (err) => {
    if (!err || typeof err !== "object") return false;
    if (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED") return true;
    if (err.code === 22 || err.code === 1014 || err.code === "ENOSPC" || err.code === "EDQUOT" || err.code === "QUOTA_EXCEEDED") return true;
    return typeof err.message === "string" && /quota|space left|disk full/i.test(err.message);
  };

  // Persistent storage adapter (injected storage, browser localStorage, or memory fallback)
  const memoryDbStore = new Map();
  const getRawDbStorage = () => {
    if (ioHandler && ioHandler.dbStorage && typeof ioHandler.dbStorage.getItem === "function") {
      return ioHandler.dbStorage;
    }
    let hostLs = null;
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        hostLs = window.localStorage;
      } else if (typeof localStorage !== "undefined" && localStorage !== null) {
        hostLs = localStorage;
      }
    } catch (e) {
      throw new Error("STORAGE_UNAVAILABLE: Browser localStorage is blocked or inaccessible (" + (e && e.message ? e.message : String(e)) + ")");
    }
    if (hostLs) {
      return {
        getItem: (k) => {
          try {
            return hostLs.getItem(k);
          } catch (e) {
            throw new Error("STORAGE_READ_FAILED: Failed reading '" + k + "' from localStorage: " + (e && e.message ? e.message : String(e)));
          }
        },
        setItem: (k, v) => {
          try {
            hostLs.setItem(k, String(v));
          } catch (e) {
            if (isDbQuotaError(e)) {
              throw new Error("QUOTA_EXCEEDED: Storage quota exceeded while writing '" + k + "'");
            }
            throw new Error("STORAGE_WRITE_FAILED: Failed writing '" + k + "' to localStorage: " + (e && e.message ? e.message : String(e)));
          }
        },
        removeItem: (k) => {
          try {
            hostLs.removeItem(k);
          } catch (e) {
            throw new Error("STORAGE_DELETE_FAILED: Failed deleting '" + k + "' from localStorage: " + (e && e.message ? e.message : String(e)));
          }
        },
        keys: () => {
          try {
            if (typeof hostLs.length === "number" && typeof hostLs.key === "function") {
              const res = [];
              for (let i = 0; i < hostLs.length; i++) {
                const key = hostLs.key(i);
                if (key !== null) res.push(key);
              }
              return res;
            }
            return Object.keys(hostLs);
          } catch (e) {
            throw new Error("STORAGE_READ_FAILED: Failed listing keys from localStorage");
          }
        },
      };
    }
    return {
      getItem: (k) => (memoryDbStore.has(k) ? memoryDbStore.get(k) : null),
      setItem: (k, v) => { memoryDbStore.set(k, String(v)); },
      removeItem: (k) => { memoryDbStore.delete(k); },
      keys: () => Array.from(memoryDbStore.keys()),
    };
  };

  const rawStorage = getRawDbStorage();

  // Real-time Event Dispatcher & BroadcastChannel
  const dbListeners = new Map();
  let dbChannel = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      dbChannel = new BroadcastChannel(DB_BROADCAST_CHANNEL);
      dbChannel.onmessage = (msgEvent) => {
        const data = msgEvent.data;
        if (data && typeof data === "object" && data.event) {
          dispatchDbEvent(data.event, false);
        }
      };
    }
  } catch (e) {
    dbChannel = null;
  }

  const dispatchDbEvent = (event, broadcast = true) => {
    const tableListeners = dbListeners.get(event.table);
    if (tableListeners) {
      for (const fn of Array.from(tableListeners)) {
        try { fn(event); } catch (err) { console.error("[RealTimeDb]", err); }
      }
    }
    const wildcardListeners = dbListeners.get("*");
    if (wildcardListeners) {
      for (const fn of Array.from(wildcardListeners)) {
        try { fn(event); } catch (err) { console.error("[RealTimeDb]", err); }
      }
    }
    if (broadcast && dbChannel) {
      try {
        dbChannel.postMessage({ event });
      } catch (err) {
        // channel closed
      }
    }
  };

  const assertSafeModKey = (raw) => {
    const key = String(raw ?? "").trim();
    if (
      !key ||
      BLOCKED_MOD_KEYS.has(key) ||
      key.length > 96 ||
      key.includes("..") ||
      key.includes("/") ||
      key.includes("\\\\") ||
      key.includes("\\0") ||
      key.startsWith(".") ||
      key.endsWith(".") ||
      !/^[a-zA-Z0-9_\\-.:]+$/.test(key)
    ) {
      throw new Error(\`SecurityError: Unsafe identifier '\${key}' is blocked in database\`);
    }
    return key;
  };

  const assertModSerializable = (val, seen = new WeakSet(), path = "record") => {
    if (val === null || val === undefined) return;
    pprEngine.assertNotSecret(val, "db." + path);
    const t = typeof val;
    if (t === "string" || t === "number" || t === "boolean") return;
    if (t === "function" || t === "symbol" || t === "bigint") {
      throw new Error(\`SERIALIZATION_ERROR: Cannot serialize non-JSON \${t} at '\${path}'\`);
    }
    if (t === "object") {
      if (seen.has(val)) {
        throw new Error(\`SERIALIZATION_ERROR: Circular reference detected at '\${path}'\`);
      }
      seen.add(val);
      try {
        if (Array.isArray(val)) {
          for (let i = 0; i < val.length; i++) assertModSerializable(val[i], seen, \`\${path}[\${i}]\`);
        } else {
          for (const [k, v] of Object.entries(val)) {
            if (BLOCKED_MOD_KEYS.has(k)) {
              throw new Error(\`SecurityError: Blocked prototype key '\${k}' at '\${path}'\`);
            }
            assertModSerializable(v, seen, \`\${path}.\${k}\`);
          }
        }
      } finally {
        seen.delete(val);
      }
    }
  };

  const serializeModJson = (val, label) => {
    assertModSerializable(val, new WeakSet(), label);
    const json = JSON.stringify(val);
    if (typeof json !== "string") {
      throw new Error(\`SERIALIZATION_ERROR: Failed to serialize '\${label}'\`);
    }
    return json;
  };

  const deepCloneMod = (val) => JSON.parse(serializeModJson(val, "clone"));

  const cloneSafeRecord = (rec) => {
    if (typeof rec === "function" || typeof rec === "symbol" || typeof rec === "bigint") {
      throw new Error(\`SERIALIZATION_ERROR: Invalid database record type '\${typeof rec}'\`);
    }
    if (typeof rec !== "object" || rec === null || Array.isArray(rec)) {
      assertModSerializable(rec, new WeakSet(), "value");
      return { value: rec };
    }
    assertModSerializable(rec, new WeakSet(), "record");
    const out = {};
    for (const [k, v] of Object.entries(rec)) {
      if (BLOCKED_MOD_KEYS.has(k)) {
        throw new Error(\`SecurityError: Blocked prototype key '\${k}' in database record\`);
      }
      if (v !== undefined) out[k] = deepCloneMod(v);
    }
    return out;
  };

  const rawGetMod = (key, frame) => {
    if (frame && frame.overlay.has(key)) {
      return frame.overlay.get(key) ?? null;
    }
    return rawStorage.getItem(key);
  };

  const parseModJsonStrict = (raw, key) => {
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(\`CORRUPTED_DATA: Corrupted JSON at '\${key}': \${e && e.message ? e.message : String(e)}\`);
    }
  };

  const writeAtomicModKeys = (updates) => {
    const backup = new Map();
    for (const k of updates.keys()) {
      backup.set(k, rawStorage.getItem(k));
    }
    const written = [];
    try {
      for (const [k, v] of updates.entries()) {
        if (v === null) rawStorage.removeItem(k);
        else rawStorage.setItem(k, v);
        written.push(k);
      }
    } catch (writeErr) {
      const rbErrors = [];
      for (let i = written.length - 1; i >= 0; i--) {
        const k = written[i];
        const prev = backup.get(k) ?? null;
        try {
          if (prev === null) rawStorage.removeItem(k);
          else rawStorage.setItem(k, prev);
        } catch (rbErr) {
          rbErrors.push(rbErr && rbErr.message ? rbErr.message : String(rbErr));
        }
      }
      if (rbErrors.length > 0) {
        throw new Error(\`ROLLBACK_FAILED: Write failed and rollback errored: \${rbErrors.join("; ")}\`);
      }
      throw writeErr;
    }
  };

  const getKnownTablesSet = (frame) => {
    const raw = rawGetMod(DB_TABLES_META_KEY, frame);
    if (raw === null || raw === "") return new Set();
    const parsed = parseModJsonStrict(raw, DB_TABLES_META_KEY);
    if (!Array.isArray(parsed) || !parsed.every((t) => typeof t === "string")) {
      throw new Error(\`CORRUPTED_DATA: Corrupted table registry at '\${DB_TABLES_META_KEY}'\`);
    }
    return new Set(parsed);
  };

  const loadModIndexFields = (table, frame) => {
    const key = DB_STORAGE_PREFIX + "index:" + table;
    const raw = rawGetMod(key, frame);
    if (raw === null || raw === "") return [];
    const parsed = parseModJsonStrict(raw, key);
    if (!Array.isArray(parsed) || !parsed.every((f) => typeof f === "string" && !BLOCKED_MOD_KEYS.has(f))) {
      throw new Error(\`CORRUPTED_DATA: Corrupted index metadata for '\${table}'\`);
    }
    return Array.from(new Set(parsed));
  };

  const loadDbTable = (table, frame) => {
    const key = assertSafeModKey(table);
    if (frame && frame.tableCache.has(key)) {
      return frame.tableCache.get(key);
    }
    const storageKey = DB_STORAGE_PREFIX + "table:" + key;
    const raw = rawGetMod(storageKey, frame);
    if (raw === null || raw === "") {
      if (frame) frame.tableCache.set(key, []);
      return [];
    }
    const parsed = parseModJsonStrict(raw, storageKey);
    if (!Array.isArray(parsed)) {
      throw new Error(\`CORRUPTED_DATA: Table '\${key}' does not contain a valid JSON array\`);
    }
    const validated = [];
    for (let i = 0; i < parsed.length; i++) {
      const row = parsed[i];
      if (typeof row !== "object" || row === null || Array.isArray(row)) {
        throw new Error(\`CORRUPTED_DATA: Invalid row at index \${i} in table '\${key}'\`);
      }
      const clean = {};
      for (const [rk, rv] of Object.entries(row)) {
        if (BLOCKED_MOD_KEYS.has(rk)) {
          throw new Error(\`CORRUPTED_DATA: Forbidden key '\${rk}' in table '\${key}'\`);
        }
        clean[rk] = rv;
      }
      validated.push(clean);
    }
    if (frame) frame.tableCache.set(key, validated);
    return validated;
  };

  const persistDbTable = (table, rows, frame) => {
    const key = assertSafeModKey(table);
    const known = getKnownTablesSet(frame);
    if (!known.has(key)) {
      if (known.size >= MAX_DB_TABLES) {
        throw new Error(\`SecurityError: Maximum database table limit (\${MAX_DB_TABLES}) reached\`);
      }
      known.add(key);
    }
    const serialized = serializeModJson(rows, \`table:\${key}\`);
    const indexFields = loadModIndexFields(key, frame);
    const metaJson = serializeModJson({
      updatedAt: new Date().toISOString(),
      rowCount: rows.length,
      sizeBytes: serialized.length,
    }, \`meta:\${key}\`);
    const tablesJson = serializeModJson(Array.from(known), "__tables__");

    const updates = new Map([
      [DB_STORAGE_PREFIX + "table:" + key, serialized],
      [DB_STORAGE_PREFIX + "meta:" + key, metaJson],
      [DB_TABLES_META_KEY, tablesJson],
    ]);
    if (indexFields.length > 0) {
      updates.set(DB_STORAGE_PREFIX + "index:" + key, serializeModJson(indexFields, \`index:\${key}\`));
    }
    if (frame) {
      for (const [uk, uv] of updates.entries()) frame.overlay.set(uk, uv);
      frame.tableCache.set(key, rows);
    } else {
      writeAtomicModKeys(updates);
    }
  };

  const emitModOrQueueEvent = (event, frame) => {
    if (frame) {
      frame.pendingEvents.push(event);
      return;
    }
    dispatchDbEvent(event, true);
  };

  const matchesFilter = (row, filter) => {
    if (filter === undefined || filter === null) return true;
    if (typeof filter === "function") {
      try { return Boolean(filter(row)); } catch (e) { return false; }
    }
    if (typeof filter !== "object" || filter === null) {
      return row.id === filter;
    }

    if (Array.isArray(filter.$or)) {
      return filter.$or.some((sub) => matchesFilter(row, sub));
    }
    if (Array.isArray(filter.$and)) {
      return filter.$and.every((sub) => matchesFilter(row, sub));
    }
    if (filter.$not !== undefined) {
      return !matchesFilter(row, filter.$not);
    }

    for (const [k, expected] of Object.entries(filter)) {
      if (BLOCKED_MOD_KEYS.has(k) || k.startsWith("$")) continue;
      const actual = row[k];
      if (expected !== null && typeof expected === "object" && !Array.isArray(expected)) {
        for (const [op, opVal] of Object.entries(expected)) {
          switch (op) {
            case "$eq": if (actual !== opVal) return false; break;
            case "$ne": if (actual === opVal) return false; break;
            case "$gt": if (!(Number(actual) > Number(opVal))) return false; break;
            case "$gte": if (!(Number(actual) >= Number(opVal))) return false; break;
            case "$lt": if (!(Number(actual) < Number(opVal))) return false; break;
            case "$lte": if (!(Number(actual) <= Number(opVal))) return false; break;
            case "$in": if (!Array.isArray(opVal) || !opVal.includes(actual)) return false; break;
            case "$nin": if (Array.isArray(opVal) && opVal.includes(actual)) return false; break;
            case "$contains": {
              const actStr = String(actual ?? "").toLowerCase();
              const expStr = String(opVal ?? "").toLowerCase();
              if (!actStr.includes(expStr)) return false;
              break;
            }
            case "$startsWith": if (!String(actual ?? "").startsWith(String(opVal ?? ""))) return false; break;
            case "$endsWith": if (!String(actual ?? "").endsWith(String(opVal ?? ""))) return false; break;
            case "$regex": {
              try {
                if (!new RegExp(String(opVal), "i").test(String(actual ?? ""))) return false;
              } catch (e) { return false; }
              break;
            }
            case "$exists": {
              const has = actual !== undefined && actual !== null;
              if (Boolean(opVal) !== has) return false;
              break;
            }
            default: if (actual !== opVal) return false;
          }
        }
      } else {
        if (actual !== expected) return false;
      }
    }
    return true;
  };

  let txMutexLocked = false;
  const txWaitQueue = [];
  let activeSyncTxFrame = null;

  const acquireModTxMutex = () => {
    if (!txMutexLocked) {
      txMutexLocked = true;
      return Promise.resolve();
    }
    return new Promise((resolve) => txWaitQueue.push(resolve));
  };

  const releaseModTxMutex = () => {
    const next = txWaitQueue.shift();
    if (next) next();
    else txMutexLocked = false;
  };

  const createModDbInterface = (boundFrame, localGuard) => {
    const resolveFrame = () => {
      if (boundFrame) {
        if (boundFrame.settled || (localGuard && localGuard.settled)) {
          throw new Error("TRANSACTION_ERROR: Cannot use transaction handle after transaction settled");
        }
        return boundFrame;
      }
      return activeSyncTxFrame;
    };

    const api = Object.freeze({
      save: (table, record) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const rows = loadDbTable(key, frame).map((r) => ({ ...r }));
        if (rows.length >= MAX_DB_ROWS) {
          throw new Error(\`SecurityError: DB table row limit (\${MAX_DB_ROWS}) exceeded for '\${key}'\`);
        }
        const copy = cloneSafeRecord(record);
        const nowIso = new Date().toISOString();
        if (copy.id === undefined) {
          let maxId = 0;
          for (const r of rows) {
            if (typeof r.id === "number" && r.id > maxId) maxId = r.id;
          }
          copy.id = maxId + 1;
        }
        if (copy.created_at === undefined) copy.created_at = nowIso;
        copy.updated_at = nowIso;

        rows.push(copy);
        persistDbTable(key, rows, frame);
        emitModOrQueueEvent({
          type: "insert",
          table: key,
          record: deepCloneMod(copy),
          id: copy.id,
          timestamp: Date.now(),
        }, frame);

        return deepCloneMod(copy);
      },
      insert: (table, record) => api.save(table, record),

      saveMany: (table, records) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        if (!Array.isArray(records)) {
          throw new Error(\`VALIDATION_ERROR: saveMany expects an array for table '\${key}'\`);
        }
        const rows = loadDbTable(key, frame).map((r) => ({ ...r }));
        if (rows.length + records.length > MAX_DB_ROWS) {
          throw new Error(\`SecurityError: DB table row limit (\${MAX_DB_ROWS}) exceeded for '\${key}'\`);
        }
        let maxId = 0;
        for (const r of rows) {
          if (typeof r.id === "number" && r.id > maxId) maxId = r.id;
        }
        const nowIso = new Date().toISOString();
        const saved = [];
        for (const rec of records) {
          const copy = cloneSafeRecord(rec);
          if (copy.id === undefined) copy.id = ++maxId;
          if (copy.created_at === undefined) copy.created_at = nowIso;
          copy.updated_at = nowIso;
          rows.push(copy);
          saved.push(copy);
        }
        persistDbTable(key, rows, frame);
        emitModOrQueueEvent({
          type: "batch",
          table: key,
          records: saved.map((r) => deepCloneMod(r)),
          timestamp: Date.now(),
        }, frame);
        return saved.map((r) => deepCloneMod(r));
      },
      insertMany: (table, records) => api.saveMany(table, records),

      all: (table) => loadDbTable(table, resolveFrame()).map((r) => deepCloneMod(r)),

      find: (table, queryOrFn = undefined) => {
        const rows = loadDbTable(table, resolveFrame());
        if (queryOrFn === undefined || queryOrFn === null) return rows.map((r) => deepCloneMod(r));
        return rows.filter((r) => matchesFilter(r, queryOrFn)).map((r) => deepCloneMod(r));
      },

      findOne: (table, queryOrFn) => api.find(table, queryOrFn)[0] ?? null,

      findById: (table, id) => {
        const rows = loadDbTable(table, resolveFrame());
        const found = rows.find((r) => r.id === id);
        return found ? deepCloneMod(found) : null;
      },

      where: (table, field, op, val) => {
        const cleanField = String(field ?? "").trim();
        if (BLOCKED_MOD_KEYS.has(cleanField)) return [];
        let opKey = "$eq";
        switch (op) {
          case "==": case "=": opKey = "$eq"; break;
          case "!=": case "<>": opKey = "$ne"; break;
          case ">": opKey = "$gt"; break;
          case ">=": opKey = "$gte"; break;
          case "<": opKey = "$lt"; break;
          case "<=": opKey = "$lte"; break;
          case "in": opKey = "$in"; break;
          case "contains": case "like": opKey = "$contains"; break;
          default: opKey = "$eq";
        }
        return api.find(table, { [cleanField]: { [opKey]: val } });
      },

      query: (table, options = {}) => {
        let results = api.find(table, options.filter);
        if (options.sort) {
          const sortConf = [];
          if (typeof options.sort === "string") {
            for (const p of options.sort.split(",").map((s) => s.trim())) {
              if (p.startsWith("-")) sortConf.push({ field: p.slice(1), desc: true });
              else if (p.endsWith(" desc") || p.endsWith(" DESC")) sortConf.push({ field: p.slice(0, -5).trim(), desc: true });
              else sortConf.push({ field: p.replace(/\\s+(asc|ASC)$/, ""), desc: false });
            }
          } else if (typeof options.sort === "object") {
            if ("field" in options.sort) {
              sortConf.push({ field: options.sort.field, desc: options.sort.order === "desc" });
            } else {
              for (const [k, dir] of Object.entries(options.sort)) {
                sortConf.push({ field: k, desc: dir === "desc" || dir === -1 });
              }
            }
          }
          if (sortConf.length > 0) {
            results.sort((a, b) => {
              for (const { field, desc } of sortConf) {
                const va = a[field], vb = b[field];
                if (va === vb) continue;
                if (va === undefined || va === null) return desc ? 1 : -1;
                if (vb === undefined || vb === null) return desc ? -1 : 1;
                if (typeof va === "number" && typeof vb === "number") return desc ? vb - va : va - vb;
                const cmp = String(va).localeCompare(String(vb));
                if (cmp !== 0) return desc ? -cmp : cmp;
              }
              return 0;
            });
          }
        }
        const offset = typeof options.offset === "number" && options.offset > 0 ? options.offset : 0;
        if (offset > 0) results = results.slice(offset);
        if (typeof options.limit === "number" && options.limit >= 0) results = results.slice(0, options.limit);
        if (Array.isArray(options.select) && options.select.length > 0) {
          const allowed = new Set(options.select.filter((k) => !BLOCKED_MOD_KEYS.has(k)));
          results = results.map((row) => {
            const proj = {};
            for (const k of allowed) { if (k in row) proj[k] = row[k]; }
            return proj;
          });
        }
        return results;
      },

      update: (table, id, patch) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const rows = loadDbTable(key, frame).map((r) => ({ ...r }));
        const idx = rows.findIndex((r) => r.id === id);
        if (idx === -1) return null;

        const oldRecord = deepCloneMod(rows[idx]);
        const cleanPatch = cloneSafeRecord(patch);
        delete cleanPatch.id;
        delete cleanPatch.created_at;
        cleanPatch.updated_at = new Date().toISOString();

        const updated = { ...oldRecord, ...cleanPatch };
        rows[idx] = updated;
        persistDbTable(key, rows, frame);

        emitModOrQueueEvent({
          type: "update",
          table: key,
          record: deepCloneMod(updated),
          oldRecord,
          id,
          timestamp: Date.now(),
        }, frame);

        return deepCloneMod(updated);
      },

      updateWhere: (table, filter, patch) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const rows = loadDbTable(key, frame).map((r) => ({ ...r }));
        const cleanPatch = cloneSafeRecord(patch);
        delete cleanPatch.id;
        delete cleanPatch.created_at;
        cleanPatch.updated_at = new Date().toISOString();

        let count = 0;
        const updatedList = [];
        for (let i = 0; i < rows.length; i++) {
          if (matchesFilter(rows[i], filter)) {
            rows[i] = { ...rows[i], ...deepCloneMod(cleanPatch) };
            updatedList.push(deepCloneMod(rows[i]));
            count += 1;
          }
        }
        if (count > 0) {
          persistDbTable(key, rows, frame);
          emitModOrQueueEvent({
            type: "batch",
            table: key,
            records: updatedList,
            timestamp: Date.now(),
          }, frame);
        }
        return count;
      },

      upsert: (table, query, record) => {
        const existing = api.findOne(table, query);
        if (existing) {
          const updated = api.update(table, existing.id, record);
          return { record: updated ?? existing, upserted: false };
        }
        const combined = {
          ...(typeof query === "object" && query !== null ? query : {}),
          ...(typeof record === "object" && record !== null ? record : {}),
        };
        const saved = api.save(table, combined);
        return { record: saved, upserted: true };
      },

      delete: (table, id) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const rows = loadDbTable(key, frame);
        const target = rows.find((r) => r.id === id);
        if (!target) return false;

        const next = rows.filter((r) => r.id !== id).map((r) => ({ ...r }));
        persistDbTable(key, next, frame);

        emitModOrQueueEvent({
          type: "delete",
          table: key,
          record: deepCloneMod(target),
          id,
          timestamp: Date.now(),
        }, frame);

        return true;
      },
      remove: (table, id) => api.delete(table, id),

      deleteWhere: (table, filter) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const rows = loadDbTable(key, frame);
        const kept = [];
        const removed = [];
        for (const r of rows) {
          if (matchesFilter(r, filter)) removed.push(deepCloneMod(r));
          else kept.push({ ...r });
        }
        if (removed.length > 0) {
          persistDbTable(key, kept, frame);
          emitModOrQueueEvent({
            type: "batch",
            table: key,
            records: removed,
            timestamp: Date.now(),
          }, frame);
        }
        return removed.length;
      },

      clear: (table) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        persistDbTable(key, [], frame);
        emitModOrQueueEvent({
          type: "clear",
          table: key,
          timestamp: Date.now(),
        }, frame);
        return true;
      },
      truncate: (table) => api.clear(table),

      count: (table, filter = undefined) => api.find(table, filter).length,
      exists: (table, filter = undefined) => api.find(table, filter).length > 0,

      sum: (table, field, filter = undefined) => {
        const k = String(field ?? "").trim();
        if (BLOCKED_MOD_KEYS.has(k)) return 0;
        return api.find(table, filter).reduce((acc, r) => acc + (Number(r[k]) || 0), 0);
      },
      avg: (table, field, filter = undefined) => {
        const rows = api.find(table, filter);
        if (rows.length === 0) return 0;
        return api.sum(table, field, filter) / rows.length;
      },
      min: (table, field, filter = undefined) => {
        const k = String(field ?? "").trim();
        if (BLOCKED_MOD_KEYS.has(k)) return null;
        const rows = api.find(table, filter);
        if (rows.length === 0) return null;
        let minVal = Infinity;
        for (const r of rows) {
          const v = Number(r[k]);
          if (!Number.isNaN(v) && v < minVal) minVal = v;
        }
        return minVal === Infinity ? null : minVal;
      },
      max: (table, field, filter = undefined) => {
        const k = String(field ?? "").trim();
        if (BLOCKED_MOD_KEYS.has(k)) return null;
        const rows = api.find(table, filter);
        if (rows.length === 0) return null;
        let maxVal = -Infinity;
        for (const r of rows) {
          const v = Number(r[k]);
          if (!Number.isNaN(v) && v > maxVal) maxVal = v;
        }
        return maxVal === -Infinity ? null : maxVal;
      },
      distinct: (table, field) => {
        const k = String(field ?? "").trim();
        if (BLOCKED_MOD_KEYS.has(k)) return [];
        const rows = loadDbTable(table, resolveFrame());
        const set = new Set();
        const out = [];
        for (const r of rows) {
          const v = r[k];
          if (v !== undefined && !set.has(v)) {
            set.add(v);
            out.push(v);
          }
        }
        return out;
      },
      groupBy: (table, field) => {
        const k = String(field ?? "").trim();
        if (BLOCKED_MOD_KEYS.has(k)) return {};
        const rows = loadDbTable(table, resolveFrame());
        const groups = {};
        for (const r of rows) {
          const key = String(r[k] ?? "null");
          if (!groups[key]) groups[key] = [];
          groups[key].push(deepCloneMod(r));
        }
        return groups;
      },

      seed: (table, records) => {
        const rows = loadDbTable(table, resolveFrame());
        if (rows.length > 0) return 0;
        api.saveMany(table, records);
        return Array.isArray(records) ? records.length : 0;
      },

      createIndex: (table, field) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const f = String(field ?? "").trim();
        if (!f || BLOCKED_MOD_KEYS.has(f)) throw new Error(\`SecurityError: Invalid index field '\${f}'\`);
        loadDbTable(key, frame);
        const fields = loadModIndexFields(key, frame);
        if (!fields.includes(f)) fields.push(f);
        const known = getKnownTablesSet(frame);
        if (!known.has(key)) {
          if (known.size >= MAX_DB_TABLES) throw new Error(\`SecurityError: Maximum table limit (\${MAX_DB_TABLES}) reached\`);
          known.add(key);
        }
        const updates = new Map([
          [DB_STORAGE_PREFIX + "index:" + key, serializeModJson(fields, \`index:\${key}\`)],
          [DB_TABLES_META_KEY, serializeModJson(Array.from(known), "__tables__")],
        ]);
        if (frame) {
          for (const [uk, uv] of updates.entries()) frame.overlay.set(uk, uv);
        } else {
          writeAtomicModKeys(updates);
        }
        return [...fields];
      },
      dropIndex: (table, field) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const f = String(field ?? "").trim();
        const existing = loadModIndexFields(key, frame);
        const next = existing.filter((x) => x !== f);
        if (next.length === existing.length) return false;
        const updates = new Map([
          [DB_STORAGE_PREFIX + "index:" + key, next.length > 0 ? serializeModJson(next, \`index:\${key}\`) : null],
        ]);
        if (frame) {
          for (const [uk, uv] of updates.entries()) frame.overlay.set(uk, uv);
        } else {
          writeAtomicModKeys(updates);
        }
        return true;
      },
      indexes: (table) => loadModIndexFields(assertSafeModKey(table), resolveFrame()),

      subscribe: (table, callback) => {
        const key = table === "*" ? "*" : assertSafeModKey(table);
        if (!dbListeners.has(key)) dbListeners.set(key, new Set());
        dbListeners.get(key).add(callback);
        return () => {
          const set = dbListeners.get(key);
          if (set) {
            set.delete(callback);
            if (set.size === 0) dbListeners.delete(key);
          }
        };
      },
      on: (table, callback) => api.subscribe(table, callback),

      unsubscribe: (table, callback) => {
        const key = table === "*" ? "*" : assertSafeModKey(table);
        const set = dbListeners.get(key);
        if (set) {
          set.delete(callback);
          if (set.size === 0) dbListeners.delete(key);
        }
      },
      off: (table, callback) => api.unsubscribe(table, callback),

      liveQuery: (table, queryOrFn, callback) => {
        const key = assertSafeModKey(table);
        callback(api.find(key, queryOrFn));
        return api.subscribe(key, () => {
          callback(api.find(key, queryOrFn));
        });
      },

      transaction: (action) => {
        if (typeof action !== "function") {
          throw new Error("TRANSACTION_ERROR: transaction() requires a callback function");
        }
        const runInSavepoint = (frame, fn) => {
          const savedOverlay = new Map(frame.overlay);
          const savedTableCache = new Map();
          for (const [tk, tv] of frame.tableCache.entries()) {
            savedTableCache.set(tk, tv.map((r) => deepCloneMod(r)));
          }
          const savedEventsLen = frame.pendingEvents.length;
          const restoreSp = () => {
            frame.overlay = savedOverlay;
            frame.tableCache = savedTableCache;
            frame.pendingEvents.length = savedEventsLen;
          };
          const guard = { settled: false };
          const childTx = createModDbInterface(frame, guard);
          const prevSync = activeSyncTxFrame;
          activeSyncTxFrame = frame;
          let res;
          try {
            res = fn(childTx);
          } catch (err) {
            activeSyncTxFrame = prevSync;
            guard.settled = true;
            restoreSp();
            throw err;
          }
          activeSyncTxFrame = prevSync;
          if (res !== null && (typeof res === "object" || typeof res === "function") && typeof res.then === "function") {
            return Promise.resolve(res).then(
              (resolved) => { guard.settled = true; return resolved; },
              (err) => { guard.settled = true; restoreSp(); throw err; }
            );
          }
          guard.settled = true;
          return res;
        };

        const runRoot = (fn) => {
          const frame = { overlay: new Map(), tableCache: new Map(), pendingEvents: [], settled: false };
          const guard = { settled: false };
          const rootTx = createModDbInterface(frame, guard);
          const commitFrame = () => {
            try {
              writeAtomicModKeys(frame.overlay);
            } catch (err) {
              frame.settled = true;
              frame.pendingEvents.length = 0;
              throw err;
            }
            const toEmit = [...frame.pendingEvents];
            frame.pendingEvents.length = 0;
            frame.settled = true;
            for (const evt of toEmit) dispatchDbEvent(evt, true);
          };
          const rollbackFrame = () => {
            frame.settled = true;
            frame.overlay.clear();
            frame.tableCache.clear();
            frame.pendingEvents.length = 0;
          };
          const prevSync = activeSyncTxFrame;
          activeSyncTxFrame = frame;
          let res;
          try {
            res = fn(rootTx);
          } catch (err) {
            activeSyncTxFrame = prevSync;
            guard.settled = true;
            rollbackFrame();
            releaseModTxMutex();
            throw err;
          }
          activeSyncTxFrame = prevSync;
          if (res !== null && (typeof res === "object" || typeof res === "function") && typeof res.then === "function") {
            return Promise.resolve(res).then(
              (resolved) => {
                try {
                  guard.settled = true;
                  commitFrame();
                  return resolved;
                } finally {
                  releaseModTxMutex();
                }
              },
              (err) => {
                try {
                  guard.settled = true;
                  rollbackFrame();
                  throw err;
                } finally {
                  releaseModTxMutex();
                }
              }
            );
          }
          try {
            guard.settled = true;
            commitFrame();
            return res;
          } finally {
            releaseModTxMutex();
          }
        };

        if (boundFrame) {
          resolveFrame();
          return runInSavepoint(boundFrame, action);
        }
        if (activeSyncTxFrame) {
          return runInSavepoint(activeSyncTxFrame, action);
        }
        if (!txMutexLocked) {
          txMutexLocked = true;
          return runRoot(action);
        }
        return acquireModTxMutex().then(() => runRoot(action));
      },

      tables: () => Array.from(getKnownTablesSet(resolveFrame())).sort(),
      listTables: () => api.tables(),

      dropTable: (table) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const known = getKnownTablesSet(frame);
        known.delete(key);
        const updates = new Map([
          [DB_STORAGE_PREFIX + "table:" + key, null],
          [DB_STORAGE_PREFIX + "meta:" + key, null],
          [DB_STORAGE_PREFIX + "index:" + key, null],
          [DB_TABLES_META_KEY, serializeModJson(Array.from(known), "__tables__")],
        ]);
        if (frame) {
          for (const [uk, uv] of updates.entries()) frame.overlay.set(uk, uv);
          frame.tableCache.delete(key);
        } else {
          writeAtomicModKeys(updates);
        }
        emitModOrQueueEvent({
          type: "clear",
          table: key,
          timestamp: Date.now(),
        }, frame);
        return true;
      },

      schema: (table) => {
        const frame = resolveFrame();
        const key = assertSafeModKey(table);
        const rows = loadDbTable(key, frame);
        const fields = new Set();
        for (const r of rows) {
          for (const k of Object.keys(r)) {
            if (!BLOCKED_MOD_KEYS.has(k)) fields.add(k);
          }
        }
        let updatedAt = null;
        let sizeBytes = 0;
        const metaKey = DB_STORAGE_PREFIX + "meta:" + key;
        const raw = rawGetMod(metaKey, frame);
        if (raw !== null && raw !== "") {
          const m = parseModJsonStrict(raw, metaKey);
          updatedAt = m.updatedAt ?? null;
          sizeBytes = Number(m.sizeBytes ?? 0);
        }
        return {
          table: key,
          rowCount: rows.length,
          fields: Array.from(fields),
          updatedAt,
          sizeBytes,
          indexes: loadModIndexFields(key, frame),
        };
      },
      describe: (table) => api.schema(table),

      stats: () => {
        const tableNames = api.tables();
        let totalRows = 0;
        let totalBytes = 0;
        const list = tableNames.map((name) => {
          const s = api.schema(name);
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
          tables: list,
        };
      },

      export: (table = undefined) => {
        if (table) {
          const key = assertSafeModKey(table);
          return { [key]: api.all(key) };
        }
        const out = {};
        for (const t of api.tables()) {
          out[t] = api.all(t);
        }
        return out;
      },

      import: (table, data, options = {}) => {
        const key = assertSafeModKey(table);
        const mode = options.mode ?? "replace";
        if (!Array.isArray(data)) {
          throw new Error(\`Invalid import data for table '\${key}': expected an array\`);
        }
        const frame = resolveFrame();
        if (!frame) {
          return api.transaction((tx) => tx.import(key, data, options));
        }
        if (mode === "replace") {
          api.clear(key);
        }
        api.saveMany(key, data);
        return data.length;
      },
    });

    return api;
  };

  const dbLib = createModDbInterface(null, null);

  const registeredRoutes = [];
  const registerRouteSafe = (method, path, handler) => {
    if (registeredRoutes.length >= MAX_ROUTES) {
      throw new Error(\`SecurityError: Maximum registered routes (\${MAX_ROUTES}) exceeded\`);
    }
    const cleanPath = String(path ?? "");
    if (!cleanPath.startsWith("/") || cleanPath.length > 256) {
      throw new Error("SecurityError: Server route path must start with '/' and be <= 256 chars");
    }
    registeredRoutes.push({ method: String(method).toUpperCase(), path: cleanPath, handler });
    return true;
  };

  const serverLib = Object.freeze({
    get: (path, handler) => registerRouteSafe("GET", path, handler),
    post: (path, handler) => registerRouteSafe("POST", path, handler),
    route: (method, path, handler) => registerRouteSafe(method, path, handler),
    request: (methodOrOpts, path, body = null) => {
      if (methodOrOpts && typeof methodOrOpts === "object" && !Array.isArray(methodOrOpts) && path === undefined) {
        const opts = methodOrOpts;
        pprEngine.assertNotSecret(opts.url, "server.request(url)");
        pprEngine.assertNotSecret(opts.method, "server.request(method)");
        pprEngine.assertNotSecret(opts.headers, "server.request(headers)");
        pprEngine.assertNotSecret(opts.body, "server.request(body)");
        pprEngine.assertNotSecret(opts.credentials, "server.request(credentials)");
        const rawUrl = String(opts.url ?? "").trim();
        let parsed;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return Promise.reject(new Error(\`SecurityError: Invalid server.request URL '\${rawUrl}'\`));
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return Promise.reject(new Error(\`SecurityError: Blocked server.request protocol '\${parsed.protocol}'\`));
        }
        if (parsed.username || parsed.password) {
          return Promise.reject(new Error("SecurityError: Embedded URL credentials are blocked in server.request()"));
        }
        if (!Object.prototype.hasOwnProperty.call(opts, "authorization") || opts.authorization === undefined) {
          return Promise.reject(new Error("SecurityError: Authorized server.request({ url, authorization }) requires a protected secret authorization handle."));
        }
        let rawAuth;
        try {
          rawAuth = pprEngine.revealForAuthorizedOp(opts.authorization, ["network"], parsed.toString());
        } catch (err) {
          return Promise.reject(pprEngine.scrubError(err));
        }
        const authFetchFn = typeof __ejs_host_authorized_fetch === "function" ? __ejs_host_authorized_fetch : null;
        if (!authFetchFn) {
          return Promise.reject(new Error("SecurityError: Authorized outbound server.request() is unavailable in this execution environment."));
        }
        return Promise.resolve(
          authFetchFn(
            parsed.toString(),
            {
              method: opts.method !== undefined ? String(opts.method) : "GET",
              headers: opts.headers && typeof opts.headers === "object" ? opts.headers : undefined,
              body: opts.body,
              credentials: opts.credentials,
            },
            rawAuth
          )
        ).catch((err) => {
          throw pprEngine.scrubError(err);
        });
      }
      pprEngine.assertNotSecret(methodOrOpts, "server.request(method)");
      pprEngine.assertNotSecret(path, "server.request(path)");
      pprEngine.assertNotSecret(body, "server.request(body)");
      const m = String(methodOrOpts).toUpperCase();
      const p = String(path);
      const route = registeredRoutes.find((r) => r.method === m && r.path === p);
      if (!route) {
        return { status: 404, body: { error: \`Route \${m} \${p} not found\` } };
      }
      const req = { method: m, path: p, body };
      const result = route.handler(req);
      if (result && typeof result.then === "function") {
        return result.then((resolved) => ({ status: 200, body: resolved }));
      }
      return { status: 200, body: result };
    },
    routes: () => registeredRoutes.map((r) => \`\${r.method} \${r.path}\`),
    start: (port = 3000) => {
      const summary = registeredRoutes.map((r) => \`\${r.method} \${r.path}\`).join(", ") || "no routes";
      console.log(\`[server] EasyJS HTTP server listening on http://localhost:\${port} (\${summary})\`);
      if (ioHandler && typeof ioHandler.onServerStart === "function") {
        ioHandler.onServerStart(port, registeredRoutes.map((r) => ({ method: r.method, path: r.path })));
      }
      return { port, routes: serverLib.routes() };
    },
    clear: () => {
      registeredRoutes.length = 0;
      return true;
    },
  });

  const visualOutputs = [];
  const emitVisual = (item) => {
    if (visualOutputs.length >= MAX_VISUALS) {
      throw new Error(\`SecurityError: Visual output quota (\${MAX_VISUALS}) exceeded\`);
    }
    visualOutputs.push(item);
    if (ioHandler && typeof ioHandler.onVisual === "function") {
      ioHandler.onVisual(item);
    }
    return item;
  };

  const uiLib = Object.freeze({
    html: (markup) => emitVisual({ kind: "html", content: sanitizeYourGuiHtml(markup) }),
    card: (title, body, footer = "") =>
      emitVisual({ kind: "card", title: formatVal(title), body: formatVal(body), footer: footer ? formatVal(footer) : "" }),
    table: (rows = [], columns = undefined) => {
      const safeRows = Array.isArray(rows) ? rows.slice(0, 500) : [];
      const cols = Array.isArray(columns)
        ? columns.slice(0, 50)
        : safeRows.length > 0 && typeof safeRows[0] === "object" && safeRows[0] !== null
          ? Object.keys(safeRows[0]).slice(0, 50)
          : ["value"];
      return emitVisual({ kind: "table", columns: cols, rows: safeRows });
    },
    chart: (title, data = [], chartType = "bar") => {
      const items = Array.isArray(data)
        ? data.slice(0, 200).map((d, i) =>
            typeof d === "object" && d !== null
              ? { label: String(d.label ?? d.name ?? \`Item \${i + 1}\`), value: Number(d.value ?? d.y ?? 0) }
              : { label: \`#\${i + 1}\`, value: Number(d) }
          )
        : Object.entries(data || {}).slice(0, 200).map(([k, v]) => ({ label: String(k), value: Number(v) }));
      return emitVisual({ kind: "chart", title: formatVal(title), chartType: String(chartType), data: items });
    },
    clear: () => {
      visualOutputs.length = 0;
      return true;
    },
  });

  const httpLib = Object.freeze({
    get: async (url) => fetchData(url, { method: "GET" }),
    post: async (url, payload) =>
      fetchData(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: typeof payload === "string" ? payload : JSON.stringify(payload),
      }),
  });

  const installedPackages = new Map();
  const PACKAGE_REGISTRY = {
    validator: {
      name: "validator",
      version: "1.2.0",
      description: "Email, URL, and numeric validation helpers",
      exports: {
        isEmail: (s) => /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(String(s)),
        isUrl: (s) => /^https?:\\/\\/.+/.test(String(s)),
        isNumeric: (s) => !Number.isNaN(Number(s)) && String(s).trim() !== "",
      },
    },
    stats: {
      name: "stats",
      version: "1.0.4",
      description: "Descriptive statistics: mean, median, variance",
      exports: {
        mean: (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0),
        median: (arr) => {
          if (!arr.length) return 0;
          const sorted = [...arr].sort((a, b) => a - b);
          const mid = Math.floor(sorted.length / 2);
          return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        },
        variance: (arr) => {
          if (!arr.length) return 0;
          const m = arr.reduce((a, b) => a + b, 0) / arr.length;
          return arr.reduce((acc, v) => acc + (v - m) ** 2, 0) / arr.length;
        },
      },
    },
    csv: {
      name: "csv",
      version: "1.1.0",
      description: "Parse and stringify CSV data",
      exports: {
        parse: (text) =>
          String(text)
            .trim()
            .split(/\\r?\\n/)
            .map((line) => line.split(",").map((c) => c.trim())),
        stringify: (rows) => rows.map((r) => r.join(",")).join("\\n"),
      },
    },
    colors: {
      name: "colors",
      version: "2.0.0",
      description: "Hex/RGB color utilities",
      exports: {
        hexToRgb: (hex) => {
          const clean = String(hex).replace("#", "");
          return {
            r: parseInt(clean.slice(0, 2), 16) || 0,
            g: parseInt(clean.slice(2, 4), 16) || 0,
            b: parseInt(clean.slice(4, 6), 16) || 0,
          };
        },
      },
    },
  };

  const pkgLib = Object.freeze({
    install: (name) => {
      const key = String(name);
      const entry = PACKAGE_REGISTRY[key];
      if (!entry) {
        throw new Error(\`PackageError: Package '\${key}' not found in EasyJS registry (available: \${Object.keys(PACKAGE_REGISTRY).join(", ")})\`);
      }
      installedPackages.set(key, entry);
      console.log(\`[pkg] Installed \${entry.name}@\${entry.version}\`);
      return entry.exports;
    },
    use: (name) => {
      const key = String(name);
      if (installedPackages.has(key)) return installedPackages.get(key).exports;
      return pkgLib.install(key);
    },
    list: () => Object.keys(PACKAGE_REGISTRY),
    installed: () => Array.from(installedPackages.keys()),
    info: (name) => PACKAGE_REGISTRY[String(name)] ?? null,
    uninstall: (name) => installedPackages.delete(String(name)),
  });

  const __hostWebCrypto = (() => {
    try {
      return typeof globalThis !== "undefined" && globalThis.crypto ? globalThis.crypto : null;
    } catch {
      return null;
    }
  })();
  const cryptoLib = Object.freeze({
    uuid: () =>
      __hostWebCrypto && typeof __hostWebCrypto.randomUUID === "function"
        ? __hostWebCrypto.randomUUID()
        : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
          }),
    hash: (text) => {
      pprEngine.assertNotSecret(text, "crypto.hash");
      let h = 2166136261;
      const s = String(text);
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(16).padStart(8, "0");
    },
    base64Encode: (s) => {
      pprEngine.assertNotSecret(s, "crypto.base64Encode");
      return btoa(String(s));
    },
    base64Decode: (s) => {
      pprEngine.assertNotSecret(s, "crypto.base64Decode");
      return atob(String(s));
    },
    hmac: (secretHandle, data) => pprEngine.hmac(secretHandle, data),
    signWithSecret: (secretHandle, payload) => pprEngine.signWithSecret(secretHandle, payload),
    verifyWithSecret: (secretHandle, payload, signature) => pprEngine.verifyWithSecret(secretHandle, payload, signature),
    encrypt: (secretHandle, plaintext) => pprEngine.encrypt(secretHandle, plaintext),
    decrypt: (secretHandle, ciphertext) => pprEngine.decrypt(secretHandle, ciphertext),
  });

  const authLib = Object.freeze({
    createToken: (secretHandle, claims = {}) => pprEngine.createToken(secretHandle, claims),
    verifyToken: (secretHandle, token) => pprEngine.verifyToken(secretHandle, token),
  });

  const BUILTIN_MODULES = Object.freeze({
    "stdlib/math": Object.freeze({
      PI: Math.PI,
      TAU: Math.PI * 2,
      E: Math.E,
      INF: Infinity,
      EPSILON: 1e-12,
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      asin: Math.asin,
      acos: Math.acos,
      atan: Math.atan,
      atan2: Math.atan2,
      log: Math.log,
      log2: Math.log2,
      log10: Math.log10,
      exp: Math.exp,
      sqrt: Math.sqrt,
      cbrt: Math.cbrt,
      pow: Math.pow,
      abs: Math.abs,
      round: Math.round,
      floor: Math.floor,
      ceil: Math.ceil,
      trunc: Math.trunc,
      sign: Math.sign,
      hypot: Math.hypot,
      degToRad: (deg) => (deg * Math.PI) / 180,
      radToDeg: (rad) => (rad * 180) / Math.PI,
      clamp: (n, lo, hi) => Math.min(Math.max(n, lo), hi),
      lerp: (a, b, t) => a + (b - a) * t,
      factorial: (n) => {
        let res = 1;
        for (let i = 2; i <= n; i++) res *= i;
        return res;
      },
      isPrime: (n) => {
        if (n < 2) return false;
        for (let i = 2; i * i <= n; i++) if (n % i === 0) return false;
        return true;
      },
      gcd: (a, b) => {
        let x = Math.abs(a), y = Math.abs(b);
        while (y !== 0) { const t = y; y = x % y; x = t; }
        return x;
      },
    }),
    "stdlib/json": Object.freeze({
      parse: (s) => {
        pprEngine.assertNotSecret(s, "json.parse");
        return JSON.parse(String(s));
      },
      stringify: (v) => {
        pprEngine.assertNotSecret(v, "json.stringify");
        return JSON.stringify(v);
      },
      pretty: (v) => {
        pprEngine.assertNotSecret(v, "json.pretty");
        return JSON.stringify(v, null, 2);
      },
    }),
    "stdlib/regex": Object.freeze({
      test: (pattern, text, flags = "") => new RegExp(pattern, flags).test(String(text)),
      match: (pattern, text, flags = "") => String(text).match(new RegExp(pattern, flags)),
      matchAll: (pattern, text) => [...String(text).matchAll(new RegExp(pattern, "g"))].map((m) => m[0]),
      replace: (pattern, text, replacement) => String(text).replace(new RegExp(pattern, "g"), replacement),
    }),
    "stdlib/crypto": cryptoLib,
    "stdlib/auth": authLib,
    "stdlib/datetime": Object.freeze({
      now: () => new Date().toISOString(),
      today: getCurrentDate,
      time: getCurrentTime,
      timestamp: () => Date.now(),
      addDays: (iso, days) => {
        const d = new Date(iso);
        d.setDate(d.getDate() + Number(days));
        return d.toISOString().slice(0, 10);
      },
      diffDays: (a, b) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000),
    }),
    "stdlib/db": dbLib,
    "stdlib/http": httpLib,
    "stdlib/server": serverLib,
    "stdlib/ui": uiLib,
    "stdlib/stack": stackLib,
    "stdlib/yourgui": yourguiLib,
    "yourgui": yourguiLib,
  });

  const NATIVE_MODULE_FACTORIES = Object.create(null);
  const NATIVE_MODULE_CACHE = new Map();

  const registerNativeModules = (entries) => {
    if (!entries || typeof entries !== "object") return;
    for (const [k, factory] of Object.entries(entries)) {
      if (typeof factory === "function") {
        NATIVE_MODULE_FACTORIES[k] = factory;
      }
    }
  };

  const loadModule = (path) => {
    const key = String(path).trim().replace(/^(\\.\\/|@)/, "");
    if (Object.prototype.hasOwnProperty.call(BUILTIN_MODULES, key)) {
      return BUILTIN_MODULES[key];
    }
    const shortKey = key.startsWith("stdlib/") ? key : \`stdlib/\${key}\`;
    if (Object.prototype.hasOwnProperty.call(BUILTIN_MODULES, shortKey)) {
      return BUILTIN_MODULES[shortKey];
    }
    const nativeKey = Object.prototype.hasOwnProperty.call(NATIVE_MODULE_FACTORIES, key)
      ? key
      : Object.prototype.hasOwnProperty.call(NATIVE_MODULE_FACTORIES, shortKey)
        ? shortKey
        : null;
    if (nativeKey) {
      if (NATIVE_MODULE_CACHE.has(nativeKey)) {
        return NATIVE_MODULE_CACHE.get(nativeKey);
      }
      const exportsObj = {};
      Object.defineProperty(exportsObj, "__esModule", { value: true, enumerable: false });
      NATIVE_MODULE_CACHE.set(nativeKey, exportsObj);
      const nativeRequire = (specifier, _fromFile) => loadModule(specifier);
      NATIVE_MODULE_FACTORIES[nativeKey](nativeRequire, exportsObj, nativeKey);
      return exportsObj;
    }
    if (Object.prototype.hasOwnProperty.call(PACKAGE_REGISTRY, key)) {
      return pkgLib.use(key);
    }
    throw new Error(\`ModuleNotFoundError: Cannot import module '\${path}'\`);
  };
`;
