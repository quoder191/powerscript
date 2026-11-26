import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { normalizeVirtualPath } from '../compiler/module-fs.ts';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let googleProvider: GoogleAuthProvider | null = null;

function isValidFirebaseConfig(cfg: typeof firebaseConfig): boolean {
  return Boolean(
    cfg &&
      typeof cfg.projectId === 'string' &&
      cfg.projectId &&
      cfg.projectId !== 'remixed-project-id' &&
      typeof cfg.apiKey === 'string' &&
      cfg.apiKey &&
      typeof cfg.firestoreDatabaseId === 'string' &&
      cfg.firestoreDatabaseId
  );
}

export function isFirebaseConfigured(): boolean {
  return isValidFirebaseConfig(firebaseConfig);
}

if (isValidFirebaseConfig(firebaseConfig)) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
}

export { app, auth, db };

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{ ok: boolean; offline: boolean; error?: string }> {
  if (!db) {
    return { ok: false, offline: true, error: 'Firebase configuration is unavailable.' };
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, offline: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const offline = message.includes('the client is offline');
    if (offline) {
      console.error('Please check your Firebase configuration.');
    }
    return { ok: false, offline, error: message };
  }
}

export function subscribeGoogleAuth(callback: (user: User | null) => void): () => void {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGooglePopup(): Promise<User> {
  if (!auth || !googleProvider) {
    throw new Error('Google sign-in is not configured in firebase-applet-config.json.');
  }
  const credential = await signInWithPopup(auth, googleProvider);
  if (!credential.user.emailVerified) {
    throw new Error('Google account email must be verified to use cloud workspace synchronization.');
  }
  await upsertUserProfile(credential.user, {});
  return credential.user;
}

export async function signOutGoogle(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export interface CloudProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  entryFile: string;
  activeFile: string;
  revision: number;
  contentHash: string;
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  githubBaseSha: string;
  files: Record<string, { content: string; updatedAt: number }>;
  updatedAtMs: number;
}

function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  return cleaned || `proj_${Date.now()}`;
}

export async function computeDeterministicId(input: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 32);
    }
  } catch {
    // Fallback below
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `f_${(h >>> 0).toString(16)}_${input.length}`;
}

export async function computeFilesContentHash(files: Record<string, { content: string }>): Promise<string> {
  const canonical = JSON.stringify(
    Object.keys(files)
      .sort()
      .map((path) => [path, files[path]?.content ?? ''])
  );
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(canonical);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback hash below
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h_${(hash >>> 0).toString(16)}_${canonical.length}`;
}

function timestampToMs(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

export async function upsertUserProfile(
  user: User,
  patch: {
    githubConnected?: boolean;
    githubLogin?: string;
    activeProjectId?: string;
  }
): Promise<void> {
  if (!db) return;
  const uid = sanitizeFirestoreId(user.uid);
  const path = `users/${uid}/private/profile`;
  const profileRef = doc(db, 'users', uid, 'private', 'profile');

  try {
    const existingSnap = await getDoc(profileRef);
    const displayName = (user.displayName ?? '').slice(0, 120);
    const email = (user.email ?? '').slice(0, 256);
    const photoURL = (user.photoURL ?? '').slice(0, 512);

    if (!existingSnap.exists()) {
      await setDoc(profileRef, {
        uid,
        displayName,
        email,
        photoURL,
        githubConnected: Boolean(patch.githubConnected ?? false),
        githubLogin: (patch.githubLogin ?? '').slice(0, 80),
        activeProjectId: (patch.activeProjectId ?? '').slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        email,
        photoURL,
        updatedAt: serverTimestamp(),
      };
      if (patch.githubConnected !== undefined) {
        updatePayload.githubConnected = Boolean(patch.githubConnected);
      }
      if (patch.githubLogin !== undefined) {
        updatePayload.githubLogin = patch.githubLogin.slice(0, 80);
      }
      if (patch.activeProjectId !== undefined) {
        updatePayload.activeProjectId = patch.activeProjectId.slice(0, 128);
      }
      await updateDoc(profileRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getUserProfile(uidRaw: string): Promise<{
  activeProjectId?: string;
  githubConnected?: boolean;
  githubLogin?: string;
} | null> {
  if (!db) return null;
  const uid = sanitizeFirestoreId(uidRaw);
  const path = `users/${uid}/private/profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      activeProjectId: typeof data.activeProjectId === 'string' ? data.activeProjectId : undefined,
      githubConnected: typeof data.githubConnected === 'boolean' ? data.githubConnected : undefined,
      githubLogin: typeof data.githubLogin === 'string' ? data.githubLogin : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCloudProjects(uidRaw: string): Promise<Omit<CloudProjectRecord, 'files'>[]> {
  if (!db) return [];
  const uid = sanitizeFirestoreId(uidRaw);
  const colPath = `users/${uid}/projects`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'projects'));
    const list: Omit<CloudProjectRecord, 'files'>[] = [];
    for (const docSnap of snap.docs) {
      const d = docSnap.data() as Record<string, unknown>;
      list.push({
        id: String(d.id || docSnap.id),
        ownerId: String(d.ownerId || uid),
        name: String(d.name || 'Untitled Project'),
        entryFile: String(d.entryFile || 'main.ejs'),
        activeFile: String(d.activeFile || d.entryFile || 'main.ejs'),
        revision: typeof d.revision === 'number' ? d.revision : 1,
        contentHash: String(d.contentHash || ''),
        githubOwner: String(d.githubOwner || ''),
        githubRepo: String(d.githubRepo || ''),
        githubBranch: String(d.githubBranch || ''),
        githubBaseSha: String(d.githubBaseSha || ''),
        updatedAtMs: timestampToMs(d.updatedAt),
      });
    }
    return list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function loadCloudProjectWithFiles(
  uidRaw: string,
  projectIdRaw: string
): Promise<CloudProjectRecord | null> {
  if (!db) return null;
  const uid = sanitizeFirestoreId(uidRaw);
  const projectId = sanitizeFirestoreId(projectIdRaw);
  const projectPath = `users/${uid}/projects/${projectId}`;

  let projectData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'projects', projectId));
    if (!snap.exists()) return null;
    projectData = snap.data() as Record<string, unknown>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, projectPath);
  }

  const filesPath = `${projectPath}/files`;
  const files: Record<string, { content: string; updatedAt: number }> = {};
  try {
    const filesSnap = await getDocs(collection(db, 'users', uid, 'projects', projectId, 'files'));
    for (const fDoc of filesSnap.docs) {
      const fd = fDoc.data() as Record<string, unknown>;
      if (typeof fd.path === 'string' && typeof fd.content === 'string') {
        files[fd.path] = {
          content: fd.content,
          updatedAt: timestampToMs(fd.updatedAt),
        };
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, filesPath);
  }

  return {
    id: String(projectData.id || projectId),
    ownerId: String(projectData.ownerId || uid),
    name: String(projectData.name || 'Untitled Project'),
    entryFile: String(projectData.entryFile || 'main.ejs'),
    activeFile: String(projectData.activeFile || projectData.entryFile || 'main.ejs'),
    revision: typeof projectData.revision === 'number' ? projectData.revision : 1,
    contentHash: String(projectData.contentHash || ''),
    githubOwner: String(projectData.githubOwner || ''),
    githubRepo: String(projectData.githubRepo || ''),
    githubBranch: String(projectData.githubBranch || ''),
    githubBaseSha: String(projectData.githubBaseSha || ''),
    files,
    updatedAtMs: timestampToMs(projectData.updatedAt),
  };
}

export type SaveCloudProjectResult =
  | { ok: true; revision: number; contentHash: string }
  | { ok: false; conflict: true; serverProject: CloudProjectRecord };

export async function saveCloudProjectAtomic(
  user: User,
  project: {
    id: string;
    name: string;
    entryFile: string;
    activeFile: string;
    expectedRevision?: number;
    files: Record<string, { content: string }>;
    githubOwner?: string;
    githubRepo?: string;
    githubBranch?: string;
    githubBaseSha?: string;
  }
): Promise<SaveCloudProjectResult> {
  if (!db) {
    throw new Error('Firebase Firestore is not configured.');
  }
  const firestore = db;
  const uid = sanitizeFirestoreId(user.uid);
  const projectId = sanitizeFirestoreId(project.id);
  const projectDocPath = `users/${uid}/projects/${projectId}`;
  const projectRef = doc(firestore, 'users', uid, 'projects', projectId);

  const normalizedEntry = normalizeVirtualPath(project.entryFile).slice(0, 256);
  const normalizedActive = normalizeVirtualPath(project.activeFile || project.entryFile).slice(0, 256);
  const cleanFiles: Record<string, { content: string }> = {};
  for (const [rawPath, entry] of Object.entries(project.files)) {
    const cleanPath = normalizeVirtualPath(rawPath).slice(0, 512);
    const content = typeof entry?.content === 'string' ? entry.content.slice(0, 400_000) : '';
    cleanFiles[cleanPath] = { content };
  }

  const contentHash = await computeFilesContentHash(cleanFiles);

  let existingSnap;
  try {
    existingSnap = await getDoc(projectRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, projectDocPath);
  }

  let nextRevision = 1;
  const existingFileIds = new Set<string>();

  if (existingSnap.exists()) {
    const existingData = existingSnap.data() as Record<string, unknown>;
    const serverRevision = typeof existingData.revision === 'number' ? existingData.revision : 1;
    if (project.expectedRevision !== undefined && serverRevision !== project.expectedRevision) {
      const serverProject = await loadCloudProjectWithFiles(uid, projectId);
      if (serverProject) {
        return { ok: false, conflict: true, serverProject };
      }
    }
    nextRevision = serverRevision + 1;

    try {
      const existingFilesSnap = await getDocs(
        collection(firestore, 'users', uid, 'projects', projectId, 'files')
      );
      for (const fDoc of existingFilesSnap.docs) {
        existingFileIds.add(fDoc.id);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `${projectDocPath}/files`);
    }
  }

  const fileOps: Array<{
    fileId: string;
    path: string;
    content: string;
    existed: boolean;
  }> = [];
  const nextFileIds = new Set<string>();

  for (const [filePath, entry] of Object.entries(cleanFiles)) {
    const fileId = await computeDeterministicId(filePath);
    nextFileIds.add(fileId);
    fileOps.push({
      fileId,
      path: filePath,
      content: entry.content,
      existed: existingFileIds.has(fileId),
    });
  }

  const deletedFileIds = Array.from(existingFileIds).filter((fid) => !nextFileIds.has(fid));

  const MAX_BATCH_OPS = 400;
  let currentBatch = writeBatch(firestore);
  let opCount = 0;

  const commitBatchIfNeeded = async (force = false) => {
    if (opCount === 0) return;
    if (force || opCount >= MAX_BATCH_OPS) {
      try {
        await currentBatch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, projectDocPath);
      }
      currentBatch = writeBatch(firestore);
      opCount = 0;
    }
  };

  const projectFields = {
    name: (project.name || 'Untitled Project').trim().slice(0, 120) || 'Untitled Project',
    entryFile: normalizedEntry,
    activeFile: normalizedActive,
    revision: nextRevision,
    contentHash: contentHash.slice(0, 128),
    githubOwner: (project.githubOwner ?? '').slice(0, 100),
    githubRepo: (project.githubRepo ?? '').slice(0, 120),
    githubBranch: (project.githubBranch ?? '').slice(0, 120),
    githubBaseSha: (project.githubBaseSha ?? '').slice(0, 64),
    updatedAt: serverTimestamp(),
  };

  if (!existingSnap.exists()) {
    currentBatch.set(projectRef, {
      id: projectId,
      ownerId: uid,
      ...projectFields,
      createdAt: serverTimestamp(),
    });
  } else {
    currentBatch.update(projectRef, projectFields);
  }
  opCount += 1;

  for (const fop of fileOps) {
    const fileRef = doc(firestore, 'users', uid, 'projects', projectId, 'files', fop.fileId);
    if (fop.existed) {
      currentBatch.update(fileRef, {
        path: fop.path,
        content: fop.content,
        updatedAt: serverTimestamp(),
      });
    } else {
      currentBatch.set(fileRef, {
        id: fop.fileId,
        ownerId: uid,
        projectId,
        path: fop.path,
        content: fop.content,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    opCount += 1;
    await commitBatchIfNeeded(false);
  }

  for (const delId of deletedFileIds) {
    currentBatch.delete(doc(firestore, 'users', uid, 'projects', projectId, 'files', delId));
    opCount += 1;
    await commitBatchIfNeeded(false);
  }

  await commitBatchIfNeeded(true);

  return { ok: true, revision: nextRevision, contentHash };
}

export async function deleteCloudProject(uidRaw: string, projectIdRaw: string): Promise<void> {
  if (!db) return;
  const firestore = db;
  const uid = sanitizeFirestoreId(uidRaw);
  const projectId = sanitizeFirestoreId(projectIdRaw);
  const projectPath = `users/${uid}/projects/${projectId}`;

  try {
    const filesSnap = await getDocs(collection(firestore, 'users', uid, 'projects', projectId, 'files'));
    const MAX_BATCH_OPS = 400;
    let batch = writeBatch(firestore);
    let count = 0;
    for (const fDoc of filesSnap.docs) {
      batch.delete(fDoc.ref);
      count += 1;
      if (count >= MAX_BATCH_OPS) {
        await batch.commit();
        batch = writeBatch(firestore);
        count = 0;
      }
    }
    batch.delete(doc(firestore, 'users', uid, 'projects', projectId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, projectPath);
  }
}

export { deleteDoc };
