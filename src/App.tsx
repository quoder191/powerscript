import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, AlertCircle, Save, X } from 'lucide-react';
import {
  ASTInterpreter,
  compileEasyJS,
  compileProject,
  disposeActiveBrowserSandbox,
  formatEasyJS,
  normalizeVirtualPath,
  runEasyJSInterpreted,
  runProjectAsync,
  runProjectInterpreted,
  type CompileResult,
  type DebugSnapshot,
  type ExecuteAsyncOptions,
  type GuiEventDispatcher,
  type GuiVNodeSnapshot,
  type RunResult,
  type VisualOutputItem,
} from './compiler/index.ts';
import { runEasyJSProjectServerSandbox } from './compiler/sandboxClient.ts';
import {
  AuthCloudBar,
  type CloudProjectSummary,
  type GitHubUserSummary,
  type SyncConflictInfo,
} from './components/AuthCloudBar.tsx';
import { Console, type TerminalEntry } from './components/Console.tsx';
import { Editor } from './components/Editor.tsx';
import { FileExplorer } from './components/FileExplorer.tsx';
import { GitHubModal } from './components/GitHubModal.tsx';
import { GitHubSetupModal } from './components/GitHubSetupModal.tsx';
import { Output } from './components/Output.tsx';
import { PopupDialog, type PopupRequest } from './components/PopupDialog.tsx';
import { SyntaxGuide } from './components/SyntaxGuide.tsx';
import { DatabaseViewer } from './components/DatabaseViewer.tsx';
import {
  Toolbar,
  type ExamplePreset,
  type ExecutionEngine,
  type WorkspaceTab,
} from './components/Toolbar.tsx';
import { getGlobalRealtimeDb } from './compiler/stdlib/realtimeDb.ts';
import {
  getUserProfile,
  listCloudProjects,
  loadCloudProjectWithFiles,
  saveCloudProjectAtomic,
  signInWithGooglePopup,
  signOutGoogle,
  subscribeGoogleAuth,
  testFirestoreConnection,
  upsertUserProfile,
  type CloudProjectRecord,
} from './lib/firebase.ts';
import {
  createWorkspaceProject,
  loadProjectsWorkspace,
  persistProjectsWorkspace,
  sanitizeFileName,
  sanitizeProjectId,
  toProjectFileMap,
  type WorkspaceProject,
} from './utils/fileStorage.ts';
import { safeParseJsonResponse, tryParseJsonResponse } from './utils/http.ts';
import { runGeneratorTests } from '../tests/generator.test.ts';
import { runLexerTests, type TestCaseResult } from '../tests/lexer.test.ts';
import { runModuleSystemTests } from '../tests/modules.test.ts';
import { runParserTests } from '../tests/parser.test.ts';
import { runAdversarialSecurityTests } from '../tests/security.adversarial.test.ts';
import { runTransformerTests } from '../tests/transformer.test.ts';
import { runNativeStdlibAlgorithmTests } from '../tests/stdlib.algorithms.test.ts';
import { runOopAdvancedTests } from '../tests/oop.advanced.test.ts';
import { runLowLevelPointerTests } from '../tests/lowlevel.pointers.test.ts';
import { runTypeCheckerOptimizerTests } from '../tests/typechecker.optimizer.test.ts';
import { runInterpreterDebuggerTests } from '../tests/interpreter.debugger.test.ts';
import { runCoreStdlibTests } from '../tests/stdlib.core.test.ts';
import { runDeepAlgorithmTests } from '../tests/algorithms.deep.test.ts';
import { runLexerParserEdgeTests } from '../tests/lexer.parser.edge.test.ts';
import { runRealtimeDatabaseTests } from '../tests/database.realtime.test.ts';
import { runBrutalEdgeCompilerTests } from '../tests/brutal.edge.test.ts';

const PRESETS: ExamplePreset[] = [
  {
    id: 'yourgui-site',
    label: 'YourGUI Frontend Website (No HTML)',
    summary: 'Builds a complete styled interactive web app with sections, DOM IDs, button helpers (.innertext, .push, .pop), and live events.',
    code: `# YourGUI: Build Interactive Websites Without Writing HTML
import yourgui from "stdlib/yourgui"

style {
    body {
        background: #0f172a;
        color: #f8fafc;
        font-family: system-ui, Arial, sans-serif;
        padding: 28px;
        max-width: 600px;
    }

    h1 {
        color: #34d399;
        margin: 0 0 8px 0;
    }

    .card {
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 10px;
        padding: 18px;
        margin: 16px 0;
        display: flex;
        flex-direction: column;
        gap: 12px;
    }

    input, select, textarea {
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #475569;
        padding: 10px 12px;
        border-radius: 6px;
        font-size: 14px;
    }

    button {
        background: #2563eb;
        color: #ffffff;
        padding: 10px 18px;
        border: none;
        border-radius: 8px;
        font-weight: 600;
        cursor: pointer;
    }

    button:hover {
        background: #1d4ed8;
    }
}

yourgui.title("My EasyJS Website")
heading("My First Website")
text("Built purely in EasyJS + yourgui using native browser CSS, sections, and button helpers.")

clicks = 0
section("greeting-card", { className: "card" }, () => {
    nameInput = input("Enter your name")
    roleSelect = select(["Developer", "Designer", "Founder"])
    agreeBox = checkbox("Subscribe to updates", true)
    status = text("Waiting for greeting...")

    row(() => {
        submitBtn = button("#greet-btn", "Greet Me")
        resetBtn = button("#reset-btn", "Reset")
        resetBtn.setBg("#475569")

        submitBtn.onclick = fn() {
            clicks = clicks + 1
            who = nameInput.value != "" ? nameInput.value : "Explorer"
            subText = agreeBox.checked ? "Subscribed" : "No emails"
            submitBtn.innerText = "Greeted ({clicks})"
            dom("greeting-output").innertext = "Hello {who} ({roleSelect.value})! [{subText}]"
            print("UI Event:", status.textContent)
        }

        resetBtn.onclick = fn() {
            clicks = 0
            submitBtn.innerText = "Greet Me"
            dom("greeting-output").innertext = "Waiting for greeting..."
        }
    })

    statusNode = text("Waiting for greeting...")
    statusNode.id = "greeting-output"
    status.hide()
})

line()
link("Visit EasyJS Docs Example", "#docs")
`,
  },
  {
    id: 'yourgui-dom-buttons',
    label: 'YourGUI Sections, IDs & Button Stack Helpers',
    summary: 'Demonstrates section("#id") DOM targeting, .push()/.pop()/.innertext button methods, and C++-style comma for/while loops.',
    code: `# YourGUI Section DOM Manipulation + Button Helpers
import yourgui from "stdlib/yourgui"

style {
    body { background: #0f172a; color: #f8fafc; font-family: system-ui; padding: 24px; max-width: 620px; }
    .panel { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; margin-bottom: 14px; }
    button { background: #2563eb; color: #ffffff; border: none; padding: 9px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; }
}

yourgui.title("Task Queue & DOM Sections")
heading("Section DOM Controller")

section("controls", { className: "panel" }, () => {
    actionBtn = button("#queue-btn", "Tasks")
    actionBtn.push("Sync")
    actionBtn.push("Build")
    actionBtn.push("Deploy")

    summary = text("Queue size: {actionBtn.count()}")
    summary.id = "queue-summary"

    row(() => {
        pushBtn = button("Push Task")
        popBtn = button("Pop Task")
        popBtn.setBg("#dc2626")

        taskCount = 3
        pushBtn.onclick = () => {
            taskCount += 1
            actionBtn.push("Job-{taskCount}")
            byId("queue-summary").innertext = "Top: {actionBtn.peek()} | Count: {actionBtn.count()}"
        }

        popBtn.onclick = () => {
            removed = actionBtn.pop()
            byId("queue-summary").innertext = "Popped: {removed} | Remaining: {actionBtn.count()}"
        }
    })
})

section("loop-preview", { className: "panel" }, () => {
    heading("C++ Comma Loop Output", 3)
    for (i = 1, i <= 3, i++):
        text("Item #{i} rendered cleanly")
})
`,
  },
  {
    id: 'cpp-pointers-memory',
    label: 'C++ Pointers, References & Smart Memory',
    summary: 'Demonstrates int* pointers, & references, pass-by-reference swap, new/delete[], unique_ptr/shared_ptr/weak_ptr, and browser location.',
    code: `# Complete C++ Pointer, Reference & Memory Management Syntax
x = 10
y = 25

# Raw pointers & address-of (&)
int* ptr = &x
int** pptr = &ptr
print("x =", x, "| *ptr =", *ptr, "| **pptr =", **pptr)
print("Pointer address:", ptr.addr)
print("Browser location:", ptr.location)

*ptr = 99
print("After *ptr = 99 -> x =", x)

# Pass-by-reference function (&)
fn swap(int& a, int& b):
    temp = a
    a = b
    b = temp

swap(x, y)
print("After swap(x, y) -> x =", x, "| y =", y)

# Dynamic heap allocation: new / delete & new[] / delete[]
int* arr = new int[3]
arr[0] = 11
arr[1] = 22
arr[2] = 33
print("Heap array:", arr[0], *(arr + 1), arr[2], "| sizeof(int):", sizeof(int))
delete[] arr

# C++ Smart Pointers: unique_ptr, shared_ptr, weak_ptr, std::move
u1 = make_unique({ name: "Engine", version: 2 })
print("Arrow deref u1->name:", u1->name)
u2 = std::move(u1)
print("Moved u2->version:", u2->version)

s1 = make_shared(500)
w1 = weak_ptr(s1)
print("shared_ptr deref:", *s1, "| refCount:", s1.use_count(), "| weak expired:", w1.expired())
`,
  },
  {
    id: 'stdlib-scope',
    label: 'Standard Library, Stack & Scope System',
    summary: 'Showcases bare assignments, scope blocks, Core/System/Browser stdlib, and the stack library.',
    code: `# EasyJS Standard Library (Core · Browser · System · Stack) + Scope
print("=== Core Strings, Math & Collections ===")
text = uppercase("hello world")
print(text, "| lower:", lowercase(text), "| len:", length(text))
print("Replace:", replace("Hi EasyJS", "Hi", "Hello"))
print("Split & Join:", join(split("a,b,c", ","), "-"))
print("Reverse:", reverse("hello"), "| Contains 'ell':", contains("hello", "ell"))
print("Random(1..100):", random(1, 100), "| sqrt(25):", sqrt(25))

items = [5, 2, 8, 1, 2]
push(items, 10)
print("Popped:", pop(items))
sort(items)
print("Sorted:", items, "| Unique:", unique(items))
print("First:", first(items), "| Last:", last(items), "| Find 8:", find(items, 8))
print("Filtered > 2:", filter(items, (x) => x > 2))

print("\\n=== Stack Library ===")
arr = stack.array(10, 20, 30)
zeros = stack.list(4, 0)
userDict = stack.dict(["name", "tier"], ["Alex", "Pro"])
merged = stack.merge(userDict, { score: 98 })
print("stack.array:", arr, "| stack.list:", zeros)
print("stack.dict + merge:", merged)

print("\\n=== Scope System ===")
outer = "visible everywhere"
scope localBlock {
  secret = "isolated inside scope"
  print("Inside scope:", secret, "|", outer)
}

print("\\n=== System & Virtual Filesystem ===")
print("Date:", date(), "| Time:", time())
writeFile("notes.txt", "Saved from EasyJS!")
print("Read file:", readFile("notes.txt"))
deleteFile("notes.txt")
`,
  },
  {
    id: 'popups-js',
    label: 'Browser Popups: alert, confirm & prompt',
    summary: 'Displays native-style pop-up dialogs matching exact JavaScript return values (Yes -> true, Cancel -> false/null).',
    code: `# Interactive Popups (Exact JavaScript Behavior)
alert("Welcome to EasyJS! Click OK to continue.")

accepted = confirm("Do you want to enable Pro Mode? (Yes = true, Cancel = false)")
print("confirm() returned:", accepted)

if accepted:
  username = prompt("Enter your developer name:", "Alex")
  if username != null:
    alert("Hello {username}! Pro Mode is now active.")
    print("Registered user:", username)
  else:
    print("prompt() was cancelled -> returned:", username)
else:
  print("User declined Pro Mode.")
`,
  },
  {
    id: 'constructors-conditionals',
    label: 'Constructors & Deep Nested Conditionals',
    summary: 'Multi-level class inheritance constructors (init/constructor/super) combined with deeply nested if/elif/else chains.',
    code: `# Constructors (init/super) + Deeply Nested if/elif/else
class Entity:
  pub kind: str
  init(kind: str):
    self.kind = kind

class AccessPolicy extends Entity {
  pub tier: int
  pub region: str

  init(kind: str, tier: int = 1, region: str = "us") {
    super(kind)
    self.tier = tier
    self.region = region
  }

  pub fn evaluate(score: int, active: bool, overrideFlag: bool) -> str {
    var verdict = "denied"
    if overrideFlag:
      if active:
        verdict = "override-granted"
      else:
        verdict = "override-inactive"
    elif active:
      if self.tier >= 3:
        if score >= 90:
          if self.region == "us":
            verdict = "tier3-us-gold"
          elif self.region == "eu":
            verdict = "tier3-eu-gold"
          else:
            verdict = "tier3-global-gold"
        elif score >= 70:
          verdict = "tier3-silver"
        else:
          verdict = "tier3-low-score"
      elif self.tier == 2:
        verdict = "tier2-standard"
      else:
        verdict = "tier1-basic"
    else:
      verdict = "inactive-user"
    return f"{self.kind}: {verdict}"
  }
}

p1 = new AccessPolicy("Admin", 3, "eu")
p2 = AccessPolicy("Guest", 2, "us")
print(p1.evaluate(95, true, false))
print(p2.evaluate(60, true, false))
print(p1.evaluate(10, false, true))
`,
  },
  {
    id: 'db-server-visual',
    label: 'Built-in DB, HTTP Server & Visual UI',
    summary: 'Imports stdlib modules, persists records to db, defines server routes, and renders cards, tables, and charts.',
    code: `# Modules, Built-in DB, HTTP Server & Visual UI
import math from "stdlib/math"

db.clear("metrics")
db.save("metrics", { module: "Lexer", ms: 2 })
db.save("metrics", { module: "Parser", ms: 4 })
db.save("metrics", { module: "Optimizer", ms: 1 })
rows = db.all("metrics")

server.get("/api/health", (req) => {
  return { ok: true, isPrime17: math.isPrime(17), count: length(rows) }
})
server.start(3000)
resp = server.request("GET", "/api/health")
print("GET /api/health ->", resp)

ui.card("EasyJS Pipeline Report", "isPrime(17) = {math.isPrime(17)} | Factorial(5) = {math.factorial(5)}", "Zero-eval AST Interpreter")
ui.table(rows)
ui.chart("Phase Timing (ms)", [
  { label: "Lexer", value: 2 },
  { label: "Parser", value: 4 },
  { label: "Optimizer", value: 1 },
  { label: "Codegen", value: 3 }
])
`,
  },
  {
    id: 'showcase',
    label: 'Advanced OOP, Traits, Enums & Pointers',
    summary: 'Demonstrates traits, inheritance, smart pointers, algebraic enums, and pipelines.',
    code: `# EasyJS: Clean, Typed, Ownership-Aware Language
trait Describable {
  fn describe() -> str
}

enum Status {
  Active(priority),
  Completed(summary)
}

struct Metrics {
  runs: int = 1,
  score: float = 9.5
}

class Agent {
  pub name: str
  priv level: int = 1

  init(name: str, level: int = 1) {
    self.name = name
    self.level = level
  }
}

class CompilerAgent extends Agent implements Describable {
  pub status: any

  init(name: str, status) {
    super(name, 5)
    self.status = status
  }

  pub fn describe() -> str {
    let label = match self.status {
      Status.Active(p) => f"Active (priority {p})",
      Status.Completed(s) => f"Done: {s}",
      _ => "Idle"
    }
    return f"{self.name} -> {label}"
  }
}

fn main() {
  defer print("Cleanup: main scope exited cleanly")

  let bot = new CompilerAgent("EasyJS Core", Status.Active(1))
  print(bot.describe())

  own buffer = Metrics { runs: 3, score: 9.8 }
  ref view = &buffer
  print("Borrowed struct:", *view)

  shared cache = share([10, 20, 30, 40])
  let mirror = cache.clone()
  print(f"Shared refCount = {refCount(mirror)}")

  let total = 1..=6
    |> filter(fn(n) => n % 2 == 0)
    |> map(fn(n) => n * 10)
    |> sum()
  print(f"Even pipeline sum = {total}")

  drop cache
  print(f"After drop, mirror refCount = {refCount(mirror)}")
}

main()
`,
  },
  {
    id: 'ownership-error',
    label: 'Static Ownership & Type Errors',
    summary: 'Triggers compile-time pointer safety and type diagnostics with caret highlights.',
    code: `# Static Rule & Type Checker catches errors before execution
var age: number = 15
age = "not-a-number"

own secretKey = "API-9942"
own transferred = move secretKey
print(*secretKey)
`,
  },
  {
    id: 'realtime-db',
    label: 'Real-Time Database & Live Queries',
    summary: 'Demonstrates persistent storage (db.*), complex queries, aggregations, atomic rollback transactions, and live reactive subscriptions.',
    code: `# PowerScript Real-Time Database & Live Queries
# Persistent storage with reactive subscriptions, operators, and transactions

# 1. Initialize & Seed Records
db.clear("inventory")
db.saveMany("inventory", [
    { sku: "KB-01", name: "Mechanical Keyboard", price: 120, stock: 15, tag: "hardware" },
    { sku: "MS-02", name: "Wireless Mouse", price: 45, stock: 28, tag: "hardware" },
    { sku: "DP-03", name: "4K Monitor 27in", price: 350, stock: 8, tag: "display" },
    { sku: "CB-04", name: "USB-C Braided Cable", price: 15, stock: 50, tag: "accessory" }
])

# 2. Query with Operators ($gt, $lte, $in, $contains)
hardwareItems = db.find("inventory", { tag: "hardware" })
premiumItems = db.find("inventory", { price: { $gte: 100 } })
cables = db.find("inventory", { name: { $contains: "Cable" } })

# 3. High-Performance Aggregations (sum, avg, min, max, groupBy)
totalInventoryValue = db.sum("inventory", "price")
avgPrice = db.avg("inventory", "price")
maxPrice = db.max("inventory", "price")
tagGroups = db.groupBy("inventory", "tag")

print("--- Inventory Summary ---")
print("Total Items:", db.count("inventory"))
print("Total Catalog Value: $" + toStr(totalInventoryValue))
print("Average Price: $" + toStr(round(avgPrice)))
print("Highest Price: $" + toStr(maxPrice))
print("Hardware count:", length(hardwareItems))
print("Premium (>= $100) count:", length(premiumItems))

# 4. Atomic Transaction & Mutations
db.updateWhere("inventory", { sku: "KB-01" }, { stock: 14 })
updatedKb = db.findOne("inventory", { sku: "KB-01" })
print("Updated KB-01 stock to:", updatedKb.stock)

# 5. Real-Time Change Subscription
unsub = db.subscribe("inventory", (event) => {
    print("[Live Event]", event.type, "on table", event.table)
})

newItem = db.save("inventory", { sku: "HD-05", name: "Studio Headphones", price: 95, stock: 12, tag: "audio" })
print("Saved new item with ID:", newItem.id)
unsub()

print("Open the 'Database' tab in the top navigation to view tables & live activity!")
`,
  },
];

async function executeAllTests(): Promise<TestCaseResult[]> {
  const [
    genResults,
    secResults,
    modResults,
    oopResults,
    lowResults,
    dbgResults,
    coreStdResults,
    algoResults,
    deepAlgoResults,
    edgeResults,
    rtdbResults,
    brutalResults,
  ] = await Promise.all([
    runGeneratorTests(),
    runAdversarialSecurityTests(),
    runModuleSystemTests(),
    runOopAdvancedTests(),
    runLowLevelPointerTests(),
    runInterpreterDebuggerTests(),
    runCoreStdlibTests(),
    runNativeStdlibAlgorithmTests(),
    runDeepAlgorithmTests(),
    runLexerParserEdgeTests(),
    runRealtimeDatabaseTests(),
    runBrutalEdgeCompilerTests(),
  ]);
  return [
    ...runLexerTests(),
    ...runParserTests(),
    ...edgeResults,
    ...runTransformerTests(),
    ...modResults,
    ...genResults,
    ...oopResults,
    ...lowResults,
    ...runTypeCheckerOptimizerTests(),
    ...dbgResults,
    ...coreStdResults,
    ...rtdbResults,
    ...brutalResults,
    ...algoResults,
    ...deepAlgoResults,
    ...secResults,
  ];
}

function findGuiNodeByIdOrLabel(nodes: GuiVNodeSnapshot[], query: string): GuiVNodeSnapshot | null {
  const clean = query.replace(/^#/, '');
  for (const node of nodes) {
    const attrId = typeof node.attrs?.id === 'string' ? node.attrs.id : '';
    if (
      node.id === clean ||
      attrId === clean ||
      (node.textContent && node.textContent.toLowerCase() === clean.toLowerCase())
    ) {
      return node;
    }
    if (Array.isArray(node.children)) {
      const found = findGuiNodeByIdOrLabel(node.children, clean);
      if (found) return found;
    }
  }
  return null;
}

function formatGuiDomTree(nodes: GuiVNodeSnapshot[], depth = 0): string[] {
  const lines: string[] = [];
  const indent = '  '.repeat(depth);
  for (const n of nodes) {
    const attrId = n.attrs?.id ? `#${n.attrs.id}` : `#${n.id}`;
    const cls = n.attrs?.class ? `.${String(n.attrs.class).split(/\s+/).join('.')}` : '';
    const txt = n.textContent ? ` "${n.textContent}"` : '';
    lines.push(`${indent}<${n.tag}${attrId}${cls}>${txt}`);
    if (Array.isArray(n.children) && n.children.length > 0) {
      lines.push(...formatGuiDomTree(n.children, depth + 1));
    }
  }
  return lines;
}

export default function App() {
  const initialWorkspace = useMemo(
    () => loadProjectsWorkspace(PRESETS[0].code),
    []
  );

  const [darkMode, setDarkMode] = useState(true);
  const [activeView, setActiveView] = useState<WorkspaceTab>('workspace');
  const [showCode, setShowCode] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [consoleHidden, setConsoleHidden] = useState(false);
  const [projects, setProjects] = useState<WorkspaceProject[]>(initialWorkspace.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initialWorkspace.activeProjectId);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveDialogName, setSaveDialogName] = useState('my-app.ejs');

  // Auth & Cloud Sync State
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [githubUser, setGitHubUser] = useState<GitHubUserSummary | null>(null);
  const [githubConfigured, setGitHubConfigured] = useState(false);
  const [cloudProjects, setCloudProjects] = useState<CloudProjectSummary[]>([]);
  const [syncState, setSyncState] = useState<'local' | 'saving' | 'synced' | 'conflict' | 'error'>('local');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncConflict, setSyncConflict] = useState<SyncConflictInfo | null>(null);
  const [pendingConflictProject, setPendingConflictProject] = useState<WorkspaceProject | null>(null);
  const [githubModalOpen, setGitHubModalOpen] = useState(false);
  const [gitHubSetupModalOpen, setGitHubSetupModalOpen] = useState(false);
  const [gitHubConfigError, setGitHubConfigError] = useState<string | null>(null);
  const [gitHubSuggestedCallbackUrl, setGitHubSuggestedCallbackUrl] = useState<string>('');

  const [selectedPresetId, setSelectedPresetId] = useState<string>(PRESETS[0].id);
  const [engine, setEngine] = useState<ExecutionEngine>('server-sandbox');
  const [focusedLine, setFocusedLine] = useState<number | null>(null);
  const [breakpoints, setBreakpoints] = useState<number[]>([]);
  const [testResults, setTestResults] = useState<TestCaseResult[]>([]);
  const [runResult, setRunResult] = useState<RunResult>(() => compileEasyJS(''));
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [liveVisuals, setLiveVisuals] = useState<VisualOutputItem[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<{ prompt: string } | null>(null);
  const [popupRequest, setPopupRequest] = useState<PopupRequest | null>(null);
  const [debugSnapshot, setDebugSnapshot] = useState<DebugSnapshot | null>(null);
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([
    {
      id: 1,
      kind: 'out',
      text: 'EasyJS Task Terminal ready. Type "help" for commands (run, save, open, ls, dom, vars, code, hide).',
    },
  ]);

  const inputResolverRef = useRef<{
    resolve: (v: string) => void;
    reject: (e: Error) => void;
  } | null>(null);
  const activePopupDismissRef = useRef<(() => void) | null>(null);
  const activeDebuggerRef = useRef<ASTInterpreter | null>(null);
  const activeRunAbortRef = useRef<AbortController | null>(null);
  const guiDispatcherRef = useRef<GuiEventDispatcher | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const runSeqRef = useRef(0);
  const termSeqRef = useRef(2);

  const appendTerminal = useCallback((kind: TerminalEntry['kind'], text: string) => {
    setTerminalEntries((prev) => [...prev, { id: termSeqRef.current++, kind, text }]);
  }, []);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const activeFilePath = useMemo(() => {
    if (activeProject.files[activeProject.activeFile]) return activeProject.activeFile;
    if (activeProject.files[activeProject.entryFile]) return activeProject.entryFile;
    return Object.keys(activeProject.files)[0] ?? 'main.ejs';
  }, [activeProject]);

  const source = activeProject.files[activeFilePath]?.content ?? '';

  const setSource = useCallback(
    (nextContent: string) => {
      const now = Date.now();
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== activeProject.id) return p;
          return {
            ...p,
            activeFile: activeFilePath,
            updatedAt: now,
            dirty: true,
            files: {
              ...p.files,
              [activeFilePath]: {
                ...(p.files[activeFilePath] ?? { updatedAt: now }),
                content: nextContent,
                updatedAt: now,
              },
            },
          };
        })
      );
    },
    [activeProject.id, activeFilePath]
  );

  const hasUnsavedChanges = Boolean(activeProject.dirty);

  useEffect(() => {
    persistProjectsWorkspace(projects, activeProject.id);
  }, [projects, activeProject.id]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  const activeFileMap = useMemo(() => toProjectFileMap(activeProject), [activeProject]);

  // Live project compilation + active-file symbol inspection
  const liveProjectCompile = useMemo(
    () => compileProject(activeFileMap, activeProject.entryFile),
    [activeFileMap, activeProject.entryFile]
  );

  const activeFileAstCompile = useMemo(() => compileEasyJS(source, { optimize: false }), [source]);

  const liveCompile: CompileResult = useMemo(() => {
    const entryDiagnostics = liveProjectCompile.diagnostics.map((d) =>
      d.file && d.file !== activeFilePath
        ? { ...d, message: `[${d.file}] ${d.message}` }
        : d
    );
    return {
      ...activeFileAstCompile,
      success: liveProjectCompile.success,
      code: liveProjectCompile.code,
      diagnostics: entryDiagnostics,
      securityVerdict: liveProjectCompile.securityVerdict,
      timings: {
        ...activeFileAstCompile.timings,
        totalMs: liveProjectCompile.timings.totalMs,
      },
    };
  }, [activeFileAstCompile, liveProjectCompile, activeFilePath]);

  const refreshCloudProjects = useCallback(
    async (gUser: User | null, ghUser: GitHubUserSummary | null) => {
      const combined: CloudProjectSummary[] = [];
      if (gUser && gUser.emailVerified) {
        try {
          const fbList = await listCloudProjects(gUser.uid);
          for (const item of fbList) {
            combined.push({
              id: item.id,
              name: item.name,
              entryFile: item.entryFile,
              revision: item.revision,
              updatedAt: item.updatedAtMs,
              provider: 'firebase',
              githubRepoLabel: item.githubRepo ? `${item.githubOwner}/${item.githubRepo}` : undefined,
            });
          }
        } catch {
          // Handled cleanly if offline
        }
      }
      if (ghUser) {
        try {
          const res = await fetch('/api/workspace/projects', { credentials: 'same-origin' });
          if (res.ok) {
            const data = await tryParseJsonResponse<{
              projects?: Array<{
                id: string;
                name: string;
                entryFile: string;
                revision: number;
                updatedAt: number;
                githubRepo?: { owner: string; repo: string };
              }>;
            }>(res);
            for (const item of data?.projects ?? []) {
              combined.push({
                id: item.id,
                name: item.name,
                entryFile: item.entryFile,
                revision: item.revision,
                updatedAt: item.updatedAt,
                provider: 'github',
                githubRepoLabel: item.githubRepo
                  ? `${item.githubRepo.owner}/${item.githubRepo.repo}`
                  : undefined,
              });
            }
          }
        } catch {
          // Ignore transient fetch failure
        }
      }
      combined.sort((a, b) => b.updatedAt - a.updatedAt);
      setCloudProjects(combined);
    },
    []
  );

  const syncProjectToCloud = useCallback(
    async (
      targetProject: WorkspaceProject,
      options: { forceOverwrite?: boolean } = {}
    ): Promise<boolean> => {
      if (!googleUser && !githubUser) {
        setSyncState('local');
        return false;
      }

      setSyncState('saving');
      setSyncMessage(null);
      let updatedRevision = targetProject.revision;
      let anySynced = false;

      try {
        if (googleUser && googleUser.emailVerified) {
          const fbRes = await saveCloudProjectAtomic(googleUser, {
            id: targetProject.id,
            name: targetProject.name,
            entryFile: targetProject.entryFile,
            activeFile: targetProject.activeFile,
            expectedRevision:
              options.forceOverwrite || targetProject.revision === 0
                ? undefined
                : targetProject.revision,
            files: targetProject.files,
            githubOwner: targetProject.githubRepo?.owner ?? '',
            githubRepo: targetProject.githubRepo?.repo ?? '',
            githubBranch: targetProject.githubRepo?.branch ?? '',
            githubBaseSha: targetProject.githubRepo?.baseSha ?? '',
          });

          if (!fbRes.ok) {
            const serverProj = fbRes.serverProject as CloudProjectRecord;
            const restored = createWorkspaceProject(
              serverProj.name,
              serverProj.files,
              serverProj.entryFile,
              {
                id: serverProj.id,
                activeFile: serverProj.activeFile,
                revision: serverProj.revision,
                updatedAt: serverProj.updatedAtMs,
                githubRepo:
                  serverProj.githubOwner && serverProj.githubRepo
                    ? {
                        owner: serverProj.githubOwner,
                        repo: serverProj.githubRepo,
                        branch: serverProj.githubBranch || 'main',
                        baseSha: serverProj.githubBaseSha || undefined,
                      }
                    : undefined,
                dirty: false,
              }
            );
            setPendingConflictProject(restored);
            setSyncConflict({
              provider: 'firebase',
              localRevision: targetProject.revision,
              remoteRevision: serverProj.revision,
              remoteProjectName: serverProj.name,
              remoteUpdatedAt: serverProj.updatedAtMs,
            });
            setSyncState('conflict');
            return false;
          }
          updatedRevision = fbRes.revision;
          anySynced = true;
          await upsertUserProfile(googleUser, {
            activeProjectId: targetProject.id,
            githubConnected: Boolean(githubUser),
            githubLogin: githubUser?.login ?? '',
          });
        }

        if (githubUser) {
          const ghRes = await fetch('/api/workspace/projects', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: targetProject.id,
              name: targetProject.name,
              entryFile: targetProject.entryFile,
              activeFile: targetProject.activeFile,
              expectedRevision:
                options.forceOverwrite || targetProject.revision === 0
                  ? undefined
                  : targetProject.revision,
              files: targetProject.files,
              githubRepo: targetProject.githubRepo,
            }),
          });
          const ghData = await safeParseJsonResponse<{
            ok?: boolean;
            conflict?: boolean;
            currentProject?: {
              id: string;
              name: string;
              entryFile: string;
              activeFile: string;
              revision: number;
              updatedAt: number;
              files: Record<string, { content: string; updatedAt: number }>;
              githubRepo?: { owner: string; repo: string; branch: string; baseSha?: string };
            };
            project?: { revision: number };
            error?: string;
          }>(ghRes, '/api/workspace/projects');

          if (ghRes.status === 409 && ghData.conflict && ghData.currentProject) {
            const sp = ghData.currentProject;
            setPendingConflictProject(
              createWorkspaceProject(sp.name, sp.files, sp.entryFile, {
                id: sp.id,
                activeFile: sp.activeFile,
                revision: sp.revision,
                updatedAt: sp.updatedAt,
                githubRepo: sp.githubRepo,
                dirty: false,
              })
            );
            setSyncConflict({
              provider: 'github',
              localRevision: targetProject.revision,
              remoteRevision: sp.revision,
              remoteProjectName: sp.name,
              remoteUpdatedAt: sp.updatedAt,
            });
            setSyncState('conflict');
            return false;
          }

          if (!ghRes.ok) {
            throw new Error(ghData.error || 'GitHub cloud workspace save failed.');
          }
          if (typeof ghData.project?.revision === 'number') {
            updatedRevision = Math.max(updatedRevision, ghData.project.revision);
          }
          anySynced = true;
        }

        if (anySynced) {
          setProjects((prev) =>
            prev.map((p) =>
              p.id === targetProject.id
                ? { ...p, revision: updatedRevision, dirty: false }
                : p
            )
          );
          setSyncState('synced');
          await refreshCloudProjects(googleUser, githubUser);
        }
        return true;
      } catch (err) {
        setSyncState('error');
        setSyncMessage(err instanceof Error ? err.message : 'Cloud sync failed.');
        return false;
      }
    },
    [googleUser, githubUser, refreshCloudProjects]
  );

  // Debounced automatic cloud saving whenever active project has dirty edits
  useEffect(() => {
    if (!activeProject.dirty || (!googleUser && !githubUser) || syncState === 'conflict') {
      return;
    }
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      void syncProjectToCloud(activeProject);
    }, 1800);
    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [activeProject, googleUser, githubUser, syncState, syncProjectToCloud]);

  // Initialize Auth & Cloud Listeners + Initial Run
  useEffect(() => {
    void testFirestoreConnection();

    const loadProvidersAndGitHub = async () => {
      try {
        const [provRes, meRes] = await Promise.all([
          fetch('/api/auth/providers', { credentials: 'same-origin' }),
          fetch('/api/auth/github/me', { credentials: 'same-origin' }),
        ]);
        if (provRes.ok) {
          const provData = await tryParseJsonResponse<{
            githubConfigured?: boolean;
            githubConfigError?: string | null;
            suggestedCallbackUrl?: string;
          }>(provRes);
          if (provData) {
            setGitHubConfigured(Boolean(provData.githubConfigured));
            if (provData.githubConfigError) setGitHubConfigError(provData.githubConfigError);
            if (provData.suggestedCallbackUrl) setGitHubSuggestedCallbackUrl(provData.suggestedCallbackUrl);
          }
        }
        if (meRes.ok) {
          const meData = await tryParseJsonResponse<{
            authenticated?: boolean;
            user?: GitHubUserSummary | null;
          }>(meRes);
          if (meData) {
            setGitHubUser(meData.authenticated && meData.user ? meData.user : null);
          }
        }
      } catch {
        // Offline or server unavailable
      }
    };
    void loadProvidersAndGitHub();

    const unsubGoogle = subscribeGoogleAuth((user) => {
      setGoogleUser(user);
    });

    const onOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; provider?: string; error?: string } | null;
      if (!data || data.provider !== 'github') return;
      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        void fetch('/api/auth/github/me', { credentials: 'same-origin' })
          .then((r) => (r.ok ? tryParseJsonResponse<{ authenticated?: boolean; user?: GitHubUserSummary | null }>(r) : null))
          .then((d) => {
            if (d?.authenticated && d.user) {
              setGitHubUser(d.user);
              appendTerminal('out', `Signed in with GitHub as @${d.user.login}.`);
            }
          })
          .catch(() => {
            setSyncMessage('Unable to verify GitHub session after sign-in.');
            setSyncState('error');
          });
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        setSyncMessage(data.error || 'GitHub authentication failed.');
        setSyncState('error');
      }
    };
    window.addEventListener('message', onOAuthMessage);

    void executeProgram(toProjectFileMap(activeProject), activeProject.entryFile, 'server-sandbox');
    const timer = window.setTimeout(() => {
      void executeAllTests().then((results) => setTestResults(results));
    }, 80);

    return () => {
      unsubGoogle();
      window.removeEventListener('message', onOAuthMessage);
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void refreshCloudProjects(googleUser, githubUser);
    if (googleUser && googleUser.emailVerified) {
      void upsertUserProfile(googleUser, {
        githubConnected: Boolean(githubUser),
        githubLogin: githubUser?.login ?? '',
        activeProjectId: activeProject.id,
      }).catch(() => {});

      // Cross-device recovery check: if user has a remote active project and local workspace is pristine default
      if (activeProject.id === 'default_workspace' && !activeProject.dirty && activeProject.revision === 0) {
        void getUserProfile(googleUser.uid)
          .then(async (prof) => {
            if (prof?.activeProjectId && prof.activeProjectId !== 'default_workspace') {
              const recovered = await loadCloudProjectWithFiles(googleUser.uid, prof.activeProjectId);
              if (recovered) {
                const proj = createWorkspaceProject(
                  recovered.name,
                  recovered.files,
                  recovered.entryFile,
                  {
                    id: recovered.id,
                    activeFile: recovered.activeFile,
                    revision: recovered.revision,
                    updatedAt: recovered.updatedAtMs,
                    githubRepo:
                      recovered.githubOwner && recovered.githubRepo
                        ? {
                            owner: recovered.githubOwner,
                            repo: recovered.githubRepo,
                            branch: recovered.githubBranch || 'main',
                            baseSha: recovered.githubBaseSha || undefined,
                          }
                        : undefined,
                    dirty: false,
                  }
                );
                setProjects((prev) => [proj, ...prev.filter((p) => p.id !== proj.id)]);
                setActiveProjectId(proj.id);
                setSyncState('synced');
              }
            }
          })
          .catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleUser, githubUser]);

  useEffect(() => {
    return () => {
      activeRunAbortRef.current?.abort();
      disposeActiveBrowserSandbox();
    };
  }, []);

  const cancelActiveRun = () => {
    runSeqRef.current += 1;
    guiDispatcherRef.current = null;
    if (activeRunAbortRef.current) {
      activeRunAbortRef.current.abort();
      activeRunAbortRef.current = null;
    }
    disposeActiveBrowserSandbox();
    if (activeDebuggerRef.current) {
      activeDebuggerRef.current.stop();
      activeDebuggerRef.current = null;
    }
    if (inputResolverRef.current) {
      inputResolverRef.current.reject(new Error('Execution stopped by user.'));
      inputResolverRef.current = null;
    }
    if (activePopupDismissRef.current) {
      activePopupDismissRef.current();
      activePopupDismissRef.current = null;
    }
    setPopupRequest(null);
    setPendingPrompt(null);
    setDebugSnapshot(null);
    setIsRunning(false);
  };

  const buildIoOptions = (seq: number, signal?: AbortSignal): ExecuteAsyncOptions => ({
    signal,
    onLog: (line) => {
      if (runSeqRef.current !== seq) return;
      setLiveLogs((prev) => [...prev, line]);
    },
    onVisual: (item) => {
      if (runSeqRef.current !== seq) return;
      setLiveVisuals((prev) => {
        if (item.kind === 'yourgui') {
          const idx = prev.findIndex((v) => v.kind === 'yourgui' && v.pageId === item.pageId);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = item;
            return next;
          }
        }
        return [...prev, item];
      });
    },
    registerGuiDispatcher: (dispatcher) => {
      if (runSeqRef.current === seq) {
        guiDispatcherRef.current = dispatcher;
      }
    },
    onEcho: (promptText, val) => {
      if (runSeqRef.current !== seq) return;
      setLiveLogs((prev) => [...prev, `${promptText || '> '}${val}`]);
    },
    onAlert: (message) =>
      new Promise<void>((resolve) => {
        if (runSeqRef.current !== seq) {
          resolve();
          return;
        }
        const finish = () => {
          activePopupDismissRef.current = null;
          setPopupRequest(null);
          if (runSeqRef.current === seq) {
            setLiveLogs((prev) => [...prev, `[alert] ${message}`]);
          }
          resolve();
        };
        activePopupDismissRef.current = finish;
        setPopupRequest({
          kind: 'alert',
          message,
          resolve: finish,
        });
      }),
    onConfirm: (message) =>
      new Promise<boolean>((resolve) => {
        if (runSeqRef.current !== seq) {
          resolve(false);
          return;
        }
        const finish = (accepted: boolean) => {
          activePopupDismissRef.current = null;
          setPopupRequest(null);
          if (runSeqRef.current === seq) {
            setLiveLogs((prev) => [...prev, `[confirm] ${message} -> ${accepted}`]);
          }
          resolve(accepted);
        };
        activePopupDismissRef.current = () => finish(false);
        setPopupRequest({
          kind: 'confirm',
          message,
          resolve: finish,
        });
      }),
    onPrompt: (message, defaultValue = '') =>
      new Promise<string | null>((resolve) => {
        if (runSeqRef.current !== seq) {
          resolve(null);
          return;
        }
        const finish = (value: string | null) => {
          activePopupDismissRef.current = null;
          setPopupRequest(null);
          if (runSeqRef.current === seq) {
            setLiveLogs((prev) => [
              ...prev,
              `[prompt] ${message} -> ${value === null ? 'null' : JSON.stringify(value)}`,
            ]);
          }
          resolve(value);
        };
        activePopupDismissRef.current = () => finish(null);
        setPopupRequest({
          kind: 'prompt',
          message,
          defaultValue,
          resolve: finish,
        });
      }),
    onBrowser: (url) => {
      if (runSeqRef.current !== seq) return;
      setLiveLogs((prev) => [...prev, `[browser] Ready to open URL: ${url}`]);
    },
    onInput: (promptText) =>
      new Promise<string>((resolve, reject) => {
        if (runSeqRef.current !== seq) {
          reject(new Error('Execution cancelled'));
          return;
        }
        setPendingPrompt({ prompt: promptText });
        inputResolverRef.current = {
          resolve: (val: string) => {
            setLiveLogs((prev) => [...prev, `${promptText || '> '}${val}`]);
            setPendingPrompt(null);
            inputResolverRef.current = null;
            resolve(val);
          },
          reject,
        };
      }),
  });

  const executeProgram = async (
    fileMap: Record<string, string>,
    entryPath: string,
    selectedEngine: ExecutionEngine = engine
  ) => {
    cancelActiveRun();
    const seq = ++runSeqRef.current;
    const controller = new AbortController();
    activeRunAbortRef.current = controller;
    setLiveLogs([]);
    setLiveVisuals([]);
    setIsRunning(true);

    const ioOpts = buildIoOptions(seq, controller.signal);
    const result =
      selectedEngine === 'server-sandbox'
        ? await runEasyJSProjectServerSandbox(fileMap, entryPath, ioOpts)
        : selectedEngine === 'interpreter'
          ? await runProjectInterpreted(fileMap, entryPath, ioOpts)
          : await runProjectAsync(fileMap, entryPath, ioOpts);

    if (runSeqRef.current === seq) {
      if (activeRunAbortRef.current === controller) {
        activeRunAbortRef.current = null;
      }
      const adaptedRunResult: RunResult = {
        ...activeFileAstCompile,
        success: result.success,
        code: result.code,
        diagnostics: result.diagnostics,
        securityVerdict: result.securityVerdict,
        execution: result.execution,
      };
      setRunResult(adaptedRunResult);
      setIsRunning(false);
      setPendingPrompt(null);
    }
  };

  const handleDebug = async () => {
    cancelActiveRun();
    const seq = ++runSeqRef.current;
    setLiveLogs([]);
    setLiveVisuals([]);

    const compiled = compileEasyJS(source, { optimize: false });
    if (!compiled.success) {
      setRunResult(compiled);
      return;
    }

    setIsRunning(true);
    const ioOpts = buildIoOptions(seq);
    const interp = new ASTInterpreter({
      ...ioOpts,
      breakpoints,
      startPaused: true,
      onPause: (snapshot) => {
        if (runSeqRef.current !== seq) return;
        setDebugSnapshot(snapshot);
        setLiveLogs(snapshot.logs);
        setLiveVisuals(snapshot.visualOutputs);
      },
    });
    activeDebuggerRef.current = interp;

    const execution = await interp.execute(compiled.transformedAst);
    if (runSeqRef.current === seq) {
      activeDebuggerRef.current = null;
      setRunResult({ ...compiled, execution });
      setDebugSnapshot(null);
      setIsRunning(false);
      setPendingPrompt(null);
    }
  };

  // --- Nested Multi-File & Project Management ---
  const saveFileAtPath = useCallback(
    (rawPath: string, contentToSave: string = source): string => {
      const cleanPath = sanitizeFileName(rawPath);
      const now = Date.now();
      const updatedProject: WorkspaceProject = {
        ...activeProject,
        activeFile: cleanPath,
        updatedAt: now,
        dirty: true,
        files: {
          ...activeProject.files,
          [cleanPath]: { content: contentToSave, updatedAt: now },
        },
      };
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? updatedProject : p))
      );
      appendTerminal('out', `Saved "${cleanPath}" in project "${activeProject.name}".`);
      if (googleUser || githubUser) {
        void syncProjectToCloud(updatedProject);
      }
      return cleanPath;
    },
    [activeProject, source, appendTerminal, googleUser, githubUser, syncProjectToCloud]
  );

  const handleSaveCurrentFile = useCallback(() => {
    saveFileAtPath(activeFilePath, source);
  }, [saveFileAtPath, activeFilePath, source]);

  const handleCreateFile = (rawPath: string) => {
    const cleanPath = normalizeVirtualPath(sanitizeFileName(rawPath));
    if (activeProject.files[cleanPath]) {
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, activeFile: cleanPath } : p))
      );
      return;
    }
    const starter = cleanPath.endsWith('.json')
      ? '{\n  "name": "config"\n}\n'
      : `# ${cleanPath}\nexport fn hello(name: str = "EasyJS") -> str {\n  return "Hello from " + name\n}\n`;
    const now = Date.now();
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              activeFile: cleanPath,
              updatedAt: now,
              dirty: true,
              files: {
                ...p.files,
                [cleanPath]: { content: starter, updatedAt: now },
              },
            }
          : p
      )
    );
    setFocusedLine(null);
    setShowCode(true);
    appendTerminal('out', `Created "${cleanPath}".`);
  };

  const handleCreateFolder = (folderPath: string) => {
    const cleanFolder = normalizeVirtualPath(folderPath).replace(/\/+$/, '');
    const starterFile = `${cleanFolder}/index.ejs`;
    handleCreateFile(starterFile);
  };

  const handleOpenFile = (path: string) => {
    if (!activeProject.files[path]) return;
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? { ...p, activeFile: path } : p))
    );
    setFocusedLine(null);
    setShowCode(true);
    appendTerminal('out', `Opened "${path}".`);
  };

  const handleSetEntryFile = (path: string) => {
    if (!activeProject.files[path]) return;
    const now = Date.now();
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? { ...p, entryFile: path, updatedAt: now, dirty: true }
          : p
      )
    );
    appendTerminal('out', `Entry file set to "${path}".`);
  };

  const handleRenameFile = (oldPath: string, nextRawPath: string) => {
    const nextPath = normalizeVirtualPath(sanitizeFileName(nextRawPath));
    const entry = activeProject.files[oldPath];
    if (!entry || oldPath === nextPath) return;
    const now = Date.now();
    const nextFiles = { ...activeProject.files };
    delete nextFiles[oldPath];
    nextFiles[nextPath] = { ...entry, updatedAt: now };

    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              entryFile: p.entryFile === oldPath ? nextPath : p.entryFile,
              activeFile: p.activeFile === oldPath ? nextPath : p.activeFile,
              updatedAt: now,
              dirty: true,
              files: nextFiles,
            }
          : p
      )
    );
    appendTerminal('out', `Moved "${oldPath}" -> "${nextPath}".`);
  };

  const handleDeleteFile = (path: string) => {
    const remainingKeys = Object.keys(activeProject.files).filter((k) => k !== path);
    if (remainingKeys.length === 0) return;
    const nextFiles = { ...activeProject.files };
    delete nextFiles[path];
    const now = Date.now();
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              entryFile: p.entryFile === path ? remainingKeys[0] : p.entryFile,
              activeFile: p.activeFile === path ? remainingKeys[0] : p.activeFile,
              updatedAt: now,
              dirty: true,
              files: nextFiles,
            }
          : p
      )
    );
    appendTerminal('out', `Deleted "${path}".`);
  };

  const handleDeleteFolder = (folderPath: string) => {
    const prefix = `${folderPath.replace(/\/+$/, '')}/`;
    const remainingKeys = Object.keys(activeProject.files).filter(
      (k) => !k.startsWith(prefix) && k !== folderPath
    );
    if (remainingKeys.length === 0) return;
    const nextFiles: WorkspaceProject['files'] = {};
    for (const k of remainingKeys) {
      nextFiles[k] = activeProject.files[k];
    }
    const now = Date.now();
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              entryFile: nextFiles[p.entryFile] ? p.entryFile : remainingKeys[0],
              activeFile: nextFiles[p.activeFile] ? p.activeFile : remainingKeys[0],
              updatedAt: now,
              dirty: true,
              files: nextFiles,
            }
          : p
      )
    );
    appendTerminal('out', `Deleted folder "${folderPath}/".`);
  };

  // Global Ctrl/Cmd+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveCurrentFile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveCurrentFile]);

  const handleRun = () => {
    void executeProgram(toProjectFileMap(activeProject), activeProject.entryFile, engine);
  };

  const handleFormat = () => {
    setSource(formatEasyJS(source));
  };

  const handleToggleBreakpoint = (line: number) => {
    setBreakpoints((prev) => {
      const next = prev.includes(line) ? prev.filter((l) => l !== line) : [...prev, line];
      activeDebuggerRef.current?.setBreakpoints(next);
      return next;
    });
  };

  const handleSubmitInput = (val: string) => {
    inputResolverRef.current?.resolve(val);
  };

  const handleSelectPreset = (id: string) => {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setSelectedPresetId(id);
    setFocusedLine(null);
    const now = Date.now();
    const updatedFiles = {
      ...activeProject.files,
      [activeProject.entryFile]: { content: preset.code, updatedAt: now },
    };
    const nextMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(updatedFiles)) nextMap[k] = v.content;
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              activeFile: p.entryFile,
              updatedAt: now,
              dirty: true,
              files: updatedFiles,
            }
          : p
      )
    );
    void executeProgram(nextMap, activeProject.entryFile, engine);
  };

  const handleReset = () => {
    const preset = PRESETS.find((p) => p.id === selectedPresetId) ?? PRESETS[0];
    setSource(preset.code);
    setFocusedLine(null);
    void executeProgram(
      { ...toProjectFileMap(activeProject), [activeFilePath]: preset.code },
      activeProject.entryFile,
      engine
    );
  };

  const handleRunTests = () => {
    setActiveView('tests');
    void executeAllTests().then((results) => setTestResults(results));
  };

  const handleGuiEvent = (
    elementId: string,
    eventType: string,
    payload?: { value?: string; checked?: boolean }
  ) => {
    if (guiDispatcherRef.current) {
      void guiDispatcherRef.current(elementId, eventType, payload);
    }
  };

  const visualOutputs =
    liveVisuals.length > 0 ? liveVisuals : (runResult.execution?.visualOutputs ?? []);

  // --- Terminal Command Dispatcher ---
  const handleRunTerminalCommand = async (rawCmd: string) => {
    appendTerminal('cmd', `$ ${rawCmd}`);
    const parts = rawCmd.trim().split(/\s+/);
    const cmd = (parts[0] ?? '').toLowerCase();
    const argRest = rawCmd.trim().slice(parts[0]?.length ?? 0).trim();

    if (cmd === 'help') {
      appendTerminal(
        'out',
        [
          'Commands:',
          '  run                 Run the active program',
          '  debug               Start step debugger',
          '  format              Format EasyJS source code',
          '  test | tests        Execute all compiler unit tests',
          '  save <name>         Save current code to localStorage & File Explorer',
          '  open <name>         Open saved file from localStorage & preview it',
          '  rm <name>           Delete saved file from localStorage',
          '  ls | files          List saved files in localStorage (or toggle explorer)',
          '  code                Show or hide the code editor',
          '  hide | show         Hide or show the console panel',
          '  vars                List runtime variables',
          '  ptrs                List static & dynamic pointers',
          '  dom [id]            Inspect YourGUI DOM tree or specific element',
          '  click <id|text>     Trigger click on a YourGUI button/element',
          '  db [tables|stats]   Inspect database tables and memory stats',
          '  db all <table>      Print all rows in a table (e.g. db all users)',
          '  db count <table>    Count rows in a table (e.g. db count users)',
          '  db clear <table>    Clear rows in a table (e.g. db clear users)',
          '  db drop <table>     Drop table entirely (e.g. db drop users)',
          '  db export           Export database dump JSON',
          '  location | pwd      Print current browser location URL',
          '  clear | cls         Clear terminal history',
          '  <EasyJS expr>       Evaluate any EasyJS expression or print statement',
        ].join('\n')
      );
      return;
    }

    if (cmd === 'clear' || cmd === 'cls') {
      setTerminalEntries([]);
      return;
    }
    if (cmd === 'run') {
      void executeProgram(toProjectFileMap(activeProject), activeProject.entryFile, engine);
      appendTerminal('out', `Executed project from "${activeProject.entryFile}".`);
      return;
    }
    if (cmd === 'debug') {
      void handleDebug();
      appendTerminal('out', 'Started debugger.');
      return;
    }
    if (cmd === 'format') {
      handleFormat();
      appendTerminal('out', 'Formatted source code.');
      return;
    }
    if (cmd === 'test' || cmd === 'tests') {
      const results = await executeAllTests();
      setTestResults(results);
      const passed = results.filter((r) => r.passed).length;
      appendTerminal('out', `Tests: ${passed}/${results.length} passed.`);
      return;
    }
    if (cmd === 'hide') {
      setConsoleHidden(true);
      return;
    }
    if (cmd === 'show') {
      setConsoleHidden(false);
      return;
    }
    if (cmd === 'code') {
      setShowCode((prev) => !prev);
      appendTerminal('out', !showCode ? 'Code editor visible.' : 'Code editor hidden.');
      return;
    }
    if (cmd === 'files') {
      setShowFiles((prev) => !prev);
      return;
    }
    if (cmd === 'ls') {
      const paths = Object.keys(activeProject.files).sort();
      appendTerminal(
        'out',
        paths
          .map(
            (p) =>
              `${p === activeFilePath ? '* ' : '  '}${p}${p === activeProject.entryFile ? ' [entry]' : ''}`
          )
          .join('\n')
      );
      return;
    }
    if (cmd === 'save') {
      if (!argRest) {
        handleSaveCurrentFile();
      } else {
        saveFileAtPath(argRest, source);
      }
      return;
    }
    if (cmd === 'open') {
      if (!argRest) {
        appendTerminal('err', 'Usage: open <path>');
        return;
      }
      const paths = Object.keys(activeProject.files);
      const match = paths.find(
        (p) =>
          p.toLowerCase() === argRest.toLowerCase() ||
          p.toLowerCase() === sanitizeFileName(argRest).toLowerCase()
      );
      if (!match) {
        appendTerminal('err', `File "${argRest}" not found in project.`);
        return;
      }
      handleOpenFile(match);
      return;
    }
    if (cmd === 'rm') {
      const paths = Object.keys(activeProject.files);
      const match = paths.find(
        (p) =>
          p.toLowerCase() === argRest.toLowerCase() ||
          p.toLowerCase() === sanitizeFileName(argRest).toLowerCase()
      );
      if (!match) {
        appendTerminal('err', `File "${argRest}" not found.`);
        return;
      }
      handleDeleteFile(match);
      return;
    }
    if (cmd === 'vars') {
      const vars = debugSnapshot?.variables ?? runResult.execution?.finalVariables ?? [];
      if (vars.length === 0) {
        appendTerminal('out', 'No variables captured (run with AST Interpreter to inspect).');
      } else {
        appendTerminal('out', vars.map((v) => `${v.name}: ${v.type} = ${v.value}`).join('\n'));
      }
      return;
    }
    if (cmd === 'ptrs') {
      const ptrs = liveCompile.pointers;
      if (ptrs.length === 0) {
        appendTerminal('out', 'No static pointer declarations detected.');
      } else {
        appendTerminal(
          'out',
          ptrs.map((p) => `${p.name} (${p.mode}) state=${p.state} borrows=${p.borrowCount}`).join('\n')
        );
      }
      return;
    }
    if (cmd === 'dom') {
      const gui = visualOutputs.find(
        (v): v is Extract<VisualOutputItem, { kind: 'yourgui' }> => v.kind === 'yourgui'
      );
      if (!gui) {
        appendTerminal('out', 'No active YourGUI DOM tree rendered.');
        return;
      }
      if (argRest) {
        const node = findGuiNodeByIdOrLabel(gui.nodes, argRest);
        if (!node) {
          appendTerminal('err', `No element found matching "${argRest}".`);
        } else {
          appendTerminal('out', formatGuiDomTree([node]).join('\n'));
        }
      } else {
        appendTerminal('out', formatGuiDomTree(gui.nodes).join('\n') || '(empty DOM)');
      }
      return;
    }
    if (cmd === 'click') {
      const gui = visualOutputs.find(
        (v): v is Extract<VisualOutputItem, { kind: 'yourgui' }> => v.kind === 'yourgui'
      );
      if (!gui || !guiDispatcherRef.current) {
        appendTerminal('err', 'No active interactive YourGUI page.');
        return;
      }
      const node = findGuiNodeByIdOrLabel(gui.nodes, argRest);
      if (!node) {
        appendTerminal('err', `Element "${argRest}" not found in YourGUI DOM.`);
        return;
      }
      void guiDispatcherRef.current(node.id, 'click', {});
      appendTerminal('out', `Dispatched click to <${node.tag} #${node.attrs?.id ?? node.id}>.`);
      return;
    }
    if (cmd === 'location' || cmd === 'pwd') {
      appendTerminal(
        'out',
        `Browser location: ${typeof window !== 'undefined' ? window.location.href : 'N/A'}\nActive file: ${activeFilePath} (entry: ${activeProject.entryFile})`
      );
      return;
    }

    if (cmd === 'db') {
      const globalDb = getGlobalRealtimeDb();
      const sub = (parts[1] || '').toLowerCase();
      const targetTable = parts[2] || '';

      if (!sub || sub === 'tables' || sub === 'list') {
        const tables = globalDb.tables();
        if (tables.length === 0) {
          appendTerminal('out', 'Database has no tables yet. Run code with db.save("table", data) or open the Database tab.');
        } else {
          const lines = tables.map((t) => {
            const s = globalDb.schema(t);
            return `  • ${t} (${s.rowCount} rows, ${s.sizeBytes} B, fields: [${s.fields.join(', ')}])`;
          });
          appendTerminal('out', `Database Tables (${tables.length}):\n${lines.join('\n')}`);
        }
        return;
      }
      if (sub === 'stats') {
        const st = globalDb.stats();
        const lines = [
          `Database Stats:`,
          `  Total Tables: ${st.totalTables}`,
          `  Total Rows: ${st.totalRows}`,
          `  Storage Size: ${(st.totalBytes / 1024).toFixed(1)} KB`,
          ...st.tables.map((t) => `  • ${t.name}: ${t.count} rows (${t.sizeBytes} B)`),
        ];
        appendTerminal('out', lines.join('\n'));
        return;
      }
      if (sub === 'all' || sub === 'select') {
        if (!targetTable) {
          appendTerminal('err', 'Usage: db all <table_name>');
          return;
        }
        try {
          const rows = globalDb.all(targetTable);
          appendTerminal('out', `Table '${targetTable}' (${rows.length} rows):\n` + JSON.stringify(rows, null, 2));
        } catch (err) {
          appendTerminal('err', err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (sub === 'count') {
        if (!targetTable) {
          appendTerminal('err', 'Usage: db count <table_name>');
          return;
        }
        try {
          const count = globalDb.count(targetTable);
          appendTerminal('out', `Table '${targetTable}' has ${count} row(s).`);
        } catch (err) {
          appendTerminal('err', err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (sub === 'clear') {
        if (!targetTable) {
          appendTerminal('err', 'Usage: db clear <table_name>');
          return;
        }
        try {
          globalDb.clear(targetTable);
          appendTerminal('out', `Cleared all rows in table '${targetTable}'.`);
        } catch (err) {
          appendTerminal('err', err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (sub === 'drop') {
        if (!targetTable) {
          appendTerminal('err', 'Usage: db drop <table_name>');
          return;
        }
        try {
          globalDb.dropTable(targetTable);
          appendTerminal('out', `Dropped table '${targetTable}'.`);
        } catch (err) {
          appendTerminal('err', err instanceof Error ? err.message : String(err));
        }
        return;
      }
      if (sub === 'export') {
        appendTerminal('out', JSON.stringify(globalDb.export(), null, 2));
        return;
      }
      appendTerminal('err', `Unknown db command 'db ${sub}'. Allowed: db tables, db stats, db all <table>, db count <table>, db clear <table>, db drop <table>, db export.`);
      return;
    }

    // Evaluate arbitrary EasyJS snippet
    const res = await runEasyJSInterpreted(rawCmd);
    if (!res.success) {
      appendTerminal('err', res.diagnostics.map((d) => d.message).join('\n'));
      return;
    }
    if (res.execution?.error) {
      appendTerminal('err', res.execution.error);
      return;
    }
    if (res.execution?.logs.length) {
      appendTerminal('out', res.execution.logs.join('\n'));
    } else if (res.execution?.returnValue !== undefined) {
      appendTerminal('out', String(res.execution.returnValue));
    } else {
      appendTerminal('out', '(ok)');
    }
  };

  const handleGoogleSignIn = async () => {
    const user = await signInWithGooglePopup();
    appendTerminal('out', `Signed in with Google as ${user.email || user.displayName || user.uid}.`);
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogle();
    setGoogleUser(null);
    appendTerminal('out', 'Signed out of Google.');
  };

  const handleGitHubSignIn = async () => {
    const res = await fetch('/api/auth/github/url', { credentials: 'same-origin' });
    const data = await safeParseJsonResponse<{
      url?: string;
      error?: string;
      configError?: string | null;
      suggestedCallbackUrl?: string;
    }>(res, '/api/auth/github/url');
    if (!res.ok || !data.url) {
      if (data.configError || !githubConfigured) {
        if (data.configError) setGitHubConfigError(data.configError);
        if (data.suggestedCallbackUrl) setGitHubSuggestedCallbackUrl(data.suggestedCallbackUrl);
        setGitHubSetupModalOpen(true);
      }
      throw new Error(data.error || 'GitHub OAuth is not available.');
    }
    const popup = window.open(
      data.url,
      'ps_github_oauth',
      'width=600,height=720,resizable=yes,scrollbars=yes'
    );
    if (!popup) {
      throw new Error('Popup blocked by browser. Please allow popups for GitHub sign-in.');
    }
  };

  const handleGitHubSignOut = async () => {
    await fetch('/api/auth/github/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    setGitHubUser(null);
    appendTerminal('out', 'Signed out of GitHub.');
  };

  const handleSelectLocalProject = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setFocusedLine(null);
    void executeProgram(toProjectFileMap(target), target.entryFile, engine);
  };

  const handleCreateProject = (name: string) => {
    const created = createWorkspaceProject(
      name,
      {
        'main.ejs': `import { hello } from "src/greet"\nprint(hello("${name}"))\n`,
        'src/greet.ejs': `export fn hello(projectName: str) -> str {\n  return "Welcome to " + projectName\n}\n`,
      },
      'main.ejs',
      { dirty: true }
    );
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setShowFiles(true);
    setShowCode(true);
    void executeProgram(toProjectFileMap(created), created.entryFile, engine);
  };

  const handleDeleteProject = (projectId: string) => {
    const remaining = projects.filter((p) => p.id !== projectId);
    if (remaining.length === 0) return;
    setProjects(remaining);
    if (activeProject.id === projectId) {
      setActiveProjectId(remaining[0].id);
      void executeProgram(toProjectFileMap(remaining[0]), remaining[0].entryFile, engine);
    }
  };

  const handleRecoverCloudProject = async (summary: CloudProjectSummary) => {
    if (summary.provider === 'firebase' && googleUser) {
      const recovered = await loadCloudProjectWithFiles(googleUser.uid, summary.id);
      if (!recovered) return;
      const proj = createWorkspaceProject(
        recovered.name,
        recovered.files,
        recovered.entryFile,
        {
          id: recovered.id,
          activeFile: recovered.activeFile,
          revision: recovered.revision,
          updatedAt: recovered.updatedAtMs,
          githubRepo:
            recovered.githubOwner && recovered.githubRepo
              ? {
                  owner: recovered.githubOwner,
                  repo: recovered.githubRepo,
                  branch: recovered.githubBranch || 'main',
                  baseSha: recovered.githubBaseSha || undefined,
                }
              : undefined,
          dirty: false,
        }
      );
      setProjects((prev) => [proj, ...prev.filter((p) => p.id !== proj.id)]);
      setActiveProjectId(proj.id);
      setSyncState('synced');
      void executeProgram(toProjectFileMap(proj), proj.entryFile, engine);
      appendTerminal('out', `Recovered "${proj.name}" from Google Cloud (rev ${proj.revision}).`);
      return;
    }

    if (summary.provider === 'github' && githubUser) {
      const res = await fetch('/api/workspace/projects', { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await safeParseJsonResponse<{
        projects?: Array<{
          id: string;
          name: string;
          entryFile: string;
          activeFile: string;
          revision: number;
          updatedAt: number;
          files: Record<string, { content: string; updatedAt: number }>;
          githubRepo?: { owner: string; repo: string; branch: string; baseSha?: string };
        }>;
      }>(res, '/api/workspace/projects');
      const match = (data.projects ?? []).find((p) => p.id === summary.id);
      if (!match) return;
      const proj = createWorkspaceProject(match.name, match.files, match.entryFile, {
        id: match.id,
        activeFile: match.activeFile,
        revision: match.revision,
        updatedAt: match.updatedAt,
        githubRepo: match.githubRepo,
        dirty: false,
      });
      setProjects((prev) => [proj, ...prev.filter((p) => p.id !== proj.id)]);
      setActiveProjectId(proj.id);
      setSyncState('synced');
      void executeProgram(toProjectFileMap(proj), proj.entryFile, engine);
      appendTerminal('out', `Recovered "${proj.name}" from GitHub Workspace (rev ${proj.revision}).`);
    }
  };

  const handleResolveConflict = async (action: 'keep-cloud' | 'overwrite-cloud' | 'save-copy') => {
    if (action === 'keep-cloud' && pendingConflictProject) {
      setProjects((prev) =>
        prev.map((p) => (p.id === pendingConflictProject.id ? pendingConflictProject : p))
      );
      setActiveProjectId(pendingConflictProject.id);
      setSyncConflict(null);
      setPendingConflictProject(null);
      setSyncState('synced');
      void executeProgram(toProjectFileMap(pendingConflictProject), pendingConflictProject.entryFile, engine);
      return;
    }

    if (action === 'overwrite-cloud') {
      setSyncConflict(null);
      setPendingConflictProject(null);
      await syncProjectToCloud(activeProject, { forceOverwrite: true });
      return;
    }

    if (action === 'save-copy') {
      const copyProj = createWorkspaceProject(
        `${activeProject.name} (Local Copy)`,
        activeProject.files,
        activeProject.entryFile,
        {
          id: sanitizeProjectId(`copy_${Date.now()}`),
          activeFile: activeFilePath,
          revision: 0,
          dirty: true,
        }
      );
      const nextList = pendingConflictProject
        ? [copyProj, ...projects.map((p) => (p.id === pendingConflictProject.id ? pendingConflictProject : p))]
        : [copyProj, ...projects];
      setProjects(nextList);
      setActiveProjectId(copyProj.id);
      setSyncConflict(null);
      setPendingConflictProject(null);
      await syncProjectToCloud(copyProj, { forceOverwrite: true });
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <Toolbar
        activeView={activeView}
        onSelectView={setActiveView}
        presets={PRESETS}
        selectedPresetId={selectedPresetId}
        onSelectPreset={handleSelectPreset}
        engine={engine}
        onSelectEngine={setEngine}
        onRun={handleRun}
        onDebug={handleDebug}
        onFormat={handleFormat}
        onReset={handleReset}
        onRunTests={handleRunTests}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        showCode={showCode}
        onToggleCode={() => setShowCode((s) => !s)}
        showFiles={showFiles}
        onToggleFiles={() => setShowFiles((s) => !s)}
        onSaveFile={handleSaveCurrentFile}
        activeFileName={activeFilePath}
        hasUnsavedChanges={hasUnsavedChanges}
        savedFilesCount={Object.keys(activeProject.files).length}
      />

      {activeView === 'workspace' && (
        <AuthCloudBar
          googleUser={googleUser}
          githubUser={githubUser}
          githubConfigured={githubConfigured}
          githubConfigError={gitHubConfigError}
          projects={projects}
          activeProject={activeProject}
          cloudProjects={cloudProjects}
          syncState={syncState}
          syncMessage={syncMessage}
          syncConflict={syncConflict}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
          onGitHubSignIn={handleGitHubSignIn}
          onGitHubSignOut={handleGitHubSignOut}
          onSelectLocalProject={handleSelectLocalProject}
          onCreateProject={handleCreateProject}
          onDeleteProject={handleDeleteProject}
          onSyncNow={async () => {
            await syncProjectToCloud(activeProject);
          }}
          onRecoverCloudProject={handleRecoverCloudProject}
          onOpenGitHubModal={() => setGitHubModalOpen(true)}
          onOpenGitHubSetupModal={() => setGitHubSetupModalOpen(true)}
          onResolveConflict={handleResolveConflict}
          onDismissConflict={() => setSyncConflict(null)}
        />
      )}

      {activeView === 'workspace' && (
        <main className="flex flex-col flex-1 min-h-0">
          <div className="flex flex-1 min-h-0">
            {showFiles && (
              <FileExplorer
                projectName={activeProject.name}
                files={activeProject.files}
                entryFile={activeProject.entryFile}
                activeFile={activeFilePath}
                compiledFiles={liveProjectCompile.compiledFiles}
                hasUnsavedChanges={hasUnsavedChanges}
                showCode={showCode}
                onOpenFile={handleOpenFile}
                onSetEntryFile={handleSetEntryFile}
                onSaveCurrent={handleSaveCurrentFile}
                onCreateFile={handleCreateFile}
                onCreateFolder={handleCreateFolder}
                onRenameFile={handleRenameFile}
                onDeleteFile={handleDeleteFile}
                onDeleteFolder={handleDeleteFolder}
                onToggleCode={() => setShowCode((s) => !s)}
                onClose={() => setShowFiles(false)}
              />
            )}

            {/* Preview-only by default (showCode === false), or split Editor + Preview when Show Code is toggled */}
            <div
              className={`grid flex-1 min-w-0 min-h-0 ${
                showCode ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {showCode && (
                <Editor
                  value={source}
                  onChange={setSource}
                  onRun={handleRun}
                  diagnostics={liveCompile.diagnostics}
                  symbols={liveCompile.symbols}
                  focusedLine={focusedLine}
                  debugLine={debugSnapshot?.status === 'paused' ? debugSnapshot.currentLine : null}
                  breakpoints={breakpoints}
                  onToggleBreakpoint={handleToggleBreakpoint}
                />
              )}
              <Output
                compileResult={liveCompile}
                execution={runResult.execution}
                liveLogs={liveLogs}
                isRunning={isRunning}
                visualOutputs={visualOutputs}
                registeredRoutes={
                  debugSnapshot?.registeredRoutes ?? runResult.execution?.registeredRoutes ?? []
                }
                finalVariables={runResult.execution?.finalVariables ?? []}
                debugSnapshot={debugSnapshot}
                activeFileName={activeFilePath}
                onGuiEvent={handleGuiEvent}
              />
            </div>
          </div>

          <Console
            source={source}
            execution={runResult.execution}
            liveLogs={liveLogs}
            isRunning={isRunning}
            pendingPrompt={pendingPrompt}
            debugSnapshot={debugSnapshot}
            onDebugStep={() => activeDebuggerRef.current?.step()}
            onDebugContinue={() => activeDebuggerRef.current?.continue()}
            onDebugStop={cancelActiveRun}
            onSubmitInput={handleSubmitInput}
            onStopExecution={cancelActiveRun}
            diagnostics={liveCompile.diagnostics}
            testResults={testResults}
            onSelectLine={(line) => {
              setFocusedLine(line);
              setShowCode(true);
            }}
            onRunTests={() => void executeAllTests().then((results) => setTestResults(results))}
            isHidden={consoleHidden}
            onToggleHidden={() => setConsoleHidden((h) => !h)}
            terminalEntries={terminalEntries}
            onRunTerminalCommand={handleRunTerminalCommand}
          />
        </main>
      )}

      {activeView === 'guide' && (
        <SyntaxGuide
          onTryCode={(code) => {
            setSource(code);
            setFocusedLine(null);
            setActiveView('workspace');
            void executeProgram(
              { ...toProjectFileMap(activeProject), [activeFilePath]: code },
              activeProject.entryFile,
              engine
            );
          }}
        />
      )}

      {activeView === 'tests' && (
        <main className="flex-1 overflow-auto p-8 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                  Compiler Test Suite
                </h1>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {testResults.filter((t) => t.passed).length} passed ·{' '}
                  {testResults.filter((t) => !t.passed).length} failed ·{' '}
                  {testResults.length} total assertions
                </p>
              </div>
              <button
                type="button"
                onClick={() => void executeAllTests().then((results) => setTestResults(results))}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer whitespace-nowrap shrink-0"
              >
                Run All Tests
              </button>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
              {testResults.map((t, idx) => (
                <div key={idx} className="flex items-start justify-between gap-4 px-4 py-3 text-xs">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {t.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="text-slate-500 dark:text-slate-400">{t.suite}</div>
                      <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {t.name}
                      </div>
                      {t.error && (
                        <div className="mt-1 font-mono text-red-600 dark:text-red-400">
                          {t.error}
                        </div>
                      )}
                    </div>
                  </div>
                  <span
                    className={`font-mono font-semibold shrink-0 ${
                      t.passed
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {t.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </main>
      )}

      {activeView === 'database' && (
        <main className="flex-1 overflow-hidden flex flex-col">
          <DatabaseViewer
            onOpenSampleCode={() => {
              setSelectedPresetId('realtime-db');
              const preset = PRESETS.find((p) => p.id === 'realtime-db');
              if (preset) {
                setSource(preset.code);
                saveFileAtPath(activeFilePath, preset.code);
              }
              setActiveView('workspace');
            }}
          />
        </main>
      )}

      {/* Save File Dialog (when saving an untitled preset to localStorage) */}
      {saveDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-file-dialog-title"
            className="w-full max-w-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2
                id="save-file-dialog-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Save File to Local Storage
              </h2>
              <button
                type="button"
                onClick={() => setSaveDialogOpen(false)}
                aria-label="Close save dialog"
                className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!saveDialogName.trim()) return;
                saveFileAtPath(saveDialogName, source);
                setSaveDialogOpen(false);
                setShowFiles(true);
              }}
              className="p-4 space-y-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="save-filename-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  File path (accessible in File Explorer)
                </label>
                <input
                  id="save-filename-input"
                  type="text"
                  value={saveDialogName}
                  onChange={(e) => setSaveDialogName(e.target.value)}
                  autoFocus
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-emerald-600"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSaveDialogOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save File
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <GitHubModal
        open={githubModalOpen}
        project={activeProject}
        onClose={() => setGitHubModalOpen(false)}
        onImportComplete={(imported) => {
          const newProj = createWorkspaceProject(
            imported.name,
            imported.files,
            imported.entryFile,
            {
              id: sanitizeProjectId(`gh_${imported.owner}_${imported.repo}`),
              githubRepo: {
                owner: imported.owner,
                repo: imported.repo,
                branch: imported.branch,
                baseSha: imported.baseSha,
              },
              dirty: true,
            }
          );
          setProjects((prev) => [newProj, ...prev.filter((p) => p.id !== newProj.id)]);
          setActiveProjectId(newProj.id);
          setShowFiles(true);
          setShowCode(true);
          void executeProgram(toProjectFileMap(newProj), newProj.entryFile, engine);
          void syncProjectToCloud(newProj, { forceOverwrite: true });
          appendTerminal(
            'out',
            `Imported ${imported.owner}/${imported.repo}@${imported.branch} (${Object.keys(newProj.files).length} files).`
          );
        }}
        onPushSuccess={(updatedLink) => {
          setProjects((prev) =>
            prev.map((p) =>
              p.id === activeProject.id
                ? { ...p, githubRepo: updatedLink, dirty: true }
                : p
            )
          );
          appendTerminal(
            'out',
            `Pushed transpiled JavaScript to ${updatedLink.owner}/${updatedLink.repo}@${updatedLink.branch} (${updatedLink.baseSha.slice(0, 7)}).`
          );
        }}
      />

      <GitHubSetupModal
        open={gitHubSetupModalOpen}
        onClose={() => setGitHubSetupModalOpen(false)}
        configError={gitHubConfigError}
        suggestedCallbackUrl={gitHubSuggestedCallbackUrl}
      />

      <PopupDialog request={popupRequest} />
    </div>
  );
}
