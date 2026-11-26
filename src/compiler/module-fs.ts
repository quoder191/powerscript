export interface VirtualTreeNode {
  type: 'folder' | 'file';
  name: string;
  path: string;
  children?: VirtualTreeNode[];
}

export type PathValidationResult =
  | { ok: true; path: string }
  | { ok: false; error: string };

const BLOCKED_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_VIRTUAL_PATH_DEPTH = 32;
const MAX_VIRTUAL_PATH_LENGTH = 512;
const MAX_VIRTUAL_SEGMENT_LENGTH = 255;

export const SUPPORTED_SOURCE_EXTENSIONS = [
  '.ejs',
  '.easy',
  '.js',
  '.mjs',
  '.ts',
  '.json',
] as const;

export const TRANSPILABLE_EXTENSIONS = new Set(['.ejs', '.easy', '.js', '.mjs', '.ts']);

export function validateVirtualPath(
  rawPath: string,
  options: { allowDirectory?: boolean } = {}
): PathValidationResult {
  if (typeof rawPath !== 'string') {
    return { ok: false, error: 'Invalid path: path must be a string.' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: false, error: 'Invalid path: path cannot be empty.' };
  }
  if (trimmed.length > MAX_VIRTUAL_PATH_LENGTH) {
    return { ok: false, error: `Invalid path: exceeds maximum length (${MAX_VIRTUAL_PATH_LENGTH}).` };
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: 'SecurityError: Path contains illegal control or null characters.' };
  }
  if (/^[a-zA-Z]:/.test(trimmed)) {
    return { ok: false, error: 'SecurityError: Windows drive paths are forbidden in virtual filesystem.' };
  }

  const slashNormalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
  const rawSegments = slashNormalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');

  if (rawSegments.length === 0) {
    return options.allowDirectory
      ? { ok: true, path: '' }
      : { ok: false, error: 'Invalid path: empty relative path.' };
  }

  if (rawSegments.length > MAX_VIRTUAL_PATH_DEPTH) {
    return {
      ok: false,
      error: `Path depth limit exceeded: maximum ${MAX_VIRTUAL_PATH_DEPTH} nested folders supported.`,
    };
  }

  for (const seg of rawSegments) {
    if (seg === '..') {
      return { ok: false, error: `SecurityError: Directory traversal ('..') is forbidden in virtual path '${rawPath}'.` };
    }
    if (seg.length > MAX_VIRTUAL_SEGMENT_LENGTH) {
      return { ok: false, error: `Invalid path segment '${seg}': exceeds ${MAX_VIRTUAL_SEGMENT_LENGTH} characters.` };
    }
    if (BLOCKED_PATH_SEGMENTS.has(seg)) {
      return { ok: false, error: `SecurityError: Reserved path segment '${seg}' is forbidden.` };
    }
  }

  return { ok: true, path: rawSegments.join('/') };
}

export function normalizeVirtualPath(rawPath: string): string {
  const res = validateVirtualPath(rawPath);
  if (!res.ok) {
    throw new Error(res.error);
  }
  return res.path;
}

export function isSafeVirtualPath(rawPath: string): boolean {
  return validateVirtualPath(rawPath).ok;
}

export function dirnameVirtual(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

export function basenameVirtual(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}

export function joinVirtualPath(...parts: string[]): string {
  const raw = parts
    .map((p) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  if (!raw) return '';
  return normalizeVirtualPath(raw);
}

export function resolveRelativeVirtualPath(
  fromFilePath: string,
  specifier: string
): PathValidationResult {
  if (typeof specifier !== 'string' || /[\x00-\x1f\x7f]/.test(specifier)) {
    return { ok: false, error: `SecurityError: Illegal module specifier '${specifier}'.` };
  }
  const baseDir = dirnameVirtual(fromFilePath);
  const stack = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const rawParts = specifier.replace(/\\/g, '/').split('/');

  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) {
        return {
          ok: false,
          error: `Module resolution escaped project root: '${specifier}' imported from '${fromFilePath}'.`,
        };
      }
      stack.pop();
      continue;
    }
    if (BLOCKED_PATH_SEGMENTS.has(part)) {
      return {
        ok: false,
        error: `SecurityError: Reserved segment '${part}' forbidden in module specifier '${specifier}'.`,
      };
    }
    stack.push(part);
  }

  if (stack.length === 0) {
    return {
      ok: false,
      error: `Invalid module specifier '${specifier}' from '${fromFilePath}'.`,
    };
  }
  if (stack.length > MAX_VIRTUAL_PATH_DEPTH) {
    return {
      ok: false,
      error: `Module path depth exceeds maximum (${MAX_VIRTUAL_PATH_DEPTH} folders).`,
    };
  }
  return { ok: true, path: stack.join('/') };
}

export function toRelativeEsmSpecifier(fromFilePath: string, toFilePath: string): string {
  const fromParts = dirnameVirtual(fromFilePath).split('/').filter(Boolean);
  const toParts = toFilePath.replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }

  const ups = fromParts.length - common;
  const relParts = [
    ...(ups === 0 ? ['.'] : Array.from({ length: ups }, () => '..')),
    ...toParts.slice(common),
  ];
  return relParts.join('/');
}

export function getFileExtension(filePath: string): string {
  const base = basenameVirtual(filePath);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

export function stripFileExtension(filePath: string): string {
  const ext = getFileExtension(filePath);
  return ext ? filePath.slice(0, filePath.length - ext.length) : filePath;
}

export function toJsOutputPath(filePath: string): string {
  const normalized = normalizeVirtualPath(filePath);
  const ext = getFileExtension(normalized);
  if (ext === '.js' || ext === '.mjs' || ext === '.json') {
    return normalized;
  }
  if (ext === '.ejs' || ext === '.easy' || ext === '.ts') {
    return normalized.slice(0, normalized.length - ext.length) + '.js';
  }
  return `${normalized}.js`;
}

export function buildFolderTree(paths: Iterable<string>): VirtualTreeNode[] {
  interface MutableFolder {
    type: 'folder';
    name: string;
    path: string;
    folders: Map<string, MutableFolder>;
    files: VirtualTreeNode[];
  }

  const root: MutableFolder = {
    type: 'folder',
    name: '',
    path: '',
    folders: new Map(),
    files: [],
  };

  for (const raw of paths) {
    const check = validateVirtualPath(raw);
    if (!check.ok) continue;
    const parts = check.path.split('/');
    let cursor = root;

    for (let i = 0; i < parts.length; i++) {
      const segment = parts[i];
      const currentPath = parts.slice(0, i + 1).join('/');
      if (i === parts.length - 1) {
        cursor.files.push({
          type: 'file',
          name: segment,
          path: currentPath,
        });
      } else {
        let next = cursor.folders.get(segment);
        if (!next) {
          next = {
            type: 'folder',
            name: segment,
            path: currentPath,
            folders: new Map(),
            files: [],
          };
          cursor.folders.set(segment, next);
        }
        cursor = next;
      }
    }
  }

  const finalize = (folder: MutableFolder): VirtualTreeNode[] => {
    const folderNodes: VirtualTreeNode[] = Array.from(folder.folders.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((sub) => ({
        type: 'folder',
        name: sub.name,
        path: sub.path,
        children: finalize(sub),
      }));

    const fileNodes = [...folder.files].sort((a, b) => a.name.localeCompare(b.name));
    return [...folderNodes, ...fileNodes];
  };

  return finalize(root);
}
