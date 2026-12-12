/** Локальное хранилище IndexedDB. Каждое изменение сохраняет прежнюю версию в history. */
import { DEFAULT_PROJECTS } from './projects';
import { COLLECTIONS, type Collection, type Revision, type Snapshot, type Write } from './types';

const DB_NAME = 'master-workshop';
const STORES = [...COLLECTIONS, 'history'] as const;
const VERSION = 2;
let dbPromise: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    // Миграция только ДОБАВЛЯЕТ хранилища: проекты, записи, задачи и история v1 остаются нетронутыми.
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (db.objectStoreNames.contains(name)) continue;
        const s = db.createObjectStore(name, { keyPath: 'id' });
        if (name === 'history') s.createIndex('recordId', 'recordId');
      }
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
    };
    req.onsuccess = () => { req.result.onversionchange = () => req.result.close(); resolve(req.result); };
    req.onerror = () => { dbPromise = undefined; reject(req.error); };
  }));
}

const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
const result = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function loadAll(): Promise<Snapshot> {
  const db = await open();
  const tx = db.transaction([...COLLECTIONS], 'readonly');
  const lists = await Promise.all(COLLECTIONS.map((c) => result(tx.objectStore(c).getAll())));
  const data = Object.fromEntries(COLLECTIONS.map((c, i) => [c, lists[i]])) as unknown as Snapshot;
  // Стандартные проекты, появившиеся после первой версии, добавляются один раз (удалённые не воскресают).
  const missing = DEFAULT_PROJECTS.filter((d) => data.projects.length && !data.projects.some((p) => p.id === d.id));
  if (missing.length) {
    const at = new Date().toISOString();
    const add = missing.map((p) => ({ collection: 'projects' as const, record: { ...p, createdAt: at, updatedAt: at, rev: 1 } }));
    await commit(add, 'новые стандартные проекты');
    data.projects = [...data.projects, ...add.map((s) => s.record)];
  }
  if (!data.projects.length) {
    const at = new Date(0).toISOString();
    const seed = DEFAULT_PROJECTS.map((p) => ({ collection: 'projects' as const, record: { ...p, createdAt: at, updatedAt: at, rev: 1 } }));
    await commit(seed, 'начальные проекты');
    data.projects = seed.map((s) => s.record);
  }
  return data;
}

/** Атомарная запись: либо сохранится всё, либо ничего. */
export async function commit(writes: Write[], reason: string): Promise<void> {
  if (!writes.length) return;
  const db = await open();
  const tx = db.transaction([...STORES], 'readwrite');
  for (const w of writes) {
    const store = tx.objectStore(w.collection);
    const get = store.get(w.record.id);
    get.onsuccess = () => {
      if (get.result) tx.objectStore('history').put({ id: crypto.randomUUID(), at: new Date().toISOString(), collection: w.collection, recordId: w.record.id, before: get.result, reason } satisfies Revision);
      store.put(w.record);
    };
  }
  await done(tx);
}

export async function revisions(recordId: string): Promise<Revision[]> {
  const db = await open();
  const list = await result(db.transaction('history').objectStore('history').index('recordId').getAll(recordId));
  return (list as Revision[]).sort((a, b) => b.at.localeCompare(a.at));
}

/** Безвозвратное удаление: остаётся только «надгробие» без содержимого, история стирается. */
export async function purge(items: { collection: Collection; id: string }[]): Promise<void> {
  const db = await open();
  const tx = db.transaction([...STORES], 'readwrite');
  for (const { collection, id } of items) {
    const store = tx.objectStore(collection);
    const get = store.get(id);
    get.onsuccess = () => {
      const r = get.result;
      if (!r) return;
      const now = new Date().toISOString();
      const empty: Record<Collection, object> = {
        projects: { name: '', stems: [], kind: 'product' },
        entries: { raw: '', text: '', summary: '', items: [], alsoProjectIds: [], taskIds: [], issueIds: [], source: 'text', processedBy: 'local' },
        tasks: { title: '', status: 'done' }, issues: { title: '', status: 'resolved', entryIds: [] },
        knowledge: { title: '', body: '', level: 'hypothesis', entryIds: [] },
        techs: { name: '', projectIds: [], aliases: '', steps: [], level: 'experimental' },
        sessions: { techId: '', techName: '', techRev: 0, steps: [], index: 0, doneIds: [], skippedIds: [], status: 'done', startedAt: now, log: [] },
      };
      const photos: string[] = [...(r.photos ?? []), ...((r.steps ?? []).flatMap((s: any) => s.photos ?? []))];
      for (const b of photos) tx.objectStore('blobs').delete(b);
      store.put({ ...empty[collection], id, createdAt: r.createdAt, updatedAt: now, deletedAt: r.deletedAt ?? now, purged: true, rev: r.rev + 1 });
    };
    const cursor = tx.objectStore('history').index('recordId').openCursor(IDBKeyRange.only(id));
    cursor.onsuccess = () => { const c = cursor.result; if (c) { c.delete(); c.continue(); } };
  }
  await done(tx);
}

export async function dumpHistory(): Promise<Revision[]> {
  const db = await open();
  return result(db.transaction('history').objectStore('history').getAll()) as Promise<Revision[]>;
}

/** Применяет подготовленный импорт одной транзакцией. */
export async function importData(data: Snapshot, history: Revision[], replace: boolean, blobs: { id: string; type: string; data: string }[] = []): Promise<void> {
  await loadBlobs(blobs);
  const db = await open();
  const tx = db.transaction([...STORES], 'readwrite');
  if (replace) for (const s of STORES) tx.objectStore(s).clear();
  for (const c of COLLECTIONS) for (const r of data[c]) tx.objectStore(c).put(r);
  for (const h of history) tx.objectStore('history').put(h);
  await done(tx);
}

/* ---------- Фотографии ---------- */
export interface Blobby { id: string; type: string; data: Blob; }

/** Сжимает фото до 1280 px, чтобы база на телефоне не раздувалась. */
export async function savePhoto(file: File): Promise<string> {
  let blob: Blob = file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('сжатие'))), 'image/jpeg', 0.82));
  } catch { /* не удалось сжать — сохраняем как есть */ }
  const id = crypto.randomUUID();
  const db = await open();
  const tx = db.transaction('blobs', 'readwrite');
  tx.objectStore('blobs').put({ id, type: blob.type, data: blob } satisfies Blobby);
  await done(tx);
  return id;
}
export async function getPhoto(id: string): Promise<Blob | undefined> {
  const db = await open();
  return (await result(db.transaction('blobs').objectStore('blobs').get(id)) as Blobby | undefined)?.data;
}
export async function dumpBlobs(): Promise<{ id: string; type: string; data: string }[]> {
  const db = await open();
  const all = (await result(db.transaction('blobs').objectStore('blobs').getAll())) as Blobby[];
  return Promise.all(all.map(async (b) => ({ id: b.id, type: b.type, data: await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(b.data); }) })));
}
function dataUrlToBlob(url: string, type: string): Blob {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
export async function loadBlobs(list: { id: string; type: string; data: string }[]): Promise<void> {
  if (!list.length) return;
  const db = await open();
  const blobs = await Promise.all(list.map(async (b) => ({ id: b.id, type: b.type, data: dataUrlToBlob(b.data, b.type) })));
  const tx = db.transaction('blobs', 'readwrite');
  for (const b of blobs) tx.objectStore('blobs').put(b);
  await done(tx);
}
