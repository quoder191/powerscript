export const MODULES_STDLIB_SOURCE = `
  const BLOCKED_MOD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const MAX_DB_TABLES = 128;
  const MAX_DB_ROWS = 10000;
  const MAX_ROUTES = 64;
  const MAX_VISUALS = 50;
  const DB_STORAGE_PREFIX = "powerscript_db_v1:";
  const DB_TABLES_META_KEY = DB_STORAGE_PREFIX + "__tables__";
  const DB_BROADCAST_CHANNEL = "powerscript_db_realtime_v1";

  // Persistent storage detection (browser localStorage with memory fallback)
  const memoryDbStore = new Map();
  const getRawDbStorage = () => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage;
      }
      if (typeof localStorage !== "undefined" && localStorage !== null) {
        return localStorage;
      }
    } catch (e) {
      // Storage restricted
    }
    return {
      getItem: (k) => memoryDbStore.get(k) ?? null,
      setItem: (k, v) => memoryDbStore.set(k, String(v)),
      removeItem: (k) => memoryDbStore.delete(k),
      key: (i) => Array.from(memoryDbStore.keys())[i] ?? null,
      get length() { return memoryDbStore.size; },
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
    if (!key || BLOCKED_MOD_KEYS.has(key) || key.length > 96 || !/^[a-zA-Z0-9_\\-.:]+$/.test(key)) {
      throw new Error(\`SecurityError: Unsafe identifier '\${key}' is blocked in database\`);
    }
    return key;
  };

  const cloneSafeRecord = (rec) => {
    if (typeof rec !== "object" || rec === null) return { value: rec };
    const out = {};
    for (const [k, v] of Object.entries(rec)) {
      if (BLOCKED_MOD_KEYS.has(k)) continue;
      if (v !== undefined) out[k] = v;
    }
    return out;
  };

  const getKnownTablesSet = () => {
    try {
      const raw = rawStorage.getItem(DB_TABLES_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed.map(String));
      }
    } catch (e) {}
    return new Set();
  };

  const saveKnownTablesSet = (set) => {
    try {
      rawStorage.setItem(DB_TABLES_META_KEY, JSON.stringify(Array.from(set)));
    } catch (e) {}
  };

  const registerTableMeta = (table) => {
    const set = getKnownTablesSet();
    if (!set.has(table)) {
      if (set.size >= MAX_DB_TABLES) {
        throw new Error(\`SecurityError: Maximum database table limit (\${MAX_DB_TABLES}) reached\`);
      }
      set.add(table);
      saveKnownTablesSet(set);
    }
  };

  const unregisterTableMeta = (table) => {
    const set = getKnownTablesSet();
    if (set.delete(table)) {
      saveKnownTablesSet(set);
    }
  };

  const loadDbTable = (table) => {
    const key = assertSafeModKey(table);
    try {
      const raw = rawStorage.getItem(DB_STORAGE_PREFIX + "table:" + key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  };

  const persistDbTable = (table, rows) => {
    const key = assertSafeModKey(table);
    registerTableMeta(key);
    const serialized = JSON.stringify(rows);
    rawStorage.setItem(DB_STORAGE_PREFIX + "table:" + key, serialized);
    try {
      rawStorage.setItem(
        DB_STORAGE_PREFIX + "meta:" + key,
        JSON.stringify({
          updatedAt: new Date().toISOString(),
          rowCount: rows.length,
          sizeBytes: serialized.length,
        })
      );
    } catch (e) {}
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

  const dbLib = Object.freeze({
    save: (table, record) => {
      const key = assertSafeModKey(table);
      const rows = [...loadDbTable(key)];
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
      persistDbTable(key, rows);

      dispatchDbEvent({
        type: "insert",
        table: key,
        record: copy,
        id: copy.id,
        timestamp: Date.now(),
      });

      return { ...copy };
    },
    insert: (table, record) => dbLib.save(table, record),

    saveMany: (table, records) => {
      const key = assertSafeModKey(table);
      if (!Array.isArray(records)) return [];
      const rows = [...loadDbTable(key)];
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
      persistDbTable(key, rows);
      dispatchDbEvent({
        type: "batch",
        table: key,
        records: saved,
        timestamp: Date.now(),
      });
      return saved.map((r) => ({ ...r }));
    },
    insertMany: (table, records) => dbLib.saveMany(table, records),

    all: (table) => loadDbTable(table).map((r) => ({ ...r })),

    find: (table, queryOrFn = undefined) => {
      const rows = loadDbTable(table);
      if (queryOrFn === undefined || queryOrFn === null) return rows.map((r) => ({ ...r }));
      return rows.filter((r) => matchesFilter(r, queryOrFn)).map((r) => ({ ...r }));
    },

    findOne: (table, queryOrFn) => dbLib.find(table, queryOrFn)[0] ?? null,

    findById: (table, id) => {
      const rows = loadDbTable(table);
      const found = rows.find((r) => r.id === id);
      return found ? { ...found } : null;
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
      return dbLib.find(table, { [cleanField]: { [opKey]: val } });
    },

    query: (table, options = {}) => {
      let results = dbLib.find(table, options.filter);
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
      const key = assertSafeModKey(table);
      const rows = [...loadDbTable(key)];
      const idx = rows.findIndex((r) => r.id === id);
      if (idx === -1) return null;

      const oldRecord = { ...rows[idx] };
      const cleanPatch = cloneSafeRecord(patch);
      delete cleanPatch.id;
      delete cleanPatch.created_at;
      cleanPatch.updated_at = new Date().toISOString();

      const updated = { ...oldRecord, ...cleanPatch };
      rows[idx] = updated;
      persistDbTable(key, rows);

      dispatchDbEvent({
        type: "update",
        table: key,
        record: updated,
        oldRecord,
        id,
        timestamp: Date.now(),
      });

      return { ...updated };
    },

    updateWhere: (table, filter, patch) => {
      const key = assertSafeModKey(table);
      const rows = [...loadDbTable(key)];
      const cleanPatch = cloneSafeRecord(patch);
      delete cleanPatch.id;
      delete cleanPatch.created_at;
      const nowIso = new Date().toISOString();
      cleanPatch.updated_at = nowIso;

      let count = 0;
      const updatedList = [];
      for (let i = 0; i < rows.length; i++) {
        if (matchesFilter(rows[i], filter)) {
          rows[i] = { ...rows[i], ...cleanPatch };
          updatedList.push(rows[i]);
          count += 1;
        }
      }
      if (count > 0) {
        persistDbTable(key, rows);
        dispatchDbEvent({
          type: "batch",
          table: key,
          records: updatedList,
          timestamp: Date.now(),
        });
      }
      return count;
    },

    upsert: (table, query, record) => {
      const existing = dbLib.findOne(table, query);
      if (existing) {
        const updated = dbLib.update(table, existing.id, record);
        return { record: updated ?? existing, upserted: false };
      }
      const combined = {
        ...(typeof query === "object" && query !== null ? query : {}),
        ...(typeof record === "object" && record !== null ? record : {}),
      };
      const saved = dbLib.save(table, combined);
      return { record: saved, upserted: true };
    },

    delete: (table, id) => {
      const key = assertSafeModKey(table);
      const rows = loadDbTable(key);
      const target = rows.find((r) => r.id === id);
      if (!target) return false;

      const next = rows.filter((r) => r.id !== id);
      persistDbTable(key, next);

      dispatchDbEvent({
        type: "delete",
        table: key,
        record: target,
        id,
        timestamp: Date.now(),
      });

      return true;
    },
    remove: (table, id) => dbLib.delete(table, id),

    deleteWhere: (table, filter) => {
      const key = assertSafeModKey(table);
      const rows = loadDbTable(key);
      const kept = [];
      const removed = [];
      for (const r of rows) {
        if (matchesFilter(r, filter)) removed.push(r);
        else kept.push(r);
      }
      if (removed.length > 0) {
        persistDbTable(key, kept);
        dispatchDbEvent({
          type: "batch",
          table: key,
          records: removed,
          timestamp: Date.now(),
        });
      }
      return removed.length;
    },

    clear: (table) => {
      const key = assertSafeModKey(table);
      persistDbTable(key, []);
      dispatchDbEvent({
        type: "clear",
        table: key,
        timestamp: Date.now(),
      });
      return true;
    },
    truncate: (table) => dbLib.clear(table),

    count: (table, filter = undefined) => dbLib.find(table, filter).length,
    exists: (table, filter = undefined) => dbLib.find(table, filter).length > 0,

    sum: (table, field, filter = undefined) => {
      const k = String(field ?? "").trim();
      if (BLOCKED_MOD_KEYS.has(k)) return 0;
      return dbLib.find(table, filter).reduce((acc, r) => acc + (Number(r[k]) || 0), 0);
    },
    avg: (table, field, filter = undefined) => {
      const rows = dbLib.find(table, filter);
      if (rows.length === 0) return 0;
      return dbLib.sum(table, field, filter) / rows.length;
    },
    min: (table, field, filter = undefined) => {
      const k = String(field ?? "").trim();
      if (BLOCKED_MOD_KEYS.has(k)) return null;
      const rows = dbLib.find(table, filter);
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
      const rows = dbLib.find(table, filter);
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
      const rows = loadDbTable(table);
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
      const rows = loadDbTable(table);
      const groups = {};
      for (const r of rows) {
        const key = String(r[k] ?? "null");
        if (!groups[key]) groups[key] = [];
        groups[key].push({ ...r });
      }
      return groups;
    },

    seed: (table, records) => {
      const rows = loadDbTable(table);
      if (rows.length > 0) return 0;
      dbLib.saveMany(table, records);
      return Array.isArray(records) ? records.length : 0;
    },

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
    on: (table, callback) => dbLib.subscribe(table, callback),

    unsubscribe: (table, callback) => {
      const key = table === "*" ? "*" : assertSafeModKey(table);
      const set = dbListeners.get(key);
      if (set) {
        set.delete(callback);
        if (set.size === 0) dbListeners.delete(key);
      }
    },
    off: (table, callback) => dbLib.unsubscribe(table, callback),

    liveQuery: (table, queryOrFn, callback) => {
      const key = assertSafeModKey(table);
      try { callback(dbLib.find(key, queryOrFn)); } catch (e) { callback([]); }
      return dbLib.subscribe(key, () => {
        try { callback(dbLib.find(key, queryOrFn)); } catch (e) { callback([]); }
      });
    },

    transaction: (action) => {
      const tables = dbLib.tables();
      const snapshot = {};
      for (const t of tables) {
        snapshot[t] = JSON.stringify(loadDbTable(t));
      }
      try {
        return action(dbLib);
      } catch (err) {
        for (const [t, data] of Object.entries(snapshot)) {
          try {
            persistDbTable(t, JSON.parse(data));
          } catch (e) {}
        }
        throw err;
      }
    },

    tables: () => Array.from(getKnownTablesSet()).sort(),
    listTables: () => dbLib.tables(),

    dropTable: (table) => {
      const key = assertSafeModKey(table);
      rawStorage.removeItem(DB_STORAGE_PREFIX + "table:" + key);
      rawStorage.removeItem(DB_STORAGE_PREFIX + "meta:" + key);
      unregisterTableMeta(key);
      dispatchDbEvent({
        type: "clear",
        table: key,
        timestamp: Date.now(),
      });
      return true;
    },

    schema: (table) => {
      const key = assertSafeModKey(table);
      const rows = loadDbTable(key);
      const fields = new Set();
      for (const r of rows) {
        for (const k of Object.keys(r)) {
          if (!BLOCKED_MOD_KEYS.has(k)) fields.add(k);
        }
      }
      let updatedAt = null;
      let sizeBytes = 0;
      try {
        const raw = rawStorage.getItem(DB_STORAGE_PREFIX + "meta:" + key);
        if (raw) {
          const m = JSON.parse(raw);
          updatedAt = m.updatedAt ?? null;
          sizeBytes = Number(m.sizeBytes ?? 0);
        }
      } catch (e) {}
      return {
        table: key,
        rowCount: rows.length,
        fields: Array.from(fields),
        updatedAt,
        sizeBytes,
      };
    },
    describe: (table) => dbLib.schema(table),

    stats: () => {
      const tableNames = dbLib.tables();
      let totalRows = 0;
      let totalBytes = 0;
      const list = tableNames.map((name) => {
        const s = dbLib.schema(name);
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
        return { [key]: dbLib.all(key) };
      }
      const out = {};
      for (const t of dbLib.tables()) {
        out[t] = dbLib.all(t);
      }
      return out;
    },

    import: (table, data, options = {}) => {
      const key = assertSafeModKey(table);
      const mode = options.mode ?? "replace";
      if (!Array.isArray(data)) {
        throw new Error(\`Invalid import data for table '\${key}': expected an array\`);
      }
      if (mode === "replace") {
        dbLib.clear(key);
      }
      dbLib.saveMany(key, data);
      return data.length;
    },
  });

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
    request: (method, path, body = null) => {
      const m = String(method).toUpperCase();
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
      parse: (s) => JSON.parse(String(s)),
      stringify: (v) => JSON.stringify(v),
      pretty: (v) => JSON.stringify(v, null, 2),
    }),
    "stdlib/regex": Object.freeze({
      test: (pattern, text, flags = "") => new RegExp(pattern, flags).test(String(text)),
      match: (pattern, text, flags = "") => String(text).match(new RegExp(pattern, flags)),
      matchAll: (pattern, text) => [...String(text).matchAll(new RegExp(pattern, "g"))].map((m) => m[0]),
      replace: (pattern, text, replacement) => String(text).replace(new RegExp(pattern, "g"), replacement),
    }),
    "stdlib/crypto": Object.freeze({
      uuid: () =>
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
              const r = (Math.random() * 16) | 0;
              return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
            }),
      hash: (text) => {
        let h = 2166136261;
        const s = String(text);
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(16).padStart(8, "0");
      },
      base64Encode: (s) => btoa(String(s)),
      base64Decode: (s) => atob(String(s)),
    }),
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
