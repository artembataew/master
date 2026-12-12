import { mentioned } from './projects';
import { live } from './search';
import { stem, tokens } from './text';
import type { Project, Tech } from './types';

/** Слова-«шум» запроса на запуск. */
const NOISE = new Set(['начина', 'начну', 'начнем', 'буду', 'будем', 'сейчас', 'запуска', 'запущу', 'приступа', 'приступлю', 'продолжа', 'вчерашн', 'сегодняшн', 'работ', 'процесс', 'технолог', 'опять', 'снова', 'давай', 'пойд', 'поехал', 'стартую', 'возобновля', 'теперь', 'тепер']);
const near = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)));

/** Основы слов, по которым технология узнаётся: название, слова-синонимы, этапы не учитываются. */
const keys = (t: Tech) => [...new Set(tokens(`${t.name} ${t.aliases}`).filter((w) => !NOISE.has(w)))];

export interface TechHit { tech: Tech; score: number }

/**
 * Подбор технологии по разговорной фразе («начинаю паять значки»).
 * Совпавшее слово названия даёт балл; упоминание привязанного проекта — добавочный.
 */
export function matchTechs(query: string, techs: Tech[], projects: Project[]): TechHit[] {
  const q = tokens(query).filter((w) => !NOISE.has(w));
  if (!q.length) return [];
  const mentionedProjects = mentioned(query, projects).map((p) => p.id);
  const hits: TechHit[] = [];
  for (const tech of live(techs)) {
    const k = keys(tech);
    if (!k.length) continue;
    const matched = k.filter((w) => q.some((x) => near(w, x))).length;
    if (!matched) continue;
    // Доля слов названия, найденных в речи, и бонус за совпавший проект.
    let score = matched / k.length + matched * 0.01;
    if (tech.projectIds.some((id) => mentionedProjects.includes(id))) score += 0.5;
    hits.push({ tech, score });
  }
  return hits.sort((a, b) => b.score - a.score || b.tech.updatedAt.localeCompare(a.tech.updatedAt));
}

/** Лучшая технология; если несколько одинаково подходят — null (нужно уточнение). */
export function bestTech(hits: TechHit[]): { tech?: Tech; ambiguous: Tech[] } {
  if (!hits.length) return { ambiguous: [] };
  const top = hits.filter((h) => Math.abs(h.score - hits[0].score) < 0.005);
  return top.length === 1 ? { tech: top[0].tech, ambiguous: [] } : { ambiguous: top.map((h) => h.tech) };
}

export { stem };
