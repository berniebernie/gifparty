import type { ProjectMeta, StopMotionFrame } from '../types/stopmotion';

const DB_NAME = 'stopframe-studio-db';
const DB_VERSION = 1;
const STORE_PROJECT = 'project';
const KEY_FRAMES = 'frames';
const KEY_META = 'meta';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECT)) {
        db.createObjectStore(STORE_PROJECT);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveFrames(frames: StopMotionFrame[]): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECT, 'readwrite');
      tx.objectStore(STORE_PROJECT).put(frames, KEY_FRAMES);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Storage quota or private mode; silently skip persistence
  }
}

export async function loadFrames(): Promise<StopMotionFrame[] | null> {
  try {
    const db = await openDb();
    const result = await new Promise<StopMotionFrame[] | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECT, 'readonly');
      const req = tx.objectStore(STORE_PROJECT).get(KEY_FRAMES);
      req.onsuccess = () => resolve(req.result as StopMotionFrame[] | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return Array.isArray(result) ? result : null;
  } catch {
    return null;
  }
}

export async function saveProjectMeta(meta: ProjectMeta): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECT, 'readwrite');
      tx.objectStore(STORE_PROJECT).put(meta, KEY_META);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore persistence errors
  }
}

export async function loadProjectMeta(): Promise<ProjectMeta | null> {
  try {
    const db = await openDb();
    const result = await new Promise<ProjectMeta | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECT, 'readonly');
      const req = tx.objectStore(STORE_PROJECT).get(KEY_META);
      req.onsuccess = () => resolve(req.result as ProjectMeta | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result ?? null;
  } catch {
    return null;
  }
}

export async function clearProjectStorage(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECT, 'readwrite');
      tx.objectStore(STORE_PROJECT).delete(KEY_FRAMES);
      tx.objectStore(STORE_PROJECT).delete(KEY_META);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}
