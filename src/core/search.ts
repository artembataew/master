import { dayKey, parsePeriod } from './dates';
import { mentioned } from './projects';
import { tokens } from './text';
import type { Collection, DataMap, Snapshot } from './types';

export interface Hit { collection: Exclude<Collection, 'projects' | 'sessions'>; id: string; score: number; at: string; }

export const live = <T extends { deletedAt?: string }>(list: T[]) => list.filter((x) => !x.deletedAt);

export function textOf(collection: Collection, r: DataMap[Collection]): string {
  const x = r as any;
  if (collection === 'entries') return `${x.text} ${x.raw}`;
  if (collection === 'tasks') return `${x.title} ${x.note ?? ''}`;
  if (collection === 'issues') return `${x.title} ${x.resolution ?? ''}`;
  if (collection === 'techs') return `${x.name} ${x.aliases} ${(x.steps as any[]).map((s) => `${s.title} ${s.description} ${s.notes}`).join(' ')}`;
  if (collection === 'knowledge') return `${x.title} ${x.body}`;
  return x.name;
}

/** Поиск по обычной фразе: основы слов, проект и период («штамп на прошлой неделе»). */
export function search(data: Snapshot, query: string, now = new Date(), only?: Hit['collection'][]): Hit[] {
  const period = parsePeriod(query, now);
  const projects = mentioned(query, live(data.projects));
  const periodWords = new Set(tokens('позавчера на прошлой неделе этой эту за'));
  const q = [...new Set(tokens(query))].filter((t) => !period || !periodWords.has(t));
  if (!q.length && !period) return [];
  const hits: Hit[] = [];
  for (const collection of only ?? (['techs', 'knowledge', 'entries', 'tasks', 'issues'] as const)) {
    for (const r of live(data[collection] as DataMap[typeof collection][])) {
      const day = dayKey(new Date(r.createdAt));
      if (period && (day < period.from || day > period.to)) continue;
      const words = tokens(textOf(collection, r));
      const pids = [(r as any).projectId, ...((r as any).alsoProjectIds ?? [])];
      const inProject = projects.filter((p) => pids.includes(p.id));
      let matched = 0;
      for (const t of q) {
        const viaText = words.some((w) => w === t || (t.length >= 4 && w.startsWith(t)) || (w.length >= 4 && t.startsWith(w)));
        const viaProject = inProject.some((p) => tokens(p.name).includes(t) || p.stems.some((s) => t.startsWith(s) || s.startsWith(t)));
        if (viaText) matched += 1;
        else if (viaProject) matched += 0.7;
      }
      const score = q.length ? matched / q.length : 1;
      if (score >= 0.5) hits.push({ collection, id: r.id, score, at: r.createdAt });
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.at.localeCompare(a.at));
}
