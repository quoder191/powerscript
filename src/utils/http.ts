export class JsonResponseError extends Error {
  readonly status: number;
  readonly isHtml: boolean;

  constructor(status: number, isHtml: boolean, message: string) {
    super(message);
    this.name = 'JsonResponseError';
    this.status = status;
    this.isHtml = isHtml;
  }
}

function looksLikeHtml(text: string): boolean {
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body') ||
    trimmed.startsWith('<script')
  );
}

export async function safeParseJsonResponse<T = Record<string, unknown>>(
  res: globalThis.Response,
  endpointLabel?: string
): Promise<T> {
  const text = await res.text();
  const trimmed = text.trim();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (!trimmed) {
    if (!res.ok) {
      throw new JsonResponseError(
        res.status,
        false,
        `Empty error response from ${endpointLabel || 'server'} (HTTP ${res.status}).`
      );
    }
    return {} as T;
  }

  if (looksLikeHtml(trimmed) || (trimmed.startsWith('<') && !contentType.includes('json'))) {
    const label = endpointLabel ? ` from ${endpointLabel}` : '';
    throw new JsonResponseError(
      res.status,
      true,
      `Server returned HTML instead of JSON${label} (HTTP ${res.status}). Please refresh or ensure the backend API is running.`
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const label = endpointLabel ? ` from ${endpointLabel}` : '';
    throw new JsonResponseError(
      res.status,
      false,
      `Invalid JSON response${label} (HTTP ${res.status}).`
    );
  }
}

export async function tryParseJsonResponse<T = Record<string, unknown>>(
  res: globalThis.Response
): Promise<T | null> {
  try {
    return await safeParseJsonResponse<T>(res);
  } catch {
    return null;
  }
}
