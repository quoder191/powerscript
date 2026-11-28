import { runLexerTests } from './lexer.test.ts';
import { runParserTests } from './parser.test.ts';
import { runTransformerTests } from './transformer.test.ts';
import { runGeneratorTests } from './generator.test.ts';
import { runModuleSystemTests } from './modules.test.ts';
import { runNativeStdlibAlgorithmTests } from './stdlib.algorithms.test.ts';
import { runAdversarialSecurityTests } from './security.adversarial.test.ts';
import { runServerAdversarialTests } from './server.security.test.ts';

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
    { name: 'Transformer', fn: runTransformerTests },
    { name: 'Generator', fn: runGeneratorTests },
    { name: 'Modules & Exports', fn: runModuleSystemTests },
    { name: 'Native Stdlib Algorithms', fn: runNativeStdlibAlgorithmTests },
    { name: 'Language & AST Security', fn: runAdversarialSecurityTests },
    { name: 'Server & OS Sandbox Security', fn: runServerAdversarialTests },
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
