import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureSecureDirectory, writeFileAtomic } from './jsonDbStorage.ts';

export const GITHUB_SESSION_COOKIE_NAME = 'ps_gh_sess';
const GITHUB_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_STATE_ENTRIES = 2000;
const MAX_WORKSPACE_FILES = 150;
const MAX_WORKSPACE_FILE_CHARS = 300_000;
const MAX_WORKSPACE_TOTAL_CHARS = 2_500_000;

const UNSET_ENV_SENTINELS = new Set([
  '',
  'nothing',
  'none',
  'null',
  'undefined',
  'unset',
  '<your-github-client-id>',
  '<your-github-client-secret>',
]);

export interface GitHubOAuthUser {
  id: number;
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GitHubSessionData {
  accessToken: string;
  scope: string;
  user: GitHubOAuthUser;
  iat: number;
  exp: number;
}

export interface GitHubOAuthConfig {
  configured: boolean;
  clientId: string;
  clientSecret: string;
  configError?: string;
}

export interface GitHubRepoSummary {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  description: string;
  htmlUrl: string;
  updatedAt: string;
}

export interface GitHubBranchSummary {
  name: string;
  sha: string;
  isProtected: boolean;
}

export interface GitHubImportResult {
  owner: string;
  repo: string;
  branch: string;
  baseSha: string;
  entryFile: string;
  files: Record<string, string>;
  skippedFiles: string[];
  truncated: boolean;
}

export interface GitHubPushResult {
  ok: boolean;
  conflict?: boolean;
  status: number;
  remoteSha?: string;
  commitSha?: string;
  commitUrl?: string;
  branch: string;
  filesWritten: number;
  error?: string;
}

export interface WorkspaceProjectRecord {
  id: string;
  name: string;
  entryFile: string;
  activeFile: string;
  revision: number;
  updatedAt: number;
  files: Record<string, { content: string; language?: string; updatedAt: number }>;
  githubRepo?: {
    owner: string;
    repo: string;
    branch: string;
    baseSha?: string;
  };
}

function readCleanSecretEnv(raw: string | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (UNSET_ENV_SENTINELS.has(trimmed.toLowerCase())) return '';
  if (/^<[^>]+>$/.test(trimmed)) return '';
  return trimmed;
}

export function isValidGitHubClientId(id: string | undefined): boolean {
  if (!id || typeof id !== 'string') return false;
  const clean = id.trim();
  if (clean.length < 16 || clean.length > 64) return false;
  if (/^[a-zA-Z]+$/.test(clean) && clean.length < 20) return false;
  return /^[a-zA-Z0-9_.-]{16,64}$/.test(clean);
}

export function readGitHubOAuthConfig(): GitHubOAuthConfig {
  const clientId = readCleanSecretEnv(process.env.GITHUB_CLIENT_ID);
  const clientSecret = readCleanSecretEnv(process.env.GITHUB_CLIENT_SECRET);

  if (!clientId || !clientSecret) {
    return {
      configured: false,
      clientId: '',
      clientSecret: '',
    };
  }

  if (!isValidGitHubClientId(clientId)) {
    return {
      configured: false,
      clientId,
      clientSecret,
      configError: `Invalid GITHUB_CLIENT_ID ("${clientId}"): appears to be a username or name rather than a GitHub OAuth Client ID. OAuth Client IDs are generated under GitHub -> Settings -> Developer Settings -> OAuth Apps (typically 20 characters starting with Ov23... or 20 hex characters).`,
    };
  }

  return {
    configured: true,
    clientId,
    clientSecret,
  };
}

const derivedKeyCache = new Map<string, Buffer>();

function deriveAes256Key(masterSecret: string): Buffer {
  const effective = readCleanSecretEnv(process.env.OAUTH_TOKEN_ENCRYPTION_KEY) || masterSecret;
  const cached = derivedKeyCache.get(effective);
  if (cached) return cached;
  const key = Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(effective, 'utf8'),
      Buffer.from('powerscript-oauth-vault-salt-v1', 'utf8'),
      Buffer.from('github-session-aes-256-gcm', 'utf8'),
      32
    )
  );
  if (derivedKeyCache.size > 16) derivedKeyCache.clear();
  derivedKeyCache.set(effective, key);
  return key;
}

export function encryptGitHubSession(data: GitHubSessionData, masterSecret: string): string {
  const key = deriveAes256Key(masterSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptGitHubSession(
  sealedToken: string | null | undefined,
  masterSecret: string
): GitHubSessionData | null {
  if (!sealedToken || typeof sealedToken !== 'string' || sealedToken.length > 8192) {
    return null;
  }
  const parts = sealedToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      return null;
    }

    const key = deriveAes256Key(masterSecret);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as GitHubSessionData;

    if (
      !parsed ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp ||
      !parsed.user ||
      typeof parsed.user.id !== 'number' ||
      typeof parsed.user.login !== 'string'
    ) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function buildGitHubSessionCookieHeader(
  sealedValue: string,
  isHttps: boolean,
  maxAgeSec = Math.floor(GITHUB_SESSION_TTL_MS / 1000)
): string {
  const parts = [
    `${GITHUB_SESSION_COOKIE_NAME}=${encodeURIComponent(sealedValue)}`,
    'HttpOnly',
    'Path=/api',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function buildGitHubLogoutCookieHeader(isHttps: boolean): string {
  const parts = [`${GITHUB_SESSION_COOKIE_NAME}=`, 'HttpOnly', 'Path=/api', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export interface OAuthStatePayload {
  nonce: string;
  exp: number;
  redirectUri: string;
  codeVerifier?: string;
  issuedAt: number;
}

export class GitHubOAuthStateStore {
  private readonly secret: string;
  private readonly storageDir: string | null;
  private readonly activeStates = new Map<string, OAuthStatePayload>();

  constructor(secret: string, storageDir?: string) {
    this.secret = secret;
    const configured = storageDir || readCleanSecretEnv(process.env.OAUTH_STATE_DIR);
    const targetDir = configured || path.join(os.tmpdir(), 'powerscript-oauth-states');
    try {
      this.storageDir = ensureSecureDirectory(targetDir);
    } catch (err) {
      if (configured) {
        throw err;
      }
      this.storageDir = null;
    }
  }

  private getStateFilePath(nonce: string): string | null {
    if (!this.storageDir) return null;
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(nonce)) return null;
    return path.join(this.storageDir, `${nonce}.state.json`);
  }

  private prune(): void {
    const now = Date.now();
    for (const [k, v] of this.activeStates.entries()) {
      if (v.exp <= now) this.activeStates.delete(k);
    }
    if (this.activeStates.size >= MAX_STATE_ENTRIES) {
      this.activeStates.clear();
    }
    if (this.storageDir) {
      try {
        if (existsSync(this.storageDir)) {
          const files = readdirSync(this.storageDir);
          for (const file of files) {
            if (!file.endsWith('.state.json')) continue;
            const fullPath = path.join(this.storageDir, file);
            try {
              const content = readFileSync(fullPath, 'utf8');
              const parsed = JSON.parse(content) as { exp?: number };
              if (typeof parsed.exp === 'number' && parsed.exp <= now) {
                rmSync(fullPath, { force: true });
              }
            } catch {
              rmSync(fullPath, { force: true });
            }
          }
        }
      } catch {
        // Non-fatal pruning failure
      }
    }
  }

  public issue(redirectUri: string, codeVerifier?: string): string {
    this.prune();
    const nonce = randomBytes(24).toString('base64url');
    const exp = Date.now() + OAUTH_STATE_TTL_MS;
    const issuedAt = Date.now();
    const payloadObj: OAuthStatePayload = {
      nonce,
      exp,
      redirectUri,
      codeVerifier,
      issuedAt,
    };
    const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.secret).update(payload).digest('base64url');

    // Multi-instance shared storage: atomic write with wx flag
    const stateFile = this.getStateFilePath(nonce);
    if (this.storageDir && !stateFile) {
      throw new Error('Failed to resolve OAuth state storage file path.');
    }
    if (stateFile) {
      writeFileSync(stateFile, JSON.stringify(payloadObj), { flag: 'wx', mode: 0o600 });
    }
    this.activeStates.set(nonce, payloadObj);
    return `${payload}.${sig}`;
  }

  public consume(
    stateToken: string
  ):
    | { valid: true; redirectUri: string; codeVerifier?: string }
    | { valid: false; reason: string } {
    if (!stateToken || typeof stateToken !== 'string' || stateToken.length > 4096) {
      return { valid: false, reason: 'Missing or malformed OAuth state token.' };
    }
    const dot = stateToken.indexOf('.');
    if (dot <= 0 || dot === stateToken.length - 1) {
      return { valid: false, reason: 'Invalid OAuth state signature format.' };
    }
    const payload = stateToken.slice(0, dot);
    const sig = stateToken.slice(dot + 1);
    const expectedSig = createHmac('sha256', this.secret).update(payload).digest('base64url');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { valid: false, reason: 'OAuth state signature verification failed.' };
    }

    let decoded: OAuthStatePayload;
    try {
      decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as OAuthStatePayload;
    } catch {
      return { valid: false, reason: 'Corrupted OAuth state payload.' };
    }

    if (!decoded.nonce || typeof decoded.exp !== 'number' || typeof decoded.redirectUri !== 'string') {
      return { valid: false, reason: 'Incomplete OAuth state payload.' };
    }
    if (Date.now() > decoded.exp) {
      const stateFile = this.getStateFilePath(decoded.nonce);
      if (stateFile) {
        try { rmSync(stateFile, { force: true }); } catch {}
      }
      this.activeStates.delete(decoded.nonce);
      return { valid: false, reason: 'OAuth state expired. Please try signing in again.' };
    }

    let codeVerifier = decoded.codeVerifier;
    if (this.storageDir) {
      let foundOnDisk = false;
      const stateFile = this.getStateFilePath(decoded.nonce);
      if (stateFile) {
        try {
          if (existsSync(stateFile)) {
            rmSync(stateFile);
            foundOnDisk = true;
          }
        } catch {
          // Non-fatal
        }
      }
      const inMem = this.activeStates.get(decoded.nonce);
      this.activeStates.delete(decoded.nonce);
      if (inMem?.codeVerifier && !codeVerifier) {
        codeVerifier = inMem.codeVerifier;
      }
      if (!foundOnDisk) {
        return { valid: false, reason: 'OAuth state unknown or already consumed.' };
      }
    } else {
      const inMem = this.activeStates.get(decoded.nonce);
      this.activeStates.delete(decoded.nonce);
      if (!inMem) {
        return { valid: false, reason: 'OAuth state unknown or already consumed.' };
      }
      if (inMem.codeVerifier && !codeVerifier) {
        codeVerifier = inMem.codeVerifier;
      }
    }

    return {
      valid: true,
      redirectUri: decoded.redirectUri,
      codeVerifier,
    };
  }
}

export function resolveGitHubRedirectUri(requestHost: string | undefined, isHttps: boolean): string {
  const explicitRedirect = readCleanSecretEnv(process.env.GITHUB_OAUTH_REDIRECT_URI);
  if (explicitRedirect) {
    try {
      const parsed = new URL(explicitRedirect);
      const isUnroutableDummy =
        parsed.hostname.endsWith('.ai.studio') ||
        parsed.hostname === 'ai.studio' ||
        parsed.hostname === 'example.com' ||
        parsed.hostname.endsWith('.example.com');

      if (!isUnroutableDummy && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
        return parsed.toString();
      }
    } catch {
      // Fall through to APP_URL / host-based inference
    }
  }
  const configuredAppUrl = readCleanSecretEnv(process.env.APP_URL);
  if (configuredAppUrl) {
    try {
      const parsed = new URL(configuredAppUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const cleanBase = parsed.origin.replace(/\/+$/, '');
        return `${cleanBase}/api/auth/github/callback`;
      }
    } catch {
      // Fall through to host-based inference
    }
  }
  const safeHost =
    typeof requestHost === 'string' && /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(requestHost.trim())
      ? requestHost.trim()
      : 'localhost:3000';
  const scheme = isHttps ? 'https' : 'http';
  return `${scheme}://${safeHost}/api/auth/github/callback`;
}

export function validateRepoSegment(name: unknown, label: string): string {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9._-]{1,100}$/.test(name.trim())) {
    throw new Error(`Invalid ${label}: contains unsupported characters.`);
  }
  const clean = name.trim();
  if (clean === '.' || clean === '..' || clean.includes('..')) {
    throw new Error(`Invalid ${label}: path traversal segments are forbidden.`);
  }
  return clean;
}

export function validateBranchName(branch: unknown): string {
  if (typeof branch !== 'string') {
    throw new Error('Branch name is required.');
  }
  const clean = branch.trim();
  if (
    !clean ||
    clean.length > 200 ||
    clean.startsWith('/') ||
    clean.endsWith('/') ||
    clean.includes('..') ||
    /[\x00-\x1f\x7f\s~^:?*[\]\\]/.test(clean)
  ) {
    throw new Error('Invalid GitHub branch name.');
  }
  return clean;
}

export function validateRepoFilePath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!trimmed || trimmed.length > 512 || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length === 0 || parts.length > 24) return null;
  for (const seg of parts) {
    if (
      seg === '.' ||
      seg === '..' ||
      seg === '__proto__' ||
      seg === 'constructor' ||
      seg === 'prototype' ||
      seg === '.git' ||
      seg === 'node_modules'
    ) {
      return null;
    }
  }
  return parts.join('/');
}

async function githubFetchJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<{ status: number; data: T }> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || (parsed.hostname !== 'api.github.com' && parsed.hostname !== 'github.com')) {
    throw new Error('Blocked outbound request to non-GitHub host.');
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'PowerScript-Cloud-IDE/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url, {
      ...init,
      headers,
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await res.text();
    let data: T;
    try {
      data = (text ? JSON.parse(text) : {}) as T;
    } catch {
      data = { message: text } as unknown as T;
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeGitHubOAuthCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  codeVerifier?: string
): Promise<{ accessToken: string; scope: string }> {
  const bodyPayload: Record<string, string> = {
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
  };
  if (codeVerifier) {
    bodyPayload.code_verifier = codeVerifier;
  }
  const { status, data } = await githubFetchJson<{
    access_token?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  }>('https://github.com/login/oauth/access_token', '', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  });

  if (status >= 400 || !data.access_token) {
    throw new Error(data.error_description || data.error || 'GitHub OAuth token exchange failed.');
  }

  return {
    accessToken: data.access_token,
    scope: data.scope ?? '',
  };
}

export async function fetchGitHubProfile(accessToken: string): Promise<GitHubOAuthUser> {
  const { status, data } = await githubFetchJson<{
    id?: number;
    login?: string;
    name?: string | null;
    avatar_url?: string;
    html_url?: string;
    message?: string;
  }>('https://api.github.com/user', accessToken);

  if (status >= 400 || typeof data.id !== 'number' || typeof data.login !== 'string') {
    throw new Error(data.message || 'Failed to retrieve authenticated GitHub profile.');
  }

  return {
    id: data.id,
    login: data.login,
    name: data.name || data.login,
    avatarUrl: data.avatar_url || '',
    htmlUrl: data.html_url || '',
  };
}

export async function listGitHubRepos(accessToken: string, page = 1): Promise<GitHubRepoSummary[]> {
  const safePage = Math.max(1, Math.min(20, Math.trunc(page)));
  const { status, data } = await githubFetchJson<
    | Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        default_branch: string;
        description: string | null;
        html_url: string;
        updated_at: string;
        owner?: { login?: string };
      }>
    | { message?: string }
  >(
    `https://api.github.com/user/repos?sort=updated&per_page=50&page=${safePage}&affiliation=owner,collaborator,organization_member`,
    accessToken
  );

  if (status >= 400 || !Array.isArray(data)) {
    const errMsg = !Array.isArray(data) && data?.message ? data.message : 'Unable to list GitHub repositories.';
    throw new Error(errMsg);
  }

  return data.map((r) => ({
    id: r.id,
    name: r.name,
    fullName: r.full_name,
    owner: r.owner?.login || r.full_name.split('/')[0] || '',
    private: Boolean(r.private),
    defaultBranch: r.default_branch || 'main',
    description: r.description || '',
    htmlUrl: r.html_url,
    updatedAt: r.updated_at || '',
  }));
}

export async function listGitHubBranches(
  accessToken: string,
  rawOwner: string,
  rawRepo: string
): Promise<GitHubBranchSummary[]> {
  const owner = validateRepoSegment(rawOwner, 'repository owner');
  const repo = validateRepoSegment(rawRepo, 'repository name');
  const { status, data } = await githubFetchJson<
    | Array<{ name: string; commit?: { sha?: string }; protected?: boolean }>
    | { message?: string }
  >(`https://api.github.com/repos/${owner}/${repo}/branches?per_page=100`, accessToken);

  if (status >= 400 || !Array.isArray(data)) {
    const errMsg = !Array.isArray(data) && data?.message ? data.message : 'Unable to list repository branches.';
    throw new Error(errMsg);
  }

  return data.map((b) => ({
    name: b.name,
    sha: b.commit?.sha || '',
    isProtected: Boolean(b.protected),
  }));
}

const TEXT_IMPORT_EXTENSIONS = new Set([
  '.ejs',
  '.easy',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.jsx',
  '.tsx',
  '.json',
  '.css',
  '.html',
  '.md',
  '.txt',
  '.yml',
  '.yaml',
]);

function isTextImportablePath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot !== -1) {
    return TEXT_IMPORT_EXTENSIONS.has(lower.slice(dot));
  }
  const base = lower.split('/').pop() || '';
  return base === 'readme' || base === 'license';
}

export async function importGitHubRepository(
  accessToken: string,
  rawOwner: string,
  rawRepo: string,
  rawBranch: string
): Promise<GitHubImportResult> {
  const owner = validateRepoSegment(rawOwner, 'repository owner');
  const repo = validateRepoSegment(rawRepo, 'repository name');
  const branch = validateBranchName(rawBranch);

  const refRes = await githubFetchJson<{
    object?: { sha?: string };
    message?: string;
  }>(
    `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
    accessToken
  );

  if (refRes.status >= 400 || !refRes.data.object?.sha) {
    throw new Error(refRes.data.message || `Branch '${branch}' not found in ${owner}/${repo}.`);
  }
  const baseSha = refRes.data.object.sha;

  const treeRes = await githubFetchJson<{
    truncated?: boolean;
    tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
    message?: string;
  }>(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${baseSha}?recursive=1`,
    accessToken
  );

  if (treeRes.status >= 400 || !Array.isArray(treeRes.data.tree)) {
    throw new Error(treeRes.data.message || 'Unable to read repository file tree.');
  }

  const skippedFiles: string[] = [];
  const blobsToFetch: Array<{ path: string; sha: string; size: number }> = [];
  let truncated = Boolean(treeRes.data.truncated);

  for (const item of treeRes.data.tree) {
    if (item.type !== 'blob' || !item.path || !item.sha) continue;
    const safePath = validateRepoFilePath(item.path);
    if (!safePath) {
      skippedFiles.push(item.path);
      continue;
    }
    if (!isTextImportablePath(safePath)) {
      skippedFiles.push(safePath);
      continue;
    }
    const size = typeof item.size === 'number' ? item.size : 0;
    if (size > 300_000) {
      skippedFiles.push(safePath);
      continue;
    }
    blobsToFetch.push({ path: safePath, sha: item.sha, size });
  }

  if (blobsToFetch.length > 100) {
    truncated = true;
    blobsToFetch.splice(100);
  }

  const files: Record<string, string> = {};
  let totalChars = 0;

  for (let i = 0; i < blobsToFetch.length; i += 8) {
    const chunk = blobsToFetch.slice(i, i + 8);
    const loaded = await Promise.all(
      chunk.map(async (item) => {
        const blobRes = await githubFetchJson<{
          content?: string;
          encoding?: string;
          message?: string;
        }>(`https://api.github.com/repos/${owner}/${repo}/git/blobs/${item.sha}`, accessToken);
        if (blobRes.status >= 400 || typeof blobRes.data.content !== 'string') {
          return { path: item.path, content: null as string | null };
        }
        const decoded =
          blobRes.data.encoding === 'base64'
            ? Buffer.from(blobRes.data.content.replace(/\s+/g, ''), 'base64').toString('utf8')
            : blobRes.data.content;
        return { path: item.path, content: decoded };
      })
    );

    for (const entry of loaded) {
      if (entry.content === null || entry.content.includes('\u0000')) {
        skippedFiles.push(entry.path);
        continue;
      }
      if (totalChars + entry.content.length > MAX_WORKSPACE_TOTAL_CHARS) {
        truncated = true;
        break;
      }
      totalChars += entry.content.length;
      files[entry.path] = entry.content;
    }
  }

  const allPaths = Object.keys(files).sort();
  const preferredEntries = [
    'main.ejs',
    'src/main.ejs',
    'index.ejs',
    'src/index.ejs',
    'main.js',
    'src/main.js',
    'index.js',
    'src/index.js',
  ];
  const entryFile =
    preferredEntries.find((candidate) => Object.prototype.hasOwnProperty.call(files, candidate)) ||
    allPaths.find((p) => p.endsWith('.ejs') || p.endsWith('.easy') || p.endsWith('.js')) ||
    allPaths[0] ||
    'main.ejs';

  if (allPaths.length === 0) {
    files['main.ejs'] = '// Imported empty PowerScript workspace\nprint("Ready")\n';
  }

  return {
    owner,
    repo,
    branch,
    baseSha,
    entryFile,
    files,
    skippedFiles,
    truncated,
  };
}

export async function pushTranspiledFilesToGitHub(
  accessToken: string,
  params: {
    owner: string;
    repo: string;
    branch: string;
    baseSha?: string;
    commitMessage: string;
    files: Record<string, string>;
  }
): Promise<GitHubPushResult> {
  const owner = validateRepoSegment(params.owner, 'repository owner');
  const repo = validateRepoSegment(params.repo, 'repository name');
  const branch = validateBranchName(params.branch);
  const commitMessage =
    typeof params.commitMessage === 'string' && params.commitMessage.trim()
      ? params.commitMessage.trim().slice(0, 200)
      : 'chore: push transpiled EasyJS JavaScript build';

  const entries: Array<{ path: string; content: string }> = [];
  for (const [rawPath, content] of Object.entries(params.files)) {
    const safePath = validateRepoFilePath(rawPath);
    if (!safePath) {
      return {
        ok: false,
        status: 400,
        branch,
        filesWritten: 0,
        error: `Unsafe target file path rejected: '${rawPath}'.`,
      };
    }
    entries.push({ path: safePath, content: String(content ?? '') });
  }

  if (entries.length === 0) {
    return {
      ok: false,
      status: 400,
      branch,
      filesWritten: 0,
      error: 'No compiled files to push.',
    };
  }

  // 1. Check remote branch HEAD SHA for conflict detection
  const refRes = await githubFetchJson<{
    object?: { sha?: string };
    message?: string;
  }>(
    `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
    accessToken
  );

  if (refRes.status >= 400 || !refRes.data.object?.sha) {
    return {
      ok: false,
      status: refRes.status === 404 ? 404 : 400,
      branch,
      filesWritten: 0,
      error: refRes.data.message || `Target branch '${branch}' does not exist.`,
    };
  }

  const remoteSha = refRes.data.object.sha;
  if (params.baseSha && params.baseSha !== remoteSha) {
    return {
      ok: false,
      conflict: true,
      status: 409,
      remoteSha,
      branch,
      filesWritten: 0,
      error: `Remote conflict detected on '${branch}': branch advanced from ${params.baseSha.slice(
        0,
        7
      )} to ${remoteSha.slice(0, 7)}. Refresh base SHA before pushing to avoid overwriting remote commits.`,
    };
  }

  // 2. Load current commit's base tree SHA so untouched repo files remain intact
  const baseCommitRes = await githubFetchJson<{
    tree?: { sha?: string };
    message?: string;
  }>(`https://api.github.com/repos/${owner}/${repo}/git/commits/${remoteSha}`, accessToken);
  if (baseCommitRes.status >= 400 || !baseCommitRes.data.tree?.sha) {
    return {
      ok: false,
      status: 400,
      branch,
      filesWritten: 0,
      error: baseCommitRes.data.message || 'Failed to read remote commit tree.',
    };
  }

  // 3. Create blobs preserving exact relative nested directory paths
  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  for (let i = 0; i < entries.length; i += 6) {
    const batch = entries.slice(i, i + 6);
    const results = await Promise.all(
      batch.map(async (item) => {
        const blobRes = await githubFetchJson<{ sha?: string; message?: string }>(
          `https://api.github.com/repos/${owner}/${repo}/git/blobs`,
          accessToken,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              content: item.content,
              encoding: 'utf-8',
            }),
          }
        );
        if (blobRes.status >= 400 || !blobRes.data.sha) {
          throw new Error(blobRes.data.message || `Failed creating Git blob for '${item.path}'.`);
        }
        return {
          path: item.path,
          mode: '100644' as const,
          type: 'blob' as const,
          sha: blobRes.data.sha,
        };
      })
    );
    treeItems.push(...results);
  }

  // 4. Create new tree preserving original repo files + transpiled outputs
  const treeRes = await githubFetchJson<{ sha?: string; message?: string }>(
    `https://api.github.com/repos/${owner}/${repo}/git/trees`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base_tree: baseCommitRes.data.tree.sha,
        tree: treeItems,
      }),
    }
  );
  if (treeRes.status >= 400 || !treeRes.data.sha) {
    return {
      ok: false,
      status: 400,
      branch,
      filesWritten: 0,
      error: treeRes.data.message || 'Failed to create Git tree.',
    };
  }

  // 5. Create commit
  const commitRes = await githubFetchJson<{ sha?: string; html_url?: string; message?: string }>(
    `https://api.github.com/repos/${owner}/${repo}/git/commits`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: commitMessage,
        tree: treeRes.data.sha,
        parents: [remoteSha],
      }),
    }
  );
  if (commitRes.status >= 400 || !commitRes.data.sha) {
    return {
      ok: false,
      status: 400,
      branch,
      filesWritten: 0,
      error: commitRes.data.message || 'Failed to create Git commit.',
    };
  }

  // 6. Fast-forward branch ref without force (atomic conflict check on race)
  const updateRefRes = await githubFetchJson<{ object?: { sha?: string }; message?: string }>(
    `https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sha: commitRes.data.sha,
        force: false,
      }),
    }
  );

  if (updateRefRes.status === 422 || updateRefRes.status === 409) {
    return {
      ok: false,
      conflict: true,
      status: 409,
      remoteSha,
      branch,
      filesWritten: 0,
      error: updateRefRes.data.message || 'Remote branch updated concurrently; push aborted to protect history.',
    };
  }
  if (updateRefRes.status >= 400) {
    return {
      ok: false,
      status: updateRefRes.status >= 400 ? updateRefRes.status : 500,
      branch,
      filesWritten: 0,
      error: updateRefRes.data.message || 'Failed to update GitHub branch ref.',
    };
  }

  return {
    ok: true,
    status: 200,
    remoteSha: commitRes.data.sha,
    commitSha: commitRes.data.sha,
    commitUrl: commitRes.data.html_url || `https://github.com/${owner}/${repo}/commit/${commitRes.data.sha}`,
    branch,
    filesWritten: treeItems.length,
  };
}

export class ServerWorkspaceStore {
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    const rawRoot = rootDir ?? path.join(process.cwd(), '.powerscript-workspaces');
    if (typeof rawRoot !== 'string' || !rawRoot.trim() || rawRoot.includes('\0')) {
      throw new Error('Workspace root directory path must be a valid non-empty string.');
    }
    this.rootDir = path.resolve(rawRoot.trim());
    if (rootDir !== undefined) {
      ensureSecureDirectory(this.rootDir);
    } else if (existsSync(this.rootDir)) {
      ensureSecureDirectory(this.rootDir);
    }
  }

  public initialize(): string {
    return ensureSecureDirectory(this.rootDir);
  }

  private getUserDir(userId: number): string {
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new Error('Invalid authenticated user ID.');
    }
    ensureSecureDirectory(this.rootDir);
    const dir = path.resolve(this.rootDir, `github_${userId}`);
    if (!dir.startsWith(this.rootDir + path.sep)) {
      throw new Error('SecurityError: Workspace path resolution escaped root.');
    }
    return ensureSecureDirectory(dir);
  }

  private getProjectPath(userId: number, projectId: string): string {
    if (typeof projectId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(projectId)) {
      throw new Error('Invalid workspace projectId.');
    }
    const userDir = this.getUserDir(userId);
    const target = path.resolve(userDir, `${projectId}.json`);
    if (!target.startsWith(userDir + path.sep)) {
      throw new Error('SecurityError: Project path traversal blocked.');
    }
    return target;
  }

  public listProjects(userId: number): WorkspaceProjectRecord[] {
    const userDir = this.getUserDir(userId);
    const out: WorkspaceProjectRecord[] = [];
    for (const file of readdirSync(userDir)) {
      if (!file.endsWith('.json') || file.startsWith('.')) continue;
      const fullPath = path.join(userDir, file);
      let parsed: WorkspaceProjectRecord;
      try {
        const raw = readFileSync(fullPath, 'utf8');
        parsed = JSON.parse(raw) as WorkspaceProjectRecord;
      } catch (err) {
        throw new Error(
          `Corrupted workspace project file '${file}': ${err instanceof Error ? err.message : String(err)}`
        );
      }
      if (!parsed || typeof parsed.id !== 'string' || typeof parsed.files !== 'object') {
        throw new Error(`Invalid workspace project schema in '${file}'.`);
      }
      out.push(parsed);
    }
    out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return out;
  }

  public saveProject(
    userId: number,
    input: {
      id: string;
      name: string;
      entryFile: string;
      activeFile: string;
      expectedRevision?: number;
      files: Record<string, { content: string; language?: string; updatedAt?: number }>;
      githubRepo?: WorkspaceProjectRecord['githubRepo'];
    }
  ):
    | { ok: true; project: WorkspaceProjectRecord }
    | { ok: false; conflict: boolean; status: number; currentProject?: WorkspaceProjectRecord; error: string } {
    const targetPath = this.getProjectPath(userId, input.id);
    const sanitizedFiles: WorkspaceProjectRecord['files'] = {};
    const entries = Object.entries(input.files || {});
    if (entries.length === 0 || entries.length > MAX_WORKSPACE_FILES) {
      return {
        ok: false,
        conflict: false,
        status: 400,
        error: `Workspace must contain between 1 and ${MAX_WORKSPACE_FILES} files.`,
      };
    }

    let totalChars = 0;
    const now = Date.now();
    for (const [rawFilePath, meta] of entries) {
      const safePath = validateRepoFilePath(rawFilePath);
      if (!safePath) {
        return {
          ok: false,
          conflict: false,
          status: 400,
          error: `Unsafe workspace file path rejected: '${rawFilePath}'.`,
        };
      }
      const content = typeof meta?.content === 'string' ? meta.content : '';
      if (content.length > MAX_WORKSPACE_FILE_CHARS) {
        return {
          ok: false,
          conflict: false,
          status: 413,
          error: `File '${safePath}' exceeds ${MAX_WORKSPACE_FILE_CHARS} character limit.`,
        };
      }
      totalChars += content.length;
      if (totalChars > MAX_WORKSPACE_TOTAL_CHARS) {
        return {
          ok: false,
          conflict: false,
          status: 413,
          error: `Total workspace size exceeds ${MAX_WORKSPACE_TOTAL_CHARS} character limit.`,
        };
      }
      sanitizedFiles[safePath] = {
        content,
        language: typeof meta?.language === 'string' ? meta.language.slice(0, 24) : undefined,
        updatedAt: typeof meta?.updatedAt === 'number' ? meta.updatedAt : now,
      };
    }

    const safeEntry = validateRepoFilePath(input.entryFile) || Object.keys(sanitizedFiles)[0];
    const safeActive = validateRepoFilePath(input.activeFile) || safeEntry;

    let current: WorkspaceProjectRecord | undefined;
    if (existsSync(targetPath)) {
      try {
        const raw = readFileSync(targetPath, 'utf8');
        const parsed = JSON.parse(raw) as WorkspaceProjectRecord;
        if (!parsed || typeof parsed.id !== 'string' || typeof parsed.files !== 'object') {
          throw new Error('Invalid workspace file schema.');
        }
        current = parsed;
      } catch (err) {
        return {
          ok: false,
          conflict: false,
          status: 500,
          error: `Existing workspace file '${path.basename(targetPath)}' is corrupted (${err instanceof Error ? err.message : String(err)}); refusing to overwrite data.`,
        };
      }
    }

    if (current) {
      if (
        typeof input.expectedRevision === 'number' &&
        input.expectedRevision !== current.revision
      ) {
        return {
          ok: false,
          conflict: true,
          status: 409,
          currentProject: current,
          error: `Cloud workspace conflict: expected revision ${input.expectedRevision}, server is at revision ${current.revision}.`,
        };
      }
    } else if (typeof input.expectedRevision === 'number' && input.expectedRevision > 0) {
      return {
        ok: false,
        conflict: true,
        status: 409,
        error: 'Cloud workspace conflict: project was deleted or does not exist at expected revision.',
      };
    }

    const nextProject: WorkspaceProjectRecord = {
      id: input.id,
      name: String(input.name || 'Untitled Project').trim().slice(0, 100) || 'Untitled Project',
      entryFile: sanitizedFiles[safeEntry] ? safeEntry : Object.keys(sanitizedFiles)[0],
      activeFile: sanitizedFiles[safeActive] ? safeActive : Object.keys(sanitizedFiles)[0],
      revision: current ? current.revision + 1 : 1,
      updatedAt: now,
      files: sanitizedFiles,
      githubRepo: input.githubRepo
        ? {
            owner: String(input.githubRepo.owner || '').slice(0, 100),
            repo: String(input.githubRepo.repo || '').slice(0, 100),
            branch: String(input.githubRepo.branch || 'main').slice(0, 200),
            baseSha:
              typeof input.githubRepo.baseSha === 'string'
                ? input.githubRepo.baseSha.slice(0, 64)
                : undefined,
          }
        : undefined,
    };

    writeFileAtomic(targetPath, JSON.stringify(nextProject), 0o600);
    return { ok: true, project: nextProject };
  }

  public deleteProject(userId: number, projectId: string): boolean {
    const targetPath = this.getProjectPath(userId, projectId);
    if (!existsSync(targetPath)) return false;
    rmSync(targetPath, { force: true });
    return true;
  }
}
