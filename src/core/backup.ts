import { COLLECTIONS, type Revision, type Snapshot } from './types';

export interface Backup { app: 'master'; version: 1; exportedAt: string; data: Snapshot; history: Revision[]; blobs?: { id: string; type: string; data: string }[]; }

export const makeBackup = (data: Snapshot, history: Revision[], blobs: Backup['blobs'] = []): Backup => ({ app: 'master', version: 1, exportedAt: new Date().toISOString(), data, history, blobs });

const isRecord = (r: any) => r && typeof r.id === 'string' && typeof r.createdAt === 'string' && typeof r.updatedAt === 'string' && typeof r.rev === 'number';
const REQUIRED: Record<string, (r: any) => boolean> = {
  projects: (r) => typeof r.name === 'string' && Array.isArray(r.stems),
  entries: (r) => typeof r.raw === 'string' && typeof r.text === 'string' && [r.items, r.taskIds, r.issueIds, r.alsoProjectIds].every(Array.isArray),
  tasks: (r) => typeof r.title === 'string' && ['todo', 'doing', 'done'].includes(r.status),
  issues: (r) => typeof r.title === 'string' && Array.isArray(r.entryIds),
  techs: (r) => typeof r.name === 'string' && Array.isArray(r.steps) && Array.isArray(r.projectIds),
  sessions: (r) => Array.isArray(r.steps) && Array.isArray(r.log) && ['active', 'paused', 'done'].includes(r.status),
  knowledge: (r) => typeof r.body === 'string' && ['verified', 'experimental', 'hypothesis'].includes(r.level) && Array.isArray(r.entryIds),
};

/** Проверяет файл целиком до любой записи в базу. */
export function parseBackup(json: string): Backup {
  let b: any;
  try { b = JSON.parse(json); } catch { throw new Error('Файл не читается как JSON.'); }
  if (b?.app !== 'master' || b.version !== 1 || !b.data) throw new Error('Это не резервная копия «МАСТЕР» версии 1.');
  // Копии первой версии не содержат технологий и сессий — это нормально.
  for (const c of COLLECTIONS) if (b.data[c] === undefined) b.data[c] = [];
  for (const c of COLLECTIONS)
    if (!Array.isArray(b.data[c]) || !b.data[c].every((r: any) => isRecord(r) && REQUIRED[c](r))) throw new Error(`Повреждён раздел «${c}». Импорт отменён.`);
  b.blobs = Array.isArray(b.blobs) ? b.blobs.filter((x: any) => x && typeof x.id === 'string' && typeof x.data === 'string') : [];
  b.history = Array.isArray(b.history) ? b.history.filter((h: any) => h && typeof h.id === 'string' && typeof h.recordId === 'string' && h.before) : [];
  return b as Backup;
}

/** Объединение: побеждает более новая версия, вытесненная локальная сохраняется в историю. */
export function mergeBackup(local: Snapshot, incoming: Backup) {
  const data = {} as any;
  const history: Revision[] = [...incoming.history];
  let added = 0, updated = 0;
  for (const c of COLLECTIONS) {
    const mine = new Map<string, any>((local[c] as any[]).map((r) => [r.id, r] as [string, any]));
    data[c] = [];
    for (const r of incoming.data[c] as any[]) {
      const own = mine.get(r.id);
      if (!own) { data[c].push(r); added++; }
      else if (r.updatedAt > own.updatedAt && !own.purged) {
        data[c].push(r); updated++;
        history.push({ id: `import-${r.id}-${own.updatedAt}`, at: new Date().toISOString(), collection: c, recordId: r.id, before: own, reason: 'импорт' });
      }
    }
  }
  const purged = new Set(COLLECTIONS.flatMap((c) => (local[c] as any[]).filter((r) => r.purged).map((r) => r.id)));
  return { data: data as Snapshot, history: history.filter((h) => !purged.has(h.recordId)), added, updated };
}
