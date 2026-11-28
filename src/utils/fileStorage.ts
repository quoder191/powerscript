import { normalizeVirtualPath, validateVirtualPath } from '../compiler/module-fs.ts';

export interface SavedWorkspaceFile {
  id: string;
  name: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceFileEntry {
  content: string;
  updatedAt: number;
  language?: string;
}

export interface WorkspaceGitHubLink {
  owner: string;
  repo: string;
  branch: string;
  baseSha?: string;
}

export interface WorkspaceProject {
  id: string;
  name: string;
  entryFile: string;
  activeFile: string;
  revision: number;
  updatedAt: number;
  files: Record<string, WorkspaceFileEntry>;
  githubRepo?: WorkspaceGitHubLink;
  dirty?: boolean;
}

const FILES_STORAGE_KEY = 'easyjs_saved_files_v1';
const ACTIVE_FILE_STORAGE_KEY = 'easyjs_active_file_v1';
const WORKSPACE_PROJECTS_KEY = 'easyjs_workspace_projects_v1';
const ACTIVE_PROJECT_ID_KEY = 'easyjs_active_project_v1';

export function sanitizeFileName(raw: string): string {
  const preCleaned = raw.trim().replace(/[<>:"\\|?*\x00-\x1f]/g, '_');
  const check = validateVirtualPath(preCleaned);
  if (check.ok) {
    const clean = check.path;
    const base = clean.split('/').pop() ?? clean;
    if (base.includes('.')) return clean;
    return `${clean}.ejs`;
  }
  const cleaned = preCleaned.replace(/\//g, '_');
  if (!cleaned) return 'untitled.ejs';
  if (cleaned.includes('.')) return cleaned;
  return `${cleaned}.ejs`;
}

export function sanitizeProjectId(raw?: string): string {
  const base = (raw ?? '').trim().replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  return base || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function loadSavedFiles(): SavedWorkspaceFile[] {
  try {
    const raw = window.localStorage.getItem(FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedWorkspaceFile =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.content === 'string'
    );
  } catch {
    return [];
  }
}

export function persistSavedFiles(files: SavedWorkspaceFile[]): boolean {
  try {
    window.localStorage.setItem(FILES_STORAGE_KEY, JSON.stringify(files));
    return true;
  } catch {
    return false;
  }
}

export function loadActiveFileId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_FILE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function persistActiveFileId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_FILE_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_FILE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

export function createSavedFileRecord(name: string, content: string): SavedWorkspaceFile {
  const now = Date.now();
  return {
    id: `file_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: sanitizeFileName(name),
    content,
    createdAt: now,
    updatedAt: now,
  };
}

export function toProjectFileMap(project: WorkspaceProject): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, entry] of Object.entries(project.files)) {
    out[path] = entry.content;
  }
  return out;
}

export function createWorkspaceProject(
  name: string,
  files: Record<string, string | { content: string; updatedAt?: number; language?: string }>,
  entryFile = 'main.ejs',
  extra: Partial<Omit<WorkspaceProject, 'files' | 'name' | 'entryFile'>> = {}
): WorkspaceProject {
  const now = Date.now();
  const normalizedFiles: Record<string, WorkspaceFileEntry> = {};
  for (const [rawPath, val] of Object.entries(files)) {
    const check = validateVirtualPath(rawPath);
    if (!check.ok) continue;
    if (typeof val === 'string') {
      normalizedFiles[check.path] = { content: val, updatedAt: now };
    } else if (val && typeof val.content === 'string') {
      normalizedFiles[check.path] = {
        content: val.content,
        updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : now,
        language: val.language,
      };
    }
  }

  const allPaths = Object.keys(normalizedFiles);
  if (allPaths.length === 0) {
    normalizedFiles['main.ejs'] = { content: 'print("Hello EasyJS!")\n', updatedAt: now };
  }

  let resolvedEntry = 'main.ejs';
  try {
    const candidate = normalizeVirtualPath(entryFile);
    if (Object.prototype.hasOwnProperty.call(normalizedFiles, candidate)) {
      resolvedEntry = candidate;
    } else {
      resolvedEntry = Object.keys(normalizedFiles)[0];
    }
  } catch {
    resolvedEntry = Object.keys(normalizedFiles)[0];
  }

  let resolvedActive = resolvedEntry;
  if (extra.activeFile) {
    try {
      const candidateActive = normalizeVirtualPath(extra.activeFile);
      if (Object.prototype.hasOwnProperty.call(normalizedFiles, candidateActive)) {
        resolvedActive = candidateActive;
      }
    } catch {
      // Keep resolvedEntry
    }
  }

  return {
    id: sanitizeProjectId(extra.id),
    name: name.trim() || 'Untitled Project',
    entryFile: resolvedEntry,
    activeFile: resolvedActive,
    revision: typeof extra.revision === 'number' && extra.revision >= 0 ? extra.revision : 0,
    updatedAt: typeof extra.updatedAt === 'number' ? extra.updatedAt : now,
    files: normalizedFiles,
    githubRepo: extra.githubRepo,
    dirty: extra.dirty,
  };
}

export function loadProjectsWorkspace(defaultStarterCode: string): {
  projects: WorkspaceProject[];
  activeProjectId: string;
} {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed
          .filter((item): item is WorkspaceProject => Boolean(item && typeof item === 'object' && 'files' in item))
          .map((p) =>
            createWorkspaceProject(p.name || 'Workspace', p.files || {}, p.entryFile || 'main.ejs', {
              id: p.id,
              activeFile: p.activeFile,
              revision: typeof p.revision === 'number' ? p.revision : 0,
              updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
              githubRepo: p.githubRepo,
              dirty: p.dirty,
            })
          );
        if (valid.length > 0) {
          const savedActiveId = window.localStorage.getItem(ACTIVE_PROJECT_ID_KEY);
          const activeProjectId =
            savedActiveId && valid.some((p) => p.id === savedActiveId) ? savedActiveId : valid[0].id;
          return { projects: valid, activeProjectId };
        }
      }
    }
  } catch {
    // Fall through to migration / default
  }

  // Migrate legacy flat saved files automatically on first upgrade
  const legacyFiles = loadSavedFiles();
  if (legacyFiles.length > 0) {
    const fileMap: Record<string, WorkspaceFileEntry> = {};
    for (const f of legacyFiles) {
      const cleanPath = sanitizeFileName(f.name);
      fileMap[cleanPath] = {
        content: f.content,
        updatedAt: f.updatedAt || Date.now(),
      };
    }
    const legacyActiveId = loadActiveFileId();
    const matchedActive = legacyActiveId
      ? legacyFiles.find((f) => f.id === legacyActiveId)
      : legacyFiles[0];
    const entryPath = matchedActive ? sanitizeFileName(matchedActive.name) : Object.keys(fileMap)[0];
    const migrated = createWorkspaceProject('Migrated Workspace', fileMap, entryPath, {
      id: 'default_workspace',
      activeFile: entryPath,
      revision: 0,
    });
    persistProjectsWorkspace([migrated], migrated.id);
    return { projects: [migrated], activeProjectId: migrated.id };
  }

  const starterProject = createWorkspaceProject(
    'My EasyJS Project',
    {
      'main.ejs': defaultStarterCode,
      'helper.ejs': `# Sibling module in the same folder — import using just "helper"
export fn formatBanner(title: str) -> str {
  return "✨ " + title
}
`,
    },
    'main.ejs',
    {
      id: 'default_workspace',
      activeFile: 'main.ejs',
      revision: 0,
      dirty: false,
    }
  );
  persistProjectsWorkspace([starterProject], starterProject.id);
  return { projects: [starterProject], activeProjectId: starterProject.id };
}

export function persistProjectsWorkspace(projects: WorkspaceProject[], activeProjectId: string): boolean {
  try {
    window.localStorage.setItem(WORKSPACE_PROJECTS_KEY, JSON.stringify(projects));
    window.localStorage.setItem(ACTIVE_PROJECT_ID_KEY, activeProjectId);
    return true;
  } catch {
    return false;
  }
}
