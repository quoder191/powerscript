/**
 * PowerScript Private Realms (PPR) — Static Security Engine & Isolation Architecture
 *
 * Enforces compile-time secret isolation, immutability, capability permissions,
 * information-flow leak prevention, and browser Web Worker isolation bridge helpers.
 *
 * Honest Threat-Model Note:
 * - Server / Node VM & ASTInterpreter: Secrets are isolated in host closures/WeakMaps
 *   and opaque frozen Proxy handles, never exposed to ordinary user code.
 * - Browser Environments: Worker/iframe isolation separates execution contexts and
 *   scrubs leaks across runtime APIs, but NO client-side isolation can hide embedded
 *   source literals from the browser owner, DevTools, or a compromised execution host.
 */

import type {
  BlockStatementNode,
  CallExpressionNode,
  ClassDeclarationNode,
  ExpressionNode,
  MapLiteralNode,
  PrivateRealmDeclarationNode,
  ProgramNode,
  StatementNode,
  VarDeclarationNode,
} from './ast/nodes.ts';
import { DiagnosticSeverity, type SecurityDiagnostic } from './types.ts';

export type PprCapability = 'auth' | 'encrypt' | 'sign' | 'network';

export const ALL_PPR_CAPABILITIES: readonly PprCapability[] = [
  'auth',
  'encrypt',
  'sign',
  'network',
] as const;

export const PPR_CAPABILITY_SET = new Set<string>(ALL_PPR_CAPABILITIES);

export const PPR_ISOLATION_GUARANTEES = Object.freeze({
  feature: 'PowerScript Private Realms (PPR)',
  immutableSecrets: true,
  realmScopedBoundaries: true,
  capabilityEnforcedAtCompileAndRuntime: true,
  opaqueHandleVault: true,
  browserLimitationNotice:
    'Browser isolation (Web Worker / sandboxed iframe) protects against accidental script-level secret disclosure, not inspection of embedded source literals by the browser owner or a compromised execution environment.',
});

export interface WorkerRealmBridge {
  readonly realmName: string;
  readonly workerIsolated: boolean;
  readonly securityNote: string;
  invokeAuthorized(
    operation: string,
    payload: Record<string, unknown>
  ): Promise<unknown>;
  destroy(): void;
}

/**
 * Creates a Web Worker isolation bridge when running inside a browser environment
 * supporting Web Workers. Fails safely with explicit boundary metadata otherwise.
 * Note: Browser Workers do NOT hide source-embedded literals from the browser owner.
 */
export function createWorkerRealmBridge(
  realmName: string,
  allowedCapabilities: readonly PprCapability[] = ALL_PPR_CAPABILITIES
): WorkerRealmBridge {
  const securityNote = PPR_ISOLATION_GUARANTEES.browserLimitationNotice;
  const hasWorker =
    typeof Worker !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function';

  if (!hasWorker) {
    return {
      realmName,
      workerIsolated: false,
      securityNote,
      async invokeAuthorized() {
        throw new Error(
          `SecurityError: Web Worker isolation bridge for realm '${realmName}' is unavailable in this environment.`
        );
      },
      destroy() {
        // Nothing to terminate
      },
    };
  }

  const workerBootstrap = `
    "use strict";
    const ALLOWED = new Set(${JSON.stringify([...allowedCapabilities])});
    const SECRETS = new Map();
    let destroyed = false;
    self.onmessage = (ev) => {
      const msg = ev.data || {};
      const id = msg.id;
      if (destroyed) {
        self.postMessage({ id, error: "SecurityError: Realm '${realmName}' has been destroyed." });
        return;
      }
      if (msg.op === "destroy") {
        SECRETS.clear();
        destroyed = true;
        self.postMessage({ id, ok: true });
        return;
      }
      if (msg.op === "registerSecret") {
        if (typeof msg.key !== "string" || typeof msg.value !== "string") {
          self.postMessage({ id, error: "SecurityError: Invalid secret registration payload." });
          return;
        }
        SECRETS.set(msg.key, msg.value);
        self.postMessage({ id, ok: true, handle: "<secret [" + msg.key + "]>" });
        return;
      }
      if (!ALLOWED.has(msg.capability)) {
        self.postMessage({ id, error: "SecurityError: Realm '${realmName}' lacks capability '" + String(msg.capability) + "'." });
        return;
      }
      // Never echo raw secrets over postMessage
      self.postMessage({ id, error: "SecurityError: Direct Worker raw secret retrieval is forbidden." });
    };
  `;

  const blob = new Blob([workerBootstrap], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);
  let reqSeq = 0;
  let terminated = false;

  return {
    realmName,
    workerIsolated: true,
    securityNote,
    invokeAuthorized(operation: string, payload: Record<string, unknown>) {
      if (terminated) {
        return Promise.reject(
          new Error(`SecurityError: Realm '${realmName}' worker bridge is destroyed.`)
        );
      }
      const id = ++reqSeq;
      return new Promise((resolve, reject) => {
        const onMessage = (ev: MessageEvent) => {
          const d = ev.data as { id?: number; error?: string; ok?: boolean } | null;
          if (!d || d.id !== id) return;
          worker.removeEventListener('message', onMessage);
          if (d.error) reject(new Error(d.error));
          else resolve(d);
        };
        worker.addEventListener('message', onMessage);
        worker.postMessage({ id, op: operation, ...payload });
      });
    },
    destroy() {
      if (terminated) return;
      terminated = true;
      try {
        worker.postMessage({ id: ++reqSeq, op: 'destroy' });
      } catch {
        // Ignore postMessage failure on shutdown
      }
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
    },
  };
}

export interface PprAnalysisResult {
  success: boolean;
  analysisComplete: boolean;
  diagnostics: SecurityDiagnostic[];
}

interface RealmContext {
  name: string;
  capabilities: Set<PprCapability>;
  allowedOrigins: string[] | null;
  line: number;
  column: number;
}

interface SymbolEntry {
  kind: 'secret' | 'secretClass' | 'secretClassInstance' | 'ordinary' | 'module';
  ownerRealm: string;
  originClass?: string;
}

interface SecretClassMeta {
  name: string;
  ownerRealm: string;
  secretFields: Set<string>;
  allFields: Set<string>;
}

const APP_REALM_NAME = '__app__';
const MAX_PPR_DEPTH = 200;
const MAX_PPR_NODES = 25000;

interface AuthorizedCallRule {
  requiredCapabilities: PprCapability[];
  secretArgIndices?: number[];
  namedSecretKey?: string;
  urlArgName?: string;
}

const TRUSTED_MEMBER_APIS: Record<string, AuthorizedCallRule> = {
  'server.request': {
    requiredCapabilities: ['network'],
    namedSecretKey: 'authorization',
    urlArgName: 'url',
  },
  'crypto.hmac': {
    requiredCapabilities: ['sign', 'auth'],
    secretArgIndices: [0],
  },
  'crypto.signWithSecret': {
    requiredCapabilities: ['sign'],
    secretArgIndices: [0],
  },
  'crypto.verifyWithSecret': {
    requiredCapabilities: ['sign'],
    secretArgIndices: [0],
  },
  'crypto.encrypt': {
    requiredCapabilities: ['encrypt'],
    secretArgIndices: [0],
  },
  'crypto.decrypt': {
    requiredCapabilities: ['encrypt'],
    secretArgIndices: [0],
  },
  'auth.createToken': {
    requiredCapabilities: ['auth'],
    secretArgIndices: [0],
  },
  'auth.verifyToken': {
    requiredCapabilities: ['auth'],
    secretArgIndices: [0],
  },
};

export class PrivateRealmsAnalyzer {
  private readonly diagnostics: SecurityDiagnostic[] = [];
  private readonly scopes: Array<Map<string, SymbolEntry>> = [];
  private readonly realmStack: RealmContext[] = [];
  private readonly declaredRealms = new Set<string>();
  private readonly realmScopedSecrets = new Map<string, { kind: 'secret' | 'secretClass'; ownerRealm: string }>();
  private readonly secretClasses = new Map<string, SecretClassMeta>();
  private readonly classSuperMap = new Map<string, string | undefined>();
  private currentClass: string | null = null;
  private depth = 0;
  private nodeCount = 0;
  private analysisComplete = true;

  analyze(program: ProgramNode): PprAnalysisResult {
    this.diagnostics.length = 0;
    this.scopes.length = 0;
    this.realmStack.length = 0;
    this.declaredRealms.clear();
    this.realmScopedSecrets.clear();
    this.secretClasses.clear();
    this.classSuperMap.clear();
    this.currentClass = null;
    this.depth = 0;
    this.nodeCount = 0;
    this.analysisComplete = true;

    try {
      this.realmStack.push({
        name: APP_REALM_NAME,
        capabilities: new Set<PprCapability>(ALL_PPR_CAPABILITIES),
        allowedOrigins: null,
        line: 1,
        column: 1,
      });
      this.pushScope();
      this.preRegisterBlock(program.body, APP_REALM_NAME);
      for (const stmt of program.body) {
        this.visitStatement(stmt);
      }
      this.popScope();
      this.realmStack.pop();
    } catch (err) {
      this.analysisComplete = false;
      this.error(
        'PPR000',
        `Incomplete Private Realms security analysis: ${err instanceof Error ? err.message : String(err)}`,
        1,
        1
      );
    }

    const hasError = this.diagnostics.some(
      (d) => d.severity === DiagnosticSeverity.ERROR
    );
    return {
      success: !hasError && this.analysisComplete,
      analysisComplete: this.analysisComplete,
      diagnostics: [...this.diagnostics],
    };
  }

  private currentRealm(): RealmContext {
    return (
      this.realmStack[this.realmStack.length - 1] ?? {
        name: APP_REALM_NAME,
        capabilities: new Set<PprCapability>(ALL_PPR_CAPABILITIES),
        allowedOrigins: null,
        line: 1,
        column: 1,
      }
    );
  }

  private pushScope(): void {
    this.scopes.push(new Map());
  }

  private popScope(): void {
    if (this.scopes.length > 0) this.scopes.pop();
  }

  private declareSymbol(name: string, entry: SymbolEntry): void {
    const top = this.scopes[this.scopes.length - 1];
    if (top) top.set(name, entry);
  }

  private lookupSymbol(name: string): SymbolEntry | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const hit = this.scopes[i].get(name);
      if (hit) return hit;
    }
    return undefined;
  }

  private error(
    code: string,
    message: string,
    line: number,
    column: number,
    suggestion?: string
  ): void {
    this.diagnostics.push({
      code,
      message,
      severity: DiagnosticSeverity.ERROR,
      location: { line, column },
      suggestion,
    });
  }

  private preRegisterBlock(statements: StatementNode[], ownerRealm: string): void {
    for (const stmt of statements) {
      const actual =
        stmt.kind === 'ExportDeclaration' && stmt.declaration
          ? stmt.declaration
          : stmt;
      if (actual.kind === 'ClassDeclaration') {
        this.classSuperMap.set(actual.name, actual.superClass);
        if (actual.isSecretClass) {
          const secretFields = new Set<string>();
          const allFields = new Set<string>();
          for (const f of actual.fields) {
            allFields.add(f.name);
            if (f.isSecret) secretFields.add(f.name);
          }
          this.secretClasses.set(actual.name, {
            name: actual.name,
            ownerRealm,
            secretFields,
            allFields,
          });
          this.declareSymbol(actual.name, {
            kind: 'secretClass',
            ownerRealm,
            originClass: actual.name,
          });
          if (ownerRealm !== APP_REALM_NAME) {
            this.realmScopedSecrets.set(actual.name, { kind: 'secretClass', ownerRealm });
          }
        } else {
          this.declareSymbol(actual.name, { kind: 'ordinary', ownerRealm });
        }
      } else if (actual.kind === 'FunctionDeclaration') {
        this.declareSymbol(actual.name, { kind: 'ordinary', ownerRealm });
      } else if (actual.kind === 'VarDeclaration' && actual.isSecret) {
        this.declareSymbol(actual.name, { kind: 'secret', ownerRealm });
        if (ownerRealm !== APP_REALM_NAME) {
          this.realmScopedSecrets.set(actual.name, { kind: 'secret', ownerRealm });
        }
      }
    }
  }

  private isPrivateOrLoopbackHost(hostname: string): boolean {
    const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      clean === 'localhost' ||
      clean === '0.0.0.0' ||
      clean === '::1' ||
      clean === 'metadata.google.internal' ||
      clean.endsWith('.local') ||
      clean.endsWith('.internal') ||
      clean.startsWith('127.') ||
      clean.startsWith('10.') ||
      clean.startsWith('192.168.') ||
      clean.startsWith('169.254.') ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe80:')
    ) {
      return true;
    }
    const octets = clean.split('.');
    if (octets.length === 4 && octets[0] === '172') {
      const second = Number(octets[1]);
      if (Number.isInteger(second) && second >= 16 && second <= 31) return true;
    }
    return false;
  }

  private validateAllowedOrigin(
    urlStr: string,
    realm: RealmContext,
    line: number,
    column: number
  ): void {
    let parsedOrigin: string;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(urlStr);
      parsedOrigin = parsedUrl.origin.toLowerCase();
    } catch {
      this.error(
        'PPR010',
        `SecurityError: Invalid URL '${urlStr}' for realm '${realm.name}' network request.`,
        line,
        column
      );
      return;
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      this.error(
        'PPR010',
        `SecurityError: Unsupported protocol '${parsedUrl.protocol}' in authorized server.request.`,
        line,
        column
      );
      return;
    }

    if (this.isPrivateOrLoopbackHost(parsedUrl.hostname)) {
      this.error(
        'PPR010',
        `SecurityError: SSRF blocked — authorized server.request cannot target private/loopback host '${parsedUrl.hostname}'.`,
        line,
        column
      );
      return;
    }

    if (!realm.allowedOrigins || realm.allowedOrigins.length === 0) return;

    const matched = realm.allowedOrigins.some((allowed) => {
      const clean = allowed.trim().toLowerCase().replace(/\/+$/, '');
      if (!clean) return false;
      try {
        const u = new URL(clean);
        return u.origin.toLowerCase() === parsedOrigin;
      } catch {
        return parsedUrl.hostname.toLowerCase() === clean;
      }
    });

    if (!matched) {
      this.error(
        'PPR010',
        `SecurityError: Realm '${realm.name}' is not authorized to send secret to '${parsedOrigin}'.`,
        line,
        column,
        `Allowed origins for '${realm.name}': ${realm.allowedOrigins.join(', ')}`
      );
    }
  }

  private checkSecretFieldMutationOrRead(expr: ExpressionNode, isMutation: boolean): boolean {
    if (expr.kind === 'Identifier') {
      const sym = this.lookupSymbol(expr.name);
      if (sym?.kind === 'secret') {
        if (isMutation) {
          this.error(
            'PPR001',
            `Immutable secret '${expr.name}' cannot be reassigned, mutated, or deleted.`,
            expr.line,
            expr.column,
            'Secret variables are permanently immutable after initialization.'
          );
        }
        return true;
      }
      if (!sym) {
        const scoped = this.realmScopedSecrets.get(expr.name);
        if (scoped && scoped.ownerRealm !== this.currentRealm().name) {
          if (isMutation) {
            this.error(
              'PPR001',
              `Immutable secret '${expr.name}' from private realm '${scoped.ownerRealm}' cannot be reassigned, mutated, or deleted.`,
              expr.line,
              expr.column
            );
          } else {
            this.error(
              'PPR003',
              `Cross-realm access blocked: '${expr.name}' belongs to private realm '${scoped.ownerRealm}'.`,
              expr.line,
              expr.column
            );
          }
          return true;
        }
      }
      // Bare field reference inside current secret class method
      if (this.currentClass) {
        const cls = this.secretClasses.get(this.currentClass);
        if (cls && !sym && cls.secretFields.has(expr.name)) {
          if (isMutation) {
            this.error(
              'PPR001',
              `Immutable secret field '${this.currentClass}.${expr.name}' cannot be reassigned, mutated, or deleted.`,
              expr.line,
              expr.column
            );
          }
          return true;
        }
      }
    }

    if (expr.kind === 'MemberExpression') {
      const isSelf = expr.object.kind === 'SelfExpression';
      if (isSelf && this.currentClass) {
        const cls = this.secretClasses.get(this.currentClass);
        if (cls && cls.secretFields.has(expr.property)) {
          if (isMutation) {
            this.error(
              'PPR001',
              `Immutable secret field '${this.currentClass}.${expr.property}' cannot be reassigned, mutated, or deleted.`,
              expr.line,
              expr.column
            );
          }
          return true;
        }
      }
      // Check external field access on secret classes (`cfg.TOKEN` or `ClassName.TOKEN`)
      if (expr.object.kind === 'Identifier') {
        const objSym = this.lookupSymbol(expr.object.name);
        const clsName =
          objSym?.originClass ??
          (this.secretClasses.has(expr.object.name) ? expr.object.name : undefined);
        if (clsName) {
          const cls = this.secretClasses.get(clsName);
          if (cls && cls.secretFields.has(expr.property)) {
            this.error(
              'PPR002',
              `Direct access to secret field '${clsName}.${expr.property}' from outside its owning secret class is forbidden.`,
              expr.line,
              expr.column,
              'Use a public authorized method on the secret class instead.'
            );
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Returns true if `expr` directly evaluates to or represents a protected secret value
   * (authorized stdlib operations return sanitized non-secret outputs and therefore return false).
   */
  private isDirectSecretExpr(expr: ExpressionNode): boolean {
    if (expr.kind === 'Identifier') {
      const sym = this.lookupSymbol(expr.name);
      if (sym?.kind === 'secret') return true;
      if (this.currentClass && !sym) {
        const cls = this.secretClasses.get(this.currentClass);
        if (cls?.secretFields.has(expr.name)) return true;
      }
      return false;
    }
    if (expr.kind === 'MemberExpression') {
      if (expr.object.kind === 'SelfExpression' && this.currentClass) {
        const cls = this.secretClasses.get(this.currentClass);
        if (cls?.secretFields.has(expr.property)) return true;
      }
      if (expr.object.kind === 'Identifier') {
        const objSym = this.lookupSymbol(expr.object.name);
        const clsName =
          objSym?.originClass ??
          (this.secretClasses.has(expr.object.name) ? expr.object.name : undefined);
        if (clsName && this.secretClasses.get(clsName)?.secretFields.has(expr.property)) {
          return true;
        }
      }
    }
    return false;
  }

  private getSecretClassNameOfExpr(expr: ExpressionNode): string | null {
    if (expr.kind === 'NewExpression' && this.secretClasses.has(expr.className)) {
      return expr.className;
    }
    if (expr.kind === 'Identifier') {
      const sym = this.lookupSymbol(expr.name);
      if (sym?.originClass && this.secretClasses.has(sym.originClass)) {
        return sym.originClass;
      }
      if (this.secretClasses.has(expr.name)) return expr.name;
    }
    if (expr.kind === 'SelfExpression' && this.currentClass && this.secretClasses.has(this.currentClass)) {
      return this.currentClass;
    }
    return null;
  }

  private checkExpressionDisallowSecret(
    expr: ExpressionNode,
    contextReason: string,
    code: string = 'PPR004'
  ): void {
    if (this.isDirectSecretExpr(expr)) {
      if (expr.kind === 'Identifier') {
        const sym = this.lookupSymbol(expr.name);
        const realm = this.currentRealm();
        if (sym && sym.ownerRealm !== APP_REALM_NAME && sym.ownerRealm !== realm.name) {
          this.error(
            'PPR003',
            `Cross-realm access blocked: '${expr.name}' belongs to private realm '${sym.ownerRealm}' and cannot be accessed from '${realm.name === APP_REALM_NAME ? 'global scope' : realm.name}'.`,
            expr.line,
            expr.column
          );
          return;
        }
      }
      this.error(
        code,
        `Secret exposure blocked: ${contextReason}.`,
        expr.line,
        expr.column,
        'Secrets are protected and can only be passed to authorized capability operations.'
      );
      return;
    }
    this.visitExpression(expr, false);
  }

  private containsDirectSecretArg(expr: ExpressionNode): boolean {
    if (this.isDirectSecretExpr(expr)) return true;
    if (expr.kind === 'MapLiteral') {
      return expr.entries.some((e) => this.isDirectSecretExpr(e.key) || this.isDirectSecretExpr(e.value));
    }
    if (expr.kind === 'ArrayLiteral') {
      return expr.elements.some((el) => this.isDirectSecretExpr(el));
    }
    return false;
  }

  private isTrustedMemberCall(call: CallExpressionNode): { apiKey: string; rule: AuthorizedCallRule } | null {
    if (call.callee.kind !== 'MemberExpression') return null;
    if (call.callee.object.kind !== 'Identifier') return null;
    const ns = call.callee.object.name;
    // Block shadowing! User-defined local/function cannot pretend to be `server`, `crypto`, or `auth`
    if (this.lookupSymbol(ns)) return null;
    const apiKey = `${ns}.${call.callee.property}`;
    const rule = TRUSTED_MEMBER_APIS[apiKey];
    return rule ? { apiKey, rule } : null;
  }

  private visitStatement(stmt: StatementNode): void {
    if (!this.analysisComplete) return;
    this.depth++;
    this.nodeCount++;
    if (this.depth > MAX_PPR_DEPTH || this.nodeCount > MAX_PPR_NODES) {
      this.analysisComplete = false;
      this.error(
        'PPR000',
        'AST complexity limit exceeded during Private Realms security check.',
        stmt.line,
        stmt.column
      );
      this.depth--;
      return;
    }

    try {
      switch (stmt.kind) {
        case 'PrivateRealmDeclaration':
          this.visitPrivateRealm(stmt);
          break;

        case 'VarDeclaration':
          this.visitVarDeclaration(stmt);
          break;

        case 'MultiVarDeclaration':
          for (const d of stmt.declarations) {
            this.visitVarDeclaration(d);
          }
          break;

        case 'ClassDeclaration':
          this.visitClassDeclaration(stmt);
          break;

        case 'FunctionDeclaration': {
          const realm = this.currentRealm();
          this.declareSymbol(stmt.name, { kind: 'ordinary', ownerRealm: realm.name });
          this.pushScope();
          for (const p of stmt.params) {
            if (p.defaultValue) {
              this.checkExpressionDisallowSecret(
                p.defaultValue,
                `secret cannot be used as default value for parameter '${p.name}'`
              );
            }
            this.declareSymbol(p.name, { kind: 'ordinary', ownerRealm: realm.name });
          }
          this.visitBlock(stmt.body, false);
          this.popScope();
          break;
        }

        case 'StructDeclaration':
          for (const f of stmt.fields) {
            if (f.defaultValue) {
              this.checkExpressionDisallowSecret(
                f.defaultValue,
                `secret cannot be used as default value for struct field '${stmt.name}.${f.name}'`
              );
            }
          }
          for (const m of stmt.methods) {
            this.pushScope();
            for (const p of m.params) {
              if (p.defaultValue) {
                this.checkExpressionDisallowSecret(
                  p.defaultValue,
                  `secret cannot be used as default parameter value`
                );
              }
              this.declareSymbol(p.name, {
                kind: 'ordinary',
                ownerRealm: this.currentRealm().name,
              });
            }
            this.visitBlock(m.body, false);
            this.popScope();
          }
          break;

        case 'BlockStatement':
          this.visitBlock(stmt, true);
          break;

        case 'ScopeStatement':
          this.visitBlock(stmt.body, true);
          break;

        case 'IfStatement':
          this.checkExpressionDisallowSecret(
            stmt.condition,
            'secrets cannot be used in conditional checks or existence tests'
          );
          this.visitBlock(stmt.consequent, true);
          for (const elif of stmt.elifBranches) {
            this.checkExpressionDisallowSecret(
              elif.condition,
              'secrets cannot be used in conditional checks or existence tests'
            );
            this.visitBlock(elif.consequent, true);
          }
          if (stmt.alternate) {
            this.visitBlock(stmt.alternate, true);
          }
          break;

        case 'WhileStatement':
          this.checkExpressionDisallowSecret(
            stmt.condition,
            'secrets cannot be used in loop conditions'
          );
          this.visitBlock(stmt.body, true);
          break;

        case 'DoWhileStatement':
          this.visitBlock(stmt.body, true);
          this.checkExpressionDisallowSecret(
            stmt.condition,
            'secrets cannot be used in loop conditions'
          );
          break;

        case 'ForInStatement':
          this.checkExpressionDisallowSecret(
            stmt.iterable,
            'secrets cannot be iterated over'
          );
          this.pushScope();
          this.declareSymbol(stmt.variable, {
            kind: 'ordinary',
            ownerRealm: this.currentRealm().name,
          });
          this.visitBlock(stmt.body, false);
          this.popScope();
          break;

        case 'CForStatement':
          this.pushScope();
          if (stmt.init) this.visitStatement(stmt.init);
          if (stmt.condition) {
            this.checkExpressionDisallowSecret(
              stmt.condition,
              'secrets cannot be used in loop conditions'
            );
          }
          if (stmt.update) this.visitExpression(stmt.update, false);
          this.visitBlock(stmt.body, false);
          this.popScope();
          break;

        case 'LoopStatement':
          this.visitBlock(stmt.body, true);
          break;

        case 'RepeatStatement':
          this.checkExpressionDisallowSecret(
            stmt.count,
            'secrets cannot control repeat counts'
          );
          this.visitBlock(stmt.body, true);
          break;

        case 'ReturnStatement':
          if (stmt.value) {
            this.checkExpressionDisallowSecret(
              stmt.value,
              'raw secrets cannot be returned from functions or methods'
            );
          }
          break;

        case 'ThrowStatement':
          this.checkExpressionDisallowSecret(
            stmt.value,
            'secrets cannot be thrown in exceptions'
          );
          break;

        case 'TryCatchStatement':
          this.visitBlock(stmt.tryBlock, true);
          this.pushScope();
          if (stmt.catchVar) {
            this.declareSymbol(stmt.catchVar, {
              kind: 'ordinary',
              ownerRealm: this.currentRealm().name,
            });
          }
          this.visitBlock(stmt.catchBlock, false);
          this.popScope();
          break;

        case 'DeferStatement':
          this.visitStatement(stmt.statement);
          break;

        case 'DropStatement':
          if (this.checkSecretFieldMutationOrRead(stmt.target, true)) {
            break;
          }
          this.checkExpressionDisallowSecret(
            stmt.target,
            'secrets cannot be dropped or deleted'
          );
          break;

        case 'ExpressionStatement':
          this.visitExpression(stmt.expression, false);
          break;

        case 'ExportDeclaration':
          if (stmt.declaration) {
            if (stmt.declaration.kind === 'VarDeclaration' && stmt.declaration.isSecret) {
              this.error(
                'PPR003',
                `Secret '${stmt.declaration.name}' cannot be exported outside its private realm boundary.`,
                stmt.line,
                stmt.column
              );
            }
            this.visitStatement(stmt.declaration);
          }
          if (stmt.defaultExpression) {
            this.checkExpressionDisallowSecret(
              stmt.defaultExpression,
              'secrets cannot be exported'
            );
          }
          if (stmt.specifiers) {
            for (const spec of stmt.specifiers) {
              const sym = this.lookupSymbol(spec.local);
              if (sym?.kind === 'secret') {
                this.error(
                  'PPR003',
                  `Secret '${spec.local}' cannot be exported.`,
                  stmt.line,
                  stmt.column
                );
              }
            }
          }
          break;

        case 'ImportStatement': {
          const realmName = this.currentRealm().name;
          if (stmt.defaultImport) {
            this.declareSymbol(stmt.defaultImport, { kind: 'module', ownerRealm: realmName });
          }
          if (stmt.namespaceImport) {
            this.declareSymbol(stmt.namespaceImport, { kind: 'module', ownerRealm: realmName });
          }
          if (stmt.alias) {
            this.declareSymbol(stmt.alias, { kind: 'module', ownerRealm: realmName });
          }
          for (const n of stmt.namedImports) {
            this.declareSymbol(n, { kind: 'module', ownerRealm: realmName });
          }
          if (stmt.namedSpecifiers) {
            for (const s of stmt.namedSpecifiers) {
              this.declareSymbol(s.local, { kind: 'module', ownerRealm: realmName });
            }
          }
          break;
        }

        case 'EnumDeclaration':
        case 'TraitDeclaration':
        case 'StyleStatement':
        case 'BreakStatement':
        case 'ContinueStatement':
          break;
      }
    } finally {
      this.depth--;
    }
  }

  private visitPrivateRealm(stmt: PrivateRealmDeclarationNode): void {
    if (this.declaredRealms.has(stmt.name)) {
      this.error(
        'PPR003',
        `Duplicate private realm '${stmt.name}'. Each private realm must have a unique name.`,
        stmt.line,
        stmt.column
      );
    }
    this.declaredRealms.add(stmt.name);

    const capSet = new Set<PprCapability>();
    if (stmt.capabilities && stmt.capabilities.length > 0) {
      for (const cap of stmt.capabilities) {
        if (!PPR_CAPABILITY_SET.has(cap)) {
          this.error(
            'PPR010',
            `Unknown capability '${cap}' on private realm '${stmt.name}'.`,
            stmt.line,
            stmt.column,
            'Valid capabilities are: auth, encrypt, sign, network.'
          );
        } else {
          capSet.add(cap as PprCapability);
        }
      }
    } else {
      for (const c of ALL_PPR_CAPABILITIES) capSet.add(c);
    }

    this.realmStack.push({
      name: stmt.name,
      capabilities: capSet,
      allowedOrigins: stmt.allowedOrigins ?? null,
      line: stmt.line,
      column: stmt.column,
    });
    this.visitBlock(stmt.body, true);
    this.realmStack.pop();
  }

  private visitVarDeclaration(stmt: VarDeclarationNode): void {
    const realm = this.currentRealm();
    if (stmt.isSecret) {
      if (!stmt.initializer) {
        this.error(
          'PPR001',
          `Secret '${stmt.name}' must be initialized upon declaration.`,
          stmt.line,
          stmt.column
        );
      } else {
        this.checkExpressionDisallowSecret(
          stmt.initializer,
          `secret '${stmt.name}' cannot alias, copy, or derive from another secret`,
          'PPR002'
        );
      }
      this.declareSymbol(stmt.name, {
        kind: 'secret',
        ownerRealm: realm.name,
      });
      if (realm.name !== APP_REALM_NAME) {
        this.realmScopedSecrets.set(stmt.name, { kind: 'secret', ownerRealm: realm.name });
      }
      return;
    }

    if (stmt.initializer) {
      this.checkExpressionDisallowSecret(
        stmt.initializer,
        `secret values cannot be copied into ordinary variable '${stmt.name}'`,
        'PPR002'
      );
    }

    const originClass = stmt.initializer
      ? this.getSecretClassNameOfExpr(stmt.initializer) ?? undefined
      : undefined;

    this.declareSymbol(stmt.name, {
      kind: originClass ? 'secretClassInstance' : 'ordinary',
      ownerRealm: realm.name,
      originClass,
    });
  }

  private visitClassDeclaration(stmt: ClassDeclarationNode): void {
    const realm = this.currentRealm();

    if (stmt.superClass) {
      if (this.secretClasses.has(stmt.superClass)) {
        this.error(
          'PPR002',
          `Class '${stmt.name}' cannot extend secret class '${stmt.superClass}'.`,
          stmt.line,
          stmt.column,
          'Secret classes are sealed against inheritance to prevent secret bypasses.'
        );
      }
    }

    if (stmt.isSecretClass && stmt.genericParams && stmt.genericParams.length > 0) {
      this.error(
        'PPR002',
        `Secret class '${stmt.name}' cannot declare generic type parameters.`,
        stmt.line,
        stmt.column
      );
    }

    if (!stmt.isSecretClass) {
      for (const f of stmt.fields) {
        if (f.isSecret) {
          this.error(
            'PPR001',
            `Secret field '${f.name}' can only be declared inside a 'secret class'.`,
            f.line,
            f.column,
            `Change 'class ${stmt.name}' to 'secret class ${stmt.name}'.`
          );
        }
      }
    }

    if (stmt.isSecretClass && !this.secretClasses.has(stmt.name)) {
      const secretFields = new Set<string>();
      const allFields = new Set<string>();
      for (const f of stmt.fields) {
        allFields.add(f.name);
        if (f.isSecret) secretFields.add(f.name);
      }
      this.secretClasses.set(stmt.name, {
        name: stmt.name,
        ownerRealm: realm.name,
        secretFields,
        allFields,
      });
    }

    this.declareSymbol(stmt.name, {
      kind: stmt.isSecretClass ? 'secretClass' : 'ordinary',
      ownerRealm: realm.name,
      originClass: stmt.isSecretClass ? stmt.name : undefined,
    });
    if (stmt.isSecretClass && realm.name !== APP_REALM_NAME) {
      this.realmScopedSecrets.set(stmt.name, { kind: 'secretClass', ownerRealm: realm.name });
    }

    const prevClass = this.currentClass;
    this.currentClass = stmt.isSecretClass ? stmt.name : null;

    for (const f of stmt.fields) {
      if (f.isSecret) {
        if (!f.initializer) {
          this.error(
            'PPR001',
            `Secret field '${stmt.name}.${f.name}' must be initialized upon declaration.`,
            f.line,
            f.column
          );
        } else {
          this.checkExpressionDisallowSecret(
            f.initializer,
            `secret field '${stmt.name}.${f.name}' cannot copy or alias another secret`
          );
        }
      } else if (f.initializer) {
        this.checkExpressionDisallowSecret(
          f.initializer,
          `ordinary field '${stmt.name}.${f.name}' cannot hold a secret value`
        );
      }
    }

    for (const m of stmt.methods) {
      this.pushScope();
      for (const p of m.params) {
        if (p.defaultValue) {
          this.checkExpressionDisallowSecret(
            p.defaultValue,
            `secret cannot be used as default parameter value`
          );
        }
        this.declareSymbol(p.name, {
          kind: 'ordinary',
          ownerRealm: realm.name,
        });
      }
      this.visitBlock(m.body, false);
      this.popScope();
    }

    this.currentClass = prevClass;
  }

  private visitBlock(block: BlockStatementNode, createScope: boolean): void {
    const realm = this.currentRealm();
    if (createScope) this.pushScope();
    this.preRegisterBlock(block.statements, realm.name);
    for (const s of block.statements) {
      this.visitStatement(s);
    }
    if (createScope) this.popScope();
  }

  private visitExpression(expr: ExpressionNode, allowSecretOutput: boolean): void {
    if (!this.analysisComplete) return;
    this.depth++;
    this.nodeCount++;
    if (this.depth > MAX_PPR_DEPTH || this.nodeCount > MAX_PPR_NODES) {
      this.analysisComplete = false;
      this.error(
        'PPR000',
        'AST complexity limit exceeded during Private Realms expression check.',
        expr.line,
        expr.column
      );
      this.depth--;
      return;
    }

    try {
      switch (expr.kind) {
        case 'Identifier': {
          const sym = this.lookupSymbol(expr.name);
          const realm = this.currentRealm();
          if (sym && sym.ownerRealm !== APP_REALM_NAME && sym.ownerRealm !== realm.name) {
            if (sym.kind === 'secret' || sym.kind === 'secretClass' || sym.kind === 'secretClassInstance') {
              this.error(
                'PPR003',
                `Cross-realm access blocked: '${expr.name}' belongs to private realm '${sym.ownerRealm}' and cannot be accessed from '${realm.name === APP_REALM_NAME ? 'global scope' : realm.name}'.`,
                expr.line,
                expr.column
              );
            }
          } else if (!sym) {
            const scoped = this.realmScopedSecrets.get(expr.name);
            if (scoped && scoped.ownerRealm !== realm.name) {
              this.error(
                'PPR003',
                `Cross-realm access blocked: '${expr.name}' belongs to private realm '${scoped.ownerRealm}' and cannot be accessed from '${realm.name === APP_REALM_NAME ? 'global scope' : realm.name}'.`,
                expr.line,
                expr.column
              );
              break;
            }
          }
          if (!allowSecretOutput && this.isDirectSecretExpr(expr)) {
            this.error(
              'PPR004',
              `Direct use of secret '${expr.name}' outside an authorized operation is forbidden.`,
              expr.line,
              expr.column
            );
          }
          break;
        }

        case 'AssignmentExpression': {
          this.checkSecretFieldMutationOrRead(expr.target, true);
          this.checkExpressionDisallowSecret(
            expr.value,
            'secrets cannot be assigned, copied, or concatenated'
          );
          if (expr.target.kind === 'MemberExpression' || expr.target.kind === 'IndexExpression') {
            this.visitExpression(expr.target, false);
          }
          break;
        }

        case 'UpdateExpression':
          this.checkSecretFieldMutationOrRead(expr.argument, true);
          this.checkExpressionDisallowSecret(
            expr.argument,
            'secrets are immutable and cannot be incremented or decremented'
          );
          break;

        case 'PointerExpression':
          if (this.isDirectSecretExpr(expr.argument)) {
            this.error(
              'PPR002',
              `Pointer/borrow/move operation '${expr.op}' on a secret is forbidden.`,
              expr.line,
              expr.column,
              'Secrets cannot be referenced, borrowed, moved, or aliased via pointers.'
            );
          } else {
            this.checkExpressionDisallowSecret(
              expr.argument,
              `secrets cannot be used with pointer operation '${expr.op}'`
            );
          }
          break;

        case 'FString':
          for (const part of expr.parts) {
            if (part.kind === 'expr') {
              this.checkExpressionDisallowSecret(
                part.expression,
                'secrets cannot be interpolated into strings'
              );
            }
          }
          break;

        case 'BinaryExpression':
          this.checkExpressionDisallowSecret(
            expr.left,
            `secrets cannot be used in '${expr.operator}' operations or comparisons`
          );
          this.checkExpressionDisallowSecret(
            expr.right,
            `secrets cannot be used in '${expr.operator}' operations or comparisons`
          );
          break;

        case 'UnaryExpression':
          this.checkExpressionDisallowSecret(
            expr.operand,
            `secrets cannot be used with unary '${expr.operator}'`
          );
          break;

        case 'LogicalExpression':
          this.checkExpressionDisallowSecret(
            expr.left,
            `secrets cannot be used in logical/boolean '${expr.operator}' checks`
          );
          this.checkExpressionDisallowSecret(
            expr.right,
            `secrets cannot be used in logical/boolean '${expr.operator}' checks`
          );
          break;

        case 'ConditionalExpression':
          this.checkExpressionDisallowSecret(
            expr.condition,
            'secrets cannot be used as ternary conditions'
          );
          this.checkExpressionDisallowSecret(
            expr.consequent,
            'secrets cannot be returned from conditional expressions'
          );
          this.checkExpressionDisallowSecret(
            expr.alternate,
            'secrets cannot be returned from conditional expressions'
          );
          break;

        case 'PipeExpression':
          this.checkExpressionDisallowSecret(
            expr.left,
            'secrets cannot be forwarded through pipe expressions'
          );
          this.checkExpressionDisallowSecret(
            expr.right,
            'secrets cannot be used inside pipe expressions'
          );
          break;

        case 'ArrayLiteral':
          for (const el of expr.elements) {
            this.checkExpressionDisallowSecret(
              el,
              'secrets cannot be stored in arrays or collections',
              'PPR002'
            );
          }
          break;

        case 'MapLiteral':
          for (const entry of expr.entries) {
            this.checkExpressionDisallowSecret(
              entry.key,
              'secrets cannot be used as dictionary/object keys',
              'PPR002'
            );
            this.checkExpressionDisallowSecret(
              entry.value,
              'secrets cannot be stored in plain objects or dictionaries',
              'PPR002'
            );
          }
          break;

        case 'StructInitExpression':
          for (const f of expr.fields) {
            this.checkExpressionDisallowSecret(
              f.value,
              `secrets cannot be stored in struct field '${expr.structName}.${f.name}'`,
              'PPR002'
            );
          }
          break;

        case 'MemberExpression':
          this.checkSecretFieldMutationOrRead(expr, false);
          if (this.isDirectSecretExpr(expr.object)) {
            this.error(
              'PPR002',
              `Property inspection '.${expr.property}' on a secret value is forbidden.`,
              expr.line,
              expr.column
            );
          } else {
            this.visitExpression(expr.object, false);
          }
          break;

        case 'IndexExpression':
          if (this.isDirectSecretExpr(expr.object)) {
            this.error(
              'PPR002',
              'Indexing or slicing a secret value is forbidden.',
              expr.line,
              expr.column
            );
          } else {
            this.visitExpression(expr.object, false);
          }
          this.checkExpressionDisallowSecret(
            expr.index,
            'secrets cannot be used as index keys'
          );
          break;

        case 'NewExpression':
          if (this.secretClasses.has(expr.className)) {
            const clsMeta = this.secretClasses.get(expr.className)!;
            const realm = this.currentRealm();
            if (clsMeta.ownerRealm !== APP_REALM_NAME && clsMeta.ownerRealm !== realm.name) {
              this.error(
                'PPR003',
                `Cross-realm instantiation blocked: secret class '${expr.className}' belongs to private realm '${clsMeta.ownerRealm}'.`,
                expr.line,
                expr.column
              );
            }
          }
          for (const arg of expr.args) {
            this.checkExpressionDisallowSecret(
              arg,
              `secrets cannot be passed to constructor '${expr.className}'`
            );
          }
          if (expr.countExpr) {
            this.checkExpressionDisallowSecret(expr.countExpr, 'secrets cannot be array sizes');
          }
          break;

        case 'LambdaExpression':
          this.pushScope();
          for (const p of expr.params) {
            if (p.defaultValue) {
              this.checkExpressionDisallowSecret(
                p.defaultValue,
                'secrets cannot be lambda default parameter values'
              );
            }
            this.declareSymbol(p.name, {
              kind: 'ordinary',
              ownerRealm: this.currentRealm().name,
            });
          }
          if (expr.body.kind === 'BlockStatement') {
            this.visitBlock(expr.body, false);
          } else {
            this.checkExpressionDisallowSecret(
              expr.body,
              'secrets cannot be returned from lambdas'
            );
          }
          this.popScope();
          break;

        case 'RangeExpression':
          this.checkExpressionDisallowSecret(expr.start, 'secrets cannot define ranges');
          this.checkExpressionDisallowSecret(expr.end, 'secrets cannot define ranges');
          break;

        case 'MatchExpression':
          this.checkExpressionDisallowSecret(
            expr.subject,
            'secrets cannot be matched or inspected via match'
          );
          for (const arm of expr.arms) {
            if (arm.body.kind === 'BlockStatement') {
              this.visitBlock(arm.body, true);
            } else {
              this.checkExpressionDisallowSecret(
                arm.body,
                'secrets cannot be returned from match arms'
              );
            }
          }
          break;

        case 'CallExpression':
          this.visitCallExpression(expr);
          break;

        case 'Literal':
        case 'SelfExpression':
        case 'SuperExpression':
          break;
      }
    } finally {
      this.depth--;
    }
  }

  private visitCallExpression(call: CallExpressionNode): void {
    const trusted = this.isTrustedMemberCall(call);
    const realm = this.currentRealm();

    if (trusted) {
      const { apiKey, rule } = trusted;
      const hasCapability = rule.requiredCapabilities.some((cap) =>
        realm.capabilities.has(cap)
      );
      if (!hasCapability) {
        this.error(
          'PPR010',
          `SecurityError: Realm '${realm.name}' does not hold required capability [${rule.requiredCapabilities.join(' | ')}] for '${apiKey}'.`,
          call.line,
          call.column,
          `Grant one of [${rule.requiredCapabilities.join(', ')}] in the private realm declaration.`
        );
      }

      if (apiKey === 'server.request' && call.args.length === 1 && call.args[0].kind === 'MapLiteral') {
        this.visitAuthorizedRequestMap(call.args[0], realm);
        return;
      }

      for (let i = 0; i < call.args.length; i++) {
        const arg = call.args[i];
        const allowedSecretSlot = rule.secretArgIndices?.includes(i) ?? false;
        if (allowedSecretSlot) {
          if (this.isDirectSecretExpr(arg)) {
            this.visitExpression(arg, true);
          } else {
            this.visitExpression(arg, false);
          }
        } else {
          this.checkExpressionDisallowSecret(
            arg,
            `argument #${i + 1} of '${apiKey}' cannot accept a secret`
          );
        }
      }
      return;
    }

    // Any other call: check for trusted API spoofing first, then disallow passing secrets or secret class instances
    if (
      call.callee.kind === 'MemberExpression' &&
      call.callee.object.kind === 'Identifier'
    ) {
      const ns = call.callee.object.name;
      const apiKey = `${ns}.${call.callee.property}`;
      if (TRUSTED_MEMBER_APIS[apiKey] && this.lookupSymbol(ns)) {
        if (call.args.some((arg) => this.containsDirectSecretArg(arg))) {
          this.error(
            'PPR003',
            `Spoofing blocked: local declaration '${ns}' shadows trusted security API '${apiKey}' while passing a secret.`,
            call.line,
            call.column,
            `Rename '${ns}' so it does not impersonate '${apiKey}'.`
          );
          return;
        }
      }
    }

    this.visitExpression(call.callee, false);

    const calleeDesc =
      call.callee.kind === 'Identifier'
        ? call.callee.name
        : call.callee.kind === 'MemberExpression' && call.callee.object.kind === 'Identifier'
          ? `${call.callee.object.name}.${call.callee.property}`
          : 'function';

    const isReflectionOrSerialization =
      call.callee.kind === 'Identifier' &&
      ['print', 'println', 'write', 'alert', 'confirm', 'prompt', 'copy', 'speak', 'typeOf', 'typeof', 'keys', 'values', 'entries', 'len', 'length', 'str', 'toStr', 'toText', 'int', 'toInt', 'float', 'toFloat', 'bool', 'toBool', 'deepClone', 'writeFile', 'download', 'fetch'].includes(call.callee.name);

    const isMemberReflectionOrDb =
      call.callee.kind === 'MemberExpression' &&
      call.callee.object.kind === 'Identifier' &&
      ['Object', 'Reflect', 'json', 'db', 'console', 'http', 'ui', 'yourgui'].includes(call.callee.object.name);

    for (const arg of call.args) {
      if ((isReflectionOrSerialization || isMemberReflectionOrDb) && this.getSecretClassNameOfExpr(arg)) {
        this.error(
          'PPR009',
          `Secret class instances cannot be inspected, serialized, logged, or persisted via '${calleeDesc}()'.`,
          arg.line,
          arg.column
        );
      }
      this.checkExpressionDisallowSecret(
        arg,
        `secrets cannot be passed to '${calleeDesc}()'`
      );
    }
  }

  private visitAuthorizedRequestMap(map: MapLiteralNode, realm: RealmContext): void {
    let staticUrl: string | null = null;
    for (const entry of map.entries) {
      let keyName: string | null = null;
      if (entry.key.kind === 'Literal' && typeof entry.key.value === 'string') {
        keyName = entry.key.value;
      } else if (entry.key.kind === 'Identifier') {
        keyName = entry.key.name;
      }

      if (keyName === 'url') {
        if (entry.value.kind === 'Literal' && typeof entry.value.value === 'string') {
          staticUrl = entry.value.value;
        }
        this.checkExpressionDisallowSecret(
          entry.value,
          "secrets cannot be placed in request 'url'"
        );
      } else if (keyName === 'authorization') {
        if (this.isDirectSecretExpr(entry.value)) {
          this.visitExpression(entry.value, true);
        } else {
          this.visitExpression(entry.value, false);
        }
      } else {
        this.checkExpressionDisallowSecret(
          entry.value,
          `secrets cannot be placed in unapproved request field '${keyName ?? 'unknown'}'`
        );
      }
    }

    if (staticUrl !== null) {
      this.validateAllowedOrigin(staticUrl, realm, map.line, map.column);
    }
  }
}
