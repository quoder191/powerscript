import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  PlayCircle,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildFolderTree,
  toJsOutputPath,
  validateVirtualPath,
  type VirtualTreeNode,
} from '../compiler/module-fs.ts';
import type { WorkspaceFileEntry } from '../utils/fileStorage.ts';

interface FileExplorerProps {
  projectName: string;
  files: Record<string, WorkspaceFileEntry>;
  entryFile: string;
  activeFile: string;
  compiledFiles: Record<string, string>;
  hasUnsavedChanges: boolean;
  showCode: boolean;
  onOpenFile: (path: string) => void;
  onSetEntryFile: (path: string) => void;
  onSaveCurrent: () => void;
  onCreateFile: (path: string) => void;
  onCreateFolder: (folderPath: string) => void;
  onRenameFile: (oldPath: string, nextPath: string) => void;
  onDeleteFile: (path: string) => void;
  onDeleteFolder: (folderPath: string) => void;
  onToggleCode: () => void;
  onClose: () => void;
}

export function FileExplorer({
  projectName,
  files,
  entryFile,
  activeFile,
  compiledFiles,
  hasUnsavedChanges,
  showCode,
  onOpenFile,
  onSetEntryFile,
  onSaveCurrent,
  onCreateFile,
  onCreateFolder,
  onRenameFile,
  onDeleteFile,
  onDeleteFolder,
  onToggleCode,
  onClose,
}: FileExplorerProps) {
  const [query, setQuery] = useState('');
  const [creatingMode, setCreatingMode] = useState<'file' | 'folder' | null>(null);
  const [pathDraft, setPathDraft] = useState('');
  const [pathError, setPathError] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [showJsOutput, setShowJsOutput] = useState(false);

  const filePaths = useMemo(() => Object.keys(files), [files]);

  const filteredPaths = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return filePaths;
    return filePaths.filter((p) => p.toLowerCase().includes(q));
  }, [filePaths, query]);

  const treeNodes = useMemo(() => buildFolderTree(filteredPaths), [filteredPaths]);

  const activeJsPath = useMemo(() => {
    try {
      return toJsOutputPath(activeFile);
    } catch {
      return `${activeFile}.js`;
    }
  }, [activeFile]);

  const activeCompiledJs = compiledFiles[activeJsPath] ?? '';

  const toggleFolder = (folderPath: string) => {
    setCollapsedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  };

  const startCreateInFolder = (mode: 'file' | 'folder', prefix = '') => {
    setCreatingMode(mode);
    setPathError(null);
    setPathDraft(prefix ? `${prefix.replace(/\/+$/, '')}/` : mode === 'folder' ? 'src/utils' : 'src/module.ejs');
  };

  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = pathDraft.trim();
    const check = validateVirtualPath(raw);
    if (!check.ok) {
      setPathError(check.error);
      return;
    }
    if (creatingMode === 'folder') {
      onCreateFolder(check.path);
    } else if (creatingMode === 'file') {
      onCreateFile(check.path);
    }
    setCreatingMode(null);
    setPathDraft('');
    setPathError(null);
  };

  const handleSubmitRename = (e: React.FormEvent, oldPath: string) => {
    e.preventDefault();
    const raw = renameDraft.trim();
    const check = validateVirtualPath(raw);
    if (!check.ok) {
      setPathError(check.error);
      return;
    }
    onRenameFile(oldPath, check.path);
    setRenamingPath(null);
    setRenameDraft('');
    setPathError(null);
  };

  const handleDownloadFile = (filePath: string) => {
    const entry = files[filePath];
    if (!entry) return;
    try {
      const blob = new Blob([entry.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filePath.split('/').pop() || 'file.ejs';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore restricted frame download errors
    }
  };

  const renderTreeNode = (node: VirtualTreeNode, depth: number): React.ReactNode => {
    if (node.type === 'folder') {
      const isExpanded = query.trim().length > 0 || !collapsedFolders[node.path];
      const isConfirmDel = confirmDeletePath === `folder:${node.path}`;
      return (
        <div key={`folder:${node.path}`}>
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className="group flex items-center justify-between gap-1 pr-1.5 py-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800/70 text-xs"
          >
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer text-slate-700 dark:text-slate-200 font-medium"
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              {isExpanded ? (
                <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              )}
              <span className="truncate font-mono text-[11px]">{node.name}</span>
            </button>
            <div className="flex items-center gap-0.5 opacity-80 group-hover:opacity-100 shrink-0">
              <button
                type="button"
                onClick={() => startCreateInFolder('file', node.path)}
                title={`New file inside ${node.path}`}
                aria-label={`New file inside ${node.path}`}
                className="p-0.5 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 rounded cursor-pointer"
              >
                <FilePlus className="w-3 h-3" />
              </button>
              {isConfirmDel ? (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteFolder(node.path);
                    setConfirmDeletePath(null);
                  }}
                  className="px-1 py-0.5 text-[10px] font-semibold bg-red-600 text-white rounded cursor-pointer"
                >
                  Del
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeletePath(`folder:${node.path}`)}
                  title={`Delete folder ${node.path}`}
                  aria-label={`Delete folder ${node.path}`}
                  className="p-0.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
          {isExpanded && node.children?.map((child) => renderTreeNode(child, depth + 1))}
        </div>
      );
    }

    const isActive = node.path === activeFile;
    const isEntry = node.path === entryFile;
    const isRenaming = renamingPath === node.path;
    const isConfirmDelete = confirmDeletePath === `file:${node.path}`;
    const canBeEntry = /\.(ejs|easy|js|mjs|ts)$/i.test(node.path);

    if (isRenaming) {
      return (
        <form
          key={`rename:${node.path}`}
          onSubmit={(e) => handleSubmitRename(e, node.path)}
          style={{ paddingLeft: `${12 + depth * 12}px` }}
          className="flex items-center gap-1 py-1 pr-1"
        >
          <input
            type="text"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            autoFocus
            className="flex-1 min-w-0 px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-emerald-500 rounded focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Save new path"
            className="p-1 text-white bg-emerald-600 rounded cursor-pointer"
          >
            <Check className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setRenamingPath(null);
              setPathError(null);
            }}
            aria-label="Cancel rename"
            className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </form>
      );
    }

    return (
      <div
        key={`file:${node.path}`}
        style={{ paddingLeft: `${12 + depth * 12}px` }}
        className={`group flex items-center justify-between gap-1 pr-1.5 py-1 rounded text-xs transition-colors ${
          isActive
            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-medium'
            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
        }`}
      >
        <button
          type="button"
          onClick={() => onOpenFile(node.path)}
          className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          title={node.path}
        >
          <FileCode2
            className={`w-3.5 h-3.5 shrink-0 ${
              isActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
          <span className="truncate font-mono text-[11px]">
            {node.name}
            {isActive && hasUnsavedChanges ? ' *' : ''}
          </span>
          {isEntry && (
            <span className="px-1 py-0.2 text-[9px] font-semibold uppercase tracking-wide rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 shrink-0">
              Entry
            </span>
          )}
        </button>

        <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100">
          {!isEntry && canBeEntry && (
            <button
              type="button"
              onClick={() => onSetEntryFile(node.path)}
              title="Set as entry file"
              aria-label={`Set ${node.path} as entry file`}
              className="p-0.5 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 rounded cursor-pointer"
            >
              <PlayCircle className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setRenamingPath(node.path);
              setRenameDraft(node.path);
              setConfirmDeletePath(null);
              setPathError(null);
            }}
            title="Rename or move file"
            aria-label={`Rename ${node.path}`}
            className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer"
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => handleDownloadFile(node.path)}
            title="Download file"
            aria-label={`Download ${node.path}`}
            className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer"
          >
            <Download className="w-3 h-3" />
          </button>
          {filePaths.length > 1 &&
            (isConfirmDelete ? (
              <button
                type="button"
                onClick={() => {
                  onDeleteFile(node.path);
                  setConfirmDeletePath(null);
                }}
                className="px-1 py-0.5 text-[10px] font-semibold bg-red-600 text-white rounded cursor-pointer"
              >
                Del
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeletePath(`file:${node.path}`)}
                title="Delete file"
                aria-label={`Delete ${node.path}`}
                className="p-0.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            ))}
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Project File Explorer"
      className="w-80 shrink-0 flex flex-col h-full min-h-0 bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {projectName}
            </h2>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate font-mono">
              entry: {entryFile}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close File Explorer"
          className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Actions */}
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={onSaveCurrent}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3 h-3 shrink-0" />
            Save
          </button>
          <button
            type="button"
            onClick={() => startCreateInFolder('file')}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded cursor-pointer whitespace-nowrap"
          >
            <FilePlus className="w-3 h-3 shrink-0" />
            New File
          </button>
          <button
            type="button"
            onClick={() => startCreateInFolder('folder')}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-3 h-3 shrink-0" />
            Folder
          </button>
        </div>

        {creatingMode && (
          <form onSubmit={handleSubmitCreate} className="space-y-1">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={pathDraft}
                onChange={(e) => {
                  setPathDraft(e.target.value);
                  setPathError(null);
                }}
                placeholder={creatingMode === 'folder' ? 'src/components/nodes' : 'src/components/main.ejs'}
                autoFocus
                className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-emerald-500 rounded focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Confirm path"
                className="p-1.5 text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer shrink-0"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingMode(null);
                  setPathDraft('');
                  setPathError(null);
                }}
                aria-label="Cancel"
                className="p-1.5 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </form>
        )}

        {pathError && (
          <p className="text-[11px] text-red-600 dark:text-red-400 font-medium">{pathError}</p>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files or folders..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded focus:outline-none focus:border-emerald-600"
          />
        </div>
      </div>

      {/* Nested Tree */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
        <div className="px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between tabular-nums">
          <span>Files ({filePaths.length})</span>
          {hasUnsavedChanges && (
            <span className="text-amber-600 dark:text-amber-400">Unsaved edits</span>
          )}
        </div>

        {treeNodes.length === 0 ? (
          <div className="px-3 py-6 text-xs text-slate-500 dark:text-slate-400 text-center">
            No matching files in workspace.
          </div>
        ) : (
          treeNodes.map((node) => renderTreeNode(node, 0))
        )}
      </div>

      {/* Transpiled JS Preview Collapsible */}
      <div className="border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setShowJsOutput((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <Sparkles className="w-3 h-3 text-emerald-500 shrink-0" />
            <span className="truncate font-mono">JS Output: {activeJsPath}</span>
          </span>
          {showJsOutput ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
        </button>
        {showJsOutput && (
          <pre className="max-h-40 overflow-auto p-2.5 bg-slate-950 text-emerald-300 text-[10px] font-mono border-t border-slate-800 whitespace-pre">
            {activeCompiledJs || '// Fix compiler errors or select a source file to inspect transpiled JS'}
          </pre>
        )}
      </div>

      {/* Footer Code Toggle */}
      <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
          Same-folder imports need no path
        </span>
        <button
          type="button"
          onClick={onToggleCode}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded cursor-pointer whitespace-nowrap"
        >
          <Code2 className="w-3 h-3" />
          {showCode ? 'Hide Code' : 'Edit Code'}
        </button>
      </div>
    </aside>
  );
}
