import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  Database,
  Table as TableIcon,
  RefreshCw,
  Trash2,
  Plus,
  Download,
  Upload,
  Search,
  Activity,
  HardDrive,
  Layers,
  X,
  Check,
  AlertCircle,
  FileCode2,
} from 'lucide-react';
import {
  getGlobalRealtimeDb,
  type RealTimeDbEvent,
  type TableSchemaInfo,
  type DatabaseStats,
} from '../compiler/stdlib/realtimeDb.ts';

interface DatabaseViewerProps {
  onOpenSampleCode?: () => void;
}

export function DatabaseViewer({ onOpenSampleCode }: DatabaseViewerProps) {
  const db = useMemo(() => getGlobalRealtimeDb(), []);
  const [tables, setTables] = useState<string[]>([]);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [records, setRecords] = useState<Array<Record<string, unknown>>>([]);
  const [schemaInfo, setSchemaInfo] = useState<TableSchemaInfo | null>(null);
  const [stats, setStats] = useState<DatabaseStats | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [events, setEvents] = useState<RealTimeDbEvent[]>([]);
  const [isNewRecordOpen, setIsNewRecordOpen] = useState(false);
  const [newRecordJson, setNewRecordJson] = useState('{\n  "name": "Sample Item",\n  "status": "active"\n}');
  const [newRecordError, setNewRecordError] = useState<string | null>(null);
  const [isNewTableOpen, setIsNewTableOpen] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [newTableError, setNewTableError] = useState<string | null>(null);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('[\n  { "name": "Item 1", "value": 100 }\n]');
  const [importError, setImportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);

  const reportDbError = useCallback((err: unknown, context: string) => {
    const msg = err instanceof Error ? err.message : String(err);
    setDbError(`${context}: ${msg}`);
  }, []);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  };

  const refreshMetadata = useCallback(() => {
    try {
      const allTables = db.tables();
      setTables(allTables);
      setStats(db.stats());

      if (activeTable && allTables.includes(activeTable)) {
        setRecords(db.all(activeTable));
        setSchemaInfo(db.schema(activeTable));
      } else if (allTables.length > 0) {
        const first = allTables[0];
        setActiveTable(first);
        setRecords(db.all(first));
        setSchemaInfo(db.schema(first));
      } else {
        setActiveTable(null);
        setRecords([]);
        setSchemaInfo(null);
      }
      setDbError(null);
    } catch (err) {
      reportDbError(err, 'Failed to read database state');
    }
  }, [db, activeTable, reportDbError]);

  useEffect(() => {
    refreshMetadata();

    // Subscribe to live database changes from PowerScript programs or external tabs
    const unsubscribe = db.subscribe('*', (event: RealTimeDbEvent) => {
      setEvents((prev) => [event, ...prev.slice(0, 49)]);
      refreshMetadata();
    });

    return () => {
      unsubscribe();
    };
  }, [db, refreshMetadata]);

  // When activeTable changes, load rows
  useEffect(() => {
    if (activeTable) {
      try {
        setRecords(db.all(activeTable));
        setSchemaInfo(db.schema(activeTable));
        setDbError(null);
      } catch (err) {
        setRecords([]);
        setSchemaInfo(null);
        reportDbError(err, `Failed to load table '${activeTable}'`);
      }
    }
  }, [db, activeTable, reportDbError]);

  // Filtered rows based on search
  const filteredRecords = useMemo(() => {
    if (!searchQuery.trim()) return records;
    const q = searchQuery.toLowerCase();
    return records.filter((row) => {
      return Object.values(row).some((val) => {
        if (val === null || val === undefined) return false;
        return String(val).toLowerCase().includes(q);
      });
    });
  }, [records, searchQuery]);

  // Columns derived from records and schema
  const columns = useMemo(() => {
    const set = new Set<string>(['id']);
    for (const r of records) {
      for (const k of Object.keys(r)) {
        if (k !== 'id') set.add(k);
      }
    }
    return Array.from(set);
  }, [records]);

  // Handlers
  const handleSelectTable = (tbl: string) => {
    setActiveTable(tbl);
    setSearchQuery('');
  };

  const handleCreateTable = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newTableName.trim();
    if (!clean) {
      setNewTableError('Table name cannot be empty');
      return;
    }
    if (!/^[a-zA-Z0-9_\-.:]+$/.test(clean)) {
      setNewTableError('Invalid characters. Use alphanumeric, dash, or underscore.');
      return;
    }
    try {
      // Seed with an empty row or sample row to register table
      db.save(clean, { created_at: new Date().toISOString(), note: 'Table initialized' });
      setNewTableName('');
      setIsNewTableOpen(false);
      setNewTableError(null);
      setActiveTable(clean);
      refreshMetadata();
      showNotice(`Table '${clean}' created.`);
    } catch (err) {
      setNewTableError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTable) return;
    try {
      const parsed = JSON.parse(newRecordJson);
      if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('Must be a JSON object');
      }
      db.save(activeTable, parsed);
      setIsNewRecordOpen(false);
      setNewRecordError(null);
      refreshMetadata();
      showNotice(`Record added to '${activeTable}'.`);
    } catch (err) {
      setNewRecordError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleDeleteRecord = (id: unknown) => {
    if (!activeTable) return;
    try {
      db.delete(activeTable, id);
      refreshMetadata();
      showNotice(`Record #${id} deleted.`);
    } catch (err) {
      reportDbError(err, `Failed to delete record #${String(id)}`);
    }
  };

  const handleClearTable = () => {
    if (!activeTable) return;
    if (window.confirm(`Are you sure you want to clear all rows in '${activeTable}'?`)) {
      try {
        db.clear(activeTable);
        refreshMetadata();
        showNotice(`Cleared table '${activeTable}'.`);
      } catch (err) {
        reportDbError(err, `Failed to clear table '${activeTable}'`);
      }
    }
  };

  const handleDropTable = (tbl: string) => {
    if (window.confirm(`Permanently drop table '${tbl}' and delete all its records?`)) {
      try {
        db.dropTable(tbl);
        refreshMetadata();
        showNotice(`Dropped table '${tbl}'.`);
      } catch (err) {
        reportDbError(err, `Failed to drop table '${tbl}'`);
      }
    }
  };

  const handleExportTable = (tbl: string) => {
    try {
      const data = db.export(tbl);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `powerscript_db_${tbl}_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showNotice(`Exported '${tbl}' to JSON.`);
    } catch (err) {
      reportDbError(err, `Failed to export table '${tbl}'`);
    }
  };

  const handleExportAll = () => {
    try {
      const data = db.export();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `powerscript_database_dump_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showNotice(`Exported all tables to JSON.`);
    } catch (err) {
      reportDbError(err, 'Failed to export database');
    }
  };

  const handleImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTable) return;
    try {
      const parsed = JSON.parse(importJson);
      if (!Array.isArray(parsed)) {
        throw new Error('Import data must be a JSON array of objects.');
      }
      db.import(activeTable, parsed, { mode: 'append' });
      setIsImportOpen(false);
      setImportError(null);
      refreshMetadata();
      showNotice(`Imported ${parsed.length} record(s) into '${activeTable}'.`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const handleSeedDemoData = () => {
    try {
      db.transaction((tx) => {
        tx.seed('customers', [
          { name: 'Acme Systems', tier: 'enterprise', balance: 4200, country: 'US' },
          { name: 'Globex Robotics', tier: 'growth', balance: 1850, country: 'UK' },
          { name: 'Initech Labs', tier: 'standard', balance: 650, country: 'CA' },
          { name: 'Umbrella Biotech', tier: 'enterprise', balance: 9100, country: 'CH' },
        ]);
        tx.seed('orders', [
          { customer_id: 1, amount: 2400, status: 'completed', item: 'Compiler Server Cluster' },
          { customer_id: 2, amount: 950, status: 'shipped', item: 'Developer Workstation' },
          { customer_id: 3, amount: 650, status: 'pending', item: 'Code Optimizer License' },
          { customer_id: 4, amount: 5100, status: 'processing', item: 'Full Sandbox Suite' },
        ]);
        tx.seed('telemetry', [
          { sensor: 'cpu_usage', value: 34.2, host: 'worker-01' },
          { sensor: 'memory_mb', value: 512, host: 'worker-01' },
          { sensor: 'request_rate', value: 120, host: 'gateway-us' },
        ]);
      });
      refreshMetadata();
      setActiveTable('customers');
      showNotice('Demo database tables seeded successfully.');
    } catch (err) {
      reportDbError(err, 'Failed to seed demo tables');
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Top Banner & Stats Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight">Real-Time Persistent Database</h2>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live Sync Active
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Persistent browser database written by PowerScript code (<code className="font-mono text-emerald-600 dark:text-emerald-400">db.*</code>) with reactive change streams.
            </p>
          </div>
        </div>

        {/* Global actions and metrics */}
        <div className="flex items-center gap-3">
          {stats && (
            <div className="hidden sm:flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 font-mono">
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800">
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                <span>{stats.totalTables} Tables</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800">
                <TableIcon className="w-3.5 h-3.5 text-slate-500" />
                <span>{stats.totalRows} Rows</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800">
                <HardDrive className="w-3.5 h-3.5 text-slate-500" />
                <span>{(stats.totalBytes / 1024).toFixed(1)} KB</span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={refreshMetadata}
            title="Refresh database state"
            className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleExportAll}
            title="Export all tables to JSON"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>

          {tables.length === 0 && (
            <button
              type="button"
              onClick={handleSeedDemoData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-md hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Seed Demo Tables
            </button>
          )}

          {onOpenSampleCode && (
            <button
              type="button"
              onClick={onOpenSampleCode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Open DB Code Example
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="shrink-0 px-6 py-2 bg-emerald-50 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-800/80 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-3.5 h-3.5" />
          <span>{notice}</span>
        </div>
      )}

      {dbError && (
        <div
          role="alert"
          className="shrink-0 px-6 py-2 bg-red-50 dark:bg-red-950/60 border-b border-red-200 dark:border-red-800/80 text-xs font-medium text-red-800 dark:text-red-300 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{dbError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDbError(null)}
            className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/60 cursor-pointer"
            aria-label="Dismiss database error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Layout: Left Tables list, Right Active Table Records & Event Ticker */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* Left Sidebar: Tables List */}
        <div className="w-full md:w-64 shrink-0 flex flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Tables ({tables.length})
            </span>
            <button
              type="button"
              onClick={() => setIsNewTableOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Table
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {tables.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                <Database className="w-8 h-8 mx-auto mb-2 opacity-30" />
                <p>No tables yet.</p>
                <p className="mt-1">Run PowerScript code calling <code className="font-mono text-emerald-600 dark:text-emerald-400">db.save()</code> or click Seed Demo Tables.</p>
              </div>
            ) : (
              tables.map((tbl) => {
                let count: number | string = '?';
                try {
                  count = db.count(tbl);
                } catch {
                  count = '!';
                }
                const isSelected = activeTable === tbl;
                return (
                  <div
                    key={tbl}
                    className={`group flex items-center justify-between px-3 py-2 rounded-md text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 font-semibold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    onClick={() => handleSelectTable(tbl)}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <TableIcon className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      <span className="truncate">{tbl}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {count}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDropTable(tbl);
                        }}
                        title={`Drop table ${tbl}`}
                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-600 rounded transition-opacity"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Real-time Activity Ticker */}
          <div className="border-t border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-900/60 shrink-0 max-h-48 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                <Activity className="w-3 h-3 text-emerald-500" />
                Live Events
              </span>
              {events.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEvents([])}
                  className="text-[10px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 font-mono text-[10px] text-slate-600 dark:text-slate-400">
              {events.length === 0 ? (
                <div className="text-slate-400 italic">Waiting for database mutations...</div>
              ) : (
                events.map((ev, i) => (
                  <div key={i} className="flex items-center gap-1.5 truncate">
                    <span
                      className={`px-1 py-0.2 rounded text-[9px] uppercase font-bold shrink-0 ${
                        ev.type === 'insert'
                          ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                          : ev.type === 'update'
                            ? 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300'
                            : ev.type === 'delete'
                              ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300'
                              : 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {ev.type}
                    </span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{ev.table}</span>
                    {ev.id !== undefined && <span className="opacity-70">id={String(ev.id)}</span>}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right Area: Table Records Explorer */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {activeTable ? (
            <>
              {/* Table Header Bar */}
              <div className="shrink-0 p-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
                      {activeTable}
                    </h3>
                    <span className="text-xs text-slate-500 font-mono">
                      ({records.length} record{records.length === 1 ? '' : 's'})
                    </span>
                  </div>

                  {schemaInfo?.updatedAt && (
                    <span className="text-xs text-slate-400">
                      Last modified: {new Date(schemaInfo.updatedAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search records..."
                      className="pl-8 pr-3 py-1 text-xs rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-emerald-500 w-48 sm:w-64"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsNewRecordOpen(true)}
                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Row
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsImportOpen(true)}
                    title="Import JSON array into this table"
                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleExportTable(activeTable)}
                    title="Export table as JSON"
                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleClearTable}
                    title="Clear all rows in table"
                    className="p-1.5 text-red-600 hover:text-red-700 rounded hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Records Table */}
              <div className="flex-1 min-h-0 overflow-auto p-4">
                {filteredRecords.length === 0 ? (
                  <div className="p-12 text-center text-sm text-slate-500">
                    {searchQuery ? (
                      <p>No records match query &quot;{searchQuery}&quot;.</p>
                    ) : (
                      <div>
                        <p>Table &quot;{activeTable}&quot; is currently empty.</p>
                        <button
                          type="button"
                          onClick={() => setIsNewRecordOpen(true)}
                          className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 rounded-md hover:bg-emerald-100"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Insert First Record
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
                    <table className="w-full text-left text-xs font-mono">
                      <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          {columns.map((col) => (
                            <th key={col} className="px-3 py-2.5 font-semibold whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                          <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                        {filteredRecords.map((row, idx) => (
                          <tr
                            key={String(row.id ?? idx)}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                          >
                            {columns.map((col) => {
                              const val = row[col];
                              let displayVal = '';
                              if (val === null) displayVal = 'null';
                              else if (val === undefined) displayVal = '-';
                              else if (typeof val === 'object') displayVal = JSON.stringify(val);
                              else displayVal = String(val);

                              return (
                                <td
                                  key={col}
                                  className="px-3 py-2 whitespace-nowrap max-w-xs truncate"
                                  title={displayVal}
                                >
                                  {col === 'id' ? (
                                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                      #{displayVal}
                                    </span>
                                  ) : col === 'created_at' || col === 'updated_at' ? (
                                    <span className="text-slate-400 text-[11px]">
                                      {typeof val === 'string' && val.includes('T')
                                        ? new Date(val).toLocaleTimeString()
                                        : displayVal}
                                    </span>
                                  ) : (
                                    <span>{displayVal}</span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleDeleteRecord(row.id)}
                                title="Delete row"
                                className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
              <Database className="w-12 h-12 mb-3 text-slate-300 dark:text-slate-700" />
              <h3 className="text-base font-semibold text-slate-800 dark:text-slate-200">
                No Table Selected
              </h3>
              <p className="text-xs text-slate-400 max-w-sm mt-1">
                Select an existing table from the left sidebar, create a new table, or seed sample data.
              </p>
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsNewTableOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
                >
                  Create Table
                </button>
                <button
                  type="button"
                  onClick={handleSeedDemoData}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Seed Demo Data
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* New Table Modal */}
      {isNewTableOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-sm p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold">Create New Table</h3>
              <button
                type="button"
                onClick={() => setIsNewTableOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateTable} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Table Name
                </label>
                <input
                  type="text"
                  value={newTableName}
                  onChange={(e) => setNewTableName(e.target.value)}
                  placeholder="e.g. users, products, logs"
                  className="w-full px-3 py-2 text-xs rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-emerald-500 font-mono"
                  autoFocus
                />
              </div>
              {newTableError && (
                <div className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{newTableError}</span>
                </div>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewTableOpen(false)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                >
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Record Modal */}
      {isNewRecordOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-md p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold">Add Record to &quot;{activeTable}&quot;</h3>
              <button
                type="button"
                onClick={() => setIsNewRecordOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddRecord} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Record JSON Object (id and timestamps are auto-generated)
                </label>
                <textarea
                  value={newRecordJson}
                  onChange={(e) => setNewRecordJson(e.target.value)}
                  rows={6}
                  className="w-full p-2.5 text-xs font-mono rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-emerald-500"
                />
              </div>
              {newRecordError && (
                <div className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{newRecordError}</span>
                </div>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewRecordOpen(false)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                >
                  Insert Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {isImportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-lg p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold">Import JSON into &quot;{activeTable}&quot;</h3>
              <button
                type="button"
                onClick={() => setIsImportOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleImport} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  JSON Array of Objects to Append
                </label>
                <textarea
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                  rows={8}
                  className="w-full p-2.5 text-xs font-mono rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-emerald-500"
                />
              </div>
              {importError && (
                <div className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{importError}</span>
                </div>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsImportOpen(false)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                >
                  Import Records
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
