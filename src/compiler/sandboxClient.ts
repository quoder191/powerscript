import {
  compileEasyJS,
  compileProject,
  runEasyJSAsync,
  runProjectAsync,
  type CompileResult,
  type ProjectCompileOptions,
  type ProjectRunResult,
  type RunResult,
} from './index.ts';
import type { ExecuteAsyncOptions, ExecutionResult } from './utils/helpers.ts';
import {
  JsonResponseError,
  safeParseJsonResponse,
  tryParseJsonResponse,
} from '../utils/http.ts';

interface CachedSession {
  token: string;
  expiresAt: number;
}

class ServerHttpRejectionError extends Error {
  readonly status: number;
  readonly payload: Record<string, unknown>;

  constructor(status: number, message: string, payload: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ServerHttpRejectionError';
    this.status = status;
    this.payload = payload;
  }
}

let cachedSession: CachedSession | null = null;
let pendingSessionFetch: Promise<string> | null = null;

async function fetchNewSessionToken(): Promise<string> {
  const res = await fetch('/api/auth/session', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    const payload = (await tryParseJsonResponse<Record<string, unknown>>(res)) ?? {};
    const msg =
      typeof payload.error === 'string'
        ? payload.error
        : `Session authentication rejected (HTTP ${res.status}).`;
    throw new ServerHttpRejectionError(res.status, msg, payload);
  }

  let data: { token?: unknown; expiresAt?: unknown };
  try {
    data = await safeParseJsonResponse<{ token?: unknown; expiresAt?: unknown }>(
      res,
      '/api/auth/session'
    );
  } catch (err) {
    if (err instanceof JsonResponseError) {
      throw new ServerHttpRejectionError(err.status || 502, err.message);
    }
    throw err;
  }
  if (typeof data.token !== 'string' || !data.token) {
    throw new ServerHttpRejectionError(500, 'Invalid authentication session payload from server.');
  }

  const expiresAt =
    typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)
      ? data.expiresAt
      : Date.now() + 60_000;

  cachedSession = { token: data.token, expiresAt };
  return data.token;
}

async function getSessionToken(forceRefresh = false): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && cachedSession && now < cachedSession.expiresAt - 30_000) {
    return cachedSession.token;
  }

  if (forceRefresh) {
    cachedSession = null;
  }

  if (!pendingSessionFetch) {
    pendingSessionFetch = fetchNewSessionToken().finally(() => {
      pendingSessionFetch = null;
    });
  }
  return pendingSessionFetch;
}

function createRequestReplayHeaders(): Record<string, string> {
  let nonce: string;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    nonce = crypto.randomUUID();
  } else {
    nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
  return {
    'X-Request-Nonce': nonce,
    'X-Request-Timestamp': String(Date.now()),
  };
}

async function postJsonAuthenticated(
  url: string,
  body: Record<string, unknown>
): Promise<globalThis.Response> {
  let token = await getSessionToken(false);
  let res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...createRequestReplayHeaders(),
    },
    body: JSON.stringify(body),
  });

  if (res.status === 401) {
    token = await getSessionToken(true);
    res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...createRequestReplayHeaders(),
      },
      body: JSON.stringify(body),
    });
  }

  return res;
}

function buildFailClosedRejectionResult(
  localCompiled: CompileResult,
  status: number,
  data: {
    blocked?: boolean;
    diagnostics?: CompileResult['diagnostics'];
    securityVerdict?: CompileResult['securityVerdict'];
    security?: CompileResult['security'];
    execution?: ExecutionResult;
    error?: string;
  }
): RunResult {
  const message =
    data.error ??
    (status === 401 || status === 403
      ? 'Server fail-closed security gate rejected execution.'
      : `Server sandbox rejected request (HTTP ${status}).`);

  return {
    ...localCompiled,
    success: false,
    code: '',
    diagnostics: data.diagnostics ?? localCompiled.diagnostics,
    securityVerdict: data.securityVerdict ?? {
      approved: false,
      analysisComplete: status !== 403 && status !== 401 ? localCompiled.securityVerdict.analysisComplete : false,
      blockedCount: Math.max(1, localCompiled.securityVerdict.blockedCount),
      blockedReasons: [message],
    },
    security: data.security ?? localCompiled.security,
    execution: data.execution ?? {
      logs: [],
      pointerEvents: [],
      durationMs: 0,
      error: message,
    },
  };
}

function requiresInteractiveClientHost(compiled: CompileResult | ProjectRunResult, source: string, options: ExecuteAsyncOptions): boolean {
  const hasStdin = Array.isArray(options.stdin) && options.stdin.length > 0;
  if (hasStdin) return false;

  const usesInteractiveDialogs = /\b(alert|confirm|prompt|input)\s*\(/.test(source);
  const usesYourGui =
    /yourgui/.test(source) ||
    /\b(heading|button|section|input|select|checkbox|dom|row|column|style)\b/.test(source);

  if (usesInteractiveDialogs) return true;
  if (usesYourGui && compiled.code.includes('yourgui')) return true;
  return false;
}

export async function runEasyJSServerSandbox(
  source: string,
  options: ExecuteAsyncOptions = {}
): Promise<RunResult> {
  const localCompiled = compileEasyJS(source, {
    interactiveAsync: true,
    securityPolicy: options.securityPolicy,
  });

  if (!localCompiled.success || !localCompiled.securityVerdict.approved) {
    return localCompiled;
  }

  if (requiresInteractiveClientHost(localCompiled, source, options)) {
    try {
      const gateRes = await postJsonAuthenticated('/api/compile', {
        source,
        interactiveAsync: true,
        securityPolicy: options.securityPolicy,
      });

      if (!gateRes.ok) {
        const blocked = (await tryParseJsonResponse<Record<string, unknown>>(gateRes)) ?? {};
        return buildFailClosedRejectionResult(localCompiled, gateRes.status, blocked as never);
      }
    } catch (err) {
      if (err instanceof ServerHttpRejectionError) {
        return buildFailClosedRejectionResult(localCompiled, err.status, {
          error: err.message,
        });
      }
    }
    return runEasyJSAsync(source, options);
  }

  try {
    const res = await postJsonAuthenticated('/api/execute', {
      source,
      stdin: options.stdin ?? [],
      securityPolicy: options.securityPolicy,
    });

    const data = await safeParseJsonResponse<{
      success: boolean;
      blocked?: boolean;
      diagnostics?: CompileResult['diagnostics'];
      securityVerdict?: CompileResult['securityVerdict'];
      security?: CompileResult['security'];
      timings?: CompileResult['timings'];
      execution?: ExecutionResult;
      error?: string;
    }>(res, '/api/execute');

    if (res.status === 401 || res.status === 403 || data.blocked) {
      return buildFailClosedRejectionResult(localCompiled, res.status, data);
    }

    if (!res.ok) {
      return {
        ...localCompiled,
        execution: {
          logs: [],
          pointerEvents: [],
          durationMs: 0,
          error: data.error ?? `Server sandbox error (HTTP ${res.status})`,
        },
      };
    }

    const execution: ExecutionResult = data.execution ?? {
      logs: [],
      pointerEvents: [],
      durationMs: 0,
    };

    for (const line of execution.logs) {
      options.onLog?.(line);
    }
    for (const vis of execution.visualOutputs ?? []) {
      options.onVisual?.(vis);
    }
    for (const route of execution.registeredRoutes ?? []) {
      options.onServerStart?.(3000, [route]);
    }

    return {
      ...localCompiled,
      timings: data.timings ?? localCompiled.timings,
      securityVerdict: data.securityVerdict ?? localCompiled.securityVerdict,
      execution,
    };
  } catch (err) {
    if (err instanceof ServerHttpRejectionError) {
      return buildFailClosedRejectionResult(localCompiled, err.status, {
        error: err.message,
      });
    }
    if (err instanceof JsonResponseError) {
      return buildFailClosedRejectionResult(localCompiled, err.status || 502, {
        error: err.message,
      });
    }
    return runEasyJSAsync(source, options);
  }
}

export async function runEasyJSProjectServerSandbox(
  files: Record<string, string>,
  entryPath: string,
  options: ExecuteAsyncOptions & ProjectCompileOptions = {}
): Promise<ProjectRunResult> {
  const localCompiled = compileProject(files, entryPath, {
    ...options,
    interactiveAsync: true,
  });

  if (!localCompiled.success || !localCompiled.securityVerdict.approved) {
    return localCompiled;
  }

  const allSources = Object.values(files).join('\n');
  if (requiresInteractiveClientHost(localCompiled, allSources, options) || localCompiled.bundledCode.includes('yourgui')) {
    try {
      const gateRes = await postJsonAuthenticated('/api/compile', {
        files,
        entryPath,
        interactiveAsync: true,
        securityPolicy: options.securityPolicy,
      });

      if (!gateRes.ok) {
        const blocked = (await tryParseJsonResponse<Record<string, unknown>>(gateRes)) ?? {};
        const message =
          typeof blocked.error === 'string'
            ? blocked.error
            : `Server fail-closed security gate rejected execution (HTTP ${gateRes.status}).`;
        return {
          ...localCompiled,
          success: false,
          bundledCode: '',
          code: '',
          execution: { logs: [], pointerEvents: [], durationMs: 0, error: message },
        };
      }
    } catch (err) {
      if (err instanceof ServerHttpRejectionError) {
        return {
          ...localCompiled,
          success: false,
          bundledCode: '',
          code: '',
          execution: { logs: [], pointerEvents: [], durationMs: 0, error: err.message },
        };
      }
    }
    return runProjectAsync(files, entryPath, options);
  }

  try {
    const res = await postJsonAuthenticated('/api/execute', {
      files,
      entryPath,
      stdin: options.stdin ?? [],
      securityPolicy: options.securityPolicy,
    });

    const data = await safeParseJsonResponse<{
      success: boolean;
      blocked?: boolean;
      diagnostics?: ProjectRunResult['diagnostics'];
      securityVerdict?: ProjectRunResult['securityVerdict'];
      execution?: ExecutionResult;
      error?: string;
    }>(res, '/api/execute');

    if (res.status === 401 || res.status === 403 || data.blocked || !res.ok) {
      const message = data.error ?? `Server sandbox rejected project execution (HTTP ${res.status}).`;
      return {
        ...localCompiled,
        success: false,
        diagnostics: data.diagnostics ?? localCompiled.diagnostics,
        securityVerdict: data.securityVerdict ?? localCompiled.securityVerdict,
        execution: data.execution ?? {
          logs: [],
          pointerEvents: [],
          durationMs: 0,
          error: message,
        },
      };
    }

    const execution: ExecutionResult = data.execution ?? {
      logs: [],
      pointerEvents: [],
      durationMs: 0,
    };

    for (const line of execution.logs) options.onLog?.(line);
    for (const vis of execution.visualOutputs ?? []) options.onVisual?.(vis);
    for (const route of execution.registeredRoutes ?? []) options.onServerStart?.(3000, [route]);

    return {
      ...localCompiled,
      securityVerdict: data.securityVerdict ?? localCompiled.securityVerdict,
      execution,
    };
  } catch (err) {
    if (err instanceof ServerHttpRejectionError || err instanceof JsonResponseError) {
      return {
        ...localCompiled,
        success: false,
        bundledCode: '',
        code: '',
        execution: { logs: [], pointerEvents: [], durationMs: 0, error: err.message },
      };
    }
    return runProjectAsync(files, entryPath, options);
  }
}
