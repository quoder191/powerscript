import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderGit2,
  GitBranch,
  Loader2,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { compileProject } from '../compiler/index.ts';
import { toProjectFileMap, type WorkspaceProject } from '../utils/fileStorage.ts';
import { safeParseJsonResponse, tryParseJsonResponse } from '../utils/http.ts';

interface GitHubRepoItem {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  updatedAt?: string;
}

interface GitHubBranchItem {
  name: string;
  sha: string;
}

interface GitHubModalProps {
  open: boolean;
  project: WorkspaceProject;
  onClose: () => void;
  onImportComplete: (imported: {
    name: string;
    owner: string;
    repo: string;
    branch: string;
    baseSha: string;
    files: Record<string, { content: string }>;
    entryFile: string;
  }) => void;
  onPushSuccess: (updatedLink: {
    owner: string;
    repo: string;
    branch: string;
    baseSha: string;
  }) => void;
}

export function GitHubModal({
  open,
  project,
  onClose,
  onImportComplete,
  onPushSuccess,
}: GitHubModalProps) {
  const [tab, setTab] = useState<'import' | 'push'>(project.githubRepo ? 'push' : 'import');
  const [repos, setRepos] = useState<GitHubRepoItem[]>([]);
  const [repoSearch, setRepoSearch] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [selectedRepoFull, setSelectedRepoFull] = useState<string>(
    project.githubRepo ? `${project.githubRepo.owner}/${project.githubRepo.repo}` : ''
  );
  const [branches, setBranches] = useState<GitHubBranchItem[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string>(
    project.githubRepo?.branch || 'main'
  );
  const [commitMessage, setCommitMessage] = useState('chore: push transpiled EasyJS JavaScript build');
  const [includeSources, setIncludeSources] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSuccess, setStatusSuccess] = useState<string | null>(null);
  const [conflictRemoteSha, setConflictRemoteSha] = useState<string | null>(null);

  const selectedRepo = useMemo(
    () => repos.find((r) => r.fullName === selectedRepoFull) ?? null,
    [repos, selectedRepoFull]
  );

  const compiledPreview = useMemo(() => {
    return compileProject(toProjectFileMap(project), project.entryFile, { optimize: false });
  }, [project]);

  const filesToPushList = useMemo(() => {
    const out = Object.keys(compiledPreview.compiledFiles);
    if (includeSources) {
      for (const p of Object.keys(project.files)) {
        if (!out.includes(p)) out.push(p);
      }
    }
    return out.sort();
  }, [compiledPreview.compiledFiles, includeSources, project.files]);

  useEffect(() => {
    if (!open) return;
    setStatusError(null);
    setStatusSuccess(null);
    setConflictRemoteSha(null);
    setLoadingRepos(true);
    fetch('/api/github/repos', { credentials: 'same-origin' })
      .then(async (res) => {
        const data = await safeParseJsonResponse<{ repos?: GitHubRepoItem[]; error?: string }>(
          res,
          '/api/github/repos'
        );
        if (!res.ok) throw new Error(data.error || 'Failed to load repositories.');
        const list = data.repos ?? [];
        setRepos(list);
        if (!selectedRepoFull && list.length > 0) {
          setSelectedRepoFull(list[0].fullName);
          setSelectedBranch(list[0].defaultBranch || 'main');
        }
      })
      .catch((err) => {
        setStatusError(err instanceof Error ? err.message : 'Unable to fetch GitHub repositories.');
      })
      .finally(() => setLoadingRepos(false));
  }, [open, selectedRepoFull]);

  useEffect(() => {
    if (!open || !selectedRepo) return;
    fetch(
      `/api/github/branches?owner=${encodeURIComponent(selectedRepo.owner)}&repo=${encodeURIComponent(selectedRepo.name)}`,
      { credentials: 'same-origin' }
    )
      .then(async (res) => {
        const data = await tryParseJsonResponse<{ branches?: GitHubBranchItem[]; error?: string }>(res);
        if (!res.ok || !data) return;
        const list = data.branches ?? [];
        setBranches(list);
        if (list.length > 0 && !list.some((b) => b.name === selectedBranch)) {
          setSelectedBranch(selectedRepo.defaultBranch || list[0].name);
        }
      })
      .catch(() => {
        // Non-fatal branch fetch error
      });
  }, [open, selectedRepo, selectedBranch]);

  if (!open) return null;

  const filteredRepos = repos.filter((r) =>
    r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase())
  );

  const targetOwner = selectedRepo?.owner || project.githubRepo?.owner || '';
  const targetRepo = selectedRepo?.name || project.githubRepo?.repo || '';

  const handleImport = async () => {
    if (!targetOwner || !targetRepo) return;
    setBusy(true);
    setStatusError(null);
    setStatusSuccess(null);
    try {
      const res = await fetch('/api/github/import', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: targetOwner,
          repo: targetRepo,
          branch: selectedBranch,
        }),
      });
      const data = await safeParseJsonResponse<{
        owner?: string;
        repo?: string;
        branch?: string;
        baseSha?: string;
        files?: Record<string, { content: string }>;
        entryFile?: string;
        error?: string;
      }>(res, '/api/github/import');
      if (!res.ok || !data.files) {
        throw new Error(data.error || 'Repository import failed.');
      }
      onImportComplete({
        name: `${targetOwner}/${targetRepo}`,
        owner: data.owner || targetOwner,
        repo: data.repo || targetRepo,
        branch: data.branch || selectedBranch,
        baseSha: data.baseSha || '',
        files: data.files,
        entryFile: data.entryFile || 'main.ejs',
      });
      setStatusSuccess(`Imported ${Object.keys(data.files).length} files from ${targetOwner}/${targetRepo}.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePush = async (overrideBaseSha?: string) => {
    if (!targetOwner || !targetRepo) {
      setStatusError('Select a target GitHub repository first.');
      return;
    }
    if (!compiledPreview.success || !compiledPreview.securityVerdict.approved) {
      setStatusError('Fix compiler or security diagnostics before pushing transpiled JavaScript.');
      return;
    }

    const baseShaToSend =
      overrideBaseSha ??
      (project.githubRepo &&
      project.githubRepo.owner === targetOwner &&
      project.githubRepo.repo === targetRepo &&
      project.githubRepo.branch === selectedBranch
        ? project.githubRepo.baseSha
        : branches.find((b) => b.name === selectedBranch)?.sha);

    setBusy(true);
    setStatusError(null);
    setStatusSuccess(null);
    setConflictRemoteSha(null);

    try {
      const res = await fetch('/api/github/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: targetOwner,
          repo: targetRepo,
          branch: selectedBranch,
          baseSha: baseShaToSend,
          commitMessage: commitMessage.trim() || 'chore: push transpiled EasyJS JavaScript build',
          files: toProjectFileMap(project),
          entryPath: project.entryFile,
          includeSources,
        }),
      });
      const data = await safeParseJsonResponse<{
        ok?: boolean;
        conflict?: boolean;
        commitSha?: string;
        remoteHeadSha?: string;
        pushedFiles?: string[];
        error?: string;
      }>(res, '/api/github/push');

      if (res.status === 409 && data.conflict) {
        setConflictRemoteSha(data.remoteHeadSha || null);
        setStatusError(
          data.error ||
            'Remote branch advanced since your last sync. Confirm below to update base SHA and push.'
        );
        return;
      }

      if (!res.ok || !data.ok) {
        throw new Error(data.error || `GitHub push failed (HTTP ${res.status}).`);
      }

      const newSha = data.commitSha || '';
      onPushSuccess({
        owner: targetOwner,
        repo: targetRepo,
        branch: selectedBranch,
        baseSha: newSha,
      });
      setStatusSuccess(
        `Pushed ${data.pushedFiles?.length ?? filesToPushList.length} files to ${targetOwner}/${targetRepo}@${selectedBranch} (${newSha.slice(0, 7)}).`
      );
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'GitHub push failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              GitHub Repository Sync
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close GitHub dialog"
            className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex gap-4 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`pb-2.5 border-b-2 cursor-pointer ${
              tab === 'import'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Import Repository
          </button>
          <button
            type="button"
            onClick={() => setTab('push')}
            className={`pb-2.5 border-b-2 cursor-pointer ${
              tab === 'push'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Push Transpiled JS ({filesToPushList.length})
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* Shared Repository + Branch Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Select Repository
              </label>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={repoSearch}
                  onChange={(e) => setRepoSearch(e.target.value)}
                  placeholder="Filter repos..."
                  className="w-full pl-8 pr-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
            </div>

            {loadingRepos ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Loading repositories...
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={selectedRepoFull}
                  onChange={(e) => setSelectedRepoFull(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                >
                  {filteredRepos.length === 0 ? (
                    <option value="">No repositories matched</option>
                  ) : (
                    filteredRepos.map((r) => (
                      <option key={r.id} value={r.fullName}>
                        {r.fullName} {r.private ? '(private)' : ''}
                      </option>
                    ))
                  )}
                </select>

                <div className="flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-slate-400 shrink-0" />
                  <select
                    value={selectedBranch}
                    onChange={(e) => setSelectedBranch(e.target.value)}
                    className="flex-1 px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                  >
                    {branches.length === 0 ? (
                      <option value={selectedBranch}>{selectedBranch}</option>
                    ) : (
                      branches.map((b) => (
                        <option key={b.name} value={b.name}>
                          {b.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            )}
          </div>

          {tab === 'import' && (
            <div className="p-3.5 rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <p>
                Importing fetches source files from <span className="font-mono font-semibold">{targetOwner}/{targetRepo || '...'}</span> ({selectedBranch}) while preserving all nested folder paths and original filenames.
              </p>
              <button
                type="button"
                disabled={busy || !targetRepo}
                onClick={() => void handleImport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                Import Project Structure
              </button>
            </div>
          )}

          {tab === 'push' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Commit Message
                </label>
                <input
                  type="text"
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSources}
                  onChange={(e) => setIncludeSources(e.target.checked)}
                />
                Also include original <code className="font-mono">.ejs</code> source files alongside transpiled JavaScript
              </label>

              <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800/70 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Files queued to push (preserving nested folders & filenames)
                </div>
                <div className="max-h-36 overflow-y-auto p-2.5 space-y-1 font-mono text-[11px] bg-slate-50 dark:bg-slate-950">
                  {filesToPushList.map((filePath) => (
                    <div key={filePath} className="text-emerald-700 dark:text-emerald-400">
                      + {filePath}
                    </div>
                  ))}
                </div>
              </div>

              {!compiledPreview.success && (
                <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                  Compilation has errors — fix diagnostics before pushing transpiled JavaScript.
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !targetRepo || !compiledPreview.success}
                  onClick={() => void handlePush()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  Push Transpiled JS to {selectedBranch}
                </button>
              </div>
            </div>
          )}

          {statusError && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-xs text-red-700 dark:text-red-300 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusError}</span>
              </div>
              {conflictRemoteSha && (
                <button
                  type="button"
                  onClick={() => void handlePush(conflictRemoteSha)}
                  className="px-3 py-1 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer"
                >
                  Push On Top of Remote HEAD ({conflictRemoteSha.slice(0, 7)})
                </button>
              )}
            </div>
          )}

          {statusSuccess && (
            <div className="p-3 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusSuccess}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
