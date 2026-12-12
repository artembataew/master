/** Подключаемая языковая модель через ваш прокси. API-ключ в приложении не хранится. */
import type { AiAnalysis } from './assistant';
import { parseWhen } from './dates';
import { cap, norm, tokens, trimPunct } from './text';
import type { ItemKind, Snapshot } from './types';
import { isUncertain } from './nlu';
import { live } from './search';

export interface AiSettings { url: string; token: string; }

const KINDS: ItemKind[] = ['observation', 'problem', 'hypothesis', 'idea', 'task', 'instruction', 'solution'];
const flat = (s: string) => (norm(s).match(/[а-яa-z0-9]+/g) ?? []).join(' ');

/** Доля значимых слов фразы, которые есть в источнике. */
const supported = (phrase: string, source: string) => {
  const p = tokens(phrase), src = new Set(tokens(source));
  if (!p.length) return 0;
  return p.filter((w) => src.has(w) || [...src].some((s) => s.length >= 4 && w.length >= 4 && s.slice(0, 4) === w.slice(0, 4))).length / p.length;
};
const numbersOk = (phrase: string, source: string) => (phrase.match(/\d+/g) ?? []).every((n) => ((source.match(/\d+/g) ?? []) as string[]).includes(n));

/**
 * Защита от выдумок. Каждый пункт обязан опираться на дословную цитату из реплики.
 * Цитата становится фактом; пересказ модели используется только в названии задачи
 * и только если его слова взяты из реплики или контекста. Сроки считает приложение.
 */
export function validate(response: any, utterance: string, contextText: string, now: Date): AiAnalysis | undefined {
  if (!response || !Array.isArray(response.items)) return undefined;
  const said = ` ${flat(utterance)} `;
  const items: AiAnalysis['items'] = [];
  for (const raw of response.items.slice(0, 30)) {
    const quote = typeof raw?.quote === 'string' ? raw.quote.trim() : '';
    if (!quote || !said.includes(` ${flat(quote)} `) || !KINDS.includes(raw.kind)) continue;
    const uncertain = raw.kind === 'hypothesis' || isUncertain(quote);
    let kind: ItemKind = raw.kind;
    if (uncertain && (kind === 'solution' || kind === 'problem' || kind === 'instruction')) kind = 'hypothesis';
    let text = cap(trimPunct(quote));
    let when;
    if (kind === 'task') {
      when = parseWhen(quote, now);
      if (!when.due && typeof raw.dueQuote === 'string' && said.includes(` ${flat(raw.dueQuote)} `)) when = parseWhen(raw.dueQuote, now);
      const title = typeof raw.title === 'string' ? trimPunct(raw.title).slice(0, 140) : '';
      const source = `${utterance} ${contextText}`;
      text = title && supported(title, source) >= 0.75 && numbersOk(title, source) ? cap(title) : text;
    }
    items.push({ kind, text, uncertain, when });
  }
  if (!items.length) return undefined;
  const name = typeof response.project === 'string' && supported(response.project, utterance) === 1 ? response.project.slice(0, 40) : undefined;
  const question = typeof response.question === 'string' && response.question.trim().endsWith('?') ? response.question.slice(0, 160) : undefined;
  // Краткое содержание тоже составляется только из цитат.
  const summary = items.slice(0, 2).map((i) => i.text).join('. ').slice(0, 140);
  return { items, projectName: name, question, summary };
}

export function buildContext(data: Snapshot, projectId?: string) {
  const name = (id?: string) => data.projects.find((p) => p.id === id)?.name;
  return {
    currentProject: name(projectId),
    projects: live(data.projects).map((p) => p.name),
    recent: live(data.entries).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).filter((e) => !projectId || e.projectId === projectId).slice(0, 4).reverse().map((e) => e.text.slice(0, 600)),
    openProblems: live(data.issues).filter((i) => i.status === 'open' && (!projectId || i.projectId === projectId)).slice(0, 6).map((i) => i.title),
  };
}

export async function analyzeRemote(settings: AiSettings, utterance: string, data: Snapshot, projectId: string | undefined, now: Date): Promise<AiAnalysis> {
  const context = buildContext(data, projectId);
  const response = await fetch(settings.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.token}` },
    body: JSON.stringify({ utterance, context }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Прокси ответил: ${response.status}`);
  const result = validate(await response.json(), utterance, [...context.recent, ...context.openProblems].join(' '), now);
  if (!result) throw new Error('Ответ модели не прошёл проверку');
  return result;
}
