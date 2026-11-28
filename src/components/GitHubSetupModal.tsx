import { useState } from 'react';
import { AlertCircle, Check, Copy, ExternalLink, KeyRound, ShieldCheck, X } from 'lucide-react';

interface GitHubSetupModalProps {
  open: boolean;
  onClose: () => void;
  configError?: string | null;
  suggestedCallbackUrl?: string;
  appUrl?: string;
}

export function GitHubSetupModal({
  open,
  onClose,
  configError,
  suggestedCallbackUrl,
  appUrl,
}: GitHubSetupModalProps) {
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [copiedHome, setCopiedHome] = useState(false);

  if (!open) return null;

  const currentHost =
    typeof window !== 'undefined'
      ? `${window.location.protocol}//${window.location.host}`
      : 'https://ais-dev-xev6cgrssaehseauz3aaot-915595702979.asia-east1.run.app';

  const effectiveHomeUrl = appUrl || currentHost;
  const effectiveCallbackUrl = suggestedCallbackUrl || `${effectiveHomeUrl}/api/auth/github/callback`;

  const copyToClipboard = async (text: string, type: 'callback' | 'home') => {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'callback') {
        setCopiedCallback(true);
        setTimeout(() => setCopiedCallback(false), 2000);
      } else {
        setCopiedHome(true);
        setTimeout(() => setCopiedHome(false), 2000);
      }
    } catch {
      // Fallback
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
      <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                GitHub OAuth Setup Guide
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Fix 404 error and connect your GitHub repositories
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4 overflow-y-auto text-xs text-slate-700 dark:text-slate-300">
          {/* Explanation of 404 Cause */}
          <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                Why GitHub shows "404 - Didn't find anything here"
              </p>
              <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                GitHub throws this 404 when the URL passes a username instead of a registered OAuth App Client ID, or when the OAuth Application has not been registered on GitHub yet.
              </p>
              {configError && (
                <p className="text-[11px] font-mono text-amber-950 dark:text-amber-100 bg-amber-100 dark:bg-amber-900/50 p-1.5 rounded mt-1">
                  {configError}
                </p>
              )}
            </div>
          </div>

          {/* Quick Steps */}
          <div className="space-y-3">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              How to register your OAuth App in 1 minute:
            </p>

            <ol className="list-decimal list-inside space-y-2.5 text-slate-600 dark:text-slate-300">
              <li>
                Open{' '}
                <a
                  href="https://github.com/settings/developers"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-blue-600 dark:text-blue-400 underline inline-flex items-center gap-0.5"
                >
                  GitHub Developer Settings <ExternalLink className="w-3 h-3 inline" />
                </a>{' '}
                and click <strong>New OAuth App</strong>.
              </li>
              <li>
                Set <strong>Application Name</strong> to <code className="px-1 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono">PowerScript Workspace</code>.
              </li>
              <li className="space-y-1">
                <div>Set <strong>Homepage URL</strong>:</div>
                <div className="flex items-center gap-1.5 mt-1">
                  <input
                    type="text"
                    readOnly
                    value={effectiveHomeUrl}
                    className="flex-1 px-2.5 py-1 text-xs font-mono bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(effectiveHomeUrl, 'home')}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 rounded cursor-pointer shrink-0"
                  >
                    {copiedHome ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedHome ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </li>
              <li className="space-y-1">
                <div>Set <strong>Authorization callback URL</strong>:</div>
                <div className="flex items-center gap-1.5 mt-1">
                  <input
                    type="text"
                    readOnly
                    value={effectiveCallbackUrl}
                    className="flex-1 px-2.5 py-1 text-xs font-mono bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(effectiveCallbackUrl, 'callback')}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 rounded cursor-pointer shrink-0"
                  >
                    {copiedCallback ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedCallback ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </li>
              <li>
                Click <strong>Register application</strong>, generate a <strong>Client Secret</strong>, and update your environment variables:
                <div className="mt-1.5 p-2 rounded bg-slate-100 dark:bg-slate-950 font-mono text-[11px] text-slate-800 dark:text-slate-200 space-y-0.5">
                  <div>GITHUB_CLIENT_ID=Ov23li... (the 20-character Client ID)</div>
                  <div>GITHUB_CLIENT_SECRET=... (your generated secret)</div>
                </div>
              </li>
            </ol>
          </div>

          {/* Independent Google Workspace Note */}
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
              <strong>Google Sign-In is 100% active:</strong> You can sign in with Google right now to save, restore, and synchronize all your PowerScript projects in the cloud without waiting for GitHub setup.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950">
          <a
            href="https://github.com/settings/developers"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium hover:underline"
          >
            Open GitHub Developer Settings <ExternalLink className="w-3 h-3" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
