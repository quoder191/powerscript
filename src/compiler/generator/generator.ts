import {
  BlockStatementNode,
  ClassDeclarationNode,
  DeferStatementNode,
  EnumDeclarationNode,
  ExportDeclarationNode,
  ExpressionNode,
  FunctionDeclarationNode,
  ImportStatementNode,
  MatchArmNode,
  ParamNode,
  PrivateRealmDeclarationNode,
  ProgramNode,
  StatementNode,
  StructDeclarationNode,
  VarDeclarationNode,
} from '../ast/nodes.ts';
import { buildRuntimePrelude } from '../stdlib/index.ts';

export type ModuleSyntaxMode = 'sandbox' | 'esm' | 'module-factory';

export interface ResolvedImportInfo {
  specifier: string;
  kind: 'builtin' | 'local' | 'external' | 'missing';
  resolvedPath?: string;
  esmSpecifier?: string;
  builtinKey?: string;
}

export interface GeneratorOptions {
  includeRuntime?: boolean;
  indentSize?: number;
  asyncFunctions?: string[];
  interactiveAsync?: boolean;
  minify?: boolean;
  refFunctionParams?: Record<string, boolean[]>;
  moduleSyntax?: ModuleSyntaxMode;
  resolvedImports?: Record<string, ResolvedImportInfo>;
}

export interface SourceMapping {
  generatedLine: number;
  sourceLine: number;
  sourceColumn: number;
  kind: string;
}

export interface GenerateOutput {
  code: string;
  sourceMap: SourceMapping[];
}

const INTERACTIVE_IO_FUNCTIONS = new Set([
  'input',
  'ask',
  'prompt',
  'inputInt',
  'inputFloat',
  'confirm',
  'alert',
  'sleep',
  'fetch',
  'listen',
  'copy',
]);

const PRIMITIVE_ALLOC_TYPES = new Set([
  'int', 'float', 'number', 'double', 'long', 'short', 'char',
  'str', 'string', 'text', 'bool', 'boolean', 'any', 'ptr',
]);

export class Generator {
  private readonly indentSize: number;
  private readonly includeRuntime: boolean;
  private readonly asyncFunctions: Set<string>;
  private readonly asyncMethodNames: Set<string>;
  private readonly interactiveAsync: boolean;
  private readonly minify: boolean;
  private readonly refFunctionParams: Record<string, boolean[]>;
  private readonly moduleSyntax: ModuleSyntaxMode;
  private readonly resolvedImports: Record<string, ResolvedImportInfo>;
  private readonly mappings: SourceMapping[] = [];
  private readonly scopeRefStack: Array<Map<string, boolean>> = [new Map()];
  private readonly localNamesStack: Array<Set<string>> = [new Set()];
  private readonly realmGrantStack: string[] = [];
  private currentSecretClass: {
    name: string;
    vaultVar: string;
    staticVaultVar: string;
    instanceSecrets: Set<string>;
    staticSecrets: Set<string>;
    inStaticMethod: boolean;
  } | null = null;
  private indentLevel = 0;
  private tempCounter = 0;

  constructor(options: GeneratorOptions = {}) {
    this.includeRuntime = options.includeRuntime ?? true;
    this.indentSize = options.indentSize ?? 2;
    this.asyncFunctions = new Set(options.asyncFunctions ?? []);
    this.asyncMethodNames = new Set<string>();
    for (const fn of this.asyncFunctions) {
      const dotIdx = fn.indexOf('.');
      if (dotIdx !== -1) {
        this.asyncMethodNames.add(fn.slice(dotIdx + 1));
      }
    }
    this.interactiveAsync = options.interactiveAsync ?? false;
    this.minify = options.minify ?? false;
    this.refFunctionParams = options.refFunctionParams ?? {};
    this.moduleSyntax = options.moduleSyntax ?? 'sandbox';
    this.resolvedImports = options.resolvedImports ?? {};
  }

  private pushRefScope(): void {
    this.scopeRefStack.push(new Map());
    this.localNamesStack.push(new Set());
  }

  private popRefScope(): void {
    if (this.scopeRefStack.length > 1) {
      this.scopeRefStack.pop();
      this.localNamesStack.pop();
    }
  }

  private setScopeRef(name: string, isRef: boolean): void {
    this.scopeRefStack[this.scopeRefStack.length - 1].set(name, isRef);
    this.localNamesStack[this.localNamesStack.length - 1].add(name);
  }

  private isLocalBound(name: string): boolean {
    for (let i = this.localNamesStack.length - 1; i >= 0; i--) {
      if (this.localNamesStack[i].has(name)) return true;
    }
    return false;
  }

  private isRefVar(name: string): boolean {
    for (let i = this.scopeRefStack.length - 1; i >= 0; i--) {
      if (this.scopeRefStack[i].has(name)) {
        return Boolean(this.scopeRefStack[i].get(name));
      }
    }
    return false;
  }

  private hasSuperCall(block: BlockStatementNode): boolean {
    const checkExpr = (e?: ExpressionNode): boolean => {
      if (!e) return false;
      if (e.kind === 'CallExpression' && e.callee.kind === 'SuperExpression') return true;
      if (e.kind === 'AssignmentExpression') return checkExpr(e.value);
      if (e.kind === 'ConditionalExpression') return checkExpr(e.consequent) || checkExpr(e.alternate);
      return false;
    };
    const checkStmts = (stmts: StatementNode[]): boolean => {
      for (const s of stmts) {
        if (s.kind === 'ExpressionStatement' && checkExpr(s.expression)) return true;
        if (s.kind === 'VarDeclaration' && checkExpr(s.initializer)) return true;
        if (s.kind === 'BlockStatement' && checkStmts(s.statements)) return true;
      }
      return false;
    };
    return checkStmts(block.statements);
  }

  private emitAddrOf(target: ExpressionNode, labelName = 'ptr', isConst = false): string {
    if (target.kind === 'Identifier') {
      const n = target.name;
      if (this.isRefVar(n)) {
        return `__ejs.addrOf(() => ${n}.get(), (__v) => { ${n}.set(__v); }, ${JSON.stringify(n)}, ${isConst})`;
      }
      return `__ejs.addrOf(() => ${n}, (__v) => { ${n} = __v; }, ${JSON.stringify(n)}, ${isConst})`;
    }
    if (target.kind === 'MemberExpression') {
      const objVar = this.nextTemp('__obj');
      const objExpr = this.emitExpression(target.object);
      const prop = target.property;
      return `((${objVar}) => __ejs.addrOf(() => ${objVar}.${prop}, (__v) => { ${objVar}.${prop} = __v; }, ${JSON.stringify(`${labelName}.${prop}`)}, ${isConst}))(${objExpr})`;
    }
    if (target.kind === 'IndexExpression') {
      const objVar = this.nextTemp('__arr');
      const idxVar = this.nextTemp('__idx');
      const objExpr = this.emitExpression(target.object);
      const idxExpr = this.emitExpression(target.index);
      return `((${objVar}, ${idxVar}) => __ejs.addrOf(() => ${objVar}[${idxVar}], (__v) => { ${objVar}[${idxVar}] = __v; }, ${JSON.stringify(`${labelName}[]`)}, ${isConst}))(${objExpr}, ${idxExpr})`;
    }
    if (target.kind === 'PointerExpression' && target.op === 'deref') {
      return this.emitExpression(target.argument);
    }
    const valExpr = this.emitExpression(target);
    return `__ejs.addrOf(() => ${valExpr}, null, ${JSON.stringify(labelName)}, ${isConst})`;
  }

  public generate(program: ProgramNode): string {
    return this.generateWithSourceMap(program).code;
  }

  public generateWithSourceMap(program: ProgramNode): GenerateOutput {
    this.mappings.length = 0;
    const lines: string[] = [];
    let currentGenLine = 1;

    const wrapBlockForPrelude = this.includeRuntime && this.moduleSyntax !== 'esm';

    if (this.includeRuntime && this.moduleSyntax !== 'module-factory') {
      const prelude = buildRuntimePrelude().trimEnd();
      lines.push(prelude);
      currentGenLine += prelude.split('\n').length;
    }

    const bodyLines: string[] = [];
    if (wrapBlockForPrelude) {
      bodyLines.push('{');
      currentGenLine++;
    }

    for (const stmt of program.body) {
      const emitted = this.emitStatement(stmt);
      const stmtLines = emitted.split('\n');
      this.mappings.push({
        generatedLine: currentGenLine,
        sourceLine: stmt.line,
        sourceColumn: stmt.column,
        kind: stmt.kind,
      });
      bodyLines.push(emitted);
      currentGenLine += stmtLines.length;
    }

    if (wrapBlockForPrelude) {
      bodyLines.push('}');
    }

    if (program.body.length > 0) {
      lines.push(bodyLines.join('\n'));
    }

    let code = lines.join('\n').trimEnd() + '\n';
    if (this.minify) {
      code = this.minifyUserSection(code);
    }

    return {
      code,
      sourceMap: [...this.mappings],
    };
  }

  private minifyUserSection(fullCode: string): string {
    const marker = '// --- EasyJS Program ---';
    const minifyChunk = (src: string) =>
      src
        .replace(/\/\/[^\n]*/g, '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s*([{}:;,()[\]=+\-*/<>!&|?]+)\s*/g, '$1')
        .replace(/\b(let|const|function|return|if|else|for|while|new|class|extends|async|await|throw|catch|of)\b/g, ' $1 ')
        .replace(/\s+/g, ' ')
        .trim();

    if (fullCode.includes(marker)) {
      const idx = fullCode.indexOf(marker);
      const head = fullCode.slice(0, idx + marker.length);
      const body = fullCode.slice(idx + marker.length);
      return `${head}\n${minifyChunk(body)}\n`;
    }
    return minifyChunk(fullCode) + '\n';
  }

  private indent(): string {
    return ' '.repeat(this.indentLevel * this.indentSize);
  }

  private nextTemp(prefix = '__ejs_tmp'): string {
    return `${prefix}_${++this.tempCounter}`;
  }

  private defaultValueForType(typeName?: string): string {
    switch (typeName) {
      case 'int':
      case 'float':
      case 'number':
        return '0';
      case 'str':
      case 'string':
      case 'text':
        return '""';
      case 'bool':
      case 'boolean':
        return 'false';
      case 'array':
      case 'list':
        return '[]';
      case 'dict':
      case 'map':
        return '{}';
      case 'stack':
        return '__ejs.Stack()';
      case 'queue':
        return '__ejs.Queue()';
      case 'set':
        return '__ejs.Set()';
      case 'linkedlist':
        return '__ejs.LinkedList()';
      default:
        return 'null';
    }
  }

  private emitStatements(statements: StatementNode[]): string {
    const hasDefer = statements.some((s) => s.kind === 'DeferStatement');
    if (!hasDefer) {
      return statements.map((s) => this.emitStatement(s)).join('\n');
    }

    const defers: DeferStatementNode[] = [];
    const regular: StatementNode[] = [];
    for (const s of statements) {
      if (s.kind === 'DeferStatement') defers.push(s);
      else regular.push(s);
    }

    const pad = this.indent();
    const out: string[] = [`${pad}try {`];
    this.indentLevel++;
    for (const r of regular) {
      out.push(this.emitStatement(r));
    }
    this.indentLevel--;
    out.push(`${pad}} finally {`);
    this.indentLevel++;
    for (let i = defers.length - 1; i >= 0; i--) {
      out.push(this.emitStatement(defers[i].statement));
    }
    this.indentLevel--;
    out.push(`${pad}}`);
    return out.join('\n');
  }

  private wrapDirectExport(code: string, names: string[], isExported: boolean, pad: string): string {
    if (!isExported) return code;
    if (this.moduleSyntax === 'esm') {
      return `${pad}export ${code.trimStart()}`;
    }
    if (this.moduleSyntax === 'module-factory') {
      const exportsLines = names.map(
        (name) =>
          `${pad}Object.defineProperty(__ejs_exports, ${JSON.stringify(name)}, { enumerable: true, configurable: true, get: () => ${name} });`
      );
      return `${code}\n${exportsLines.join('\n')}`;
    }
    return code;
  }

  private emitVarDeclaration(stmt: VarDeclarationNode): string {
    const pad = this.indent();
    if (stmt.isSecret) {
      this.setScopeRef(stmt.name, false);
      const realmArg =
        this.realmGrantStack.length > 0
          ? this.realmGrantStack[this.realmGrantStack.length - 1]
          : '"__app__"';
      const initExpr = stmt.initializer ? this.emitExpression(stmt.initializer) : '""';
      return `${pad}const ${stmt.name} = __ejs.__ppr.createSecret(${initExpr}, ${realmArg}, ${JSON.stringify(stmt.name)});`;
    }
    const keyword = stmt.mutable ? 'let' : 'const';
    if (stmt.pointerMode === 'cpp_ref') {
      const refInit = stmt.initializer
        ? this.emitAddrOf(stmt.initializer, stmt.name, Boolean(stmt.typeAnnotation?.isConst))
        : `__ejs.addrOf(() => null, null, ${JSON.stringify(stmt.name)}, ${Boolean(stmt.typeAnnotation?.isConst)})`;
      this.setScopeRef(stmt.name, true);
      return `${pad}const ${stmt.name} = ${refInit};`;
    }

    this.setScopeRef(stmt.name, false);

    if (!stmt.initializer) {
      if (stmt.pointerMode === 'ptr' || stmt.pointerMode === 'unique' || stmt.pointerMode === 'weak') {
        return `${pad}${keyword} ${stmt.name} = null;`;
      }
      if (stmt.typeAnnotation) {
        return `${pad}${keyword} ${stmt.name} = ${this.defaultValueForType(stmt.typeAnnotation.name)};`;
      }
      return `${pad}${keyword} ${stmt.name};`;
    }

    if (
      stmt.pointerMode === 'ptr' &&
      stmt.initializer.kind === 'PointerExpression' &&
      (stmt.initializer.op === 'addr' || stmt.initializer.op === 'borrow')
    ) {
      const ptrInit = this.emitAddrOf(
        stmt.initializer.argument,
        stmt.name,
        Boolean(stmt.typeAnnotation?.isConst)
      );
      return `${pad}${keyword} ${stmt.name} = ${ptrInit};`;
    }

    let initExpr = this.emitExpression(stmt.initializer);
    if (
      stmt.pointerMode === 'own' &&
      stmt.initializer.kind !== 'PointerExpression'
    ) {
      initExpr = `__ejs.own(${initExpr}, ${JSON.stringify(stmt.name)})`;
    } else if (
      stmt.pointerMode === 'shared' &&
      stmt.initializer.kind !== 'PointerExpression' &&
      !(
        stmt.initializer.kind === 'CallExpression' &&
        stmt.initializer.callee.kind === 'Identifier' &&
        (stmt.initializer.callee.name === 'make_shared' ||
          stmt.initializer.callee.name === 'shared_ptr' ||
          stmt.initializer.callee.name === 'share')
      )
    ) {
      initExpr = `__ejs.share(${initExpr}, ${JSON.stringify(stmt.name)})`;
    } else if (stmt.pointerMode === 'ref') {
      if (
        stmt.initializer.kind === 'PointerExpression' &&
        (stmt.initializer.op === 'borrow' || stmt.initializer.op === 'addr')
      ) {
        initExpr = `__ejs.borrow(${this.emitExpression(stmt.initializer.argument)}, ${JSON.stringify(stmt.name)})`;
      } else if (stmt.initializer.kind !== 'PointerExpression') {
        initExpr = `__ejs.borrow(${initExpr}, ${JSON.stringify(stmt.name)})`;
      }
    } else if (stmt.initializer.kind === 'PointerExpression') {
      if (stmt.initializer.op === 'own') {
        initExpr = `__ejs.own(${this.emitExpression(stmt.initializer.argument)}, ${JSON.stringify(stmt.name)})`;
      } else if (stmt.initializer.op === 'move') {
        initExpr = `__ejs.move(${this.emitExpression(stmt.initializer.argument)}, ${JSON.stringify(stmt.name)})`;
      } else if (stmt.initializer.op === 'borrow') {
        initExpr = `__ejs.borrow(${this.emitExpression(stmt.initializer.argument)}, ${JSON.stringify(stmt.name)})`;
      } else if (stmt.initializer.op === 'shared') {
        initExpr = `__ejs.share(${this.emitExpression(stmt.initializer.argument)}, ${JSON.stringify(stmt.name)})`;
      }
    }
    return `${pad}${keyword} ${stmt.name} = ${initExpr};`;
  }

  private emitStatement(stmt: StatementNode, allowDirectExport = true): string {
    const pad = this.indent();

    switch (stmt.kind) {
      case 'VarDeclaration': {
        const declCode = this.emitVarDeclaration(stmt);
        return this.wrapDirectExport(
          declCode,
          [stmt.name],
          Boolean(allowDirectExport && stmt.isExported),
          pad
        );
      }

      case 'MultiVarDeclaration': {
        if (allowDirectExport && stmt.isExported && this.moduleSyntax === 'esm') {
          return stmt.declarations
            .map((d) => `${pad}export ${this.emitVarDeclaration(d).trimStart()}`)
            .join('\n');
        }
        const declsCode = stmt.declarations.map((d) => this.emitVarDeclaration(d)).join('\n');
        if (allowDirectExport && stmt.isExported && this.moduleSyntax === 'module-factory') {
          const exportsLines = stmt.declarations.map(
            (d) =>
              `${pad}Object.defineProperty(__ejs_exports, ${JSON.stringify(d.name)}, { enumerable: true, configurable: true, get: () => ${d.name} });`
          );
          return `${declsCode}\n${exportsLines.join('\n')}`;
        }
        return declsCode;
      }

      case 'ImportStatement':
        return this.emitImportStatement(stmt);

      case 'ExportDeclaration':
        return this.emitExportDeclaration(stmt);

      case 'FunctionDeclaration': {
        const fnCode = this.emitFunctionDecl(
          stmt,
          Boolean(allowDirectExport && stmt.isExported && this.moduleSyntax === 'esm')
        );
        if (allowDirectExport && stmt.isExported && this.moduleSyntax === 'module-factory') {
          return `${fnCode}\n${pad}Object.defineProperty(__ejs_exports, ${JSON.stringify(stmt.name)}, { enumerable: true, configurable: true, get: () => ${stmt.name} });`;
        }
        return fnCode;
      }

      case 'ClassDeclaration': {
        const forceEsmExport = Boolean(allowDirectExport && stmt.isExported && this.moduleSyntax === 'esm');
        const clsCode = this.emitClassDecl(stmt, forceEsmExport);
        if (forceEsmExport) return clsCode;
        return this.wrapDirectExport(
          clsCode,
          [stmt.name],
          Boolean(allowDirectExport && stmt.isExported),
          pad
        );
      }

      case 'PrivateRealmDeclaration':
        return this.emitPrivateRealmDecl(stmt);

      case 'StructDeclaration':
        return this.wrapDirectExport(
          this.emitStructDecl(stmt),
          [stmt.name],
          Boolean(allowDirectExport && stmt.isExported),
          pad
        );

      case 'EnumDeclaration':
        return this.wrapDirectExport(
          this.emitEnumDecl(stmt),
          [stmt.name],
          Boolean(allowDirectExport && stmt.isExported),
          pad
        );

      case 'TraitDeclaration':
        return `${pad}// trait ${stmt.name} (validated at compile time)`;

      case 'BlockStatement':
        return this.emitBlock(stmt);

      case 'IfStatement': {
        const lines: string[] = [];
        lines.push(`${pad}if (${this.emitExpression(stmt.condition)}) ${this.emitInlineBlock(stmt.consequent)}`);
        for (const elifBranch of stmt.elifBranches) {
          lines.push(`${pad}else if (${this.emitExpression(elifBranch.condition)}) ${this.emitInlineBlock(elifBranch.consequent)}`);
        }
        if (stmt.alternate) {
          lines.push(`${pad}else ${this.emitInlineBlock(stmt.alternate)}`);
        }
        return lines.join('\n');
      }

      case 'ForInStatement': {
        this.pushRefScope();
        this.setScopeRef(stmt.variable, false);
        const out = `${pad}for (const ${stmt.variable} of __ejs.iter(${this.emitExpression(stmt.iterable)})) ${this.emitInlineBlock(stmt.body)}`;
        this.popRefScope();
        return out;
      }

      case 'CForStatement': {
        this.pushRefScope();
        const initStr = stmt.init
          ? this.emitStatement(stmt.init).trim().replace(/;$/, '')
          : '';
        const condStr = stmt.condition ? this.emitExpression(stmt.condition) : '';
        const updStr = stmt.update ? this.emitExpression(stmt.update) : '';
        const out = `${pad}for (${initStr}; ${condStr}; ${updStr}) ${this.emitInlineBlock(stmt.body)}`;
        this.popRefScope();
        return out;
      }

      case 'WhileStatement':
        return `${pad}while (${this.emitExpression(stmt.condition)}) ${this.emitInlineBlock(stmt.body)}`;

      case 'DoWhileStatement':
        return `${pad}do ${this.emitInlineBlock(stmt.body)} while (${this.emitExpression(stmt.condition)});`;

      case 'LoopStatement':
        return `${pad}while (true) ${this.emitInlineBlock(stmt.body)}`;

      case 'RepeatStatement': {
        const idxVar = this.nextTemp('__rep');
        return `${pad}for (let ${idxVar} = 0; ${idxVar} < (${this.emitExpression(stmt.count)}); ${idxVar}++) ${this.emitInlineBlock(stmt.body)}`;
      }

      case 'ReturnStatement':
        return stmt.value
          ? `${pad}return ${this.emitExpression(stmt.value)};`
          : `${pad}return;`;

      case 'BreakStatement':
        return `${pad}break;`;

      case 'ContinueStatement':
        return `${pad}continue;`;

      case 'TryCatchStatement': {
        const catchBinding = stmt.catchVar ? `(${stmt.catchVar})` : '';
        const tryStr = this.emitInlineBlock(stmt.tryBlock);
        this.pushRefScope();
        if (stmt.catchVar) this.setScopeRef(stmt.catchVar, false);
        const catchStr = this.emitInlineBlock(stmt.catchBlock);
        this.popRefScope();
        return `${pad}try ${tryStr} catch ${catchBinding} ${catchStr}`;
      }

      case 'ThrowStatement':
        return `${pad}throw ${this.emitExpression(stmt.value)};`;

      case 'DeferStatement':
        return `${pad}${this.emitStatement(stmt.statement).trimStart()}`;

      case 'DropStatement':
        return `${pad}__ejs.drop(${this.emitExpression(stmt.target)}, ${Boolean(stmt.isArrayDelete)});`;

      case 'ScopeStatement': {
        const label = stmt.name ? `${pad}// scope ${stmt.name}\n` : '';
        return `${label}${this.emitBlock(stmt.body)}`;
      }

      case 'StyleStatement':
        return `${pad}__ejs.yourgui.css(${JSON.stringify(stmt.css)});`;

      case 'ExpressionStatement':
        return `${pad}${this.emitExpression(stmt.expression)};`;
    }
  }

  private emitImportStatement(stmt: ImportStatementNode): string {
    const pad = this.indent();
    const resolved = this.resolvedImports[stmt.modulePath];
    const specifiers =
      stmt.namedSpecifiers && stmt.namedSpecifiers.length > 0
        ? stmt.namedSpecifiers
        : stmt.namedImports.map((name) => ({ imported: name, local: name }));

    if (this.moduleSyntax === 'esm') {
      const targetSpec = resolved?.esmSpecifier ?? stmt.modulePath;
      if (stmt.sideEffectOnly) {
        return `${pad}import ${JSON.stringify(targetSpec)};`;
      }
      const parts: string[] = [];
      if (stmt.defaultImport) {
        parts.push(stmt.defaultImport);
      } else if (stmt.alias && !stmt.namespaceImport && specifiers.length === 0) {
        parts.push(stmt.alias);
      }
      if (stmt.namespaceImport) {
        parts.push(`* as ${stmt.namespaceImport}`);
      }
      if (specifiers.length > 0) {
        const namedList = specifiers
          .map((s) => (s.imported === s.local ? s.local : `${s.imported} as ${s.local}`))
          .join(', ');
        parts.push(`{ ${namedList} }`);
      }
      if (parts.length === 0) {
        return `${pad}import ${JSON.stringify(targetSpec)};`;
      }
      return `${pad}import ${parts.join(', ')} from ${JSON.stringify(targetSpec)};`;
    }

    const modCall =
      this.moduleSyntax === 'module-factory'
        ? `${this.interactiveAsync ? 'await ' : ''}__ejs_require(${JSON.stringify(stmt.modulePath)}, __ejs_module_id)`
        : `__ejs.loadModule(${JSON.stringify(stmt.modulePath)})`;

    if (stmt.sideEffectOnly) {
      return `${pad}${modCall};`;
    }

    const lines: string[] = [];
    const hasDefault = Boolean(stmt.defaultImport);
    const hasNamespace = Boolean(stmt.namespaceImport);
    const hasNamed = specifiers.length > 0;

    if (!hasDefault && !hasNamespace && hasNamed) {
      const bindings = specifiers
        .map((s) => (s.imported === s.local ? s.local : `${s.imported}: ${s.local}`))
        .join(', ');
      return `${pad}const { ${bindings} } = ${modCall};`;
    }

    if (!hasDefault && hasNamespace && !hasNamed) {
      return `${pad}const ${stmt.namespaceImport} = ${modCall};`;
    }

    if (!hasDefault && !hasNamespace && !hasNamed) {
      const bindName = stmt.alias ?? 'mod';
      return `${pad}const ${bindName} = ${modCall};`;
    }

    const modVar = this.nextTemp('__mod');
    lines.push(`${pad}const ${modVar} = ${modCall};`);
    if (stmt.defaultImport) {
      lines.push(
        `${pad}const ${stmt.defaultImport} = (${modVar} && typeof ${modVar} === "object" && Object.prototype.hasOwnProperty.call(${modVar}, "default")) ? ${modVar}.default : ${modVar};`
      );
    }
    if (stmt.namespaceImport) {
      lines.push(`${pad}const ${stmt.namespaceImport} = ${modVar};`);
    }
    if (hasNamed) {
      const bindings = specifiers
        .map((s) => (s.imported === s.local ? s.local : `${s.imported}: ${s.local}`))
        .join(', ');
      lines.push(`${pad}const { ${bindings} } = ${modVar};`);
    }
    return lines.join('\n');
  }

  private emitExportDeclaration(stmt: ExportDeclarationNode): string {
    const pad = this.indent();

    if (this.moduleSyntax === 'esm') {
      const resolvedSource = stmt.source
        ? this.resolvedImports[stmt.source]?.esmSpecifier ?? stmt.source
        : undefined;

      if (stmt.exportAll && resolvedSource) {
        return stmt.exportAllAlias
          ? `${pad}export * as ${stmt.exportAllAlias} from ${JSON.stringify(resolvedSource)};`
          : `${pad}export * from ${JSON.stringify(resolvedSource)};`;
      }

      if (stmt.specifiers && stmt.specifiers.length > 0) {
        const specs = stmt.specifiers
          .map((s) => (s.local === s.exported ? s.local : `${s.local} as ${s.exported}`))
          .join(', ');
        return resolvedSource
          ? `${pad}export { ${specs} } from ${JSON.stringify(resolvedSource)};`
          : `${pad}export { ${specs} };`;
      }

      if (stmt.isDefault) {
        if (stmt.defaultExpression) {
          return `${pad}export default ${this.emitExpression(stmt.defaultExpression)};`;
        }
        if (stmt.declaration) {
          if (stmt.declaration.kind === 'FunctionDeclaration') {
            return `${pad}export default ${this.emitFunctionDecl(stmt.declaration, false).trimStart()}`;
          }
          if (stmt.declaration.kind === 'ClassDeclaration') {
            return this.emitClassDecl(stmt.declaration, false, true);
          }
          const inner = this.emitStatement(stmt.declaration, false);
          const declName = this.getDeclExportName(stmt.declaration);
          return declName ? `${inner}\n${pad}export default ${declName};` : inner;
        }
      }

      if (stmt.declaration) {
        if (stmt.declaration.kind === 'ClassDeclaration') {
          return this.emitClassDecl(stmt.declaration, true);
        }
        const inner = this.emitStatement(stmt.declaration, false);
        if (
          stmt.declaration.kind === 'VarDeclaration' ||
          stmt.declaration.kind === 'StructDeclaration' ||
          stmt.declaration.kind === 'EnumDeclaration'
        ) {
          return `${pad}export ${inner.trimStart()}`;
        }
        if (stmt.declaration.kind === 'FunctionDeclaration') {
          return this.emitFunctionDecl(stmt.declaration, true);
        }
        if (stmt.declaration.kind === 'MultiVarDeclaration') {
          return stmt.declaration.declarations
            .map((d) => `${pad}export ${this.emitVarDeclaration(d).trimStart()}`)
            .join('\n');
        }
        return inner;
      }

      return `${pad}// export`;
    }

    if (this.moduleSyntax === 'module-factory') {
      const lines: string[] = [];
      const awaitKw = this.interactiveAsync ? 'await ' : '';

      if (stmt.exportAll && stmt.source) {
        const reVar = this.nextTemp('__re');
        lines.push(
          `${pad}const ${reVar} = ${awaitKw}__ejs_require(${JSON.stringify(stmt.source)}, __ejs_module_id);`
        );
        if (stmt.exportAllAlias) {
          lines.push(`${pad}__ejs_exports[${JSON.stringify(stmt.exportAllAlias)}] = ${reVar};`);
        } else {
          lines.push(
            `${pad}for (const __k of Object.keys(${reVar})) { if (__k !== "default" && __k !== "__esModule") Object.defineProperty(__ejs_exports, __k, { enumerable: true, configurable: true, get: () => ${reVar}[__k] }); }`
          );
        }
        return lines.join('\n');
      }

      if (stmt.specifiers && stmt.specifiers.length > 0) {
        if (stmt.source) {
          const reVar = this.nextTemp('__re');
          lines.push(
            `${pad}const ${reVar} = ${awaitKw}__ejs_require(${JSON.stringify(stmt.source)}, __ejs_module_id);`
          );
          for (const s of stmt.specifiers) {
            if (s.local === '*') {
              lines.push(`${pad}__ejs_exports[${JSON.stringify(s.exported)}] = ${reVar};`);
            } else {
              lines.push(
                `${pad}Object.defineProperty(__ejs_exports, ${JSON.stringify(s.exported)}, { enumerable: true, configurable: true, get: () => ${reVar}[${JSON.stringify(s.local)}] });`
              );
            }
          }
        } else {
          for (const s of stmt.specifiers) {
            lines.push(
              `${pad}Object.defineProperty(__ejs_exports, ${JSON.stringify(s.exported)}, { enumerable: true, configurable: true, get: () => ${s.local} });`
            );
          }
        }
        return lines.join('\n');
      }

      if (stmt.isDefault) {
        if (stmt.defaultExpression) {
          lines.push(`${pad}__ejs_exports.default = ${this.emitExpression(stmt.defaultExpression)};`);
          return lines.join('\n');
        }
        if (stmt.declaration) {
          const inner =
            stmt.declaration.kind === 'FunctionDeclaration'
              ? this.emitFunctionDecl(stmt.declaration, false)
              : this.emitStatement(stmt.declaration, false);
          lines.push(inner);
          const declName = this.getDeclExportName(stmt.declaration);
          if (declName) {
            lines.push(
              `${pad}Object.defineProperty(__ejs_exports, "default", { enumerable: true, configurable: true, get: () => ${declName} });`
            );
          }
          return lines.join('\n');
        }
      }

      if (stmt.declaration) {
        const inner =
          stmt.declaration.kind === 'FunctionDeclaration'
            ? this.emitFunctionDecl(stmt.declaration, false)
            : this.emitStatement(stmt.declaration, false);
        lines.push(inner);
        const exportedNames = this.getAllDeclExportNames(stmt.declaration);
        for (const name of exportedNames) {
          lines.push(
            `${pad}Object.defineProperty(__ejs_exports, ${JSON.stringify(name)}, { enumerable: true, configurable: true, get: () => ${name} });`
          );
        }
        return lines.join('\n');
      }

      return `${pad}// export`;
    }

    // 'sandbox' mode: strip ES module export keywords so IIFE/VM executes cleanly
    if (stmt.exportAll && stmt.source) {
      return `${pad}__ejs.loadModule(${JSON.stringify(stmt.source)});`;
    }
    if (stmt.specifiers && stmt.source) {
      return `${pad}__ejs.loadModule(${JSON.stringify(stmt.source)});`;
    }
    if (stmt.isDefault && stmt.defaultExpression) {
      return `${pad}const __ejs_default_export = ${this.emitExpression(stmt.defaultExpression)};`;
    }
    if (stmt.declaration) {
      return stmt.declaration.kind === 'FunctionDeclaration'
        ? this.emitFunctionDecl(stmt.declaration, false)
        : this.emitStatement(stmt.declaration, false);
    }
    return `${pad}// export`;
  }

  private getDeclExportName(stmt: StatementNode): string | null {
    switch (stmt.kind) {
      case 'FunctionDeclaration':
      case 'ClassDeclaration':
      case 'StructDeclaration':
      case 'EnumDeclaration':
      case 'VarDeclaration':
        return stmt.name;
      default:
        return null;
    }
  }

  private getAllDeclExportNames(stmt: StatementNode): string[] {
    if (stmt.kind === 'MultiVarDeclaration') {
      return stmt.declarations.map((d) => d.name);
    }
    const single = this.getDeclExportName(stmt);
    return single ? [single] : [];
  }

  private emitFunctionDecl(fn: FunctionDeclarationNode, forceExportPrefix = false): string {
    const pad = this.indent();
    this.pushRefScope();
    for (const p of fn.params) {
      this.setScopeRef(p.name, Boolean(p.typeAnnotation?.isReference));
    }
    const params = this.emitParams(fn.params);
    const prefix = forceExportPrefix ? 'export ' : '';
    const blockCode = this.emitInlineBlock(fn.body, false);
    this.popRefScope();
    const needsAsync =
      this.interactiveAsync && (this.asyncFunctions.has(fn.name) || blockCode.includes('(await '));
    const asyncKw = needsAsync ? 'async ' : '';
    return `${pad}${prefix}${asyncKw}function ${fn.name}(${params}) ${blockCode}`;
  }

  private emitPrivateRealmDecl(stmt: PrivateRealmDeclarationNode): string {
    const pad = this.indent();
    const realmGrantVar = this.nextTemp('__ppr_realm');
    const capsJson = JSON.stringify(stmt.capabilities ?? []);
    const originsJson = stmt.allowedOrigins ? JSON.stringify(stmt.allowedOrigins) : 'null';

    this.realmGrantStack.push(realmGrantVar);
    this.pushRefScope();
    this.indentLevel += 2;
    const bodyCode = this.emitStatements(stmt.body.statements);
    this.indentLevel -= 2;
    this.popRefScope();
    this.realmGrantStack.pop();

    const needsAsync = this.interactiveAsync && bodyCode.includes('(await ');
    const openFn = needsAsync ? `(await (async () => {` : `(() => {`;
    const innerPad = `${pad}  `;
    const bodySection = bodyCode ? `${bodyCode}\n` : '';
    return [
      `${pad}// private realm ${stmt.name}`,
      `${pad}${openFn}`,
      `${innerPad}const ${realmGrantVar} = __ejs.__ppr.enterRealm(${JSON.stringify(stmt.name)}, ${capsJson}, ${originsJson});`,
      `${innerPad}try {`,
      `${bodySection}${innerPad}} finally {`,
      `${innerPad}  __ejs.__ppr.destroyRealm(${realmGrantVar});`,
      `${innerPad}}`,
      `${pad}})();`,
    ].join('\n');
  }

  private emitClassDecl(
    cls: ClassDeclarationNode,
    forceEsmExport = false,
    forceEsmDefault = false
  ): string {
    const pad = this.indent();
    const ext = cls.superClass ? ` extends ${cls.superClass}` : '';
    const prefixLines: string[] = [];

    const realmArg =
      this.realmGrantStack.length > 0
        ? this.realmGrantStack[this.realmGrantStack.length - 1]
        : '"__app__"';

    const instanceSecretFields = cls.fields.filter((f) => f.isSecret && !f.isStatic);
    const staticSecretFields = cls.fields.filter((f) => f.isSecret && f.isStatic);
    const vaultVar = cls.isSecretClass ? this.nextTemp(`__ppr_vault_${cls.name}`) : '';
    const staticVaultVar = cls.isSecretClass ? this.nextTemp(`__ppr_static_${cls.name}`) : '';

    if (cls.isSecretClass) {
      prefixLines.push(`${pad}const ${vaultVar} = new WeakMap();`);
      if (staticSecretFields.length > 0) {
        const entries = staticSecretFields
          .map((f) => {
            const init = f.initializer ? this.emitExpression(f.initializer) : '""';
            return `${JSON.stringify(f.name)}: __ejs.__ppr.createSecret(${init}, ${realmArg}, ${JSON.stringify(f.name)})`;
          })
          .join(', ');
        prefixLines.push(`${pad}const ${staticVaultVar} = Object.freeze({ ${entries} });`);
      } else {
        prefixLines.push(`${pad}const ${staticVaultVar} = Object.freeze({});`);
      }
    }

    const exportPrefix = forceEsmDefault ? 'export default ' : forceEsmExport ? 'export ' : '';
    const lines: string[] = [...prefixLines, `${pad}${exportPrefix}class ${cls.name}${ext} {`];
    this.indentLevel++;

    const innerPad = this.indent();
    for (const field of cls.fields) {
      if (field.isSecret || cls.isSecretClass && field.isSecret) continue;
      if (!field.initializer && !field.isStatic) continue;
      const staticKw = field.isStatic ? 'static ' : '';
      const init = field.initializer ? ` = ${this.emitExpression(field.initializer)}` : '';
      lines.push(`${innerPad}${staticKw}${field.name}${init};`);
    }

    const prevSecretClass = this.currentSecretClass;
    if (cls.isSecretClass) {
      this.currentSecretClass = {
        name: cls.name,
        vaultVar,
        staticVaultVar,
        instanceSecrets: new Set(instanceSecretFields.map((f) => f.name)),
        staticSecrets: new Set(staticSecretFields.map((f) => f.name)),
        inStaticMethod: false,
      };
    }

    const buildSecretInitStatement = (indentStr: string): string => {
      if (!cls.isSecretClass) return '';
      const secretSpecs = instanceSecretFields
        .map((f) => {
          const init = f.initializer ? this.emitExpression(f.initializer) : '""';
          return `${JSON.stringify(f.name)}: { value: ${init}, realm: ${realmArg} }`;
        })
        .join(', ');
      return `${indentStr}__ejs.__ppr.initClassSecrets(${vaultVar}, this, { ${secretSpecs} });`;
    };

    const hasExplicitCtor = cls.methods.some((m) => m.isConstructor);
    if (cls.isSecretClass && !hasExplicitCtor) {
      lines.push(`${innerPad}constructor() {`);
      if (cls.superClass) {
        lines.push(`${innerPad}  super(...arguments);`);
      }
      lines.push(buildSecretInitStatement(`${innerPad}  `));
      lines.push(`${innerPad}}`);
    }

    for (const method of cls.methods) {
      if (this.currentSecretClass) {
        this.currentSecretClass.inStaticMethod = Boolean(method.isStatic);
      }
      this.pushRefScope();
      for (const p of method.params) {
        this.setScopeRef(p.name, Boolean(p.typeAnnotation?.isReference));
      }
      const staticKw = method.isStatic ? 'static ' : '';
      const methodName = method.isConstructor ? 'constructor' : method.name;
      const params = this.emitParams(method.params);
      let blockCode = this.emitInlineBlock(method.body, false);
      if (method.isConstructor && cls.superClass && !this.hasSuperCall(method.body)) {
        if (blockCode === '{}') {
          blockCode = `{\n${innerPad}  super();\n${innerPad}}`;
        } else {
          blockCode = blockCode.replace(/^\{\n?/, `{\n${innerPad}  super();\n`);
        }
      }
      if (method.isConstructor && cls.isSecretClass) {
        const initCall = buildSecretInitStatement(`${innerPad}  `);
        if (blockCode === '{}') {
          blockCode = `{\n${initCall}\n${innerPad}}`;
        } else if (cls.superClass) {
          // Place secret initialization immediately after super(...) call
          blockCode = blockCode.replace(/(super\([^)]*\);\s*\n?)/, `$1${initCall}\n`);
        } else {
          blockCode = blockCode.replace(/^\{\n?/, `{\n${initCall}\n`);
        }
      }
      this.popRefScope();
      const asyncKw =
        this.interactiveAsync &&
        !method.isConstructor &&
        (this.asyncFunctions.has(`${cls.name}.${method.name}`) || blockCode.includes('(await '))
          ? 'async '
          : '';
      lines.push(`${innerPad}${staticKw}${asyncKw}${methodName}(${params}) ${blockCode}`);
    }

    this.currentSecretClass = prevSecretClass;
    this.indentLevel--;
    lines.push(`${pad}}`);
    return lines.join('\n');
  }

  private emitStructDecl(st: StructDeclarationNode): string {
    const pad = this.indent();
    const lines: string[] = [`${pad}class ${st.name} {`];
    this.indentLevel++;
    const innerPad = this.indent();
    lines.push(`${innerPad}constructor(fields = {}) {`);
    this.indentLevel++;
    const ctorPad = this.indent();
    lines.push(`${ctorPad}this.__structName = ${JSON.stringify(st.name)};`);
    for (const field of st.fields) {
      const fallback = field.defaultValue ? this.emitExpression(field.defaultValue) : 'null';
      lines.push(`${ctorPad}this.${field.name} = fields.${field.name} !== undefined ? fields.${field.name} : ${fallback};`);
    }
    this.indentLevel--;
    lines.push(`${innerPad}}`);

    lines.push(`${innerPad}clone() {`);
    this.indentLevel++;
    const cloneFields = st.fields.map((f) => `${f.name}: this.${f.name}`).join(', ');
    lines.push(`${this.indent()}return new ${st.name}({ ${cloneFields} });`);
    this.indentLevel--;
    lines.push(`${innerPad}}`);

    lines.push(`${innerPad}toString() {`);
    this.indentLevel++;
    const repr = st.fields.map((f) => `${f.name}: \${this.${f.name}}`).join(', ');
    lines.push(`${this.indent()}return \`${st.name} { ${repr} }\`;`);
    this.indentLevel--;
    lines.push(`${innerPad}}`);

    for (const method of st.methods) {
      this.pushRefScope();
      for (const p of method.params) {
        this.setScopeRef(p.name, Boolean(p.typeAnnotation?.isReference));
      }
      const params = this.emitParams(method.params);
      const blockCode = this.emitInlineBlock(method.body, false);
      this.popRefScope();
      lines.push(`${innerPad}${method.name}(${params}) ${blockCode}`);
    }

    this.indentLevel--;
    lines.push(`${pad}}`);
    return lines.join('\n');
  }

  private emitEnumDecl(en: EnumDeclarationNode): string {
    const pad = this.indent();
    const lines: string[] = [`${pad}const ${en.name} = Object.freeze({`];
    this.indentLevel++;
    const innerPad = this.indent();

    for (const variant of en.variants) {
      if (variant.fields.length === 0) {
        lines.push(
          `${innerPad}${variant.name}: Object.freeze({ __enumName: ${JSON.stringify(en.name)}, __enumTag: ${JSON.stringify(variant.name)}, __payload: {} }),`
        );
      } else {
        const argsList = variant.fields.join(', ');
        const payloadObj = variant.fields.map((f) => `${f}`).join(', ');
        lines.push(
          `${innerPad}${variant.name}: (${argsList}) => Object.freeze({ __enumName: ${JSON.stringify(en.name)}, __enumTag: ${JSON.stringify(variant.name)}, __payload: { ${payloadObj} } }),`
        );
      }
    }

    this.indentLevel--;
    lines.push(`${pad}});`);
    return lines.join('\n');
  }

  private emitBlock(block: BlockStatementNode, createScope = true): string {
    const pad = this.indent();
    if (block.statements.length === 0) return `${pad}{}`;
    if (createScope) this.pushRefScope();
    this.indentLevel++;
    const body = this.emitStatements(block.statements);
    this.indentLevel--;
    if (createScope) this.popRefScope();
    return `${pad}{\n${body}\n${pad}}`;
  }

  private emitInlineBlock(block: BlockStatementNode, createScope = true): string {
    const pad = this.indent();
    if (block.statements.length === 0) return '{}';
    if (createScope) this.pushRefScope();
    this.indentLevel++;
    const body = this.emitStatements(block.statements);
    this.indentLevel--;
    if (createScope) this.popRefScope();
    return `{\n${body}\n${pad}}`;
  }

  private emitParams(params: ParamNode[]): string {
    return params
      .map((p) =>
        p.defaultValue ? `${p.name} = ${this.emitExpression(p.defaultValue)}` : p.name
      )
      .join(', ');
  }

  private emitExpression(expr: ExpressionNode): string {
    switch (expr.kind) {
      case 'Identifier':
        if (this.currentSecretClass && !this.isLocalBound(expr.name)) {
          if (!this.currentSecretClass.inStaticMethod && this.currentSecretClass.instanceSecrets.has(expr.name)) {
            return `__ejs.__ppr.getClassField(${this.currentSecretClass.vaultVar}, this, ${JSON.stringify(expr.name)})`;
          }
          if (this.currentSecretClass.staticSecrets.has(expr.name)) {
            return `${this.currentSecretClass.staticVaultVar}[${JSON.stringify(expr.name)}]`;
          }
        }
        return this.isRefVar(expr.name) ? `${expr.name}.get()` : expr.name;

      case 'SelfExpression':
        return 'this';

      case 'SuperExpression':
        return 'super';

      case 'Literal':
        if (expr.literalType === 'str') return JSON.stringify(expr.value);
        if (expr.literalType === 'null') return 'null';
        return String(expr.value);

      case 'FString': {
        const chunks = expr.parts.map((part) => {
          if (part.kind === 'text') {
            return part.value
              .replace(/\\/g, '\\\\')
              .replace(/`/g, '\\`')
              .replace(/\$\{/g, '\\${');
          }
          return `\${${this.emitExpression(part.expression)}}`;
        });
        return `\`${chunks.join('')}\``;
      }

      case 'ArrayLiteral':
        return `[${expr.elements.map((e) => this.emitExpression(e)).join(', ')}]`;

      case 'MapLiteral': {
        if (expr.entries.length === 0) return '{}';
        const pairs = expr.entries.map((entry) => {
          if (entry.key.kind === 'Literal' && entry.key.literalType === 'str') {
            return `${JSON.stringify(entry.key.value)}: ${this.emitExpression(entry.value)}`;
          }
          return `[${this.emitExpression(entry.key)}]: ${this.emitExpression(entry.value)}`;
        });
        return `{ ${pairs.join(', ')} }`;
      }

      case 'BinaryExpression': {
        if (expr.operator === 'in') {
          return `__ejs.has(${this.emitExpression(expr.right)}, ${this.emitExpression(expr.left)})`;
        }
        if (expr.operator === 'not in') {
          return `(!__ejs.has(${this.emitExpression(expr.right)}, ${this.emitExpression(expr.left)}))`;
        }
        if (expr.operator === '+') {
          return `__ejs.ptrAdd(${this.emitExpression(expr.left)}, ${this.emitExpression(expr.right)})`;
        }
        const op =
          expr.operator === '=='
            ? '==='
            : expr.operator === '!='
              ? '!=='
              : expr.operator === 'is'
                ? 'instanceof'
                : expr.operator;
        return `(${this.emitExpression(expr.left)} ${op} ${this.emitExpression(expr.right)})`;
      }

      case 'LogicalExpression': {
        const op =
          expr.operator === 'and'
            ? '&&'
            : expr.operator === 'or'
              ? '||'
              : '??';
        return `(${this.emitExpression(expr.left)} ${op} ${this.emitExpression(expr.right)})`;
      }

      case 'ConditionalExpression':
        return `(${this.emitExpression(expr.condition)} ? ${this.emitExpression(expr.consequent)} : ${this.emitExpression(expr.alternate)})`;

      case 'UnaryExpression':
        return `(${expr.operator}${this.emitExpression(expr.operand)})`;

      case 'UpdateExpression': {
        if (expr.argument.kind === 'Identifier' && this.isRefVar(expr.argument.name)) {
          const n = expr.argument.name;
          const delta = expr.operator === '++' ? '+ 1' : '- 1';
          if (expr.prefix) {
            return `${n}.set(${n}.get() ${delta})`;
          }
          const tmp = this.nextTemp('__old');
          return `((${tmp}) => (${n}.set(${tmp} ${delta}), ${tmp}))(${n}.get())`;
        }
        const target = this.emitExpression(expr.argument);
        return expr.prefix ? `${expr.operator}${target}` : `${target}${expr.operator}`;
      }

      case 'AssignmentExpression': {
        if (expr.target.kind === 'PointerExpression' && expr.target.op === 'deref') {
          const ptrExpr = this.emitExpression(expr.target.argument);
          const valExpr = this.emitExpression(expr.value);
          if (expr.operator === '=') {
            return `__ejs.setDeref(${ptrExpr}, ${valExpr})`;
          }
          const rawOp = expr.operator.slice(0, -1);
          return `__ejs.setDeref(${ptrExpr}, __ejs.deref(${ptrExpr}) ${rawOp} ${valExpr})`;
        }
        if (expr.target.kind === 'Identifier' && this.isRefVar(expr.target.name)) {
          const n = expr.target.name;
          const valExpr = this.emitExpression(expr.value);
          if (expr.operator === '=') {
            return `${n}.set(${valExpr})`;
          }
          const rawOp = expr.operator.slice(0, -1);
          return `${n}.set(${n}.get() ${rawOp} ${valExpr})`;
        }
        return `${this.emitExpression(expr.target)} ${expr.operator} ${this.emitExpression(expr.value)}`;
      }

      case 'CallExpression': {
        const refMask =
          expr.callee.kind === 'Identifier' ? this.refFunctionParams[expr.callee.name] : undefined;
        const argsList = expr.args
          .map((a, idx) =>
            refMask?.[idx] ? this.emitAddrOf(a, `arg${idx}`, false) : this.emitExpression(a)
          )
          .join(', ');

        if (expr.callee.kind === 'MemberExpression') {
          if (
            expr.callee.object.kind === 'SuperExpression' ||
            expr.callee.object.kind === 'SelfExpression'
          ) {
            const callStr = `${this.emitExpression(expr.callee)}(${argsList})`;
            if (this.interactiveAsync && this.asyncMethodNames.has(expr.callee.property)) {
              return `(await ${callStr})`;
            }
            return callStr;
          }
          const objExpr = this.emitExpression(expr.callee.object);
          const methodLit = JSON.stringify(expr.callee.property);
          const callStr = `__ejs.call(${objExpr}, ${methodLit}, [${argsList}], ${expr.callee.optional})`;
          if (
            this.interactiveAsync &&
            (this.asyncMethodNames.has(expr.callee.property) ||
              (expr.callee.object.kind === 'Identifier' &&
                ((expr.callee.object.name === 'server' && expr.callee.property === 'request') ||
                  (expr.callee.object.name === 'http' &&
                    (expr.callee.property === 'get' || expr.callee.property === 'post')))))
          ) {
            return `(await ${callStr})`;
          }
          return callStr;
        }

        if (expr.callee.kind === 'Identifier') {
          const fnName = expr.callee.name === 'Set' ? '__ejs.Set' : expr.callee.name;
          const callStr = `${fnName}(${argsList})`;
          if (
            this.interactiveAsync &&
            (INTERACTIVE_IO_FUNCTIONS.has(expr.callee.name) || this.asyncFunctions.has(expr.callee.name))
          ) {
            return `(await ${callStr})`;
          }
          return callStr;
        }

        return `${this.emitExpression(expr.callee)}(${argsList})`;
      }

      case 'MemberExpression': {
        if (
          this.currentSecretClass &&
          expr.object.kind === 'SelfExpression' &&
          !this.currentSecretClass.inStaticMethod &&
          this.currentSecretClass.instanceSecrets.has(expr.property)
        ) {
          return `__ejs.__ppr.getClassField(${this.currentSecretClass.vaultVar}, this, ${JSON.stringify(expr.property)})`;
        }
        if (
          this.currentSecretClass &&
          (expr.object.kind === 'SelfExpression' ||
            (expr.object.kind === 'Identifier' && expr.object.name === this.currentSecretClass.name)) &&
          this.currentSecretClass.staticSecrets.has(expr.property)
        ) {
          return `${this.currentSecretClass.staticVaultVar}[${JSON.stringify(expr.property)}]`;
        }
        const sep = expr.optional ? '?.' : '.';
        return `${this.emitExpression(expr.object)}${sep}${expr.property}`;
      }

      case 'IndexExpression':
        return `${this.emitExpression(expr.object)}[${this.emitExpression(expr.index)}]`;

      case 'NewExpression': {
        if (expr.countExpr) {
          return `__ejs.allocArray(${this.emitExpression(expr.countExpr)}, ${JSON.stringify(expr.className)})`;
        }
        if (PRIMITIVE_ALLOC_TYPES.has(expr.className)) {
          const valArg = expr.args.length > 0 ? this.emitExpression(expr.args[0]) : this.defaultValueForType(expr.className);
          return `__ejs.allocSingle(${valArg}, ${JSON.stringify(expr.className)})`;
        }
        const clsName = expr.className === 'Set' ? '__ejs.Set' : expr.className;
        return `new ${clsName}(${expr.args.map((a) => this.emitExpression(a)).join(', ')})`;
      }

      case 'StructInitExpression': {
        const fields = expr.fields
          .map((f) => `${f.name}: ${this.emitExpression(f.value)}`)
          .join(', ');
        return `new ${expr.structName}({ ${fields} })`;
      }

      case 'LambdaExpression': {
        this.pushRefScope();
        for (const p of expr.params) {
          this.setScopeRef(p.name, Boolean(p.typeAnnotation?.isReference));
        }
        const params = this.emitParams(expr.params);
        let bodyStr =
          expr.body.kind === 'BlockStatement'
            ? this.emitInlineBlock(expr.body, false)
            : this.emitExpression(expr.body);
        this.popRefScope();
        if (expr.body.kind === 'MapLiteral') {
          bodyStr = `(${bodyStr})`;
        }
        const asyncKw = this.interactiveAsync && bodyStr.includes('(await ') ? 'async ' : '';
        return `${asyncKw}(${params}) => ${bodyStr}`;
      }

      case 'RangeExpression':
        return `__ejs.range(${this.emitExpression(expr.start)}, ${this.emitExpression(expr.end)}, ${expr.inclusive})`;

      case 'PipeExpression':
        return `${this.emitExpression(expr.right)}(${this.emitExpression(expr.left)})`;

      case 'PointerExpression': {
        switch (expr.op) {
          case 'own':
            return `__ejs.own(${this.emitExpression(expr.argument)})`;
          case 'shared':
            return `__ejs.share(${this.emitExpression(expr.argument)})`;
          case 'borrow':
            return `__ejs.borrow(${this.emitExpression(expr.argument)})`;
          case 'move':
            return `__ejs.move(${this.emitExpression(expr.argument)})`;
          case 'deref':
            return `__ejs.deref(${this.emitExpression(expr.argument)})`;
          case 'addr':
            return this.emitAddrOf(expr.argument, 'ptr', false);
          case 'sizeof':
            return expr.sizeofTypeName
              ? `__ejs.sizeof(${JSON.stringify(expr.sizeofTypeName)})`
              : `__ejs.sizeof(${this.emitExpression(expr.argument)})`;
        }
      }

      case 'MatchExpression':
        return this.emitMatchExpression(expr.subject, expr.arms);
    }
  }

  private emitMatchCondition(subjVar: string, pattern: MatchArmNode['pattern']): string {
    switch (pattern.kind) {
      case 'WildcardPattern':
      case 'BindingPattern':
        return 'true';
      case 'LiteralPattern': {
        const lit =
          typeof pattern.value === 'string'
            ? JSON.stringify(pattern.value)
            : String(pattern.value);
        return `(${subjVar} === ${lit})`;
      }
      case 'RangePattern': {
        const cmp = pattern.inclusive ? '<=' : '<';
        return `(${subjVar} >= ${pattern.start} && ${subjVar} ${cmp} ${pattern.end})`;
      }
      case 'EnumPattern': {
        const enumName = pattern.enumName ? JSON.stringify(pattern.enumName) : 'null';
        const variant = JSON.stringify(pattern.variant);
        return `(__ejs.matchEnum(${subjVar}, ${enumName}, ${variant}))`;
      }
      case 'OrPattern':
        return `(${pattern.patterns.map((sub) => this.emitMatchCondition(subjVar, sub)).join(' || ')})`;
    }
  }

  private emitMatchExpression(subject: ExpressionNode, arms: MatchArmNode[]): string {
    const subjVar = this.nextTemp('__match');
    const lines: string[] = [`((${subjVar}) => {`];

    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      const prefix = i === 0 ? 'if' : 'else if';
      const armBody = this.emitMatchArmBody(arm);

      if (arm.pattern.kind === 'WildcardPattern') {
        if (i === 0) {
          lines.push(`  { ${armBody} }`);
        } else {
          lines.push(`  else { ${armBody} }`);
        }
      } else if (arm.pattern.kind === 'LiteralPattern') {
        const lit =
          typeof arm.pattern.value === 'string'
            ? JSON.stringify(arm.pattern.value)
            : String(arm.pattern.value);
        lines.push(`  ${prefix} (${subjVar} === ${lit}) { ${armBody} }`);
      } else if (arm.pattern.kind === 'RangePattern') {
        const cmp = arm.pattern.inclusive ? '<=' : '<';
        lines.push(
          `  ${prefix} (${subjVar} >= ${arm.pattern.start} && ${subjVar} ${cmp} ${arm.pattern.end}) { ${armBody} }`
        );
      } else if (arm.pattern.kind === 'OrPattern') {
        const cond = this.emitMatchCondition(subjVar, arm.pattern);
        lines.push(`  ${prefix} ${cond} { ${armBody} }`);
      } else if (arm.pattern.kind === 'EnumPattern') {
        const enumName = arm.pattern.enumName ? JSON.stringify(arm.pattern.enumName) : 'null';
        const variant = JSON.stringify(arm.pattern.variant);
        const bindings = arm.pattern.bindings;
        const unpack =
          bindings.length > 0
            ? `const [${bindings.join(', ')}] = Object.values(${subjVar}.__payload || {}); `
            : '';
        lines.push(`  ${prefix} (__ejs.matchEnum(${subjVar}, ${enumName}, ${variant})) { ${unpack}${armBody} }`);
      } else if (arm.pattern.kind === 'BindingPattern') {
        lines.push(`  ${prefix} (true) { const ${arm.pattern.name} = ${subjVar}; ${armBody} }`);
      }
    }

    lines.push(`})(${this.emitExpression(subject)})`);
    return lines.join('\n');
  }

  private emitMatchArmBody(arm: MatchArmNode): string {
    if (arm.body.kind === 'BlockStatement') {
      const stmts = arm.body.statements.map((s) => this.emitStatement(s).trim()).join(' ');
      return stmts;
    }
    return `return ${this.emitExpression(arm.body)};`;
  }
}

export function generate(program: ProgramNode, options?: GeneratorOptions): string {
  return new Generator(options).generate(program);
}

export function generateWithSourceMap(
  program: ProgramNode,
  options?: GeneratorOptions
): GenerateOutput {
  return new Generator(options).generateWithSourceMap(program);
}

