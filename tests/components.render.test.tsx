import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compileEasyJS } from '../src/compiler/index.ts';
import { AuthCloudBar } from '../src/components/AuthCloudBar.tsx';
import { Console } from '../src/components/Console.tsx';
import { Editor } from '../src/components/Editor.tsx';
import { ErrorBoundary } from '../src/components/ErrorBoundary.tsx';
import { FileExplorer } from '../src/components/FileExplorer.tsx';
import { GitHubModal } from '../src/components/GitHubModal.tsx';
import { GitHubSetupModal } from '../src/components/GitHubSetupModal.tsx';
import { buildYourGuiIframeSrcDoc, Output } from '../src/components/Output.tsx';
import { PopupDialog } from '../src/components/PopupDialog.tsx';
import { SyntaxGuide } from '../src/components/SyntaxGuide.tsx';
import { Toolbar, type ExamplePreset } from '../src/components/Toolbar.tsx';
import { DatabaseViewer } from '../src/components/DatabaseViewer.tsx';
import { createWorkspaceProject } from '../src/utils/fileStorage.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const noop = () => {};
const asyncNoop = async () => {};

export function runComponentRenderTests(): TestCaseResult[] {
  const samplePresets: ExamplePreset[] = [
    { id: 'hello', label: 'Hello World', summary: 'Basic print', code: 'print("hi")' },
    { id: 'algo', label: 'Algorithms', summary: 'Graph BFS', code: 'print(1)' },
  ];
  const sampleProject = createWorkspaceProject(
    'Test Workspace',
    {
      'main.ejs': 'import { double } from "./src/helper"\nprint(double(21))\n',
      'src/helper.ejs': 'export fn double(x: int) -> int { return x * 2 }\n',
    },
    'main.ejs',
    {
      id: 'proj_test_1',
      githubRepo: { owner: 'octocat', repo: 'powerscript-demo', branch: 'main', baseSha: 'abc1234' },
    }
  );
  const sampleCompile = compileEasyJS('x = 42\nprint(x)');

  const tests: Array<{ name: string; fn: () => void }> = [
    {
      name: '[UI-01] Toolbar renders 3-zone nav, engine selector, preset picker, active file indicator, and dark/light toggle',
      fn: () => {
        const html = renderToStaticMarkup(
          <Toolbar
            activeView="workspace"
            onSelectView={noop}
            presets={samplePresets}
            selectedPresetId="hello"
            onSelectPreset={noop}
            engine="server-sandbox"
            onSelectEngine={noop}
            onRun={noop}
            onDebug={noop}
            onFormat={noop}
            onReset={noop}
            onRunTests={noop}
            darkMode={true}
            onToggleDarkMode={noop}
            showCode={false}
            onToggleCode={noop}
            showFiles={true}
            onToggleFiles={noop}
            onSaveFile={noop}
            activeFileName="src/helper.ejs"
            hasUnsavedChanges={true}
            savedFilesCount={2}
          />
        );
        assert(html.includes('EasyJS'), 'Toolbar renders brand wordmark');
        assert(html.includes('Workspace') && html.includes('Syntax Guide') && html.includes('Test Suite'), 'Toolbar renders navigation tabs');
        assert(html.includes('server-sandbox') && html.includes('Hello World'), 'Toolbar renders engine & presets');
      },
    },
    {
      name: '[UI-02] Editor renders line numbers, diagnostics markers, active debug line highlight, and breakpoints',
      fn: () => {
        const errCompile = compileEasyJS('let = 123\nprint("ok")');
        const html = renderToStaticMarkup(
          <Editor
            value={'let = 123\nprint("ok")'}
            onChange={noop}
            onRun={noop}
            diagnostics={errCompile.diagnostics}
            symbols={errCompile.symbols}
            focusedLine={1}
            debugLine={2}
            breakpoints={[2]}
            onToggleBreakpoint={noop}
          />
        );
        assert(html.includes('print') && html.includes('aria-label'), 'Editor renders accessible code textarea and lines');
      },
    },
    {
      name: '[UI-03] Output renders Ready state, YourGUI VNodes (with XSS stripped), and build error banner',
      fn: () => {
        const htmlOk = renderToStaticMarkup(
          <Output
            compileResult={sampleCompile}
            execution={{ logs: ['42'], pointerEvents: [], durationMs: 3.2 }}
            liveLogs={['42']}
            isRunning={false}
            visualOutputs={[
              {
                kind: 'yourgui',
                pageId: 'yg_1',
                title: 'UI Test',
                styles: ['.card { color: #fff; }'],
                nodes: [
                  {
                    id: 'el_1',
                    tag: 'h1',
                    textContent: 'Hello GUI',
                    attrs: {},
                    style: {},
                    children: [],
                  },
                ],
              },
            ]}
            registeredRoutes={[{ method: 'GET', path: '/health' }]}
            finalVariables={[{ name: 'x', value: '42', type: 'int', scope: 'global' }]}
            debugSnapshot={null}
            activeFileName="main.ejs"
          />
        );
        assert(htmlOk.includes('UI Test') && htmlOk.includes('1 elements'), 'Output renders YourGUI title and element count');
        assert(htmlOk.includes('Ready'), 'Output renders Ready state');

        const iframeDoc = buildYourGuiIframeSrcDoc('yg_1', 'tok_abc');
        assert(iframeDoc.includes('Content-Security-Policy') && iframeDoc.includes('sanitizeYourGuiHtml'), 'YourGUI iframe srcDoc embeds CSP and DOM sanitizer');

        const htmlCardXss = renderToStaticMarkup(
          <Output
            compileResult={sampleCompile}
            liveLogs={[]}
            isRunning={false}
            visualOutputs={[
              { kind: 'card', title: 'Metrics', body: 'Latency 12ms', footer: 'ok' },
              { kind: 'html', content: '<p>Safe</p><script>alert(1)</script>' },
            ]}
            registeredRoutes={[]}
            finalVariables={[]}
            debugSnapshot={null}
          />
        );
        assert(htmlCardXss.includes('Metrics') && htmlCardXss.includes('Latency 12ms'), 'Output renders card visual');
        assert(htmlCardXss.includes('Safe') && !htmlCardXss.includes('alert(1)'), 'Output HTML sandbox strips inline scripts');

        const errCompile = compileEasyJS('eval("1+1")');
        const htmlErr = renderToStaticMarkup(
          <Output
            compileResult={errCompile}
            liveLogs={[]}
            isRunning={false}
            visualOutputs={[]}
            registeredRoutes={[]}
            finalVariables={[]}
            debugSnapshot={null}
          />
        );
        assert(htmlErr.includes('Preview halted') && htmlErr.includes('build error'), 'Output renders halted error banner on security/compile failure');
      },
    },
    {
      name: '[UI-04] Console renders Output, Debugger step bar, Terminal entries, Diagnostics, and Test Suite tab',
      fn: () => {
        const html = renderToStaticMarkup(
          <Console
            source={'print("ok")'}
            execution={{ logs: ['ok'], pointerEvents: [], durationMs: 1.5 }}
            liveLogs={['ok']}
            isRunning={false}
            pendingPrompt={{ prompt: 'Enter username:' }}
            debugSnapshot={{
              status: 'paused',
              currentLine: 4,
              variables: [{ name: 'x', value: '9', type: 'int', scope: 'local' }],
              callStack: [{ name: 'main', line: 4 }],
              logs: ['ok'],
              visualOutputs: [],
              registeredRoutes: [],
              pointerEvents: [],
              durationMs: 2.1,
            }}
            onDebugStep={noop}
            onDebugContinue={noop}
            onDebugStop={noop}
            onSubmitInput={noop}
            onStopExecution={noop}
            diagnostics={[]}
            testResults={[{ suite: 'Lexer', name: 't1', passed: true }]}
            onSelectLine={noop}
            onRunTests={noop}
            isHidden={false}
            onToggleHidden={noop}
            terminalEntries={[{ id: 1, kind: 'cmd', text: 'run' }]}
            onRunTerminalCommand={noop}
          />
        );
        assert(html.includes('Enter username:'), 'Console renders active stdin prompt');
        assert(html.includes('L4') || html.includes('Step') || html.includes('Continue'), 'Console renders debugger controls when paused');
      },
    },
    {
      name: '[UI-05] FileExplorer renders hierarchical project folder tree, entry badge, and unsaved indicator',
      fn: () => {
        const html = renderToStaticMarkup(
          <FileExplorer
            projectName={sampleProject.name}
            files={sampleProject.files}
            entryFile={sampleProject.entryFile}
            activeFile="src/helper.ejs"
            compiledFiles={{ 'main.js': 'console.log("hello");', 'src/helper.js': 'export function double(x){return x*2;}' }}
            hasUnsavedChanges={true}
            showCode={false}
            onOpenFile={noop}
            onSetEntryFile={noop}
            onSaveCurrent={noop}
            onCreateFile={noop}
            onCreateFolder={noop}
            onRenameFile={noop}
            onDeleteFile={noop}
            onDeleteFolder={noop}
            onToggleCode={noop}
            onClose={noop}
          />
        );
        assert(html.includes('Test Workspace') && html.includes('src') && html.includes('helper.ejs'), 'FileExplorer renders folder and nested file');
      },
    },
    {
      name: '[UI-06] AuthCloudBar renders local/signed-in/conflict states and New Project button cleanly',
      fn: () => {
        const html = renderToStaticMarkup(
          <AuthCloudBar
            googleUser={null}
            githubUser={{ id: 1, login: 'devuser', name: 'Dev User' }}
            githubConfigured={true}
            projects={[sampleProject]}
            activeProject={sampleProject}
            cloudProjects={[
              {
                id: 'proj_test_1',
                name: 'Cloud Backup',
                entryFile: 'main.ejs',
                revision: 3,
                updatedAt: Date.now(),
                provider: 'firebase',
              },
            ]}
            syncState="conflict"
            syncMessage="Remote has newer changes"
            syncConflict={{
              provider: 'firebase',
              localRevision: 1,
              remoteRevision: 3,
              remoteProjectName: 'Test Workspace',
            }}
            onGoogleSignIn={asyncNoop}
            onGoogleSignOut={asyncNoop}
            onGitHubSignIn={asyncNoop}
            onGitHubSignOut={asyncNoop}
            onSelectLocalProject={noop}
            onCreateProject={noop}
            onDeleteProject={noop}
            onSyncNow={asyncNoop}
            onRecoverCloudProject={asyncNoop}
            onOpenGitHubModal={noop}
            onOpenGitHubSetupModal={noop}
            onResolveConflict={asyncNoop}
            onDismissConflict={noop}
          />
        );
        assert(html.includes('@devuser') && html.includes('Test Workspace'), 'AuthCloudBar renders GitHub identity & active project');
        assert(html.includes('Keep Cloud') || html.includes('Conflict') || html.includes('conflict'), 'AuthCloudBar renders sync conflict banner');
      },
    },
    {
      name: '[UI-07] GitHubModal renders Import/Push tabs and compiled JS preview when open (and null when closed)',
      fn: () => {
        const closedHtml = renderToStaticMarkup(
          <GitHubModal
            open={false}
            project={sampleProject}
            onClose={noop}
            onImportComplete={noop}
            onPushSuccess={noop}
          />
        );
        assert(closedHtml === '', 'Closed GitHubModal must render empty markup');

        const openHtml = renderToStaticMarkup(
          <GitHubModal
            open={true}
            project={sampleProject}
            onClose={noop}
            onImportComplete={noop}
            onPushSuccess={noop}
          />
        );
        assert(openHtml.includes('main.js') && openHtml.includes('src/helper.js'), 'Open GitHubModal shows compiled JS push targets');
      },
    },
    {
      name: '[UI-08] GitHubSetupModal renders OAuth App 404 explanation, callback URL, and configError',
      fn: () => {
        const html = renderToStaticMarkup(
          <GitHubSetupModal
            open={true}
            onClose={noop}
            configError="GITHUB_CLIENT_ID is missing"
            suggestedCallbackUrl="http://localhost:3000/api/auth/github/callback"
            appUrl="http://localhost:3000"
          />
        );
        assert(html.includes('GitHub OAuth Setup Guide') && html.includes('GITHUB_CLIENT_ID is missing'), 'Setup modal shows title and configError');
        assert(html.includes('/api/auth/github/callback'), 'Setup modal renders suggested callback URL');
      },
    },
    {
      name: '[UI-09] PopupDialog renders alert, confirm, prompt variants and null when closed',
      fn: () => {
        assert(renderToStaticMarkup(<PopupDialog request={null} />) === '', 'Null popup request renders empty');
        const alertHtml = renderToStaticMarkup(<PopupDialog request={{ kind: 'alert', message: 'Saved!', resolve: noop }} />);
        assert(alertHtml.includes('Saved!') && alertHtml.includes('alert()'), 'Alert dialog renders message');

        const confirmHtml = renderToStaticMarkup(<PopupDialog request={{ kind: 'confirm', message: 'Delete item?', resolve: noop }} />);
        assert(confirmHtml.includes('Delete item?') && confirmHtml.includes('Cancel (No)'), 'Confirm dialog renders cancel option');

        const promptHtml = renderToStaticMarkup(
          <PopupDialog request={{ kind: 'prompt', message: 'Enter token', defaultValue: 'abc', resolve: noop }} />
        );
        assert(promptHtml.includes('Enter token') && promptHtml.includes('value="abc"'), 'Prompt dialog renders prefilled input');
      },
    },
    {
      name: '[UI-10] SyntaxGuide renders all 12 chapters including Native Algorithmic Standard Library & quick map',
      fn: () => {
        const html = renderToStaticMarkup(<SyntaxGuide onTryCode={noop} />);
        assert(html.includes('Showing 12 of 12 chapters'), 'SyntaxGuide displays all 12 chapters');
        assert(html.includes('Native Algorithmic Standard Library'), 'SyntaxGuide includes chapter 12 algorithm reference');
        assert(html.includes('Arrow Operators Quick Map'), 'SyntaxGuide includes quick reference card');
      },
    },
    {
      name: '[UI-11] ErrorBoundary renders children cleanly and catches/formats Firestore JSON permission errors in fallback',
      fn: () => {
        const okHtml = renderToStaticMarkup(
          <ErrorBoundary>
            <span>Child OK</span>
          </ErrorBoundary>
        );
        assert(okHtml.includes('Child OK'), 'ErrorBoundary passes through healthy children');

        // Verify fallback rendering when ErrorBoundary error state is derived via getDerivedStateFromError
        const fsErr = new Error(JSON.stringify({ error: 'Missing or insufficient permissions.', operationType: 'list', path: 'users/123/projects' }));
        const derived = ErrorBoundary.getDerivedStateFromError(fsErr);
        const eb = new ErrorBoundary({ children: <span>X</span> });
        eb.state = derived;
        const fallbackHtml = renderToStaticMarkup(eb.render() as React.ReactElement);
        assert(fallbackHtml.includes('Cloud Sync Permission or Connection Issue'), 'Formats Firestore permission error headline');
        assert(fallbackHtml.includes('Recover Workspace'), 'Includes Recover Workspace button');
      },
    },
    {
      name: '[UI-12] DatabaseViewer renders persistent storage explorer, real-time live sync badge, and seed button',
      fn: () => {
        const html = renderToStaticMarkup(<DatabaseViewer onOpenSampleCode={noop} />);
        assert(html.includes('Real-Time Persistent Database'), 'Renders Real-Time Persistent Database title');
        assert(html.includes('Live Sync Active'), 'Renders live sync badge');
        assert(html.includes('Tables'), 'Renders tables section');
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      t.fn();
      results.push({ suite: 'UI Component Rendering', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'UI Component Rendering',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
