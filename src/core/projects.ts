import { cap, norm, word } from './text';
import type { Project } from './types';

type Seed = Pick<Project, 'id' | 'name' | 'stems' | 'kind'>;
/** Постоянные id: при будущей синхронизации стандартные проекты не задвоятся. */
export const DEFAULT_PROJECTS: Seed[] = [
  { id: 'p-badges', name: 'Значки', stems: ['значок', 'значк'], kind: 'product' },
  { id: 'p-stamps', name: 'Штампы', stems: ['штамп'], kind: 'product' },
  { id: 'p-icons', name: 'Оклады икон', stems: ['оклад', 'икон'], kind: 'product' },
  { id: 'p-cnc', name: 'Фрезеровка ЧПУ', stems: ['фрез', 'чпу'], kind: 'process' },
  { id: 'p-solder', name: 'Пайка', stems: ['пайк', 'паял', 'паяе', 'паяю', 'паять', 'паяя', 'спая', 'припа', 'припо', 'флюс', 'пропай', 'непропай', 'пропая'], kind: 'process' },
  { id: 'p-enamel', name: 'Покраска и эмаль', stems: ['эмал', 'покрас', 'красит', 'краск'], kind: 'process' },
  { id: 'p-jewelry', name: 'Ювелирные изделия', stems: ['ювелир', 'кольц', 'перстен', 'перстн', 'серьг', 'серег', 'кулон', 'подвеск', 'брошь', 'броши'], kind: 'product' },
];

/** Эти изделия получают собственный проект при первом упоминании. */
export const AUTO_PROJECTS: Seed[] = [
  { id: 'p-plaques', name: 'Плакеты', stems: ['плакет'], kind: 'product' },
  { id: 'p-medals', name: 'Медали', stems: ['медал'], kind: 'product' },
  { id: 'p-plates', name: 'Шильды и таблички', stems: ['шильд', 'табличк'], kind: 'product' },
  { id: 'p-crosses', name: 'Кресты', stems: ['крестик', 'нательн'], kind: 'product' },
  { id: 'p-tokens', name: 'Жетоны', stems: ['жетон'], kind: 'product' },
];

/** Проекты, упомянутые в тексте: сначала изделия, внутри группы — по порядку в речи. */
export function mentioned<T extends Seed>(text: string, projects: T[]): T[] {
  const words = norm(text).match(/[а-яa-z0-9]+/g) ?? [];
  return projects
    .map((p) => ({ p, at: words.findIndex((w) => p.stems.some((s) => w.startsWith(norm(s)))) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => Number(a.p.kind === 'process') - Number(b.p.kind === 'process') || a.at - b.at)
    .map((x) => x.p);
}

/** «Новый проект кубок победителя», «по проекту ограда». */
export function explicitProjectName(text: string): string | undefined {
  const m = word('новый проект|по проекту').exec(norm(text));
  if (!m) return undefined;
  const rest = text.slice(m.index + m[0].length).replace(/^[\s:—-]+/, '');
  const name = rest.split(/[,.!?;]| надо | нужно /)[0].replace(/["«»]/g, '').trim().split(/\s+/).slice(0, 3).join(' ');
  return name ? cap(name) : undefined;
}

export const stemsFor = (name: string) =>
  (norm(name).match(/[а-яa-z0-9]+/g) ?? []).filter((w) => w.length > 3).slice(0, 1).map((w) => (w.length > 4 ? w.slice(0, -1) : w));
