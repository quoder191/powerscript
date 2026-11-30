import type {
  ExportDeclarationNode,
  ImportStatementNode,
  ProgramNode,
  StatementNode,
} from './ast/nodes.ts';
import type { CompilerDiagnostic } from './errors/compilerErrors.ts';
import {
  generateWithSourceMap,
  type ResolvedImportInfo,
  type SourceMapping,
} from './generator/generator.ts';
import { runASTInterpreter, type InterpreterOptions } from './interpreter/interpreter.ts';
import { tokenize } from './lexer/lexer.ts';
import {
  basenameVirtual,
  dirnameVirtual,
  getFileExtension,
  joinVirtualPath,
  normalizeVirtualPath,
  resolveRelativeVirtualPath,
  SUPPORTED_SOURCE_EXTENSIONS,
  toJsOutputPath,
  toRelativeEsmSpecifier,
  validateVirtualPath,
} from './module-fs.ts';
import { optimizeAST, type OptimizeOptions } from './optimizer/optimizer.ts';
import { parse } from './parser/parser.ts';
import { CapabilitySecurityManager } from './capability-security.ts';
import { SecurityAnalyzer, type SecurityAnalyzerResult } from './security-analyzer.ts';
import { SecurityPolicyManager, type PartialCompilerSecurityPolicy } from './security-policy.ts';
import { buildRuntimePrelude } from './stdlib/index.ts';
import { resolveNativeStdlib } from './stdlib/native/index.ts';
import { transform } from './transformer/transformer.ts';
import { TypeChecker } from './type-checker.ts';
import { DiagnosticSeverity as SecurityDiagnosticSeverity } from './types.ts';
import {
  executeCompiledJS,
  executeCompiledJSAsync,
  type ExecuteAsyncOptions,
  type ExecuteSyncOptions,
  type ExecutionResult,
} from './utils/helpers.ts';

export interface ProjectCompileOptions {
  optimize?: OptimizeOptions | false;
  securityPolicy?: PartialCompilerSecurityPolicy;
  interactiveAsync?: boolean;
  minify?: boolean;
  externalLibraries?: string[];
  circularDependencyPolicy?: 'error' | 'warn';
  allowUnknownBareExternal?: boolean;
}

export interface ModuleExportsSummary {
  named: Set<string>;
  hasDefault: boolean;
  hasStarReExport: boolean;
}

export interface ModuleResolutionAttempt {
  kind: 'builtin' | 'local' | 'external' | 'missing';
  specifier: string;
  resolvedPath?: string;
  esmSpecifier?: string;
  builtinKey?: string;
  searchedCandidates?: string[];
  error?: string;
}

export interface ModuleNodeInfo {
  path: string;
  jsOutputPath: string;
  isJson: boolean;
  imports: Array<{
    specifier: string;
    line: number;
    column: number;
    resolution: ModuleResolutionAttempt;
    node: ImportStatementNode;
  }>;
  reExports: Array<{
    specifier: string;
    line: number;
    column: number;
    resolution: ModuleResolutionAttempt;
    node: ExportDeclarationNode;
  }>;
  exports: ModuleExportsSummary;
  dependencies: string[];
}

export interface FileCompileSummary {
  path: string;
  jsOutputPath: string;
  success: boolean;
  esmCode: string;
  factoryCode: string;
  sourceMap: SourceMapping[];
  diagnostics: CompilerDiagnostic[];
  asyncFunctions: string[];
  topLevelAsync: boolean;
}

export interface ProjectCompileResult {
  success: boolean;
  entryPath: string;
  compiledFiles: Record<string, string>;
  bundledCode: string;
  code: string;
  perFileResults: Record<string, FileCompileSummary>;
  moduleGraph: Record<string, string[]>;
  compileOrder: string[];
  circularDependencies: string[][];
  diagnostics: Array<CompilerDiagnostic & { file?: string }>;
  securityVerdict: {
    approved: boolean;
    analysisComplete: boolean;
    blockedCount: number;
    blockedReasons: string[];
  };
  timings: {
    totalMs: number;
  };
}

export interface ProjectRunResult extends ProjectCompileResult {
  execution?: ExecutionResult;
}

const BUILTIN_STDLIB_KEYS = new Set([
  'stdlib/math',
  'stdlib/json',
  'stdlib/regex',
  'stdlib/crypto',
  'stdlib/auth',
  'stdlib/datetime',
  'stdlib/db',
  'stdlib/server',
  'stdlib/ui',
  'stdlib/http',
  'stdlib/stack',
  'stdlib/yourgui',
  'yourgui',
  'validator',
  'csv',
  'colors',
]);

const KNOWN_EXTERNAL_PACKAGES = new Set([
  'react',
  'react-dom',
  'lodash',
  'lodash-es',
  'axios',
  'zod',
  'dayjs',
  'date-fns',
  'uuid',
  'chalk',
  'express',
  'three',
  'rxjs',
  'zustand',
  'lucide-react',
  'clsx',
  'ramda',
  'immer',
]);

function extractExternalPackagesFromFiles(files: Record<string, string>): Set<string> {
  const result = new Set<string>();
  const pkgRaw = files['package.json'] ?? files['/package.json'];
  if (!pkgRaw) return result;
  try {
    const parsed = JSON.parse(pkgRaw) as Record<string, unknown>;
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const group = parsed[section];
      if (group && typeof group === 'object' && !Array.isArray(group)) {
        for (const name of Object.keys(group as Record<string, unknown>)) {
          result.add(name);
        }
      }
    }
  } catch {
    // Ignore malformed package.json here; file validation handles JSON errors if imported
  }
  return result;
}

function getPackageRootName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  const slashIdx = specifier.indexOf('/');
  return slashIdx === -1 ? specifier : specifier.slice(0, slashIdx);
}

function findLocalCandidate(
  stem: string,
  normalizedFiles: Map<string, string>,
  searched: string[]
): string | null {
  if (!stem) return null;

  searched.push(stem);
  if (normalizedFiles.has(stem)) {
    return stem;
  }

  for (const ext of SUPPORTED_SOURCE_EXTENSIONS) {
    const withExt = `${stem}${ext}`;
    searched.push(withExt);
    if (normalizedFiles.has(withExt)) {
      return withExt;
    }
  }

  for (const ext of SUPPORTED_SOURCE_EXTENSIONS) {
    const indexCandidate = `${stem}/index${ext}`;
    searched.push(indexCandidate);
    if (normalizedFiles.has(indexCandidate)) {
      return indexCandidate;
    }
  }

  return null;
}

export function resolveModuleSpecifier(
  fromFile: string,
  rawSpecifier: string,
  normalizedFiles: Map<string, string>,
  externalPackages: Set<string>,
  options: { allowUnknownBareExternal?: boolean } = {}
): ModuleResolutionAttempt {
  const specifier = rawSpecifier.trim();
  if (!specifier || /[\x00-\x1f\x7f]/.test(specifier)) {
    return {
      kind: 'missing',
      specifier: rawSpecifier,
      error: `Invalid module specifier '${rawSpecifier}' in '${fromFile}'.`,
    };
  }

  // 1. Explicit stdlib/* built-in and native PowerScript modules
  if (specifier.startsWith('stdlib/')) {
    if (BUILTIN_STDLIB_KEYS.has(specifier)) {
      return {
        kind: 'builtin',
        specifier,
        builtinKey: specifier,
        esmSpecifier: specifier,
      };
    }
    const nativeSpec = resolveNativeStdlib(specifier);
    if (nativeSpec) {
      return {
        kind: 'local',
        specifier,
        resolvedPath: nativeSpec.virtualPath,
        esmSpecifier: toRelativeEsmSpecifier(
          toJsOutputPath(fromFile),
          toJsOutputPath(nativeSpec.virtualPath)
        ),
      };
    }
    return {
      kind: 'missing',
      specifier,
      error: `ModuleNotFoundError: Built-in standard library module '${specifier}' does not exist.`,
    };
  }

  // 2. Explicit relative path (./ or ../)
  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..') {
    const rel = resolveRelativeVirtualPath(fromFile, specifier);
    if (!rel.ok) {
      return {
        kind: 'missing',
        specifier,
        error: rel.error,
      };
    }
    const searched: string[] = [];
    const found = findLocalCandidate(rel.path, normalizedFiles, searched);
    if (found) {
      return {
        kind: 'local',
        specifier,
        resolvedPath: found,
        esmSpecifier: toRelativeEsmSpecifier(toJsOutputPath(fromFile), toJsOutputPath(found)),
      };
    }
    return {
      kind: 'missing',
      specifier,
      searchedCandidates: searched,
      error: `ModuleNotFoundError: Cannot find module '${specifier}' from '${fromFile}'. Tried: ${searched.slice(0, 6).join(', ')}`,
    };
  }

  const fromDir = dirnameVirtual(fromFile);
  const searched: string[] = [];

  // 3. Same-folder bare filename FIRST (never force full paths for siblings in the same folder!)
  if (!specifier.includes('/') && !specifier.startsWith('@')) {
    const sameDirStem = fromDir ? `${fromDir}/${specifier}` : specifier;
    const sameDirFound = findLocalCandidate(sameDirStem, normalizedFiles, searched);
    if (sameDirFound) {
      return {
        kind: 'local',
        specifier,
        resolvedPath: sameDirFound,
        esmSpecifier: toRelativeEsmSpecifier(toJsOutputPath(fromFile), toJsOutputPath(sameDirFound)),
      };
    }
  }

  // 4. Relative subdirectory path from current folder (e.g. "utils/math" from "src/app.ejs")
  if (fromDir && !specifier.startsWith('@') && !specifier.startsWith('/')) {
    const checkNested = validateVirtualPath(`${fromDir}/${specifier}`);
    if (checkNested.ok) {
      const nestedFound = findLocalCandidate(checkNested.path, normalizedFiles, searched);
      if (nestedFound) {
        return {
          kind: 'local',
          specifier,
          resolvedPath: nestedFound,
          esmSpecifier: toRelativeEsmSpecifier(toJsOutputPath(fromFile), toJsOutputPath(nestedFound)),
        };
      }
    }
  }

  // 5. Explicit project-root path (e.g. "src/components/nodes/main.js")
  const checkRoot = validateVirtualPath(specifier);
  if (checkRoot.ok) {
    const rootFound = findLocalCandidate(checkRoot.path, normalizedFiles, searched);
    if (rootFound) {
      return {
        kind: 'local',
        specifier,
        resolvedPath: rootFound,
        esmSpecifier: toRelativeEsmSpecifier(toJsOutputPath(fromFile), toJsOutputPath(rootFound)),
      };
    }
  }

  // 6. Built-in short aliases (yourgui, validator, csv, colors) and native PowerScript stdlib short aliases
  if (BUILTIN_STDLIB_KEYS.has(specifier) || BUILTIN_STDLIB_KEYS.has(`stdlib/${specifier}`)) {
    const builtinKey = BUILTIN_STDLIB_KEYS.has(specifier) ? specifier : `stdlib/${specifier}`;
    return {
      kind: 'builtin',
      specifier,
      builtinKey,
      esmSpecifier: specifier,
    };
  }
  const nativeAlias = resolveNativeStdlib(specifier);
  if (nativeAlias) {
    return {
      kind: 'local',
      specifier,
      resolvedPath: nativeAlias.virtualPath,
      esmSpecifier: toRelativeEsmSpecifier(
        toJsOutputPath(fromFile),
        toJsOutputPath(nativeAlias.virtualPath)
      ),
    };
  }

  // 7. External libraries (package.json deps, options.externalLibraries, @scope/pkg, or known npm libs)
  const pkgRoot = getPackageRootName(specifier);
  const isScopedPkg = /^@[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+/.test(specifier);
  if (
    externalPackages.has(specifier) ||
    externalPackages.has(pkgRoot) ||
    KNOWN_EXTERNAL_PACKAGES.has(pkgRoot) ||
    isScopedPkg ||
    options.allowUnknownBareExternal
  ) {
    return {
      kind: 'external',
      specifier,
      esmSpecifier: specifier,
    };
  }

  return {
    kind: 'missing',
    specifier,
    searchedCandidates: searched,
    error: `ModuleNotFoundError: Cannot find module '${specifier}' imported from '${fromFile}'. Checked local files (${searched.slice(0, 5).join(', ') || 'none'}) and configured dependencies.`,
  };
}

function collectProgramExports(program: ProgramNode): ModuleExportsSummary {
  const named = new Set<string>();
  let hasDefault = false;
  let hasStarReExport = false;

  for (const stmt of program.body) {
    if (
      (stmt.kind === 'FunctionDeclaration' ||
        stmt.kind === 'ClassDeclaration' ||
        stmt.kind === 'StructDeclaration' ||
        stmt.kind === 'EnumDeclaration' ||
        stmt.kind === 'VarDeclaration') &&
      stmt.isExported
    ) {
      named.add(stmt.name);
      continue;
    }
    if (stmt.kind === 'MultiVarDeclaration' && stmt.isExported) {
      for (const d of stmt.declarations) {
        named.add(d.name);
      }
      continue;
    }
    if (stmt.kind !== 'ExportDeclaration') continue;

    if (stmt.exportAll) {
      if (stmt.exportAllAlias) {
        named.add(stmt.exportAllAlias);
      } else {
        hasStarReExport = true;
      }
      continue;
    }

    if (stmt.specifiers && stmt.specifiers.length > 0) {
      for (const s of stmt.specifiers) {
        if (s.exported === 'default') hasDefault = true;
        else named.add(s.exported);
      }
      continue;
    }

    if (stmt.isDefault) {
      hasDefault = true;
      continue;
    }

    if (stmt.declaration) {
      switch (stmt.declaration.kind) {
        case 'FunctionDeclaration':
        case 'ClassDeclaration':
        case 'StructDeclaration':
        case 'EnumDeclaration':
        case 'VarDeclaration':
          named.add(stmt.declaration.name);
          break;
        case 'MultiVarDeclaration':
          for (const d of stmt.declaration.declarations) {
            named.add(d.name);
          }
          break;
      }
    }
  }

  return { named, hasDefault, hasStarReExport };
}

function convertSecDiags(result: SecurityAnalyzerResult): CompilerDiagnostic[] {
  return result.diagnostics.map((d) => ({
    phase: 'transformer',
    severity:
      d.severity === SecurityDiagnosticSeverity.ERROR
        ? 'error'
        : d.severity === SecurityDiagnosticSeverity.WARNING
          ? 'warning'
          : 'info',
    title: `Security ${d.code}`,
    message: d.message,
    line: d.location?.line ?? 1,
    column: d.location?.column ?? 1,
    hint: d.suggestion,
  }));
}

export function compileProject(
  rawFiles: Record<string, string>,
  rawEntryPath: string,
  options: ProjectCompileOptions = {}
): ProjectCompileResult {
  const start = performance.now();
  const normalizedFiles = new Map<string, string>();
  const diagnostics: Array<CompilerDiagnostic & { file?: string }> = [];

  for (const [k, v] of Object.entries(rawFiles)) {
    const check = validateVirtualPath(k);
    if (!check.ok) {
      diagnostics.push({
        phase: 'parser',
        severity: 'error',
        title: 'Invalid File Path',
        message: check.error,
        line: 1,
        column: 1,
        file: k,
      });
      continue;
    }
    normalizedFiles.set(check.path, typeof v === 'string' ? v : String(v ?? ''));
  }

  const entryCheck = validateVirtualPath(rawEntryPath);
  if (!entryCheck.ok || !normalizedFiles.has(entryCheck.path)) {
    const msg = !entryCheck.ok
      ? entryCheck.error
      : `Entry file '${entryCheck.path}' not found in project.`;
    diagnostics.push({
      phase: 'parser',
      severity: 'error',
      title: 'Missing Entry File',
      message: msg,
      line: 1,
      column: 1,
      file: rawEntryPath,
    });
    return {
      success: false,
      entryPath: entryCheck.ok ? entryCheck.path : rawEntryPath,
      compiledFiles: {},
      bundledCode: '',
      code: '',
      perFileResults: {},
      moduleGraph: {},
      compileOrder: [],
      circularDependencies: [],
      diagnostics,
      securityVerdict: {
        approved: false,
        analysisComplete: false,
        blockedCount: diagnostics.length,
        blockedReasons: diagnostics.map((d) => d.message),
      },
      timings: { totalMs: Number((performance.now() - start).toFixed(2)) },
    };
  }

  const entryPath = entryCheck.path;
  const externalPackages = extractExternalPackagesFromFiles(rawFiles);
  for (const ext of options.externalLibraries ?? []) {
    externalPackages.add(ext);
  }

  const policyManager = new SecurityPolicyManager(options.securityPolicy);

  interface ParsedModuleRecord {
    path: string;
    isJson: boolean;
    jsonValue?: unknown;
    ast?: ProgramNode;
    transformedAst?: ProgramNode;
    asyncFunctions: string[];
    topLevelAsync: boolean;
    refFunctionParams: Record<string, boolean[]>;
    diagnostics: CompilerDiagnostic[];
    securityApproved: boolean;
    analysisComplete: boolean;
    nodeInfo: ModuleNodeInfo;
    resolvedImportsMap: Record<string, ResolvedImportInfo>;
  }

  const parsedCache = new Map<string, ParsedModuleRecord>();
  const moduleGraph: Record<string, string[]> = {};
  const circularDependencies: string[][] = [];
  const compileOrder: string[] = [];
  const visitState = new Map<string, 'visiting' | 'visited'>();
  const activeStack: string[] = [];

  const parseAndAnalyzeSingle = (filePath: string): ParsedModuleRecord => {
    const existing = parsedCache.get(filePath);
    if (existing) return existing;

    const source = normalizedFiles.get(filePath) ?? (resolveNativeStdlib(filePath)?.source ?? '');
    const ext = getFileExtension(filePath);
    const jsOutputPath = toJsOutputPath(filePath);

    if (ext === '.json') {
      let jsonValue: unknown = {};
      const fileDiags: CompilerDiagnostic[] = [];
      try {
        jsonValue = source.trim() ? JSON.parse(source) : {};
      } catch (err) {
        fileDiags.push({
          phase: 'parser',
          severity: 'error',
          title: 'JSON Syntax Error',
          message: err instanceof Error ? err.message : 'Invalid JSON file.',
          line: 1,
          column: 1,
        });
      }

      const exportsSummary: ModuleExportsSummary = {
        named: new Set(
          jsonValue && typeof jsonValue === 'object' && !Array.isArray(jsonValue)
            ? Object.keys(jsonValue as Record<string, unknown>)
            : []
        ),
        hasDefault: true,
        hasStarReExport: false,
      };

      const rec: ParsedModuleRecord = {
        path: filePath,
        isJson: true,
        jsonValue,
        asyncFunctions: [],
        topLevelAsync: false,
        refFunctionParams: {},
        diagnostics: fileDiags,
        securityApproved: fileDiags.length === 0,
        analysisComplete: true,
        resolvedImportsMap: {},
        nodeInfo: {
          path: filePath,
          jsOutputPath,
          isJson: true,
          imports: [],
          reExports: [],
          exports: exportsSummary,
          dependencies: [],
        },
      };
      parsedCache.set(filePath, rec);
      return rec;
    }

    const lexRes = tokenize(source);
    const parseRes = parse(lexRes.tokens);
    const transformRes = transform(parseRes.ast);
    const fileDiags: CompilerDiagnostic[] = [
      ...lexRes.diagnostics,
      ...parseRes.diagnostics,
      ...transformRes.diagnostics,
    ];

    const hasLexOrParseErrors =
      lexRes.diagnostics.some((d) => d.severity === 'error') ||
      parseRes.diagnostics.some((d) => d.severity === 'error');

    if (!hasLexOrParseErrors) {
      const tc = new TypeChecker(policyManager.policy.typeSafety);
      const tcRes = tc.check(transformRes.ast);
      for (const td of tcRes.diagnostics) {
        if (!fileDiags.some((e) => e.line === td.line && e.message === td.message)) {
          fileDiags.push(td);
        }
      }
    }

    let analysisComplete = false;
    let securitySuccess = false;
    if (!hasLexOrParseErrors) {
      const sec = new SecurityAnalyzer({
        stopOnFirstError: false,
        policy: policyManager.policy.ownership,
      }).analyze(transformRes.ast);
      const cap = new CapabilitySecurityManager(options.securityPolicy, filePath).analyze(transformRes.ast);
      analysisComplete = sec.analysisComplete && cap.analysisComplete;
      securitySuccess = sec.success && cap.success && analysisComplete;

      const secCombined: SecurityAnalyzerResult = {
        success: securitySuccess,
        diagnostics: [...sec.diagnostics, ...cap.diagnostics],
        errorCount: sec.errorCount + cap.errorCount,
        warningCount: sec.warningCount + cap.warningCount,
        analysisComplete,
        incompleteReasons: [...sec.incompleteReasons],
      };
      fileDiags.push(...convertSecDiags(secCombined));
      if (!analysisComplete && !fileDiags.some((d) => d.title === 'Security SEC000')) {
        fileDiags.push({
          phase: 'transformer',
          severity: 'error',
          title: 'Security SEC000',
          message: 'Incomplete Security Analysis: module verification failed closed.',
          line: 1,
          column: 1,
        });
      }
    }

    const imports: ModuleNodeInfo['imports'] = [];
    const reExports: ModuleNodeInfo['reExports'] = [];
    const deps: string[] = [];
    const resolvedImportsMap: Record<string, ResolvedImportInfo> = {};

    const resolveSpec = (spec: string): ModuleResolutionAttempt => {
      const attempt = resolveModuleSpecifier(filePath, spec, normalizedFiles, externalPackages, {
        allowUnknownBareExternal: options.allowUnknownBareExternal,
      });
      resolvedImportsMap[spec] = {
        specifier: spec,
        kind: attempt.kind,
        resolvedPath: attempt.resolvedPath,
        esmSpecifier: attempt.esmSpecifier,
        builtinKey: attempt.builtinKey,
      };
      if (attempt.kind === 'local' && attempt.resolvedPath && !deps.includes(attempt.resolvedPath)) {
        deps.push(attempt.resolvedPath);
      }
      return attempt;
    };

    for (const stmt of transformRes.ast.body) {
      if (stmt.kind === 'ImportStatement') {
        const res = resolveSpec(stmt.modulePath);
        imports.push({
          specifier: stmt.modulePath,
          line: stmt.line,
          column: stmt.column,
          resolution: res,
          node: stmt,
        });
        if (res.kind === 'missing') {
          fileDiags.push({
            phase: 'parser',
            severity: 'error',
            title: 'Missing Module',
            message: res.error ?? `Cannot resolve module '${stmt.modulePath}'.`,
            line: stmt.line,
            column: stmt.column,
            hint: `Check relative paths, filename spelling, or ensure '${basenameVirtual(stmt.modulePath)}' exists.`,
          });
        }
      } else if (stmt.kind === 'ExportDeclaration' && stmt.source) {
        const res = resolveSpec(stmt.source);
        reExports.push({
          specifier: stmt.source,
          line: stmt.line,
          column: stmt.column,
          resolution: res,
          node: stmt,
        });
        if (res.kind === 'missing') {
          fileDiags.push({
            phase: 'parser',
            severity: 'error',
            title: 'Missing Re-Export Module',
            message: res.error ?? `Cannot resolve re-exported module '${stmt.source}'.`,
            line: stmt.line,
            column: stmt.column,
          });
        }
      }
    }

    const hasFileErrors = fileDiags.some((d) => d.severity === 'error');
    const securityApproved = !hasFileErrors && analysisComplete && securitySuccess;

    const rec: ParsedModuleRecord = {
      path: filePath,
      isJson: false,
      ast: parseRes.ast,
      transformedAst: transformRes.ast,
      asyncFunctions: transformRes.asyncFunctions,
      topLevelAsync: transformRes.topLevelAsync,
      refFunctionParams: transformRes.refFunctionParams,
      diagnostics: fileDiags,
      securityApproved,
      analysisComplete,
      resolvedImportsMap,
      nodeInfo: {
        path: filePath,
        jsOutputPath,
        isJson: false,
        imports,
        reExports,
        exports: collectProgramExports(transformRes.ast),
        dependencies: deps,
      },
    };
    parsedCache.set(filePath, rec);
    return rec;
  };

  const dfs = (filePath: string): void => {
    const state = visitState.get(filePath);
    if (state === 'visited') return;

    visitState.set(filePath, 'visiting');
    activeStack.push(filePath);

    const rec = parseAndAnalyzeSingle(filePath);
    moduleGraph[filePath] = [...rec.nodeInfo.dependencies];

    for (const depPath of rec.nodeInfo.dependencies) {
      const depState = visitState.get(depPath);
      if (depState === 'visiting') {
        const cycleStart = activeStack.indexOf(depPath);
        const cycle = [...activeStack.slice(cycleStart), depPath];
        circularDependencies.push(cycle);
        const severity = options.circularDependencyPolicy === 'warn' ? 'warning' : 'error';
        diagnostics.push({
          phase: 'parser',
          severity,
          title: 'Circular Dependency',
          message: `CircularDependencyError: Circular dependency detected: ${cycle.join(' -> ')}`,
          line: 1,
          column: 1,
          file: filePath,
          hint: 'Break the import cycle by extracting shared symbols into a separate module.',
        });
      } else if (!depState) {
        dfs(depPath);
      }
    }

    activeStack.pop();
    visitState.set(filePath, 'visited');
    compileOrder.push(filePath);
  };

  dfs(entryPath);

  // Also check exported symbol existence on local imports now that all local modules are parsed
  const hasExportedSymbol = (
    targetPath: string,
    symbolName: string,
    seen = new Set<string>()
  ): boolean => {
    if (seen.has(targetPath)) return false;
    seen.add(targetPath);
    const targetRec = parsedCache.get(targetPath);
    if (!targetRec) return true;
    const summary = targetRec.nodeInfo.exports;
    if (symbolName === 'default') return summary.hasDefault;
    if (summary.named.has(symbolName)) return true;
    if (summary.hasStarReExport) {
      for (const re of targetRec.nodeInfo.reExports) {
        if (re.node.exportAll && !re.node.exportAllAlias && re.resolution.resolvedPath) {
          if (hasExportedSymbol(re.resolution.resolvedPath, symbolName, seen)) {
            return true;
          }
        }
      }
    }
    return false;
  };

  for (const modPath of compileOrder) {
    const rec = parsedCache.get(modPath);
    if (!rec) continue;
    for (const imp of rec.nodeInfo.imports) {
      if (imp.resolution.kind !== 'local' || !imp.resolution.resolvedPath) continue;
      const targetRec = parsedCache.get(imp.resolution.resolvedPath);
      if (!targetRec) continue;

      if (imp.node.defaultImport && !hasExportedSymbol(targetRec.path, 'default')) {
        rec.diagnostics.push({
          phase: 'transformer',
          severity: 'error',
          title: 'Missing Default Export',
          message: `ImportError: Module '${targetRec.path}' does not have a default export requested by '${modPath}'.`,
          line: imp.line,
          column: imp.column,
          hint: `Use 'export default ...' in '${targetRec.path}' or use named import '{ ... }'.`,
        });
      }

      const namedSpecs =
        imp.node.namedSpecifiers && imp.node.namedSpecifiers.length > 0
          ? imp.node.namedSpecifiers
          : imp.node.namedImports.map((n) => ({ imported: n, local: n }));

      for (const s of namedSpecs) {
        if (!hasExportedSymbol(targetRec.path, s.imported)) {
          const available = Array.from(targetRec.nodeInfo.exports.named);
          rec.diagnostics.push({
            phase: 'transformer',
            severity: 'error',
            title: 'Missing Named Export',
            message: `ImportError: Module '${targetRec.path}' does not export '${s.imported}'.${
              available.length > 0 ? ` Available exports: ${available.join(', ')}.` : ''
            }`,
            line: imp.line,
            column: imp.column,
          });
        }
      }
    }
  }

  for (const modPath of compileOrder) {
    const rec = parsedCache.get(modPath);
    if (!rec) continue;
    for (const d of rec.diagnostics) {
      diagnostics.push({ ...d, file: modPath });
    }
  }

  const anyAsync =
    options.interactiveAsync ??
    compileOrder.some((p) => {
      const r = parsedCache.get(p);
      return Boolean(r && (r.topLevelAsync || r.asyncFunctions.length > 0));
    });

  const errorDiags = diagnostics.filter((d) => d.severity === 'error');
  const allSecurityApproved = compileOrder.every((p) => {
    const r = parsedCache.get(p);
    return r ? r.analysisComplete && !r.diagnostics.some((d) => d.severity === 'error') : false;
  });
  const success = errorDiags.length === 0 && allSecurityApproved;

  const compiledFiles: Record<string, string> = {};
  const perFileResults: Record<string, FileCompileSummary> = {};
  const factoryEntries: string[] = [];
  const bundleImportMap: Record<string, Record<string, string>> = {};

  if (success) {
    for (const modPath of compileOrder) {
      const rec = parsedCache.get(modPath)!;
      const fileImportMap: Record<string, string> = {};
      for (const imp of rec.nodeInfo.imports) {
        if (imp.resolution.kind === 'local' && imp.resolution.resolvedPath) {
          fileImportMap[imp.specifier] = imp.resolution.resolvedPath;
        }
      }
      for (const re of rec.nodeInfo.reExports) {
        if (re.resolution.kind === 'local' && re.resolution.resolvedPath) {
          fileImportMap[re.specifier] = re.resolution.resolvedPath;
        }
      }
      bundleImportMap[modPath] = fileImportMap;

      if (rec.isJson) {
        const rawJson = normalizedFiles.get(modPath) ?? '{}';
        compiledFiles[rec.nodeInfo.jsOutputPath] = rawJson;
        const jsonFactory = `(__ejs_require, __ejs_exports) => {\n  const __data = ${JSON.stringify(
          rec.jsonValue ?? {}
        )};\n  if (__data && typeof __data === "object" && !Array.isArray(__data)) Object.assign(__ejs_exports, __data);\n  __ejs_exports.default = __data;\n}`;
        perFileResults[modPath] = {
          path: modPath,
          jsOutputPath: rec.nodeInfo.jsOutputPath,
          success: true,
          esmCode: rawJson,
          factoryCode: jsonFactory,
          sourceMap: [],
          diagnostics: rec.diagnostics,
          asyncFunctions: [],
          topLevelAsync: false,
        };
        factoryEntries.push(`${JSON.stringify(modPath)}: ${jsonFactory}`);
        continue;
      }

      const astToCompile =
        options.optimize === false || !rec.transformedAst
          ? rec.transformedAst!
          : optimizeAST(rec.transformedAst, options.optimize).ast;

      const esmOut = generateWithSourceMap(astToCompile, {
        includeRuntime: false,
        moduleSyntax: 'esm',
        resolvedImports: rec.resolvedImportsMap,
        asyncFunctions: rec.asyncFunctions,
        refFunctionParams: rec.refFunctionParams,
        interactiveAsync: anyAsync,
        minify: options.minify,
      });

      const factoryOut = generateWithSourceMap(astToCompile, {
        includeRuntime: false,
        moduleSyntax: 'module-factory',
        resolvedImports: rec.resolvedImportsMap,
        asyncFunctions: rec.asyncFunctions,
        refFunctionParams: rec.refFunctionParams,
        interactiveAsync: anyAsync,
        minify: false,
      });

      compiledFiles[rec.nodeInfo.jsOutputPath] = esmOut.code;

      const fnPrefix = anyAsync ? 'async ' : '';
      const wrappedFactory = `${fnPrefix}(__ejs_require, __ejs_exports, __ejs_module_id) => {\n${factoryOut.code
        .split('\n')
        .map((l) => `  ${l}`)
        .join('\n')}\n}`;

      perFileResults[modPath] = {
        path: modPath,
        jsOutputPath: rec.nodeInfo.jsOutputPath,
        success: true,
        esmCode: esmOut.code,
        factoryCode: wrappedFactory,
        sourceMap: esmOut.sourceMap,
        diagnostics: rec.diagnostics,
        asyncFunctions: rec.asyncFunctions,
        topLevelAsync: rec.topLevelAsync,
      };
      factoryEntries.push(`${JSON.stringify(modPath)}: ${wrappedFactory}`);
    }
  }

  let bundledCode = '';
  if (success) {
    const prelude = buildRuntimePrelude().trimEnd();
    const runner = anyAsync
      ? `await __ejs_require(${JSON.stringify(entryPath)}, null);`
      : `__ejs_require(${JSON.stringify(entryPath)}, null);`;

    bundledCode = [
      prelude,
      `{`,
      `  const __ejs_import_map = ${JSON.stringify(bundleImportMap)};`,
      `  const __ejs_module_cache = new Map();`,
      `  const __ejs_factories = {\n    ${factoryEntries.join(',\n    ')}\n  };`,
      `  const __ejs_require = ${anyAsync ? 'async ' : ''}(specifier, fromFile) => {`,
      `    const direct = (!fromFile && Object.prototype.hasOwnProperty.call(__ejs_factories, specifier)) ? specifier : null;`,
      `    const mapped = direct || (fromFile && __ejs_import_map[fromFile] ? __ejs_import_map[fromFile][specifier] : null);`,
      `    if (mapped && Object.prototype.hasOwnProperty.call(__ejs_factories, mapped)) {`,
      `      if (__ejs_module_cache.has(mapped)) return __ejs_module_cache.get(mapped);`,
      `      const exportsObj = {};`,
      `      Object.defineProperty(exportsObj, "__esModule", { value: true, enumerable: false });`,
      `      __ejs_module_cache.set(mapped, exportsObj);`,
      `      ${anyAsync ? 'await ' : ''}__ejs_factories[mapped](__ejs_require, exportsObj, mapped);`,
      `      return exportsObj;`,
      `    }`,
      `    return __ejs.loadModule(specifier);`,
      `  };`,
      `  ${runner}`,
      `}`,
      '',
    ].join('\n');
  }

  return {
    success,
    entryPath,
    compiledFiles,
    bundledCode,
    code: compiledFiles[toJsOutputPath(entryPath)] ?? bundledCode,
    perFileResults,
    moduleGraph,
    compileOrder,
    circularDependencies,
    diagnostics,
    securityVerdict: {
      approved: success,
      analysisComplete: allSecurityApproved || compileOrder.length > 0,
      blockedCount: errorDiags.length,
      blockedReasons: errorDiags.map((d) => `${d.file ? `[${d.file}] ` : ''}${d.title}: ${d.message}`),
    },
    timings: {
      totalMs: Number((performance.now() - start).toFixed(2)),
    },
  };
}

export function runProject(
  files: Record<string, string>,
  entryPath: string,
  options: ExecuteSyncOptions & ProjectCompileOptions = {}
): ProjectRunResult {
  const compiled = compileProject(files, entryPath, {
    ...options,
    interactiveAsync: false,
  });
  if (!compiled.success) return compiled;
  const execution = executeCompiledJS(compiled.bundledCode, options);
  return { ...compiled, execution };
}

export async function runProjectAsync(
  files: Record<string, string>,
  entryPath: string,
  options: ExecuteAsyncOptions & ProjectCompileOptions = {}
): Promise<ProjectRunResult> {
  const compiled = compileProject(files, entryPath, {
    ...options,
    interactiveAsync: true,
  });
  if (!compiled.success) return compiled;
  const execution = await executeCompiledJSAsync(compiled.bundledCode, options);
  return { ...compiled, execution };
}

export async function runProjectInterpreted(
  files: Record<string, string>,
  entryPath: string,
  options: InterpreterOptions & ProjectCompileOptions = {}
): Promise<ProjectRunResult> {
  const compiled = compileProject(files, entryPath, {
    ...options,
    optimize: false,
  });
  if (!compiled.success) return compiled;

  const resolvedModules: Record<string, ProgramNode> = {};
  const jsonModules: Record<string, unknown> = {};
  const moduleImportMap: Record<string, Record<string, string>> = {};
  const externalPackages = extractExternalPackagesFromFiles(files);
  for (const ext of options.externalLibraries ?? []) externalPackages.add(ext);

  const normalizedFiles = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) {
    const check = validateVirtualPath(k);
    if (check.ok) normalizedFiles.set(check.path, v);
  }

  for (const modPath of compiled.compileOrder) {
    const src = normalizedFiles.get(modPath) ?? (resolveNativeStdlib(modPath)?.source ?? '');
    if (getFileExtension(modPath) === '.json') {
      try {
        jsonModules[modPath] = src.trim() ? JSON.parse(src) : {};
      } catch {
        jsonModules[modPath] = {};
      }
      continue;
    }
    const lexRes = tokenize(src);
    const parseRes = parse(lexRes.tokens);
    const transformRes = transform(parseRes.ast);
    resolvedModules[modPath] = transformRes.ast;

    const mapForMod: Record<string, string> = {};
    for (const s of transformRes.ast.body) {
      if (s.kind === 'ImportStatement') {
        const res = resolveModuleSpecifier(modPath, s.modulePath, normalizedFiles, externalPackages, {
          allowUnknownBareExternal: options.allowUnknownBareExternal,
        });
        if (res.kind === 'local' && res.resolvedPath) mapForMod[s.modulePath] = res.resolvedPath;
      } else if (s.kind === 'ExportDeclaration' && s.source) {
        const res = resolveModuleSpecifier(modPath, s.source, normalizedFiles, externalPackages, {
          allowUnknownBareExternal: options.allowUnknownBareExternal,
        });
        if (res.kind === 'local' && res.resolvedPath) mapForMod[s.source] = res.resolvedPath;
      }
    }
    moduleImportMap[modPath] = mapForMod;
  }

  const entryProgram = resolvedModules[compiled.entryPath];
  if (!entryProgram) return compiled;

  const execution = await runASTInterpreter(entryProgram, {
    ...options,
    entryFilePath: compiled.entryPath,
    resolvedModules,
    jsonModules,
    moduleImportMap,
  });
  return { ...compiled, execution };
}

export function getCompilerModuleGraphEntryHelper(filePath: string, files: Record<string, string>): string[] {
  const normalized = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) {
    const c = validateVirtualPath(k);
    if (c.ok) normalized.set(c.path, v);
  }
  const clean = normalizeVirtualPath(filePath);
  const res = compileProject(
    Object.fromEntries(normalized.entries()),
    clean,
    { optimize: false }
  );
  return res.compileOrder;
}

export function formatStatementListSummary(stmts: StatementNode[]): number {
  return stmts.length;
}
