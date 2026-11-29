import 'dotenv/config';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  PartialCompilerSecurityPolicy,
  ExecutionResult,
} from './src/compiler/index.ts';
import {
  buildGitHubLogoutCookieHeader,
  buildGitHubSessionCookieHeader,
  decryptGitHubSession,
  encryptGitHubSession,
  exchangeGitHubOAuthCode,
  fetchGitHubProfile,
  GITHUB_SESSION_COOKIE_NAME,
  GitHubOAuthStateStore,
  importGitHubRepository,
  listGitHubBranches,
  listGitHubRepos,
  pushTranspiledFilesToGitHub,
  readGitHubOAuthConfig,
  resolveGitHubRedirectUri,
  ServerWorkspaceStore,
  type GitHubSessionData,
} from './server/oauthSession.ts';
import { ServerDatabaseManager } from './server/jsonDbStorage.ts';

let cachedCompilerPromise: Promise<typeof import('./src/compiler/index.ts')> | null = null;

function getCompilerModule(): Promise<typeof import('./src/compiler/index.ts')> {
  if (!cachedCompilerPromise) {
    cachedCompilerPromise = (async () => {
      try {
        const { tsImport } = await import('tsx/esm/api');
        return (await tsImport('./src/compiler/index.ts', import.meta.url)) as typeof import('./src/compiler/index.ts');
      } catch {
        return await import('./src/compiler/index.ts');
      }
    })();
  }
  return cachedCompilerPromise;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

const WORKER_SCRIPT_PATH = path.resolve(__dirname, 'server', 'sandboxWorker.ts');
const WORKER_RESULT_PREFIX = '__PS_WORKER_RESULT__:';
const DIST_DIR = path.resolve(__dirname, 'dist');

export function resolveListenPort(): number {
  const envPort = process.env.PORT?.trim();
  const nginxPort = process.env.NGINX_PORT?.trim();
  if (envPort && (!nginxPort || envPort !== nginxPort)) {
    const parsed = Number(envPort);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
      throw new ServerConfigurationError(
        `Invalid PORT "${envPort}": expected an integer between 1 and 65535.`
      );
    }
    return parsed;
  }
  const rawDefaultAppPort = process.env.DEFAULT_APP_PORT?.trim();
  if (rawDefaultAppPort) {
    const defaultAppPort = Number(rawDefaultAppPort);
    if (!Number.isInteger(defaultAppPort) || defaultAppPort < 1 || defaultAppPort > 65535) {
      throw new ServerConfigurationError(
        `Invalid DEFAULT_APP_PORT "${rawDefaultAppPort}": expected an integer between 1 and 65535.`
      );
    }
    return defaultAppPort;
  }
  return 3000;
}

// Resource & DoS Exhaustion Caps
const MAX_SOURCE_CHARS = 100_000;
const MAX_SOURCE_LINES = 5000;
const MAX_STDIN_ITEMS = 100;
const MAX_STDIN_ITEM_CHARS = 2048;
const MAX_TOTAL_STDIN_CHARS = 16_384;
const MAX_WORKER_TIMEOUT_MS = 5500;
const MAX_STDOUT_BYTES = 1_048_576;
const MAX_STDERR_BYTES = 32_768;
const MAX_LOG_LINES = 2000;
const MAX_LOG_LINE_CHARS = 4096;
const MAX_POINTER_EVENTS = 1000;
const MAX_VISUAL_OUTPUTS = 50;

// Worker Pool Concurrency Caps
const MAX_CONCURRENT_WORKERS = 4;
const MAX_PENDING_QUEUE = 12;
const MAX_QUEUE_WAIT_MS = 3000;

// Per-IP Sliding-Window Rate Limiter Caps
const RATE_WINDOW_MS = 60_000;
const EXECUTE_MAX_REQ_PER_WINDOW = 30;
const COMPILE_MAX_REQ_PER_WINDOW = 120;
const MAX_RATE_BUCKET_ENTRIES = 5000;

// Replay Protection Caps
const REPLAY_WINDOW_MS = 60_000;
const MAX_REPLAY_CACHE_ENTRIES = 10_000;

// Secret Validation Constants
const MIN_SESSION_SECRET_LEN = 32;
const MIN_API_KEY_LEN = 16;
const KNOWN_WEAK_SECRETS = new Set([
  'secret',
  'changeme',
  'password',
  'default',
  'dev-secret',
  'test-secret',
  'powerscript-secret',
  'easyjs-secret',
  'admin',
  '123456',
  '12345678',
]);

export type DeploymentMode = 'public-playground' | 'production-private';

export class ServerConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServerConfigurationError';
  }
}

export class ServerExecutionCapacityError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'ServerExecutionCapacityError';
    this.statusCode = statusCode;
  }
}

function resolveTsxImportUrl(): string {
  const loaderPath = require.resolve('tsx');
  return pathToFileURL(loaderPath).href;
}

function clampFiniteInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

function sanitizeDomainList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().toLowerCase().replace(/\.+$/, '');
    if (!trimmed || trimmed.length > 253 || /[\s/\\]/.test(trimmed)) continue;
    cleaned.push(trimmed);
    if (cleaned.length >= 50) break;
  }
  return cleaned;
}

export function sanitizeServerSecurityPolicy(
  raw?: PartialCompilerSecurityPolicy,
  defaultBlockedHeaders: readonly string[] = []
): PartialCompilerSecurityPolicy {
  const requestedGlobalMode = raw?.globals?.globalThisMode;
  const safeGlobalMode =
    requestedGlobalMode === 'readonly' || requestedGlobalMode === 'disabled'
      ? requestedGlobalMode
      : 'disabled';

  const netEnabled = raw?.network?.enabled !== false;

  return {
    ownership: {
      forbidUseAfterMove: true,
      forbidUseAfterDrop: true,
      forbidMoveWhileBorrowed: true,
      forbidDropWhileBorrowed: true,
      forbidDanglingReferences: true,
      forbidMutableBorrowAliasing: true,
      forbidDirectMutationDuringMutableBorrow: true,
    },
    globals: {
      globalThisMode: safeGlobalMode,
      forbidHostEscapeGlobals: true,
      forbidPrototypeAccess: true,
      forbidDynamicEval: true,
    },
    network: {
      enabled: netEnabled,
      allowedProtocols: ['http:', 'https:'],
      allowedMethods: ['GET', 'HEAD'],
      blockCookies: true,
      allowCredentials: false,
      blockPrivateNetworks: true,
      allowDangerousPorts: false,
      blockedHeaders: [...defaultBlockedHeaders],
      allowedDomains: sanitizeDomainList(raw?.network?.allowedDomains),
      blockedDomains: sanitizeDomainList(raw?.network?.blockedDomains),
      maxRedirects: 0,
      timeoutMs: clampFiniteInt(raw?.network?.timeoutMs, 5000, 250, 5000),
      maxResponseBytes: clampFiniteInt(raw?.network?.maxResponseBytes, 524288, 1024, 524288),
      maxRequestsPerRun: clampFiniteInt(raw?.network?.maxRequestsPerRun, 10, 0, 15),
      maxUrlLength: clampFiniteInt(raw?.network?.maxUrlLength, 2048, 64, 2048),
    },
    typeSafety: {
      enabled: true,
      strictNullChecks: true,
      checkFunctionCalls: true,
      checkReturnTypes: true,
      checkControlFlow: true,
      checkMemberVisibility: true,
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Trusted Proxy Validation & Client IP Resolution
// ---------------------------------------------------------------------------

export type TrustedProxyRule =
  | { kind: 'loopback'; raw: string }
  | { kind: 'ipv4'; networkInt: number; maskInt: number; raw: string }
  | { kind: 'ipv6'; networkBig: bigint; maskBig: bigint; raw: string };

function parseIpv4ToInt(ip: string): number | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function parseIpv6ToBigInt(rawIp: string): bigint | null {
  if (!net.isIPv6(rawIp)) return null;
  let ip = rawIp.toLowerCase();
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Expand trailing embedded IPv4 (e.g. ::ffff:10.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4Int = parseIpv4ToInt(ip.slice(lastColon + 1));
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    ip = ip.slice(0, lastColon + 1) + `${hi}:${lo}`;
  }

  const dblParts = ip.split('::');
  if (dblParts.length > 2) return null;
  let groups: string[];
  if (dblParts.length === 2) {
    const left = dblParts[0] ? dblParts[0].split(':') : [];
    const right = dblParts[1] ? dblParts[1].split(':') : [];
    const fillCount = 8 - (left.length + right.length);
    if (fillCount < 1) return null;
    groups = [...left, ...Array<string>(fillCount).fill('0'), ...right];
  } else {
    groups = ip.split(':');
  }
  if (groups.length !== 8) return null;

  let acc = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    acc = (acc << 16n) | BigInt(Number.parseInt(g, 16));
  }
  return acc;
}

export function normalizeIpAddress(rawIp: string): string {
  if (typeof rawIp !== 'string') return '';
  let clean = rawIp.trim();
  if (!clean) return '';
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  if (clean.toLowerCase().startsWith('::ffff:')) {
    const maybeV4 = clean.slice('::ffff:'.length);
    if (net.isIPv4(maybeV4)) return maybeV4;
  }
  const ipType = net.isIP(clean);
  if (ipType === 0) return '';
  if (ipType === 6) {
    if (clean === '::1') return '::1';
    return clean.toLowerCase();
  }
  return clean;
}

function isLoopbackNormalizedIp(ip: string): boolean {
  if (ip === '::1') return true;
  const v4 = parseIpv4ToInt(ip);
  if (v4 !== null) {
    return (v4 >>> 24) === 127;
  }
  const v6 = parseIpv6ToBigInt(ip);
  return v6 === 1n;
}

export function parseTrustedProxyConfig(rawInput?: string[] | string): TrustedProxyRule[] {
  const entries: string[] = [];
  if (Array.isArray(rawInput)) {
    for (const item of rawInput) {
      if (typeof item !== 'string') {
        throw new ServerConfigurationError('Invalid trustedProxies entry: must be a string.');
      }
      const trimmed = item.trim();
      if (trimmed) entries.push(trimmed);
    }
  } else if (typeof rawInput === 'string' && rawInput.trim()) {
    for (const part of rawInput.split(',')) {
      const trimmed = part.trim();
      if (trimmed) entries.push(trimmed);
    }
  }

  const rules: TrustedProxyRule[] = [];
  for (const entry of entries) {
    const lower = entry.toLowerCase();
    if (lower === '*' || lower === 'all' || lower === 'true' || lower === 'any') {
      throw new ServerConfigurationError(
        `Invalid trusted proxy rule "${entry}": wildcard proxy trust is forbidden.`
      );
    }
    if (lower === 'loopback') {
      rules.push({ kind: 'loopback', raw: entry });
      continue;
    }

    const slashIdx = entry.indexOf('/');
    const ipPart = slashIdx === -1 ? entry : entry.slice(0, slashIdx);
    const prefixPart = slashIdx === -1 ? null : entry.slice(slashIdx + 1);
    const normIp = normalizeIpAddress(ipPart);
    const ipKind = net.isIP(normIp);

    if (ipKind === 4) {
      const prefix =
        prefixPart === null
          ? 32
          : /^\d+$/.test(prefixPart)
            ? Number.parseInt(prefixPart, 10)
            : -1;
      if (prefix < 1 || prefix > 32) {
        throw new ServerConfigurationError(
          `Invalid IPv4 trusted proxy CIDR "${entry}": prefix must be 1..32.`
        );
      }
      const maskInt = (~0 << (32 - prefix)) >>> 0;
      const networkInt = (parseIpv4ToInt(normIp)! & maskInt) >>> 0;
      rules.push({ kind: 'ipv4', networkInt, maskInt, raw: entry });
      continue;
    }

    if (ipKind === 6) {
      const prefix =
        prefixPart === null
          ? 128
          : /^\d+$/.test(prefixPart)
            ? Number.parseInt(prefixPart, 10)
            : -1;
      if (prefix < 1 || prefix > 128) {
        throw new ServerConfigurationError(
          `Invalid IPv6 trusted proxy CIDR "${entry}": prefix must be 1..128.`
        );
      }
      const shift = BigInt(128 - prefix);
      const allOnes = (1n << 128n) - 1n;
      const maskBig = allOnes ^ ((1n << shift) - 1n);
      const networkBig = parseIpv6ToBigInt(normIp)! & maskBig;
      rules.push({ kind: 'ipv6', networkBig, maskBig, raw: entry });
      continue;
    }

    throw new ServerConfigurationError(
      `Invalid trusted proxy entry "${entry}": must be an IPv4/IPv6 address, CIDR, or "loopback".`
    );
  }

  return rules;
}

function ipMatchesTrustedProxy(normalizedIp: string, rules: TrustedProxyRule[]): boolean {
  if (!normalizedIp || rules.length === 0) return false;
  const v4Int = parseIpv4ToInt(normalizedIp);
  const v6Big = v4Int === null ? parseIpv6ToBigInt(normalizedIp) : null;

  for (const rule of rules) {
    if (rule.kind === 'loopback') {
      if (isLoopbackNormalizedIp(normalizedIp)) return true;
      continue;
    }
    if (rule.kind === 'ipv4' && v4Int !== null) {
      if (((v4Int & rule.maskInt) >>> 0) === rule.networkInt) return true;
      continue;
    }
    if (rule.kind === 'ipv6' && v6Big !== null) {
      if ((v6Big & rule.maskBig) === rule.networkBig) return true;
    }
  }
  return false;
}

export interface ClientAddressResolution {
  clientIp: string;
  peerIp: string;
  trustedProxyUsed: boolean;
  validProxyChain: boolean;
  reason?: string;
}

export function resolveClientAddress(
  req: Pick<Request, 'headers' | 'socket'>,
  trustedRules: TrustedProxyRule[]
): ClientAddressResolution {
  const peerIp = normalizeIpAddress(req.socket?.remoteAddress ?? '');
  if (!peerIp) {
    return {
      clientIp: 'unknown',
      peerIp: 'unknown',
      trustedProxyUsed: false,
      validProxyChain: true,
    };
  }

  // CRITICAL: Never honor X-Forwarded-For unless the direct TCP socket peer is an explicitly trusted proxy.
  if (!ipMatchesTrustedProxy(peerIp, trustedRules)) {
    return {
      clientIp: peerIp,
      peerIp,
      trustedProxyUsed: false,
      validProxyChain: true,
    };
  }

  const rawXff = req.headers['x-forwarded-for'];
  if (rawXff === undefined) {
    return {
      clientIp: peerIp,
      peerIp,
      trustedProxyUsed: true,
      validProxyChain: true,
    };
  }

  const joined = Array.isArray(rawXff) ? rawXff.join(',') : String(rawXff);
  if (!joined.trim() || joined.length > 2048 || /[\u0000-\u001f\u007f]/.test(joined)) {
    return {
      clientIp: peerIp,
      peerIp,
      trustedProxyUsed: true,
      validProxyChain: false,
      reason: 'Malformed X-Forwarded-For header from proxy.',
    };
  }

  const rawHops = joined.split(',');
  if (rawHops.length > 16) {
    return {
      clientIp: peerIp,
      peerIp,
      trustedProxyUsed: true,
      validProxyChain: false,
      reason: 'Excessive X-Forwarded-For proxy chain length.',
    };
  }

  const normalizedHops: string[] = [];
  for (const hop of rawHops) {
    const trimmed = hop.trim();
    const norm = normalizeIpAddress(trimmed);
    if (!norm) {
      return {
        clientIp: peerIp,
        peerIp,
        trustedProxyUsed: true,
        validProxyChain: false,
        reason: 'Invalid IP address in X-Forwarded-For proxy chain.',
      };
    }
    normalizedHops.push(norm);
  }

  // Walk right-to-left: strip trusted proxy hops until reaching the first untrusted client hop.
  for (let i = normalizedHops.length - 1; i >= 0; i--) {
    if (!ipMatchesTrustedProxy(normalizedHops[i], trustedRules)) {
      return {
        clientIp: normalizedHops[i],
        peerIp,
        trustedProxyUsed: true,
        validProxyChain: true,
      };
    }
  }

  return {
    clientIp: normalizedHops[0] ?? peerIp,
    peerIp,
    trustedProxyUsed: true,
    validProxyChain: true,
  };
}

// ---------------------------------------------------------------------------
// 2. Real OS-Level Sandbox Probing, Bundling & Isolated Execution
// ---------------------------------------------------------------------------

export interface OsSandboxCapabilities {
  enforced: boolean;
  platform: string;
  isRootUid: boolean;
  workerBundleReady: boolean;
  nodePermissionFlag: boolean;
  prlimitAvailable: boolean;
  unshareNamespacesAvailable: boolean;
  networkNamespaceIsolated: boolean;
  mountRoTmpfsAvailable: boolean;
  unprivilegedUidDropAvailable: boolean;
  enforcedWorkerUid: number | null;
  seccompBpfFilter: false;
  chrootSyscall: false;
  unavailableControls: string[];
}

let cachedWorkerBundlePath: string | null = null;
let cachedWorkerBundleDir: string | null = null;
let cachedOsProbe: OsSandboxCapabilities | null = null;

export function buildWorkerBundle(): string | null {
  if (cachedWorkerBundlePath && existsSync(cachedWorkerBundlePath)) {
    return cachedWorkerBundlePath;
  }
  if (!existsSync(WORKER_SCRIPT_PATH)) {
    return null;
  }

  try {
    const esbuild = require('esbuild') as typeof import('esbuild');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ps-worker-bundle-'));
    chmodSync(dir, 0o755);
    const outFile = path.join(dir, 'worker.mjs');
    esbuild.buildSync({
      entryPoints: [WORKER_SCRIPT_PATH],
      outfile: outFile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node20',
      sourcemap: false,
      minify: false,
      external: ['node:*'],
    });
    chmodSync(outFile, 0o444);
    cachedWorkerBundleDir = dir;
    cachedWorkerBundlePath = outFile;
    return outFile;
  } catch {
    return null;
  }
}

export function probeOsSandboxCapabilities(forceRefresh = false): OsSandboxCapabilities {
  if (cachedOsProbe && !forceRefresh) {
    return cachedOsProbe;
  }

  const unavailableControls: string[] = [
    'seccomp-bpf (no kernel seccomp filter attached at runtime)',
    'chroot(2) (using unshare --mount ro tmpfs + Node --permission filesystem allowlist instead)',
  ];

  const isRootUid = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
  const bundlePath = buildWorkerBundle();
  const workerBundleReady = Boolean(bundlePath);
  if (!workerBundleReady) {
    unavailableControls.push('esbuild worker bundle unavailable');
  }

  let nodePermissionFlag = false;
  let prlimitAvailable = false;
  let unshareNamespacesAvailable = false;
  let mountRoTmpfsAvailable = false;
  let unprivilegedUidDropAvailable = false;

  if (process.platform === 'linux') {
    const permRes = spawnSync(process.execPath, ['--permission', '-e', 'process.exit(0)'], {
      timeout: 800,
      stdio: 'ignore',
    });
    nodePermissionFlag = permRes.status === 0;

    const prRes = spawnSync(
      'prlimit',
      ['--cpu=5', '--fsize=0', '--nofile=32', '--core=0', process.execPath, '-e', 'process.exit(0)'],
      { timeout: 800, stdio: 'ignore' }
    );
    prlimitAvailable = prRes.status === 0;

    if (isRootUid) {
      const unshareRes = spawnSync(
        'unshare',
        ['--net', '--ipc', '--uts', '--pid', '--fork', '--mount', 'sh', '-c', 'exit 0'],
        { timeout: 800, stdio: 'ignore' }
      );
      unshareNamespacesAvailable = unshareRes.status === 0;

      const setprivRes = spawnSync(
        'setpriv',
        ['--reuid=65534', '--regid=65534', '--clear-groups', '--no-new-privs', 'id', '-u'],
        { timeout: 800, encoding: 'utf8' }
      );
      unprivilegedUidDropAvailable =
        setprivRes.status === 0 && String(setprivRes.stdout ?? '').trim() === '65534';

      const probeTmp = mkdtempSync(path.join(os.tmpdir(), 'ps-probe-mount-'));
      try {
        const mountRes = spawnSync(
          'unshare',
          [
            '--mount',
            'sh',
            '-c',
            'mount -t tmpfs -o size=1M,ro,noexec,nosuid,nodev tmpfs "$1" && test -d "$1"',
            'ps-probe',
            probeTmp,
          ],
          { timeout: 800, stdio: 'ignore' }
        );
        mountRoTmpfsAvailable = mountRes.status === 0;
      } finally {
        rmSync(probeTmp, { recursive: true, force: true });
      }
    }
  } else {
    unavailableControls.push(`Linux namespaces/prlimit/setpriv unavailable on ${process.platform}`);
  }

  if (process.platform === 'linux') {
    if (!nodePermissionFlag) unavailableControls.push('node --permission');
    if (!prlimitAvailable) unavailableControls.push('prlimit');
    if (!unshareNamespacesAvailable) unavailableControls.push('unshare (--net --ipc --uts --pid --mount)');
    if (!mountRoTmpfsAvailable) unavailableControls.push('mount -t tmpfs ro,noexec,nosuid,nodev');
    if (!unprivilegedUidDropAvailable) unavailableControls.push('setpriv uid/gid 65534 + --no-new-privs');
  }

  const enforced =
    process.platform === 'linux' &&
    workerBundleReady &&
    nodePermissionFlag &&
    prlimitAvailable &&
    unshareNamespacesAvailable &&
    mountRoTmpfsAvailable &&
    unprivilegedUidDropAvailable;

  cachedOsProbe = {
    enforced,
    platform: process.platform,
    isRootUid,
    workerBundleReady,
    nodePermissionFlag,
    prlimitAvailable,
    unshareNamespacesAvailable,
    networkNamespaceIsolated: enforced,
    mountRoTmpfsAvailable,
    unprivilegedUidDropAvailable,
    enforcedWorkerUid: enforced ? 65534 : null,
    seccompBpfFilter: false,
    chrootSyscall: false,
    unavailableControls,
  };

  return cachedOsProbe;
}

function cleanupWorkerBundleCache(): void {
  if (cachedWorkerBundleDir) {
    rmSync(cachedWorkerBundleDir, { recursive: true, force: true });
    cachedWorkerBundleDir = null;
    cachedWorkerBundlePath = null;
  }
}

function killProcessTree(child: ChildProcess): void {
  if (typeof child.pid === 'number' && child.pid > 0) {
    try {
      // Negative PID signals the detached worker's entire process group
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch {
      // Fall through to single-process kill
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // Ignore if already exited
  }
}

export interface WorkerExecutionOutcome {
  execution: ExecutionResult;
  killedByTimeout: boolean;
  osSandboxEnforced: boolean;
}

interface QueuedWorkerSlot {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  onAbort?: () => void;
}

class WorkerConcurrencyPool {
  private activeCount = 0;
  private readonly queue: QueuedWorkerSlot[] = [];
  private readonly activeChildren = new Set<ChildProcess>();
  private readonly maxConcurrent: number;
  private readonly maxQueueSize: number;
  private readonly maxQueueWaitMs: number;

  constructor(
    maxConcurrent: number,
    maxQueueSize: number,
    maxQueueWaitMs: number
  ) {
    this.maxConcurrent = maxConcurrent;
    this.maxQueueSize = maxQueueSize;
    this.maxQueueWaitMs = maxQueueWaitMs;
  }

  getStats(): { activeWorkers: number; queuedJobs: number; maxConcurrent: number; maxQueueSize: number } {
    return {
      activeWorkers: this.activeCount,
      queuedJobs: this.queue.length,
      maxConcurrent: this.maxConcurrent,
      maxQueueSize: this.maxQueueSize,
    };
  }

  registerChild(child: ChildProcess): void {
    this.activeChildren.add(child);
    child.once('exit', () => {
      this.activeChildren.delete(child);
    });
  }

  killAllActive(): void {
    for (const child of this.activeChildren) {
      killProcessTree(child);
    }
    this.activeChildren.clear();
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new ServerExecutionCapacityError('Client disconnected before execution started', 499);
    }

    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return () => this.release();
    }

    if (this.queue.length >= this.maxQueueSize) {
      throw new ServerExecutionCapacityError(
        `Server busy: maximum concurrent sandbox worker queue (${this.maxQueueSize}) is full.`,
        503
      );
    }

    await new Promise<void>((resolve, reject) => {
      const cleanupSlot = (slot: QueuedWorkerSlot) => {
        clearTimeout(slot.timer);
        if (slot.signal && slot.onAbort) {
          slot.signal.removeEventListener('abort', slot.onAbort);
        }
      };

      const slot: QueuedWorkerSlot = {
        resolve: () => {
          cleanupSlot(slot);
          resolve();
        },
        reject: (err: Error) => {
          cleanupSlot(slot);
          reject(err);
        },
        timer: setTimeout(() => {
          const idx = this.queue.indexOf(slot);
          if (idx !== -1) this.queue.splice(idx, 1);
          slot.reject(
            new ServerExecutionCapacityError(
              `Server busy: queued sandbox request timed out after ${this.maxQueueWaitMs}ms.`,
              503
            )
          );
        }, this.maxQueueWaitMs),
        signal,
      };

      if (signal) {
        slot.onAbort = () => {
          const idx = this.queue.indexOf(slot);
          if (idx !== -1) this.queue.splice(idx, 1);
          slot.reject(
            new ServerExecutionCapacityError('Client disconnected while waiting in queue.', 499)
          );
        };
        signal.addEventListener('abort', slot.onAbort, { once: true });
      }

      this.queue.push(slot);
    });

    this.activeCount += 1;
    return () => this.release();
  }

  private release(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    while (this.queue.length > 0 && this.activeCount < this.maxConcurrent) {
      const next = this.queue.shift();
      if (next) {
        next.resolve();
        break;
      }
    }
  }
}

class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;

  constructor(
    windowMs: number,
    maxRequests: number
  ) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
  }

  consume(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (this.buckets.size >= MAX_RATE_BUCKET_ENTRIES) {
      for (const [k, stamps] of this.buckets.entries()) {
        const fresh = stamps.filter((t) => t > cutoff);
        if (fresh.length === 0) this.buckets.delete(k);
        else this.buckets.set(k, fresh);
      }
      if (this.buckets.size >= MAX_RATE_BUCKET_ENTRIES) {
        this.buckets.clear();
      }
    }

    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    active.push(now);
    this.buckets.set(key, active);
    return { allowed: true, retryAfterSec: 0 };
  }
}

const defaultWorkerPool = new WorkerConcurrencyPool(
  MAX_CONCURRENT_WORKERS,
  MAX_PENDING_QUEUE,
  MAX_QUEUE_WAIT_MS
);

function sanitizeStdinArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  let totalChars = 0;
  for (const item of raw.slice(0, MAX_STDIN_ITEMS)) {
    const str = String(item ?? '').slice(0, MAX_STDIN_ITEM_CHARS);
    if (totalChars + str.length > MAX_TOTAL_STDIN_CHARS) {
      break;
    }
    totalChars += str.length;
    out.push(str);
  }
  return out;
}

function sanitizeExecutionOutput(exec: ExecutionResult): ExecutionResult {
  const safeLogs = Array.isArray(exec.logs)
    ? exec.logs.slice(0, MAX_LOG_LINES).map((l) => {
        const s = String(l ?? '');
        return s.length > MAX_LOG_LINE_CHARS ? s.slice(0, MAX_LOG_LINE_CHARS) + '…(truncated)' : s;
      })
    : [];

  return {
    ...exec,
    logs: safeLogs,
    pointerEvents: Array.isArray(exec.pointerEvents)
      ? exec.pointerEvents.slice(0, MAX_POINTER_EVENTS)
      : [],
    visualOutputs: Array.isArray(exec.visualOutputs)
      ? exec.visualOutputs.slice(0, MAX_VISUAL_OUTPUTS)
      : exec.visualOutputs,
  };
}

function parseWorkerStdoutResult(
  stdoutText: string
): { ok?: boolean; execution?: ExecutionResult; error?: string } | null {
  const lines = stdoutText.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith(WORKER_RESULT_PREFIX)) {
      const jsonStr = line.slice(WORKER_RESULT_PREFIX.length);
      try {
        return JSON.parse(jsonStr) as { ok?: boolean; execution?: ExecutionResult; error?: string };
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function executeCompiledInWorker(
  compiledCode: string,
  stdin: string[] = [],
  securityPolicy: PartialCompilerSecurityPolicy = sanitizeServerSecurityPolicy(),
  signal?: AbortSignal,
  pool: WorkerConcurrencyPool = defaultWorkerPool,
  osCapabilities: OsSandboxCapabilities = probeOsSandboxCapabilities()
): Promise<WorkerExecutionOutcome> {
  const releaseSlot = await pool.acquire(signal);
  const start = performance.now();
  const useOsSandbox = osCapabilities.enforced;
  const bundlePath = useOsSandbox ? buildWorkerBundle() : null;
  let scratchDir: string | null = null;

  try {
    if (useOsSandbox && bundlePath) {
      scratchDir = mkdtempSync(path.join(os.tmpdir(), 'ps-run-'));
      chmodSync(scratchDir, 0o700);
      try {
        chownSync(scratchDir, 65534, 65534);
      } catch {
        // Ignore if non-root
      }
    }

    return await new Promise<WorkerExecutionOutcome>((resolve) => {
      let settled = false;
      let killedByTimeout = false;
      let stdoutBytes = 0;
      let stdoutText = '';
      let stderrBytes = 0;
      let stderrText = '';

      let child: ChildProcess;
      if (useOsSandbox && bundlePath && scratchDir) {
        const innerShell =
          'mount -t tmpfs -o size=1M,ro,noexec,nosuid,nodev tmpfs "$1" && cd "$1" && exec prlimit --cpu=6 --fsize=0 --nofile=32 --core=0 setpriv --reuid=65534 --regid=65534 --clear-groups --no-new-privs "$2" --permission --allow-fs-read="$3" --max-old-space-size=64 --max-semi-space-size=8 --no-addons "$3"';

        child = spawn(
          'unshare',
          ['--net', '--ipc', '--uts', '--pid', '--fork', '--mount', 'sh', '-c', innerShell, 'ps-sandbox', scratchDir, process.execPath, bundlePath],
          {
            cwd: os.tmpdir(),
            detached: true,
            env: {
              PATH: '/usr/local/bin:/usr/bin:/bin',
              HOME: scratchDir,
              TMPDIR: scratchDir,
              UV_THREADPOOL_SIZE: '1',
              NODE_NO_WARNINGS: '1',
            },
            stdio: ['pipe', 'pipe', 'pipe'],
          }
        );
      } else {
        const tsxImportUrl = resolveTsxImportUrl();
        child = spawn(
          process.execPath,
          ['--max-old-space-size=64', '--max-semi-space-size=8', '--no-addons', '--import', tsxImportUrl, WORKER_SCRIPT_PATH],
          {
            cwd: os.tmpdir(),
            detached: true,
            env: {
              PATH: '/usr/local/bin:/usr/bin:/bin',
              UV_THREADPOOL_SIZE: '1',
              NODE_NO_WARNINGS: '1',
            },
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
          }
        );
      }

      pool.registerChild(child);

      const cleanupRunDir = () => {
        if (scratchDir) {
          try {
            rmSync(scratchDir, { recursive: true, force: true });
          } catch {
            // Ignore cleanup failure
          }
          scratchDir = null;
        }
      };

      const finalize = (outcome: WorkerExecutionOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        signal?.removeEventListener('abort', onAbort);
        killProcessTree(child);
        cleanupRunDir();
        resolve(outcome);
      };

      const onAbort = () => {
        killProcessTree(child);
        const durationMs = Number((performance.now() - start).toFixed(2));
        finalize({
          killedByTimeout: false,
          osSandboxEnforced: useOsSandbox,
          execution: {
            logs: [],
            pointerEvents: [],
            durationMs,
            haltedByExit: true,
            error: 'Execution cancelled: client disconnected.',
          },
        });
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const killTimer = setTimeout(() => {
        killedByTimeout = true;
        killProcessTree(child);
        const durationMs = Number((performance.now() - start).toFixed(2));
        finalize({
          killedByTimeout: true,
          osSandboxEnforced: useOsSandbox,
          execution: {
            logs: [],
            pointerEvents: [],
            durationMs,
            error: `SecurityError: Isolated sandbox worker killed after ${MAX_WORKER_TIMEOUT_MS}ms timeout`,
          },
        });
      }, MAX_WORKER_TIMEOUT_MS);

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBytes >= MAX_STDERR_BYTES) return;
        const slice = chunk.subarray(0, MAX_STDERR_BYTES - stderrBytes);
        stderrBytes += slice.byteLength;
        stderrText += slice.toString('utf8');
      });

      if (useOsSandbox) {
        child.stdout?.on('data', (chunk: Buffer) => {
          if (stdoutBytes >= MAX_STDOUT_BYTES) return;
          const slice = chunk.subarray(0, MAX_STDOUT_BYTES - stdoutBytes);
          stdoutBytes += slice.byteLength;
          stdoutText += slice.toString('utf8');
        });
      }

      const handleWorkerPayload = (payload: { ok?: boolean; execution?: ExecutionResult; error?: string } | null) => {
        if (!payload) return false;
        if (payload.ok && payload.execution) {
          finalize({
            killedByTimeout: false,
            osSandboxEnforced: useOsSandbox,
            execution: sanitizeExecutionOutput(payload.execution),
          });
          return true;
        }

        const durationMs = Number((performance.now() - start).toFixed(2));
        finalize({
          killedByTimeout: false,
          osSandboxEnforced: useOsSandbox,
          execution: {
            logs: [],
            pointerEvents: [],
            durationMs,
            error: payload.error || 'Sandbox worker failed to execute program',
          },
        });
        return true;
      };

      if (!useOsSandbox) {
        child.on('message', (msg: unknown) => {
          handleWorkerPayload(msg as { ok?: boolean; execution?: ExecutionResult; error?: string } | null);
        });
      }

      child.on('error', (err) => {
        const durationMs = Number((performance.now() - start).toFixed(2));
        finalize({
          killedByTimeout: false,
          osSandboxEnforced: useOsSandbox,
          execution: {
            logs: [],
            pointerEvents: [],
            durationMs,
            error: `SandboxProcessError: ${err.message}`,
          },
        });
      });

      child.on('exit', (code, signalName) => {
        if (settled) return;
        if (useOsSandbox) {
          const parsed = parseWorkerStdoutResult(stdoutText);
          if (handleWorkerPayload(parsed)) {
            return;
          }
        }
        const durationMs = Number((performance.now() - start).toFixed(2));
        const isTimeoutKill =
          killedByTimeout ||
          signalName === 'SIGKILL' ||
          signalName === 'SIGXCPU' ||
          code === 137 ||
          code === 152;
        const detail = stderrText.trim()
          ? stderrText.trim().slice(0, 400)
          : `process exited with code=${code ?? 'null'} signal=${signalName ?? 'none'}`;
        finalize({
          killedByTimeout: isTimeoutKill,
          osSandboxEnforced: useOsSandbox,
          execution: {
            logs: [],
            pointerEvents: [],
            durationMs,
            error: isTimeoutKill
              ? `SecurityError: Isolated sandbox worker terminated due to CPU/time limit (${detail})`
              : `SecurityError: Sandbox worker terminated unexpectedly (${detail})`,
          },
        });
      });

      const workerPayload = {
        type: 'execute',
        code: compiledCode,
        stdin,
        securityPolicy,
      };
      if (useOsSandbox) {
        child.stdin?.end(JSON.stringify(workerPayload));
      } else {
        child.send(workerPayload);
      }
    });
  } finally {
    if (scratchDir) {
      try {
        rmSync(scratchDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
    releaseSlot();
  }
}

// ---------------------------------------------------------------------------
// 3. Session Authentication, RBAC Scopes, Revocation, Replay Protection & CSRF
// ---------------------------------------------------------------------------

export type SandboxScope = 'compile' | 'execute' | 'status';

const ALL_SANDBOX_SCOPES: SandboxScope[] = ['compile', 'execute', 'status'];
const DEFAULT_SESSION_TTL_MS = 15 * 60_000;
const SESSION_COOKIE_NAME = 'ps_session';
const SESSION_RATE_MAX_PER_WINDOW = 60;

interface SignedSessionPayload {
  sub: string;
  scopes: SandboxScope[];
  iat: number;
  exp: number;
  jti: string;
  ip: string;
  mode?: DeploymentMode;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecodeToUtf8(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signSandboxSessionToken(options: {
  secret: string;
  scopes: SandboxScope[];
  clientIp?: string;
  ttlMs?: number;
  mode?: DeploymentMode;
}): { token: string; expiresAt: number; jti: string } {
  const now = Date.now();
  const ttlMs = clampFiniteInt(options.ttlMs, DEFAULT_SESSION_TTL_MS, 50, 24 * 3600_000);
  const expiresAt = now + ttlMs;
  const jti = randomBytes(12).toString('hex');
  const payload: SignedSessionPayload = {
    sub: 'sandbox-client',
    scopes: options.scopes.filter(
      (s): s is SandboxScope => s === 'compile' || s === 'execute' || s === 'status'
    ),
    iat: now,
    exp: expiresAt,
    jti,
    ip: normalizeIpAddress(options.clientIp ?? '127.0.0.1') || '127.0.0.1',
    mode: options.mode,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const sig = createHmac('sha256', options.secret).update(encodedPayload).digest('base64url');
  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt,
    jti,
  };
}

function verifySandboxSessionToken(
  token: string,
  secret: string,
  expectedIp: string,
  enforceIpBinding: boolean
): { valid: true; payload: SignedSessionPayload } | { valid: false; reason: string } {
  if (!token || token.length > 2048) {
    return { valid: false, reason: 'Invalid session token format.' };
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1 || token.indexOf('.', dotIdx + 1) !== -1) {
    return { valid: false, reason: 'Malformed session token.' };
  }
  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const expectedSig = createHmac('sha256', secret).update(encodedPayload).digest('base64url');

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: 'Invalid session token signature.' };
  }

  let parsed: SignedSessionPayload;
  try {
    parsed = JSON.parse(base64UrlDecodeToUtf8(encodedPayload)) as SignedSessionPayload;
  } catch {
    return { valid: false, reason: 'Corrupted session token payload.' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray(parsed.scopes) ||
    typeof parsed.exp !== 'number' ||
    typeof parsed.iat !== 'number' ||
    typeof parsed.jti !== 'string' ||
    !parsed.jti ||
    typeof parsed.ip !== 'string'
  ) {
    return { valid: false, reason: 'Invalid session token claims.' };
  }

  if (Date.now() > parsed.exp) {
    return { valid: false, reason: 'Session token expired.' };
  }

  if (enforceIpBinding) {
    const reqIp = normalizeIpAddress(expectedIp);
    const tokenIp = normalizeIpAddress(parsed.ip);
    if (!reqIp || !tokenIp || reqIp !== tokenIp) {
      return { valid: false, reason: 'Session token IP mismatch.' };
    }
  }

  return { valid: true, payload: parsed };
}

function constantTimeEqualsSecret(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const candidateDigest = createHash('sha256').update(candidate).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

function isWeakSecret(val: string): boolean {
  const lower = val.trim().toLowerCase();
  if (KNOWN_WEAK_SECRETS.has(lower)) return true;
  if (/^(.)\1+$/.test(lower)) return true;
  return false;
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function isSameOriginHeaderValid(
  req: Request,
  trustedProxyUsed: boolean
): { ok: true } | { ok: false; reason: string } {
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') {
    return { ok: false, reason: 'Forbidden: cross-site request blocked by CSRF policy.' };
  }

  const allowedHosts = new Set<string>();
  if (typeof req.headers.host === 'string' && req.headers.host.trim()) {
    allowedHosts.add(req.headers.host.trim().toLowerCase());
  }
  if (typeof process.env.APP_URL === 'string' && process.env.APP_URL.trim()) {
    try {
      const appUrl = new URL(process.env.APP_URL.trim());
      if (appUrl.protocol === 'http:' || appUrl.protocol === 'https:') {
        allowedHosts.add(appUrl.host.toLowerCase());
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  // CRITICAL: Only trust X-Forwarded-Host when socket connection originated from an explicitly configured trusted proxy
  if (trustedProxyUsed) {
    const forwardedHost = req.headers['x-forwarded-host'];
    if (typeof forwardedHost === 'string' && forwardedHost.trim()) {
      const first = forwardedHost.split(',')[0]?.trim().toLowerCase();
      if (first && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(first)) {
        allowedHosts.add(first);
      }
    }
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string') {
    if (!originHeader || originHeader === 'null') {
      return { ok: false, reason: 'Forbidden: null/opaque Origin rejected.' };
    }
    try {
      const parsedOrigin = new URL(originHeader);
      if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
        return { ok: false, reason: 'Forbidden: unsupported Origin scheme.' };
      }
      if (!allowedHosts.has(parsedOrigin.host.toLowerCase())) {
        return { ok: false, reason: 'Forbidden: cross-origin request rejected.' };
      }
    } catch {
      return { ok: false, reason: 'Forbidden: malformed Origin header.' };
    }
    return { ok: true };
  }

  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      const parsedReferer = new URL(refererHeader);
      if (!allowedHosts.has(parsedReferer.host.toLowerCase())) {
        return { ok: false, reason: 'Forbidden: cross-origin Referer rejected.' };
      }
    } catch {
      return { ok: false, reason: 'Forbidden: malformed Referer header.' };
    }
  }

  return { ok: true };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const PLATFORM_UNSET_ENV_SENTINELS = new Set([
  '',
  'nothing',
  'none',
  'null',
  'undefined',
  'unset',
]);

function readNormalizedEnvVar(rawVal: string | undefined): string | undefined {
  if (typeof rawVal !== 'string') return undefined;
  const trimmed = rawVal.trim();
  if (PLATFORM_UNSET_ENV_SENTINELS.has(trimmed.toLowerCase())) {
    return undefined;
  }
  return trimmed;
}

function resolveDeploymentMode(raw?: unknown): DeploymentMode {
  const envMode = readNormalizedEnvVar(process.env.POWERSCRIPT_DEPLOYMENT_MODE);
  const mode = raw ?? envMode ?? 'public-playground';
  if (mode === 'public-playground' || mode === 'production-private') {
    return mode;
  }
  throw new ServerConfigurationError(
    `Invalid deploymentMode "${String(mode)}": expected "public-playground" or "production-private".`
  );
}

export interface SandboxServerAppOptions {
  deploymentMode?: DeploymentMode;
  trustedProxies?: string[] | string;
  allowDegradedOsSandbox?: boolean;
  requireReplayHeaders?: boolean;
  osCapabilitiesOverride?: OsSandboxCapabilities;
  executeRateLimitPerMin?: number;
  compileRateLimitPerMin?: number;
  sessionRateLimitPerMin?: number;
  maxConcurrentWorkers?: number;
  maxPendingQueue?: number;
  maxQueueWaitMs?: number;
  sessionSecret?: string;
  sessionTtlMs?: number;
  apiKey?: string;
  enforceIpBinding?: boolean;
  workspaceDir?: string;
  stateStoreDir?: string;
  dbDir?: string;
}

export function createSandboxServerApp(options: SandboxServerAppOptions = {}): Express {
  const app = express();
  const deploymentMode = resolveDeploymentMode(options.deploymentMode);
  const envApiKey = readNormalizedEnvVar(process.env.POWERSCRIPT_API_KEY) ?? '';
  // In public-playground mode, only honor an explicitly passed options.apiKey so
  // auto-injected platform placeholders for POWERSCRIPT_API_KEY can never authenticate.
  const configuredApiKey =
    options.apiKey !== undefined
      ? options.apiKey
      : deploymentMode === 'production-private'
        ? envApiKey
        : '';
  const trustedProxyRules = parseTrustedProxyConfig(
    options.trustedProxies !== undefined
      ? options.trustedProxies
      : readNormalizedEnvVar(process.env.POWERSCRIPT_TRUSTED_PROXIES)
  );
  const allowDegradedOsSandbox =
    options.allowDegradedOsSandbox ??
    readNormalizedEnvVar(process.env.POWERSCRIPT_ALLOW_DEGRADED_SANDBOX)?.toLowerCase() === 'true';
  const osCapabilities = options.osCapabilitiesOverride ?? probeOsSandboxCapabilities();

  const rawSessionSecret =
    options.sessionSecret !== undefined
      ? options.sessionSecret
      : readNormalizedEnvVar(process.env.POWERSCRIPT_SESSION_SECRET);
  let validatedSessionSecret: string | undefined;
  if (rawSessionSecret !== undefined) {
    if (rawSessionSecret.length < MIN_SESSION_SECRET_LEN || isWeakSecret(rawSessionSecret)) {
      if (options.sessionSecret !== undefined || deploymentMode === 'production-private') {
        throw new ServerConfigurationError(
          `Invalid sessionSecret: must be at least ${MIN_SESSION_SECRET_LEN} characters and non-trivial.`
        );
      }
      // In public-playground mode, ignore short/weak/placeholder env secrets (e.g. 16-char platform
      // secret placeholders) and fall back to a fresh CSPRNG ephemeral key instead.
      console.warn(
        '[PowerScript Sandbox Server] Ignoring short/weak POWERSCRIPT_SESSION_SECRET in public-playground mode; using ephemeral CSPRNG secret.'
      );
    } else {
      validatedSessionSecret = rawSessionSecret;
    }
  }
  const sessionSecret = validatedSessionSecret || randomBytes(32).toString('hex');

  if (deploymentMode === 'production-private') {
    if (!configuredApiKey) {
      throw new ServerConfigurationError(
        'ConfigurationError: POWERSCRIPT_API_KEY is mandatory in "production-private" deployment mode.'
      );
    }
    if (configuredApiKey.length < MIN_API_KEY_LEN || isWeakSecret(configuredApiKey)) {
      throw new ServerConfigurationError(
        `ConfigurationError: API key must be at least ${MIN_API_KEY_LEN} non-trivial characters in "production-private" mode.`
      );
    }
  }

  const pool =
    options.maxConcurrentWorkers !== undefined ||
    options.maxPendingQueue !== undefined ||
    options.maxQueueWaitMs !== undefined
      ? new WorkerConcurrencyPool(
          options.maxConcurrentWorkers ?? MAX_CONCURRENT_WORKERS,
          options.maxPendingQueue ?? MAX_PENDING_QUEUE,
          options.maxQueueWaitMs ?? MAX_QUEUE_WAIT_MS
        )
      : defaultWorkerPool;

  const sessionTtlMs = clampFiniteInt(
    options.sessionTtlMs,
    DEFAULT_SESSION_TTL_MS,
    50,
    24 * 3600_000
  );
  const enforceIpBinding = options.enforceIpBinding ?? true;
  const requireReplayHeaders =
    options.requireReplayHeaders ?? deploymentMode === 'production-private';

  const executeLimiter = new SlidingWindowRateLimiter(
    RATE_WINDOW_MS,
    options.executeRateLimitPerMin ?? EXECUTE_MAX_REQ_PER_WINDOW
  );
  const compileLimiter = new SlidingWindowRateLimiter(
    RATE_WINDOW_MS,
    options.compileRateLimitPerMin ?? COMPILE_MAX_REQ_PER_WINDOW
  );
  const sessionLimiter = new SlidingWindowRateLimiter(
    RATE_WINDOW_MS,
    options.sessionRateLimitPerMin ?? SESSION_RATE_MAX_PER_WINDOW
  );

  // Server-side revocation list (jti -> expMs) & replay protection cache (tokenId:nonce -> expMs)
  const revokedJtis = new Map<string, number>();
  const seenReplayNonces = new Map<string, number>();

  const pruneExpiringMap = (map: Map<string, number>, maxEntries: number): void => {
    const now = Date.now();
    for (const [k, exp] of map.entries()) {
      if (exp <= now) map.delete(k);
    }
    if (map.size >= maxEntries) {
      const toRemove = map.size - maxEntries + 1;
      let removed = 0;
      for (const k of map.keys()) {
        map.delete(k);
        removed += 1;
        if (removed >= toRemove) break;
      }
    }
  };

  type AuthSuccess = {
    authenticated: true;
    scopes: SandboxScope[];
    method: 'api-key' | 'session';
    jti?: string;
    exp?: number;
  };
  type AuthFailure = { authenticated: false; reason: string };

  const authenticateRequest = (
    req: Request,
    resolvedClientIp: string
  ): AuthSuccess | AuthFailure => {
    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : null;
    const apiKeyHeader =
      typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : null;

    if (configuredApiKey) {
      if (apiKeyHeader) {
        if (constantTimeEqualsSecret(apiKeyHeader, configuredApiKey)) {
          return { authenticated: true, scopes: ALL_SANDBOX_SCOPES, method: 'api-key' };
        }
        return { authenticated: false, reason: 'Unauthorized: invalid API key.' };
      }
      if (bearerToken && constantTimeEqualsSecret(bearerToken, configuredApiKey)) {
        return { authenticated: true, scopes: ALL_SANDBOX_SCOPES, method: 'api-key' };
      }
    } else if (apiKeyHeader) {
      return { authenticated: false, reason: 'Unauthorized: API key authentication is not configured.' };
    }

    const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
    const candidateToken = bearerToken ?? cookieToken;
    if (!candidateToken) {
      return { authenticated: false, reason: 'Unauthorized: authentication token required.' };
    }

    const verified = verifySandboxSessionToken(
      candidateToken,
      sessionSecret,
      resolvedClientIp,
      enforceIpBinding
    );
    if (!verified.valid) {
      return { authenticated: false, reason: `Unauthorized: ${verified.reason}` };
    }

    if (verified.payload.mode && verified.payload.mode !== deploymentMode) {
      return { authenticated: false, reason: 'Unauthorized: token deployment mode mismatch.' };
    }

    pruneExpiringMap(revokedJtis, MAX_REPLAY_CACHE_ENTRIES);
    if (revokedJtis.has(verified.payload.jti)) {
      return { authenticated: false, reason: 'Unauthorized: session token has been revoked.' };
    }

    return {
      authenticated: true,
      scopes: verified.payload.scopes,
      method: 'session',
      jti: verified.payload.jti,
      exp: verified.payload.exp,
    };
  };

  const checkAndConsumeReplay = (
    req: Request,
    auth: AuthSuccess
  ): { ok: true } | { ok: false; status: number; reason: string } => {
    const rawNonce = req.headers['x-request-nonce'];
    const rawTs = req.headers['x-request-timestamp'];
    const hasNonce = typeof rawNonce === 'string' && rawNonce.length > 0;
    const hasTs = typeof rawTs === 'string' && rawTs.length > 0;

    if (!hasNonce && !hasTs) {
      if (requireReplayHeaders) {
        return {
          ok: false,
          status: 401,
          reason: 'Replay protection headers (X-Request-Nonce and X-Request-Timestamp) are required.',
        };
      }
      return { ok: true };
    }

    if (!hasNonce || !hasTs) {
      return {
        ok: false,
        status: 400,
        reason: 'Incomplete replay protection headers: provide both X-Request-Nonce and X-Request-Timestamp.',
      };
    }

    if (!/^[a-zA-Z0-9._-]{8,128}$/.test(rawNonce)) {
      return {
        ok: false,
        status: 400,
        reason: 'Malformed X-Request-Nonce header.',
      };
    }

    const tsMs = Number(rawTs);
    const now = Date.now();
    if (!Number.isFinite(tsMs) || Math.abs(now - tsMs) > REPLAY_WINDOW_MS) {
      return {
        ok: false,
        status: 401,
        reason: 'Expired or skewed X-Request-Timestamp replay window.',
      };
    }

    pruneExpiringMap(seenReplayNonces, MAX_REPLAY_CACHE_ENTRIES);
    const identityKey = auth.jti ?? auth.method;
    const cacheKey = `${identityKey}:${rawNonce}`;
    if (seenReplayNonces.has(cacheKey)) {
      return {
        ok: false,
        status: 409,
        reason: 'Replay detected: request nonce has already been used.',
      };
    }
    seenReplayNonces.set(cacheKey, now + REPLAY_WINDOW_MS);
    return { ok: true };
  };

  const resolveProxyOrReject = (req: Request, res: Response): ClientAddressResolution | null => {
    const resolved = resolveClientAddress(req, trustedProxyRules);
    if (!resolved.validProxyChain) {
      res.status(400).json({
        success: false,
        blocked: true,
        error: resolved.reason ?? 'Invalid X-Forwarded-For proxy chain.',
      });
      return null;
    }
    return resolved;
  };

  const enforceCsrfAuthAndReplay = (requiredScope?: SandboxScope) => {
    return (
      req: Request,
      res: Response,
      next: NextFunction
    ): void => {
      const resolvedClient = resolveProxyOrReject(req, res);
      if (!resolvedClient) return;

      const originCheck = isSameOriginHeaderValid(req, resolvedClient.trustedProxyUsed);
      if (!originCheck.ok) {
        res.status(403).json({
          success: false,
          blocked: true,
          error: originCheck.reason,
        });
        return;
      }

      const auth = authenticateRequest(req, resolvedClient.clientIp);
      if (!auth.authenticated) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="PowerScript Sandbox"');
        res.status(401).json({
          success: false,
          blocked: true,
          error: auth.reason,
        });
        return;
      }

      if (requiredScope && !auth.scopes.includes(requiredScope)) {
        res.status(403).json({
          success: false,
          blocked: true,
          error: `Forbidden: token lacks required scope "${requiredScope}".`,
        });
        return;
      }

      const replay = checkAndConsumeReplay(req, auth);
      if (!replay.ok) {
        res.status(replay.status).json({
          success: false,
          blocked: true,
          error: replay.reason,
        });
        return;
      }

      (res.locals as { clientAddr?: ClientAddressResolution; auth?: AuthSuccess }).clientAddr =
        resolvedClient;
      (res.locals as { clientAddr?: ClientAddressResolution; auth?: AuthSuccess }).auth = auth;
      next();
    };
  };

  app.disable('x-powered-by');
  const workspaceAndGithubJson = express.json({ limit: '2mb', strict: true });
  app.use('/api/workspace', workspaceAndGithubJson);
  app.use('/api/github', workspaceAndGithubJson);
  app.use(express.json({ limit: '256kb', strict: true }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const errObj = err && typeof err === 'object' ? (err as { type?: string; status?: number }) : null;
    if (errObj?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds size limit.' });
      return;
    }
    if (err instanceof SyntaxError || errObj?.type === 'entity.parse.failed' || errObj?.status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  const asyncRoute = (
    handler: (req: Request, res: Response, next: NextFunction) => Promise<void>
  ) => {
    return (req: Request, res: Response, next: NextFunction): void => {
      Promise.resolve(handler(req, res, next)).catch(next);
    };
  };

  app.use((req, res, next) => {
    const isOAuthCallback =
      req.path === '/api/auth/github/callback' ||
      req.path === '/api/auth/github/callback/' ||
      req.path === '/api/auth/callback/github' ||
      req.path === '/api/auth/callback/github/';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (isOAuthCallback) {
      res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
    } else {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    }
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), usb=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      if (!isOAuthCallback) {
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      }
    }
    next();
  });

  const githubOAuthStates = new GitHubOAuthStateStore(sessionSecret, options.stateStoreDir);
  const workspaceStore = new ServerWorkspaceStore(options.workspaceDir);
  const configuredDbDir = options.dbDir ?? readNormalizedEnvVar(process.env.POWERSCRIPT_DB_DIR);
  const serverDbManager = configuredDbDir
    ? new ServerDatabaseManager({ rootDir: configuredDbDir })
    : null;
  if (serverDbManager) {
    serverDbManager.verifyWritable();
  }
  const oauthRateLimiter = new SlidingWindowRateLimiter(RATE_WINDOW_MS, 40);

  const isCookieHttps = (req: Request, trustedProxyUsed: boolean): boolean => {
    const appUrlHttps = (readNormalizedEnvVar(process.env.APP_URL) || '')
      .toLowerCase()
      .startsWith('https://');
    return (
      req.secure ||
      appUrlHttps ||
      (trustedProxyUsed && req.headers['x-forwarded-proto'] === 'https')
    );
  };

  const getAuthenticatedGitHubSession = (req: Request): GitHubSessionData | null => {
    const rawCookie = parseCookieValue(req.headers.cookie, GITHUB_SESSION_COOKIE_NAME);
    return decryptGitHubSession(rawCookie, sessionSecret);
  };

  const requireGitHubSession = (
    req: Request,
    res: Response,
    requireSameOrigin = false
  ): { session: GitHubSessionData; client: ClientAddressResolution } | null => {
    const resolvedClient = resolveProxyOrReject(req, res);
    if (!resolvedClient) return null;

    if (requireSameOrigin) {
      const originCheck = isSameOriginHeaderValid(req, resolvedClient.trustedProxyUsed);
      if (!originCheck.ok) {
        res.status(403).json({ error: originCheck.reason });
        return null;
      }
    }

    const session = getAuthenticatedGitHubSession(req);
    if (!session) {
      res.status(401).json({ error: 'Unauthorized: Please sign in with GitHub first.' });
      return null;
    }

    return { session, client: resolvedClient };
  };

  app.get('/api/auth/providers', (req: Request, res: Response) => {
    const gh = readGitHubOAuthConfig();
    const suggestedCallbackUrl = resolveGitHubRedirectUri(req.headers.host, true);
    res.json({
      googleEnabled: true,
      githubConfigured: gh.configured,
      githubConfigError: gh.configError || null,
      suggestedCallbackUrl,
      githubScopes: ['read:user', 'repo'],
    });
  });

  app.get('/api/auth/github/url', (req: Request, res: Response) => {
    const resolvedClient = resolveProxyOrReject(req, res);
    if (!resolvedClient) return;

    const rate = oauthRateLimiter.consume(resolvedClient.clientIp);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'Rate limit exceeded for GitHub OAuth initiation.' });
      return;
    }

    const gh = readGitHubOAuthConfig();
    const isHttps = isCookieHttps(req, resolvedClient.trustedProxyUsed);
    const redirectUri = resolveGitHubRedirectUri(req.headers.host, isHttps);

    if (!gh.configured) {
      res.status(503).json({
        error:
          gh.configError ||
          'GitHub OAuth is not configured on the server (set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET). Google sign-in remains active independently.',
        configError: gh.configError || null,
        suggestedCallbackUrl: redirectUri,
      });
      return;
    }

    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const state = githubOAuthStates.issue(redirectUri, codeVerifier);

    const params = new URLSearchParams({
      client_id: gh.clientId,
      redirect_uri: redirectUri,
      scope: 'read:user repo',
      state,
      allow_signup: 'true',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    res.json({
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      redirectUri,
    });
  });

  app.get(
    [
      '/api/auth/github/callback',
      '/api/auth/github/callback/',
      '/api/auth/callback/github',
      '/api/auth/callback/github/',
    ],
    asyncRoute(async (req: Request, res: Response) => {
    const resolvedClient = resolveProxyOrReject(req, res);
    if (!resolvedClient) return;

    const nonce = randomBytes(16).toString('base64');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`
    );

    const renderPopupResult = (payload: Record<string, unknown>, statusCode = 200) => {
      const jsonSafe = JSON.stringify(payload).replace(/</g, '\\u003c');
      const ok = payload.type === 'OAUTH_AUTH_SUCCESS';
      res.status(statusCode).type('html').send(`<!doctype html>
<html>
<head><meta charset="utf-8"><title>GitHub Sign-In</title></head>
<body style="font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
  <div style="text-align:center;max-width:360px;padding:24px">
    <p style="font-size:15px;margin:0 0 8px">${ok ? 'GitHub authentication complete.' : 'GitHub sign-in failed.'}</p>
    <p style="font-size:12px;color:#a1a1aa;margin:0">${ok ? 'Closing window...' : 'You may close this window and retry.'}</p>
  </div>
  <script nonce="${nonce}">
    try {
      if (window.opener) {
        window.opener.postMessage(${jsonSafe}, '*');
      }
    } catch (e) {}
    setTimeout(function () { window.close(); }, 150);
  </script>
</body>
</html>`);
    };

    if (typeof req.query.error === 'string' && req.query.error) {
      renderPopupResult(
        {
          type: 'OAUTH_AUTH_ERROR',
          provider: 'github',
          error: String(req.query.error_description || req.query.error),
        },
        400
      );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const stateCheck = githubOAuthStates.consume(state);
    if (!stateCheck.valid) {
      renderPopupResult({ type: 'OAUTH_AUTH_ERROR', provider: 'github', error: stateCheck.reason }, 400);
      return;
    }
    if (!code) {
      renderPopupResult({ type: 'OAUTH_AUTH_ERROR', provider: 'github', error: 'Missing authorization code.' }, 400);
      return;
    }

    const gh = readGitHubOAuthConfig();
    if (!gh.configured) {
      renderPopupResult(
        { type: 'OAUTH_AUTH_ERROR', provider: 'github', error: 'GitHub OAuth not configured on server.' },
        503
      );
      return;
    }

    try {
      const tokenResult = await exchangeGitHubOAuthCode(
        gh.clientId,
        gh.clientSecret,
        code,
        stateCheck.redirectUri,
        stateCheck.codeVerifier
      );
      const user = await fetchGitHubProfile(tokenResult.accessToken);
      const now = Date.now();
      const sealed = encryptGitHubSession(
        {
          accessToken: tokenResult.accessToken,
          scope: tokenResult.scope,
          user,
          iat: now,
          exp: now + 24 * 60 * 60 * 1000,
        },
        sessionSecret
      );

      const isHttps = isCookieHttps(req, resolvedClient.trustedProxyUsed);
      res.setHeader('Set-Cookie', buildGitHubSessionCookieHeader(sealed, isHttps));
      renderPopupResult({ type: 'OAUTH_AUTH_SUCCESS', provider: 'github', user }, 200);
    } catch (err) {
      renderPopupResult(
        {
          type: 'OAUTH_AUTH_ERROR',
          provider: 'github',
          error: err instanceof Error ? err.message : 'GitHub authentication exchange failed.',
        },
        502
      );
    }
  })
  );

  app.get('/api/auth/github', (_req: Request, res: Response) => {
    const gh = readGitHubOAuthConfig();
    res.json({
      service: 'GitHub OAuth',
      configured: gh.configured,
      endpoints: {
        url: '/api/auth/github/url',
        me: '/api/auth/github/me',
        logout: '/api/auth/github/logout',
        callback: '/api/auth/github/callback',
      },
    });
  });

  app.get('/api/auth/github/login', (req: Request, res: Response) => {
    req.url = '/api/auth/github/url';
    app._router.handle(req, res);
  });

  app.all('/api/auth/github/me', (req: Request, res: Response) => {
    const session = getAuthenticatedGitHubSession(req);
    if (!session) {
      res.json({ authenticated: false, user: null });
      return;
    }
    res.json({
      authenticated: true,
      user: session.user,
      scope: session.scope,
      expiresAt: session.exp,
    });
  });

  app.all('/api/auth/github/logout', (req: Request, res: Response) => {
    const resolvedClient = resolveProxyOrReject(req, res);
    if (!resolvedClient) return;
    const originCheck = isSameOriginHeaderValid(req, resolvedClient.trustedProxyUsed);
    if (!originCheck.ok) {
      res.status(403).json({ error: originCheck.reason });
      return;
    }
    const isHttps = isCookieHttps(req, resolvedClient.trustedProxyUsed);
    res.setHeader('Set-Cookie', buildGitHubLogoutCookieHeader(isHttps));
    res.json({ ok: true });
  });

  // GitHub-authenticated cloud workspace persistence & cross-device recovery
  app.get('/api/workspace/projects', (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, false);
    if (!ctx) return;
    try {
      const projects = workspaceStore.listProjects(ctx.session.user.id);
      res.json({ projects });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load workspace projects due to storage error.',
      });
    }
  });

  app.post('/api/workspace/projects', (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, true);
    if (!ctx) return;
    const body = req.body as {
      id?: unknown;
      name?: unknown;
      entryFile?: unknown;
      activeFile?: unknown;
      expectedRevision?: unknown;
      files?: unknown;
      githubRepo?: unknown;
    } | null;

    if (
      !isPlainObject(body) ||
      typeof body.id !== 'string' ||
      !isPlainObject(body.files)
    ) {
      res.status(400).json({ error: 'Invalid project payload: "id" and "files" are required.' });
      return;
    }

    try {
      const result = workspaceStore.saveProject(ctx.session.user.id, {
        id: body.id,
        name: typeof body.name === 'string' ? body.name : 'Untitled Project',
        entryFile: typeof body.entryFile === 'string' ? body.entryFile : 'main.ejs',
        activeFile: typeof body.activeFile === 'string' ? body.activeFile : 'main.ejs',
        expectedRevision:
          typeof body.expectedRevision === 'number' ? body.expectedRevision : undefined,
        files: body.files as Record<string, { content: string; language?: string; updatedAt?: number }>,
        githubRepo: isPlainObject(body.githubRepo)
          ? (body.githubRepo as { owner: string; repo: string; branch: string; baseSha?: string })
          : undefined,
      });

      if (!result.ok) {
        res.status(result.status).json({
          ok: false,
          conflict: result.conflict,
          currentProject: result.currentProject,
          error: result.error,
        });
        return;
      }

      res.json({ ok: true, project: result.project });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save workspace.' });
    }
  });

  app.delete('/api/workspace/projects/:projectId', (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, true);
    if (!ctx) return;
    try {
      const deleted = workspaceStore.deleteProject(ctx.session.user.id, String(req.params.projectId || ''));
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid projectId.' });
    }
  });

  // GitHub Repository List / Branches / Import / Push Transpiled JS
  app.get('/api/github/repos', asyncRoute(async (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, false);
    if (!ctx) return;
    const page = Number(req.query.page ?? 1) || 1;
    try {
      const repos = await listGitHubRepos(ctx.session.accessToken, page);
      res.json({ repos });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load GitHub repositories.' });
    }
  }));

  app.get('/api/github/branches', asyncRoute(async (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, false);
    if (!ctx) return;
    const owner = typeof req.query.owner === 'string' ? req.query.owner : '';
    const repo = typeof req.query.repo === 'string' ? req.query.repo : '';
    try {
      const branches = await listGitHubBranches(ctx.session.accessToken, owner, repo);
      res.json({ branches });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load branches.' });
    }
  }));

  app.post('/api/github/import', asyncRoute(async (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, true);
    if (!ctx) return;
    const body = req.body as { owner?: unknown; repo?: unknown; branch?: unknown } | null;
    if (!isPlainObject(body) || typeof body.owner !== 'string' || typeof body.repo !== 'string') {
      res.status(400).json({ error: 'owner and repo are required.' });
      return;
    }
    const branch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main';
    try {
      const imported = await importGitHubRepository(
        ctx.session.accessToken,
        body.owner,
        body.repo,
        branch
      );
      res.json(imported);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'GitHub repository import failed.' });
    }
  }));

  app.post('/api/github/push', asyncRoute(async (req: Request, res: Response) => {
    const ctx = requireGitHubSession(req, res, true);
    if (!ctx) return;
    const body = req.body as {
      owner?: unknown;
      repo?: unknown;
      branch?: unknown;
      baseSha?: unknown;
      commitMessage?: unknown;
      files?: unknown;
      entryPath?: unknown;
      includeSources?: unknown;
    } | null;

    if (
      !isPlainObject(body) ||
      typeof body.owner !== 'string' ||
      typeof body.repo !== 'string' ||
      typeof body.branch !== 'string' ||
      !isPlainObject(body.files) ||
      typeof body.entryPath !== 'string'
    ) {
      res.status(400).json({
        error: 'owner, repo, branch, entryPath, and files are required.',
      });
      return;
    }

    const rawFiles: Record<string, string> = {};
    const { compileProject, validateVirtualPath } = await getCompilerModule();
    for (const [k, v] of Object.entries(body.files)) {
      const pCheck = validateVirtualPath(k);
      if (!pCheck.ok) {
        res.status(400).json({ error: pCheck.error });
        return;
      }
      if (typeof v !== 'string') {
        res.status(400).json({ error: `File '${k}' content must be a string.` });
        return;
      }
      rawFiles[pCheck.path] = v;
    }

    const compiled = compileProject(rawFiles, body.entryPath, { optimize: false });
    if (!compiled.success || !compiled.securityVerdict.approved) {
      res.status(403).json({
        ok: false,
        blocked: true,
        error: compiled.securityVerdict.blockedReasons[0] || 'Compilation failed; push aborted.',
        diagnostics: compiled.diagnostics,
      });
      return;
    }

    const filesToPush: Record<string, string> = { ...compiled.compiledFiles };
    if (body.includeSources === true) {
      for (const [k, v] of Object.entries(rawFiles)) {
        if (!Object.prototype.hasOwnProperty.call(filesToPush, k)) {
          filesToPush[k] = v;
        }
      }
    }

    try {
      const pushOutcome = await pushTranspiledFilesToGitHub(ctx.session.accessToken, {
        owner: body.owner,
        repo: body.repo,
        branch: body.branch,
        baseSha: typeof body.baseSha === 'string' ? body.baseSha : undefined,
        commitMessage:
          typeof body.commitMessage === 'string'
            ? body.commitMessage
            : 'chore: push transpiled EasyJS JavaScript build',
        files: filesToPush,
      });
      res.status(pushOutcome.status).json(pushOutcome);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to push transpiled files to GitHub.',
      });
    }
  }));

  app.get('/api/auth/session', (req: Request, res: Response) => {
    const resolvedClient = resolveProxyOrReject(req, res);
    if (!resolvedClient) return;

    const rate = sessionLimiter.consume(resolvedClient.clientIp);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded for /api/auth/session. Please retry shortly.',
      });
      return;
    }

    const originCheck = isSameOriginHeaderValid(req, resolvedClient.trustedProxyUsed);
    if (!originCheck.ok) {
      res.status(403).json({ error: originCheck.reason });
      return;
    }

    // CRITICAL: In 'production-private' mode, never issue anonymous sessions.
    if (deploymentMode === 'production-private') {
      const apiKeyHeader =
        typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
      const authHeader = req.headers.authorization;
      const bearerKey =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice('Bearer '.length).trim()
          : '';
      const candidateKey = apiKeyHeader || bearerKey;
      if (!candidateKey || !constantTimeEqualsSecret(candidateKey, configuredApiKey)) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="PowerScript Sandbox"');
        res.status(401).json({
          error: 'Unauthorized: valid API key is required to obtain a session in private production mode.',
        });
        return;
      }
    }

    let requestedScopes: SandboxScope[] = ALL_SANDBOX_SCOPES;
    if (typeof req.query.scopes === 'string' && req.query.scopes.trim()) {
      const rawScopes = req.query.scopes.split(',').map((s) => s.trim()).filter(Boolean);
      const valid = rawScopes.every(
        (s): s is SandboxScope => s === 'compile' || s === 'execute' || s === 'status'
      );
      if (!valid || rawScopes.length === 0) {
        res.status(400).json({ error: 'Invalid scopes requested. Allowed: compile, execute, status.' });
        return;
      }
      requestedScopes = Array.from(new Set(rawScopes)) as SandboxScope[];
    }

    const { token, expiresAt } = signSandboxSessionToken({
      secret: sessionSecret,
      scopes: requestedScopes,
      clientIp: resolvedClient.clientIp,
      ttlMs: sessionTtlMs,
      mode: deploymentMode,
    });

    const isHttps =
      req.secure ||
      (resolvedClient.trustedProxyUsed && req.headers['x-forwarded-proto'] === 'https');
    const maxAgeSec = Math.max(1, Math.ceil(sessionTtlMs / 1000));
    const cookieFlags = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/api',
      `Max-Age=${maxAgeSec}`,
    ];
    if (isHttps) {
      cookieFlags.push('Secure');
    }
    res.setHeader('Set-Cookie', cookieFlags.join('; '));

    res.json({
      token,
      tokenType: 'Bearer',
      expiresAt,
      scopes: requestedScopes,
      deploymentMode,
    });
  });

  app.post('/api/auth/revoke', enforceCsrfAuthAndReplay(), (req: Request, res: Response) => {
    const auth = (res.locals as { auth?: AuthSuccess }).auth;
    if (auth?.jti) {
      revokedJtis.set(auth.jti, auth.exp ?? Date.now() + sessionTtlMs);
    }
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0`
    );
    res.json({
      ok: true,
      revoked: Boolean(auth?.jti),
    });
  });

  app.get('/api/sandbox/status', (req: Request, res: Response) => {
    const resolvedClient = resolveProxyOrReject(req, res);
    if (!resolvedClient) return;

    const auth = authenticateRequest(req, resolvedClient.clientIp);
    if (!auth.authenticated || !auth.scopes.includes('status')) {
      res.json({
        ok: true,
        mode: 'fail-closed',
        deploymentMode,
        authenticated: false,
      });
      return;
    }

    res.json({
      ok: true,
      mode: 'fail-closed',
      deploymentMode,
      authenticated: true,
      osIsolation: {
        enforced: osCapabilities.enforced,
        degradedAllowed: allowDegradedOsSandbox,
        platform: osCapabilities.platform,
        unshareNamespaces: osCapabilities.unshareNamespacesAvailable,
        networkNamespaceIsolated: osCapabilities.networkNamespaceIsolated,
        mountRoTmpfs: osCapabilities.mountRoTmpfsAvailable,
        prlimitCpuFsizeNofile: osCapabilities.prlimitAvailable,
        unprivilegedUidDrop: osCapabilities.unprivilegedUidDropAvailable,
        enforcedWorkerUid: osCapabilities.enforcedWorkerUid,
        nodePermissionModel: osCapabilities.nodePermissionFlag,
        seccompBpfFilter: osCapabilities.seccompBpfFilter,
        chrootSyscall: osCapabilities.chrootSyscall,
        unavailableControls: osCapabilities.unavailableControls,
      },
      virtualFilesystem: {
        type: 'ephemeral-in-memory-map',
        osChroot: false,
        isolatedPerExecution: true,
        persistentAcrossSessions: false,
        limits: {
          maxFiles: 64,
          maxFileChars: 131072,
          maxTotalChars: 524288,
        },
      },
      proxyTrust: {
        configured: trustedProxyRules.length > 0,
        ruleCount: trustedProxyRules.length,
        clientIpResolved: resolvedClient.clientIp,
      },
      replayProtection: {
        requiredInPrivateMode: requireReplayHeaders,
        windowMs: REPLAY_WINDOW_MS,
      },
      layers: {
        staticAnalyzer: 'fail-closed (SEC000 on incomplete analysis)',
        capabilityManager: 'strict prototype, eval, host-global, and computed-gadget blocking',
        borrowAndTypeSafety: 'ownership + borrow checker + strict static type checker',
        ssrfProtection:
          'canonical IPv4/IPv6 CIDR validation + DNS pre-resolution with pinned socket IP + redirect blocking + blocked cookie/metadata headers',
        runtimeIsolation: osCapabilities.enforced
          ? 'OS unshare (--net --ipc --uts --pid --fork --mount) + ro tmpfs + prlimit + setpriv uid=65534 --no-new-privs + node --permission (allow-fs-read bundle only) + 64MB heap cap + V8 vm context'
          : `DEGRADED HOST MODE (unavailable OS controls: ${osCapabilities.unavailableControls.join('; ')}) — Node child process + 64MB heap cap + V8 vm context`,
      },
      limits: {
        maxSourceChars: MAX_SOURCE_CHARS,
        maxSourceLines: MAX_SOURCE_LINES,
        workerTimeoutMs: MAX_WORKER_TIMEOUT_MS,
        maxHeapMb: 64,
        maxLogLines: MAX_LOG_LINES,
        maxConcurrentWorkers: pool.getStats().maxConcurrent,
        maxPendingQueue: pool.getStats().maxQueueSize,
        executeRateLimitPerMin: options.executeRateLimitPerMin ?? EXECUTE_MAX_REQ_PER_WINDOW,
        compileRateLimitPerMin: options.compileRateLimitPerMin ?? COMPILE_MAX_REQ_PER_WINDOW,
      },
      pool: pool.getStats(),
    });
  });

  const validateMultiFileProjectBody = async (
    body: Record<string, unknown>,
    res: Response
  ): Promise<{ files: Record<string, string>; entryPath: string } | null> => {
    const rawFiles = body.files;
    if (!isPlainObject(rawFiles)) {
      res.status(400).json({ error: 'Invalid request: "files" must be a non-empty object.' });
      return null;
    }
    const entries = Object.entries(rawFiles);
    if (entries.length === 0 || entries.length > 64) {
      res.status(400).json({ error: 'Invalid request: "files" must contain 1 to 64 files.' });
      return null;
    }
    const entryPath = typeof body.entryPath === 'string' && body.entryPath.trim() ? body.entryPath.trim() : '';
    if (!entryPath) {
      res.status(400).json({ error: 'Invalid request: "entryPath" is required for multi-file execution.' });
      return null;
    }

    const { validateVirtualPath } = await getCompilerModule();
    const cleanFiles: Record<string, string> = {};
    let totalChars = 0;
    for (const [k, v] of entries) {
      const check = validateVirtualPath(k);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return null;
      }
      if (typeof v !== 'string') {
        res.status(400).json({ error: `Invalid request: file '${k}' must be a string.` });
        return null;
      }
      totalChars += v.length;
      if (totalChars > 220_000) {
        res.status(413).json({ error: 'Multi-file project source exceeds 220,000 character sandbox limit.' });
        return null;
      }
      cleanFiles[check.path] = v;
    }
    const entryCheck = validateVirtualPath(entryPath);
    if (!entryCheck.ok || !Object.prototype.hasOwnProperty.call(cleanFiles, entryCheck.path)) {
      res.status(400).json({ error: `Invalid entryPath '${entryPath}'.` });
      return null;
    }
    return { files: cleanFiles, entryPath: entryCheck.path };
  };

  app.post('/api/compile', enforceCsrfAuthAndReplay('compile'), asyncRoute(async (req: Request, res: Response) => {
    const clientAddr = (res.locals as { clientAddr: ClientAddressResolution }).clientAddr;
    const rate = compileLimiter.consume(clientAddr.clientIp);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded for /api/compile. Please retry shortly.',
      });
      return;
    }

    const body = req.body as {
      source?: unknown;
      files?: unknown;
      entryPath?: unknown;
      interactiveAsync?: unknown;
      optimize?: unknown;
      securityPolicy?: unknown;
    } | null;

    if (!isPlainObject(body)) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    if (body.interactiveAsync !== undefined && typeof body.interactiveAsync !== 'boolean') {
      res.status(400).json({ error: 'Invalid request: "interactiveAsync" must be a boolean.' });
      return;
    }
    if (body.optimize !== undefined && typeof body.optimize !== 'boolean') {
      res.status(400).json({ error: 'Invalid request: "optimize" must be a boolean.' });
      return;
    }
    if (body.securityPolicy !== undefined && !isPlainObject(body.securityPolicy)) {
      res.status(400).json({ error: 'Invalid request: "securityPolicy" must be an object.' });
      return;
    }

    const { compileEasyJS, compileProject, DEFAULT_NETWORK_SECURITY_POLICY } = await getCompilerModule();
    const safePolicy = sanitizeServerSecurityPolicy(
      body.securityPolicy as PartialCompilerSecurityPolicy | undefined,
      DEFAULT_NETWORK_SECURITY_POLICY.blockedHeaders
    );

    if (body.files !== undefined) {
      const multi = await validateMultiFileProjectBody(body, res);
      if (!multi) return;
      try {
        const compiled = compileProject(multi.files, multi.entryPath, {
          interactiveAsync: Boolean(body.interactiveAsync ?? true),
          optimize: body.optimize === false ? false : undefined,
          securityPolicy: safePolicy,
        });
        res.status(compiled.securityVerdict.approved ? 200 : 403).json({
          success: compiled.success,
          blocked: !compiled.securityVerdict.approved,
          code: compiled.bundledCode,
          compiledFiles: compiled.compiledFiles,
          bundledCode: compiled.bundledCode,
          diagnostics: compiled.diagnostics,
          securityVerdict: compiled.securityVerdict,
          moduleGraph: compiled.moduleGraph,
          circularDependencies: compiled.circularDependencies,
          timings: compiled.timings,
        });
      } catch (err) {
        res.status(400).json({
          success: false,
          blocked: true,
          error: err instanceof Error ? err.message : 'Project compilation failed.',
        });
      }
      return;
    }

    if (typeof body.source !== 'string') {
      res.status(400).json({ error: 'Invalid request: "source" must be a string.' });
      return;
    }
    if (body.source.length > MAX_SOURCE_CHARS) {
      res.status(413).json({
        error: `Source code exceeds maximum size limit (${MAX_SOURCE_CHARS} characters).`,
      });
      return;
    }
    if (body.source.split('\n').length > MAX_SOURCE_LINES) {
      res.status(413).json({
        error: `Source code exceeds maximum line limit (${MAX_SOURCE_LINES} lines).`,
      });
      return;
    }

    let compiled;
    try {
      compiled = compileEasyJS(body.source, {
        interactiveAsync: Boolean(body.interactiveAsync ?? true),
        optimize: body.optimize === false ? false : undefined,
        securityPolicy: safePolicy,
      });
    } catch (err) {
      res.status(400).json({
        success: false,
        blocked: true,
        error: err instanceof Error ? err.message : 'Compilation failed due to resource budget limit.',
      });
      return;
    }

    res.status(compiled.securityVerdict.approved ? 200 : 403).json({
      success: compiled.success,
      blocked: !compiled.securityVerdict.approved,
      code: compiled.code,
      diagnostics: compiled.diagnostics,
      securityVerdict: compiled.securityVerdict,
      security: compiled.security,
      symbols: compiled.symbols,
      pointers: compiled.pointers,
      asyncFunctions: compiled.asyncFunctions,
      topLevelAsync: compiled.topLevelAsync,
      optimization: compiled.optimization,
      incremental: compiled.incremental,
      timings: compiled.timings,
    });
  }));

  app.post('/api/execute', enforceCsrfAuthAndReplay('execute'), asyncRoute(async (req: Request, res: Response) => {
    const clientAddr = (res.locals as { clientAddr: ClientAddressResolution }).clientAddr;
    const rate = executeLimiter.consume(clientAddr.clientIp);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        success: false,
        blocked: true,
        error: 'Rate limit exceeded for /api/execute. Please retry shortly.',
      });
      return;
    }

    // Fail closed when required OS sandbox controls are unavailable
    if (!osCapabilities.enforced && !allowDegradedOsSandbox) {
      res.status(503).json({
        success: false,
        blocked: true,
        error: `SecurityError: OS-level sandbox isolation unavailable on this host (${osCapabilities.unavailableControls.join(', ')}). Refusing execution without OS container isolation. Set POWERSCRIPT_ALLOW_DEGRADED_SANDBOX=true to permit degraded local development.`,
      });
      return;
    }

    const body = req.body as {
      source?: unknown;
      files?: unknown;
      entryPath?: unknown;
      stdin?: unknown;
      securityPolicy?: unknown;
    } | null;

    if (!isPlainObject(body)) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    if (body.securityPolicy !== undefined && !isPlainObject(body.securityPolicy)) {
      res.status(400).json({ error: 'Invalid request: "securityPolicy" must be an object.' });
      return;
    }
    if (body.stdin !== undefined) {
      if (!Array.isArray(body.stdin)) {
        res.status(400).json({ error: 'Invalid request: "stdin" must be an array.' });
        return;
      }
      if (body.stdin.length > MAX_STDIN_ITEMS) {
        res.status(413).json({
          error: `Stdin exceeds maximum item limit (${MAX_STDIN_ITEMS} items).`,
        });
        return;
      }
      for (const item of body.stdin) {
        const t = typeof item;
        if (t !== 'string' && t !== 'number' && t !== 'boolean') {
          res.status(400).json({
            error: 'Invalid request: "stdin" items must be primitive strings, numbers, or booleans.',
          });
          return;
        }
      }
    }

    const stdin = sanitizeStdinArray(body.stdin);
    const { compileEasyJS, compileProject, DEFAULT_NETWORK_SECURITY_POLICY } = await getCompilerModule();
    const safePolicy = sanitizeServerSecurityPolicy(
      body.securityPolicy as PartialCompilerSecurityPolicy | undefined,
      DEFAULT_NETWORK_SECURITY_POLICY.blockedHeaders
    );

    let executableCode = '';
    let compiledPayload: Record<string, unknown> = {};

    if (body.files !== undefined) {
      const multi = await validateMultiFileProjectBody(body, res);
      if (!multi) return;
      try {
        const compiled = compileProject(multi.files, multi.entryPath, {
          interactiveAsync: true,
          securityPolicy: safePolicy,
        });
        if (
          !compiled.success ||
          !compiled.securityVerdict.approved ||
          !compiled.securityVerdict.analysisComplete ||
          !compiled.bundledCode
        ) {
          res.status(403).json({
            success: false,
            blocked: true,
            diagnostics: compiled.diagnostics,
            securityVerdict: compiled.securityVerdict,
            timings: compiled.timings,
            execution: {
              logs: [],
              pointerEvents: [],
              durationMs: 0,
              error:
                compiled.securityVerdict.blockedReasons[0] ??
                'SecurityError: Project compilation and security analysis failed (fail-closed rejection).',
            } satisfies ExecutionResult,
          });
          return;
        }
        executableCode = compiled.bundledCode;
        compiledPayload = {
          diagnostics: compiled.diagnostics,
          securityVerdict: compiled.securityVerdict,
          compiledFiles: compiled.compiledFiles,
          timings: compiled.timings,
        };
      } catch (err) {
        res.status(400).json({
          success: false,
          blocked: true,
          error: err instanceof Error ? err.message : 'Project compilation failed.',
        });
        return;
      }
    } else {
      if (typeof body.source !== 'string') {
        res.status(400).json({ error: 'Invalid request: "source" must be a string.' });
        return;
      }
      if (body.source.length > MAX_SOURCE_CHARS) {
        res.status(413).json({
          error: `Source code exceeds maximum size limit (${MAX_SOURCE_CHARS} characters).`,
        });
        return;
      }
      if (body.source.split('\n').length > MAX_SOURCE_LINES) {
        res.status(413).json({
          error: `Source code exceeds maximum line limit (${MAX_SOURCE_LINES} lines).`,
        });
        return;
      }

      let compiled;
      try {
        compiled = compileEasyJS(body.source, {
          interactiveAsync: true,
          securityPolicy: safePolicy,
        });
      } catch (err) {
        res.status(400).json({
          success: false,
          blocked: true,
          error: err instanceof Error ? err.message : 'Compilation failed due to resource budget limit.',
        });
        return;
      }

      if (
        !compiled.success ||
        !compiled.securityVerdict.approved ||
        !compiled.securityVerdict.analysisComplete ||
        !compiled.code
      ) {
        res.status(403).json({
          success: false,
          blocked: true,
          diagnostics: compiled.diagnostics,
          securityVerdict: compiled.securityVerdict,
          security: compiled.security,
          symbols: compiled.symbols,
          pointers: compiled.pointers,
          timings: compiled.timings,
          execution: {
            logs: [],
            pointerEvents: [],
            durationMs: 0,
            error:
              compiled.securityVerdict.blockedReasons[0] ??
              'SecurityError: Compilation and security analysis failed (fail-closed rejection).',
          } satisfies ExecutionResult,
        });
        return;
      }
      executableCode = compiled.code;
      compiledPayload = {
        diagnostics: compiled.diagnostics,
        securityVerdict: compiled.securityVerdict,
        security: compiled.security,
        symbols: compiled.symbols,
        pointers: compiled.pointers,
        asyncFunctions: compiled.asyncFunctions,
        topLevelAsync: compiled.topLevelAsync,
        optimization: compiled.optimization,
        incremental: compiled.incremental,
        timings: compiled.timings,
      };
    }

    const abortController = new AbortController();
    const onAbortCleanup = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onAbortCleanup);

    try {
      const outcome = await executeCompiledInWorker(
        executableCode,
        stdin,
        safePolicy,
        abortController.signal,
        pool,
        osCapabilities
      );
      if (res.writableEnded) return;

      res.status(200).json({
        success: !outcome.execution.error,
        blocked: false,
        killedByTimeout: outcome.killedByTimeout,
        osSandboxEnforced: outcome.osSandboxEnforced,
        ...compiledPayload,
        execution: outcome.execution,
      });
    } catch (err) {
      if (res.writableEnded) return;
      if (err instanceof ServerExecutionCapacityError) {
        if (err.statusCode === 503) {
          res.setHeader('Retry-After', '2');
        }
        res.status(err.statusCode).json({
          success: false,
          blocked: true,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        success: false,
        blocked: true,
        error: 'Unexpected sandbox execution error.',
      });
    } finally {
      res.removeListener('close', onAbortCleanup);
    }
  }));

  // Guarantee unmatched /api/* endpoints always return JSON 404 instead of falling through to SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      ok: false,
      success: false,
      error: 'API endpoint not found.',
    });
  });

  // Safe error boundary (never expose secrets or stack traces to callers)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (!res.headersSent) {
      const status =
        err && typeof err === 'object' && 'statusCode' in err && typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        success: false,
        error: 'Internal sandbox server error.',
      });
    }
  });

  return app;
}

async function startServer(): Promise<void> {
  const listenPort = resolveListenPort();
  const isProd = process.env.NODE_ENV === 'production';

  if (!existsSync(WORKER_SCRIPT_PATH)) {
    throw new ServerConfigurationError(
      `Sandbox worker entrypoint missing at "${WORKER_SCRIPT_PATH}".`
    );
  }

  const dbRootDir =
    readNormalizedEnvVar(process.env.POWERSCRIPT_DB_DIR) ?? path.join(process.cwd(), '.powerscript-db');
  const dbManager = new ServerDatabaseManager({ rootDir: dbRootDir });
  dbManager.verifyWritable();

  if (isProd) {
    const allowMissingDist =
      readNormalizedEnvVar(process.env.POWERSCRIPT_ALLOW_MISSING_DIST)?.toLowerCase() === 'true';
    const indexHtmlPath = path.join(DIST_DIR, 'index.html');
    if ((!existsSync(DIST_DIR) || !existsSync(indexHtmlPath)) && !allowMissingDist) {
      throw new ServerConfigurationError(
        `Production frontend bundle missing at "${indexHtmlPath}". Run "npm run build" before starting production server.`
      );
    }
  }

  await getCompilerModule();
  const osCaps = probeOsSandboxCapabilities();
  const app = createSandboxServerApp({
    osCapabilitiesOverride: osCaps,
    dbDir: dbRootDir,
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ ok: false, success: false, error: 'API endpoint not found.' });
        return;
      }
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.googleusercontent.com https://avatars.githubusercontent.com; child-src 'self' blob: data:; frame-src 'self' blob: data: https://*.firebaseapp.com https://accounts.google.com; connect-src 'self' https://*.googleapis.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com wss://*.firebaseio.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
      );
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  const server = await new Promise<ReturnType<Express['listen']>>((resolve, reject) => {
    const srv = app.listen(listenPort, '0.0.0.0', () => {
      console.log(
        `[PowerScript Sandbox Server] Listening on http://0.0.0.0:${listenPort} | mode=${resolveDeploymentMode()} | osSandboxEnforced=${osCaps.enforced} | dbRoot=${dbRootDir}`
      );
      resolve(srv);
    });
    srv.once('error', (err) => {
      reject(err);
    });
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;

  const shutdown = () => {
    defaultWorkerPool.killAllActive();
    cleanupWorkerBundleCache();
    dbManager.closeAll();
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

function checkIsMainModule(): boolean {
  if (!process.argv[1]) return false;
  const argPath = path.resolve(process.argv[1]);
  const selfPath = path.resolve(__filename);
  if (argPath === selfPath) return true;
  try {
    return realpathSync(argPath) === realpathSync(selfPath);
  } catch {
    return false;
  }
}

process.once('exit', () => {
  cleanupWorkerBundleCache();
});

if (checkIsMainModule()) {
  startServer().catch((err: unknown) => {
    console.error(
      '[PowerScript Startup Error]',
      err instanceof Error ? (err.stack || err.message) : String(err)
    );
    process.exit(1);
  });
}
