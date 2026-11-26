import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

function parseErrorMessage(error: Error): { headline: string; detail: string } {
  const raw = error.message || 'An unexpected application error occurred.';
  if (raw.startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: string;
        operationType?: string;
        path?: string | null;
      };
      return {
        headline: 'Cloud Sync Permission or Connection Issue',
        detail: `${parsed.error ?? raw} (${parsed.operationType ?? 'operation'} on ${parsed.path ?? 'workspace'})`,
      };
    } catch {
      // fall through
    }
  }
  return {
    headline: 'Runtime Error in EasyJS Workspace',
    detail: raw,
  };
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { error: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('EasyJS IDE error:', error, info);
  }

  public render(): ReactNode {
    if (this.state.error) {
      const formatted = parseErrorMessage(this.state.error);
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-950 text-slate-100">
          <div className="max-w-lg w-full p-6 rounded-lg border border-red-800 bg-slate-900 space-y-4">
            <h1 className="text-base font-semibold text-red-400">{formatted.headline}</h1>
            <pre className="p-3 rounded bg-slate-950 text-xs font-mono text-red-300 overflow-x-auto whitespace-pre-wrap">
              {formatted.detail}
            </pre>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
              >
                Recover Workspace
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
