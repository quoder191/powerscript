import { runLexerTests } from './lexer.test.ts';
import { runParserTests } from './parser.test.ts';
import { runTransformerTests } from './transformer.test.ts';
import { runGeneratorTests } from './generator.test.ts';
import { runModuleSystemTests } from './modules.test.ts';
import { runNativeStdlibAlgorithmTests } from './stdlib.algorithms.test.ts';
import { runAdversarialSecurityTests } from './security.adversarial.test.ts';
import { runServerAdversarialTests } from './server.security.test.ts';
import { runOopAdvancedTests } from './oop.advanced.test.ts';
import { runLowLevelPointerTests } from './lowlevel.pointers.test.ts';
import { runTypeCheckerOptimizerTests } from './typechecker.optimizer.test.ts';
import { runInterpreterDebuggerTests } from './interpreter.debugger.test.ts';
import { runCoreStdlibTests } from './stdlib.core.test.ts';
import { runDeepAlgorithmTests } from './algorithms.deep.test.ts';
import { runLexerParserEdgeTests } from './lexer.parser.edge.test.ts';
import { runVfsUtilsTests } from './vfs.utils.test.ts';
import { runComponentRenderTests } from './components.render.test.tsx';
import { runRealtimeDatabaseTests } from './database.realtime.test.ts';
import { runServerDatabaseTests } from './database.server.test.ts';
import { runBrutalEdgeCompilerTests } from './brutal.edge.test.ts';
import { runPrivateRealmsTests } from './private-realms.test.ts';

export interface SuiteSummary {
  suite: string;
  name: string;
  passed: boolean;
  error?: string;
}

export async function runAllPowerScriptTests(): Promise<{
  all: SuiteSummary[];
  passedCount: number;
  failedCount: number;
}> {
  const all: SuiteSummary[] = [];

  const suites = [
    { name: 'Lexer', fn: runLexerTests },
    { name: 'Parser', fn: runParserTests },
    { name: 'Lexer & Parser Edge Cases', fn: runLexerParserEdgeTests },
    { name: 'Transformer', fn: runTransformerTests },
    { name: 'Generator', fn: runGeneratorTests },
    { name: 'Modules & Exports', fn: runModuleSystemTests },
    { name: 'OOP & Advanced Language', fn: runOopAdvancedTests },
    { name: 'Low-Level & Pointers', fn: runLowLevelPointerTests },
    { name: 'TypeChecker, Optimizer & Formatter', fn: runTypeCheckerOptimizerTests },
    { name: 'Interpreter, Debugger & YourGUI', fn: runInterpreterDebuggerTests },
    { name: 'Core Stdlib & Runtime', fn: runCoreStdlibTests },
    { name: 'Real-Time Database & Storage', fn: runRealtimeDatabaseTests },
    { name: 'Server Database & Startup Reliability', fn: runServerDatabaseTests },
    { name: 'Brutal Advanced & Edge Stress Tests', fn: runBrutalEdgeCompilerTests },
    { name: 'Native Stdlib Algorithms', fn: runNativeStdlibAlgorithmTests },
    { name: 'Algorithms Deep & Edge Cases', fn: runDeepAlgorithmTests },
    { name: 'VFS, HTTP & Storage Utils', fn: runVfsUtilsTests },
    { name: 'UI Component Rendering', fn: runComponentRenderTests },
    { name: 'Language & AST Security', fn: runAdversarialSecurityTests },
    { name: 'Server & OS Sandbox Security', fn: runServerAdversarialTests },
    { name: 'PowerScript Private Realms (PPR)', fn: runPrivateRealmsTests },
  ];

  for (const s of suites) {
    try {
      const results = await s.fn();
      all.push(...results);
    } catch (err) {
      all.push({
        suite: s.name,
        name: 'Suite execution',
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const failed = all.filter((r) => !r.passed);
  const passedCount = all.length - failed.length;
  const failedCount = failed.length;

  for (const r of failed) {
    console.error(`FAIL: [${r.suite}] ${r.name} -> ${r.error}`);
  }

  console.log(`TOTAL: ${passedCount} passed, ${failedCount} failed (out of ${all.length})`);
  return { all, passedCount, failedCount };
}

if (process.argv[1] && (process.argv[1].endsWith('run-all.ts') || process.argv[1].endsWith('run-all.js'))) {
  runAllPowerScriptTests()
    .then(({ failedCount }) => {
      if (failedCount > 0) process.exit(1);
    })
    .catch((err) => {
      console.error('Fatal test runner error:', err);
      process.exit(1);
    });
}
