import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  FolderGit2,
  FolderPlus,
  GitBranch,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { WorkspaceProject } from '../utils/fileStorage.ts';

export interface GitHubUserSummary {
  id: number;
  login: string;
  name?: string | null;
  avatarUrl?: string | null;
}

export interface CloudProjectSummary {
  id: string;
  name: string;
  entryFile: string;
  revision: number;
  updatedAt: number;
  provider: 'firebase' | 'github';
  githubRepoLabel?: string;
}

export interface SyncConflictInfo {
  provider: 'firebase' | 'github';
  localRevision: number;
  remoteRevision: number;
  remoteProjectName: string;
  remoteUpdatedAt?: number;
}

interface AuthCloudBarProps {
  googleUser: User | null;
  githubUser: GitHubUserSummary | null;
  githubConfigured: boolean;
  githubConfigError?: string | null;
  projects: WorkspaceProject[];
  activeProject: WorkspaceProject;
  cloudProjects: CloudProjectSummary[];
  syncState: 'local' | 'saving' | 'synced' | 'conflict' | 'error';
  syncMessage?: string | null;
  syncConflict: SyncConflictInfo | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onGitHubSignIn: () => Promise<void>;
  onGitHubSignOut: () => Promise<void>;
  onSelectLocalProject: (projectId: string) => void;
  onCreateProject: (name: string) => void;
  onDeleteProject: (projectId: string) => void;
  onSyncNow: () => Promise<void>;
  onRecoverCloudProject: (summary: CloudProjectSummary) => Promise<void>;
  onOpenGitHubModal: () => void;
  onOpenGitHubSetupModal?: () => void;
  onResolveConflict: (action: 'keep-cloud' | 'overwrite-cloud' | 'save-copy') => Promise<void>;
  onDismissConflict: () => void;
}

export function AuthCloudBar({
  googleUser,
  githubUser,
  githubConfigured,
  githubConfigError,
  projects,
  activeProject,
  cloudProjects,
  syncState,
  syncMessage,
  syncConflict,
  onGoogleSignIn,
  onGoogleSignOut,
  onGitHubSignIn,
  onGitHubSignOut,
  onSelectLocalProject,
  onCreateProject,
  onDeleteProject,
  onSyncNow,
  onRecoverCloudProject,
  onOpenGitHubModal,
  onOpenGitHubSetupModal,
  onResolveConflict,
  onDismissConflict,
}: AuthCloudBarProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [authBusy, setAuthBusy] = useState<'google' | 'github' | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutsideClick);
    return () => window.removeEventListener('mousedown', onOutsideClick);
  }, [drawerOpen]);

  const handleGoogleClick = async () => {
    setAuthBusy('google');
    setAuthNotice(null);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(null);
    }
  };

  const handleGitHubClick = async () => {
    setAuthBusy('github');
    setAuthNotice(null);
    try {
      await onGitHubSignIn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub sign-in failed.';
      setAuthNotice(msg);
      if (!githubConfigured || githubConfigError) {
        onOpenGitHubSetupModal?.();
      }
    } finally {
      setAuthBusy(null);
    }
  };

  const isSignedIn = Boolean(googleUser || githubUser);

  return (
    <div className="shrink-0 px-6 py-1.5 bg-slate-100/80 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
      {/* Left: Project Switcher & Cloud Recovery */}
      <div className="flex flex-wrap items-center gap-2 min-w-0 relative" ref={drawerRef}>
        <label htmlFor="workspace-project-select" className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Project
        </label>
        <select
          id="workspace-project-select"
          value={activeProject.id}
          onChange={(e) => onSelectLocalProject(e.target.value)}
          className="px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-md max-w-48 truncate"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({Object.keys(p.files).length})
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer"
        >
          <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          Projects & Recovery
          {cloudProjects.length > 0 && (
            <span className="px-1.5 py-0.2 text-[10px] rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 font-semibold">
              {cloudProjects.length}
            </span>
          )}
        </button>

        {activeProject.githubRepo && (
          <button
            type="button"
            onClick={onOpenGitHubModal}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded hover:bg-slate-300/70 dark:hover:bg-slate-700 cursor-pointer"
            title="Push or inspect linked GitHub repository"
          >
            <GitBranch className="w-3 h-3 text-emerald-500" />
            {activeProject.githubRepo.owner}/{activeProject.githubRepo.repo}:{activeProject.githubRepo.branch}
          </button>
        )}

        {/* Sync Indicator */}
        <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 pl-1">
          {syncState === 'saving' && (
            <>
              <RefreshCw className="w-3 h-3 animate-spin text-emerald-500" />
              <span>Saving to cloud...</span>
            </>
          )}
          {syncState === 'synced' && (
            <>
              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
              <span className="text-emerald-700 dark:text-emerald-400">Saved to Cloud (rev {activeProject.revision})</span>
            </>
          )}
          {syncState === 'conflict' && (
            <button
              type="button"
              onClick={() => syncConflict && void onResolveConflict('keep-cloud')}
              className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold cursor-pointer"
            >
              <AlertTriangle className="w-3 h-3" />
              Sync Conflict
            </button>
          )}
          {syncState === 'error' && (
            <span className="text-red-600 dark:text-red-400">{syncMessage || 'Cloud sync paused'}</span>
          )}
          {syncState === 'local' && (
            <>
              <CloudOff className="w-3 h-3 text-slate-400" />
              <span>{isSignedIn ? 'Local draft' : 'Saved locally'}</span>
            </>
          )}

          {isSignedIn && (
            <button
              type="button"
              onClick={() => void onSyncNow()}
              title="Sync active project to cloud now"
              className="p-1 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 rounded cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Projects & Cloud Recovery Dropdown Drawer */}
        {drawerOpen && (
          <div className="absolute left-0 top-full mt-1.5 z-40 w-96 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Workspaces & Cross-Device Recovery
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Close
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newProjectName.trim()) return;
                onCreateProject(newProjectName.trim());
                setNewProjectName('');
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="New project name..."
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Create
              </button>
            </form>

            <div className="space-y-1 max-h-40 overflow-y-auto">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Local Projects ({projects.length})
              </div>
              {projects.map((p) => (
                <div
                  key={p.id}
                  className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded text-xs ${
                    p.id === activeProject.id
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectLocalProject(p.id);
                      setDrawerOpen(false);
                    }}
                    className="flex-1 text-left truncate font-medium cursor-pointer"
                  >
                    {p.name}
                    <span className="ml-1.5 text-[10px] text-slate-500 font-mono">
                      ({Object.keys(p.files).length} files)
                    </span>
                  </button>
                  {projects.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteProject(p.id)}
                      aria-label={`Delete project ${p.name}`}
                      className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-2 space-y-1 max-h-48 overflow-y-auto">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Cloud Saved Projects ({cloudProjects.length})
              </div>
              {!isSignedIn ? (
                <p className="text-[11px] text-slate-500 py-2">
                  Sign in with Google or GitHub to back up and recover projects across devices.
                </p>
              ) : cloudProjects.length === 0 ? (
                <p className="text-[11px] text-slate-500 py-2">
                  No cloud projects found yet. Edits autosave automatically once signed in.
                </p>
              ) : (
                cloudProjects.map((cp) => (
                  <div
                    key={`${cp.provider}:${cp.id}`}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">
                        {cp.name}{' '}
                        <span className="text-[10px] uppercase font-semibold px-1 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {cp.provider}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">
                        rev {cp.revision} · entry: {cp.entryFile}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void onRecoverCloudProject(cp);
                        setDrawerOpen(false);
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer shrink-0"
                    >
                      Restore
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Right: Independent Google Auth & GitHub OAuth + Repo Integration */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {authNotice && (
          <span className="text-[11px] text-amber-600 dark:text-amber-400 max-w-xs truncate" title={authNotice}>
            {authNotice}
          </span>
        )}

        {githubUser && (
          <button
            type="button"
            onClick={onOpenGitHubModal}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 rounded-md hover:opacity-90 cursor-pointer"
          >
            <FolderGit2 className="w-3.5 h-3.5" />
            GitHub Repos
          </button>
        )}

        {/* Google Login (independent of GitHub) */}
        {googleUser ? (
          <div className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-0.5 rounded-md bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {googleUser.photoURL && (
              <img
                src={googleUser.photoURL}
                alt=""
                className="w-4 h-4 rounded-full"
                referrerPolicy="no-referrer"
              />
            )}
            <span className="text-[11px] font-medium truncate max-w-28">
              {googleUser.displayName || googleUser.email || 'Google'}
            </span>
            <button
              type="button"
              onClick={() => void onGoogleSignOut()}
              title="Sign out of Google"
              aria-label="Sign out of Google"
              className="p-0.5 text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <LogOut className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleGoogleClick()}
            disabled={authBusy === 'google'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-60"
          >
            <span className="w-3.5 h-3.5 inline-flex items-center justify-center font-bold text-blue-600">G</span>
            {authBusy === 'google' ? 'Signing in...' : 'Sign in with Google'}
          </button>
        )}

        {/* GitHub Login (independent of Google) */}
        {githubUser ? (
          <div className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-0.5 rounded-md bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {githubUser.avatarUrl && (
              <img
                src={githubUser.avatarUrl}
                alt=""
                className="w-4 h-4 rounded-full"
                referrerPolicy="no-referrer"
              />
            )}
            <span className="text-[11px] font-mono font-medium truncate max-w-24">
              @{githubUser.login}
            </span>
            <button
              type="button"
              onClick={() => void onGitHubSignOut()}
              title="Sign out of GitHub"
              aria-label="Sign out of GitHub"
              className="p-0.5 text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <LogOut className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleGitHubClick()}
              disabled={authBusy === 'github'}
              title={
                githubConfigured
                  ? 'Connect GitHub to import repos and push transpiled JS'
                  : githubConfigError || 'Requires GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET on server'
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 hover:bg-slate-800 dark:hover:bg-slate-700 rounded-md cursor-pointer disabled:opacity-60"
            >
              <FolderGit2 className="w-3.5 h-3.5" />
              {authBusy === 'github' ? 'Connecting...' : 'Sign in with GitHub'}
            </button>
            {(!githubConfigured || Boolean(githubConfigError)) && onOpenGitHubSetupModal && (
              <button
                type="button"
                onClick={onOpenGitHubSetupModal}
                className="px-2 py-1 text-[11px] font-medium bg-amber-100 hover:bg-amber-200 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-900/80 rounded border border-amber-300 dark:border-amber-800 cursor-pointer"
                title="Configure GitHub OAuth Application (Fix 404)"
              >
                OAuth Setup
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sync Conflict Modal */}
      {syncConflict && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-lg bg-white dark:bg-slate-900 border border-amber-500/60 shadow-xl p-5 space-y-4"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Cloud Sync Conflict Detected
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Project "{syncConflict.remoteProjectName}" was updated on another device (remote revision{' '}
                  {syncConflict.remoteRevision} vs local revision {syncConflict.localRevision}). Choose how to resolve safely:
                </p>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={onDismissConflict}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => void onResolveConflict('save-copy')}
                className="px-3 py-1.5 text-xs font-medium bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded cursor-pointer"
              >
                Save Local as Copy
              </button>
              <button
                type="button"
                onClick={() => void onResolveConflict('overwrite-cloud')}
                className="px-3 py-1.5 text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded cursor-pointer"
              >
                Overwrite Cloud
              </button>
              <button
                type="button"
                onClick={() => void onResolveConflict('keep-cloud')}
                className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded cursor-pointer"
              >
                Load Cloud Version
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
