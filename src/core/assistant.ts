/**
 * Ядро ассистента: (реплика, данные, контекст) → ответ и список изменений.
 * Не зависит от браузера и базы, поэтому проверяется тестами.
 */
import { dayKey, human, parsePeriod, parseWhen, addDays, timeOf } from './dates';
import { analyze, intent, isResolution, isUncertain, isVague, taskTitle, type Parsed } from './nlu';
import { AUTO_PROJECTS, explicitProjectName, mentioned, stemsFor } from './projects';
import { live, search } from './search';
import { matchTechs, bestTech } from './techmatch';
import { cap, clean, has, norm, overlap, plural, tokens, trimPunct } from './text';
import type { Choice, Context, Entry, Issue, Knowledge, Level, Project, Ref, Result, Snapshot, Task, Write } from './types';

export const CONTEXT_TTL = 45 * 60 * 1000;
export const emptyContext = (): Context => ({ lastTaskIds: [], at: 0 });

export interface Options {
  now?: Date;
  source?: 'voice' | 'text';
  newId?: () => string;
  /** Разбор от языковой модели (уже проверенный на соответствие словам пользователя). */
  ai?: AiAnalysis;
  /** Тема, выбранная пользователем вручную (например, открыт проект). */
  projectId?: string;
}
export interface AiAnalysis extends Parsed { summary?: string; projectName?: string; question?: string; }

const short = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const lower = (s: string) => (s && !/^[А-ЯA-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
export const LEVEL_NAME: Record<Level, string> = { verified: 'проверено', experimental: 'экспериментально', hypothesis: 'предположение' };

class Turn {
  writes: Write[] = [];
  refs: Ref[] = [];
  now: Date;
  iso: string;
  ctx: Context;
  constructor(public raw: string, public data: Snapshot, context: Context, public o: Options) {
    this.now = o.now ?? new Date();
    this.iso = this.now.toISOString();
    const fresh = this.now.getTime() - context.at < CONTEXT_TTL;
    this.ctx = { ...(fresh ? context : emptyContext()), at: this.now.getTime() };
  }
  id() { return this.o.newId ? this.o.newId() : crypto.randomUUID(); }
  base() { return { id: this.id(), createdAt: this.iso, updatedAt: this.iso, rev: 1 }; }
  put(collection: Write['collection'], record: any) {
    const i = this.writes.findIndex((w) => w.collection === collection && w.record.id === record.id);
    if (i >= 0) this.writes[i] = { collection, record } as Write;
    else this.writes.push({ collection, record } as Write);
    const list = this.data[collection] as any[];
    const j = list.findIndex((x) => x.id === record.id);
    const next = j >= 0 ? list.map((x, k) => (k === j ? record : x)) : [...list, record];
    this.data = { ...this.data, [collection]: next };
    return record;
  }
  update<T extends { updatedAt: string; rev: number }>(collection: Write['collection'], record: T, patch: Partial<T>): T {
    const isNew = record.rev === 1 && (record as any).createdAt === this.iso;
    return this.put(collection, { ...record, ...patch, updatedAt: this.iso, rev: isNew ? 1 : record.rev + 1 });
  }
  get<K extends keyof Snapshot>(c: K, id?: string): Snapshot[K][number] | undefined {
    return (this.data[c] as any[]).find((x) => x.id === id && !x.deletedAt);
  }
  projectName(id?: string) { return this.get('projects', id)?.name; }
  done(reply: string): Result { return { reply, writes: this.writes, context: this.ctx, refs: this.refs }; }

  ensureProject(seed: { id?: string; name: string; stems: string[]; kind: Project['kind'] }): Project {
    const existing = this.data.projects.find((p) => p.id === seed.id || norm(p.name) === norm(seed.name));
    if (existing && !existing.deletedAt) return existing;
    if (existing) return this.update('projects', existing, { deletedAt: undefined });
    return this.put('projects', { ...this.base(), id: seed.id ?? this.id(), name: seed.name, stems: seed.stems, kind: seed.kind });
  }

  /** Проект реплики: явное упоминание → тема разговора. */
  resolveProject(text: string, aiName?: string): { main?: Project; also: string[] } {
    const named = explicitProjectName(text) ?? undefined;
    if (named) {
      const known = mentioned(named, live(this.data.projects))[0];
      return { main: known ?? this.ensureProject({ name: named, stems: stemsFor(named), kind: 'product' }), also: [] };
    }
    for (const p of mentioned(text, AUTO_PROJECTS)) this.ensureProject(p);
    const found = mentioned(text, live(this.data.projects));
    const previous = this.get('projects', this.o.projectId ?? this.ctx.projectId);
    let main: Project | undefined = found[0];
    // Назвали только операцию («припой не растекается») — тема изделия сохраняется.
    if (previous && (!main || (main.kind === 'process' && previous.kind === 'product'))) main = previous;
    if (!main && aiName) main = this.ensureProject({ name: cap(aiName), stems: stemsFor(aiName), kind: 'product' });
    return { main, also: found.filter((p) => p.id !== main?.id).map((p) => p.id) };
  }

  newEntry(text: string, extra: Partial<Entry> = {}): Entry {
    return this.put('entries', {
      ...this.base(), raw: this.raw, text, summary: short(text, 140), items: [], alsoProjectIds: [],
      taskIds: [], issueIds: [], source: this.o.source ?? 'text', processedBy: this.o.ai ? 'ai' : 'local', ...extra,
    });
  }

  addTask(title: string, p: Partial<Task>): Task {
    const same = live(this.data.tasks).find((t) => t.status !== 'done' && t.projectId === p.projectId && norm(t.title) === norm(title));
    if (same) return p.due && same.due !== p.due ? this.update('tasks', same, { due: p.due, remindAt: p.remindAt, remindedAt: undefined }) : same;
    return this.put('tasks', { ...this.base(), title, status: 'todo', ...p });
  }

  openIssues(projectId?: string): Issue[] {
    return live(this.data.issues).filter((i) => i.status === 'open' && (!projectId || i.projectId === projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  resolveIssue(issue: Issue, entry: Entry, text: string) {
    this.update('issues', issue, { status: 'resolved', resolution: text, resolvedAt: this.iso, entryIds: [...new Set([...issue.entryIds, entry.id])] });
    this.update('entries', this.get('entries', entry.id)!, { issueIds: [...new Set([...entry.issueIds, issue.id])], projectId: entry.projectId ?? issue.projectId });
    this.refs.push({ collection: 'issues', id: issue.id });
  }

  ask(type: 'complete' | 'start' | 'resolve', choices: Choice[], entryId: string, text: string) {
    this.ctx.pending = { type, choices: choices.slice(0, 4), entryId, text };
  }
}

export function handle(rawInput: string, data: Snapshot, context: Context, options: Options = {}): Result {
  const raw = rawInput.trim();
  const turn = new Turn(raw, data, context, options);
  if (!raw) return turn.done('Я ничего не расслышал.');

  if (turn.ctx.pending) {
    const answered = answerPending(turn, raw);
    if (answered) return answered;
    turn.ctx.pending = undefined;
  }

  const it = intent(raw);
  switch (it.type) {
    case 'unresolved': return unresolved(turn, raw);
    case 'problems': return allProblems(turn, raw);
    case 'techHistory': {
      const { tech, ambiguous } = bestTech(matchTechs(raw, live(turn.data.techs), live(turn.data.projects)));
      if (!tech) return turn.done(ambiguous.length ? `Уточните технологию: ${ambiguous.map((x) => x.name).join(', ')}.` : 'Такой технологии не нашёл.');
      turn.refs.push({ collection: 'techs', id: tech.id });
      const r = turn.done(`Открываю историю изменений технологии «${tech.name}».`);
      r.open = `/tech/${tech.id}?history=1`;
      return r;
    }
    case 'tasks': return listTasks(turn, raw);
    case 'recall': return recall(turn, raw);
    case 'history': return history(turn, it.query);
    case 'howto': return howto(turn, it.query);
    case 'search': return find(turn, it.query);
    case 'complete': {
      // Короткий отчёт закрывает задачу, только если совпадают все его слова (минимум два).
      const words = tokens(it.query);
      const sure = !it.soft || !words.length || (words.length >= 2 && live(turn.data.tasks).some((x) => x.status !== 'done' && overlap(it.query, x.title) === 1));
      return sure ? changeStatus(turn, it.query, 'complete') : note(turn, clean(raw));
    }
    case 'start': return changeStatus(turn, it.query, 'start');
    case 'remember': return remember(turn, it.query);
    case 'technology': return technology(turn, it.query);
    case 'remindPrevious': return remindPrevious(turn, it.query);
    case 'newProject': {
      const name = cap(trimPunct(it.query));
      if (!name) return turn.done('Как назвать проект? Скажите: «Создай проект …».');
      const p = turn.ensureProject({ name, stems: stemsFor(name), kind: 'product' });
      turn.ctx.projectId = p.id;
      turn.refs.push({ collection: 'projects', id: p.id });
      return turn.done(`Проект «${p.name}» готов. Следующие записи отнесу к нему.`);
    }
    default: return note(turn, clean(raw) || raw);
  }
}

/** Обычный рассказ о работе. */
function note(t: Turn, text: string, quiet = false): Result {
  const parsed: AiAnalysis = t.o.ai ?? analyze(text, t.now);
  const { main, also } = t.resolveProject(text, t.o.ai?.projectName);
  let entry = t.newEntry(text, {
    projectId: main?.id, alsoProjectIds: also,
    items: parsed.items.map(({ kind, text, uncertain }) => ({ kind, text, uncertain })),
    summary: t.o.ai?.summary ?? short(parsed.items.slice(0, 2).map((i) => i.text).join('. ') || text, 140),
  });
  t.refs.push({ collection: 'entries', id: entry.id });
  const said: string[] = [];
  const taskIds: string[] = [], issueIds: string[] = [];
  const previous = t.get('entries', t.ctx.lastEntryId);

  const problems = parsed.items.filter((i) => i.kind === 'problem');
  if (problems.length) {
    const title = short(problems[0].text, 120);
    const similar = t.openIssues(main?.id).find((i) => i.projectId === main?.id && overlap(title, i.title) >= 0.6);
    const issue: Issue = similar
      ? t.update('issues', similar, { entryIds: [...similar.entryIds, entry.id] })
      : t.put('issues', { ...t.base(), title, status: 'open', projectId: main?.id, entryIds: [entry.id] });
    issueIds.push(issue.id);
    said.push(similar ? `Добавил к открытой проблеме «${short(issue.title, 60)}»` : `Записал проблему: ${lower(short(title, 80))}`);
  } else if (previous?.issueIds.length && previous.projectId === main?.id && !isResolution(text)) {
    // Продолжение разговора: связываем с той же проблемой.
    for (const id of previous.issueIds) {
      const issue = t.get('issues', id);
      if (issue?.status === 'open') { t.update('issues', issue, { entryIds: [...issue.entryIds, entry.id] }); issueIds.push(id); }
    }
  }

  const tasks: Task[] = [];
  parsed.items.forEach((item, index) => {
    if (item.kind !== 'task') return;
    let title = t.o.ai ? item.text : taskTitle(item.text, item.when);
    const hypotheses = parsed.items.filter((x, k) => x.kind === 'hypothesis' && Math.abs(k - index) === 1);
    let note = hypotheses.map((h) => h.text).join('; ') || undefined;
    const pronoun = has(title, 'ее|его|их|это|этим|этого');
    if (isVague(title) || pronoun) {
      // «Посмотреть» без объекта: добавляем слова пользователя из этого же разговора.
      const earlier = previous?.items.find((x) => x.kind === 'hypothesis') ?? previous?.items.find((x) => x.kind === 'problem');
      const here = parsed.items.slice(0, index).reverse().find((x) => x.kind !== 'task');
      const basis = here ?? earlier;
      if (basis) {
        // «Работаю со штампом он плохо скользит» → «штамп» уже виден по проекту.
        const about = lower(short(basis.text.replace(/^(?:сейчас )?работаю (?:со|с|над) [а-яё]+[,.]? +(?=он |она |оно |они )/i, ''), 80));
        title = pronoun && !isVague(title) ? `${title} (${about})` : `${title || 'Проверить'}: ${about}`;
        if (basis.uncertain && !note) note = basis.text;
      }
    }
    if (!title) title = item.text;
    if (note && tokens(note).length < 2) note = undefined; // одно вводное «я думаю» ничего не сообщает
    if (item.uncertain && !note) note = item.text;
    const task = t.addTask(title, { projectId: main?.id, entryId: entry.id, due: item.when?.due, remindAt: item.when?.remindAt, note });
    tasks.push(task); taskIds.push(task.id);
    t.refs.push({ collection: 'tasks', id: task.id });
  });
  for (const task of tasks) {
    const when = task.due ? ` на ${human(task.due, t.now)}${task.remindAt ? ` в ${timeOf(task.remindAt)}` : ''}` : '';
    said.push(`Добавил задачу${when}: ${lower(task.title)}`);
  }

  entry = t.update('entries', entry, { taskIds, issueIds });
  t.ctx.lastEntryId = entry.id;
  if (tasks.length) t.ctx.lastTaskIds = taskIds;
  if (main) t.ctx.projectId = main.id;

  // Сообщение о решении.
  const resolution = parsed.items.find((i) => i.kind === 'solution');
  if (resolution && isResolution(text)) {
    const explicit = mentioned(text, live(t.data.projects)).length > 0;
    let candidates = t.openIssues(main?.id).filter((i) => !issueIds.includes(i.id));
    if (!candidates.length && !explicit) candidates = t.openIssues().filter((i) => !issueIds.includes(i.id));
    if (candidates.length === 1) {
      t.resolveIssue(candidates[0], entry, text);
      said.push(`Отметил решённой проблему «${short(candidates[0].title, 70)}». Ваши слова о решении сохранил, прежние записи не менял`);
    } else if (candidates.length > 1) {
      t.ask('resolve', candidates.map((i) => ({ id: i.id, label: short(i.title, 70) })), entry.id, text);
      return t.done(`Записал. Открытых проблем несколько. Какую закрыть? ${numbered(t.ctx.pending!.choices)}`);
    } else said.push('Записал решение. Подходящей открытой проблемы не нашёл');
  }

  if (!said.length) {
    const kinds = new Set(parsed.items.map((i) => i.kind));
    said.push(kinds.has('idea') ? 'Записал идею' : kinds.has('hypothesis') ? 'Записал как предположение, не как факт' : kinds.has('instruction') ? 'Записал описание процесса. Чтобы сохранить его в базу знаний, скажите «Добавь в технологию»' : 'Записал');
    if (main) said[0] += ` (${main.name})`;
  }
  let reply = said.join('. ') + '.';
  // Уточняем только одно: новая проблема без версии причины и без действия.
  const lonelyProblem = problems.length && !tasks.length && !parsed.items.some((i) => i.kind === 'hypothesis' || i.kind === 'solution');
  if (!quiet && lonelyProblem) reply += ' ' + (t.o.ai?.question || 'Что удалось выяснить?');
  return t.done(reply);
}

const numbered = (c: Choice[]) => c.map((x, i) => `${i + 1}) ${x.label}`).join('; ') + '.';

function answerPending(t: Turn, raw: string): Result | undefined {
  const p = t.ctx.pending!;
  if (p.type === 'tech' || p.type === 'techEdit') return undefined; // обрабатывает work.ts
  const s = norm(trimPunct(raw));
  if (/^(?:отмена|никакую|ничего|не надо|нет)$/.test(s)) { t.ctx.pending = undefined; return t.done('Хорошо, ничего не меняю.'); }
  const ordinals = ['перв', 'втор', 'трет', 'четверт'];
  let index = -1;
  const m = /^(?:номер )?([1-4])$/.exec(s);
  if (m) index = Number(m[1]) - 1;
  else if (s.split(' ').length <= 3) index = ordinals.findIndex((o) => s.startsWith(o));
  let choice: Choice | undefined = p.choices.find((c) => c.id === raw) ?? p.choices[index];
  if (!choice && s.split(' ').length <= 6) {
    const scored = p.choices.map((c) => ({ c, v: overlap(s, c.label) })).sort((a, b) => b.v - a.v);
    if (scored[0]?.v >= 0.6 && scored[0].v > (scored[1]?.v ?? 0) && intent(raw).type === 'note') choice = scored[0].c;
  }
  if (!choice) return undefined;
  t.ctx.pending = undefined;
  if (p.type === 'resolve') {
    const issue = t.get('issues', choice.id), entry = t.get('entries', p.entryId);
    if (!issue || !entry) return t.done('Эта запись уже удалена.');
    t.resolveIssue(issue, entry, p.text);
    return t.done(`Закрыл проблему «${choice.label}».`);
  }
  const task = t.get('tasks', choice.id);
  if (!task) return t.done('Эта задача уже удалена.');
  const entry = t.get('entries', p.entryId) ?? t.newEntry(p.text, { projectId: task.projectId });
  return applyStatus(t, task, p.type, entry);
}

function applyStatus(t: Turn, task: Task, type: 'complete' | 'start', entry: Entry): Result {
  t.update('tasks', task, type === 'complete' ? { status: 'done', completedAt: t.iso, completedByEntryId: entry.id } : { status: 'doing', completedAt: undefined });
  t.update('entries', entry, { taskIds: [...new Set([...entry.taskIds, task.id])], projectId: entry.projectId ?? task.projectId });
  t.refs.push({ collection: 'tasks', id: task.id });
  t.ctx.lastTaskIds = [task.id];
  return t.done(type === 'complete' ? `Отметил выполненной: ${lower(task.title)}.` : `Взял в работу: ${lower(task.title)}.`);
}

function changeStatus(t: Turn, query: string, type: 'complete' | 'start'): Result {
  const open = live(t.data.tasks).filter((x) => x.status !== 'done' && (type === 'complete' || x.status !== 'doing'));
  if (!open.length) return t.done('Подходящих открытых задач нет.');
  const q = trimPunct(query.replace(/^(?:задачу|что)\s+/i, ''));
  let candidates: Task[];
  if (tokens(q).length) {
    const projects = mentioned(q, live(t.data.projects));
    const scored = open.map((x) => ({ x, v: overlap(q, `${x.title} ${t.projectName(x.projectId) ?? ''}`) })).filter((s) => s.v >= 0.5).sort((a, b) => b.v - a.v);
    candidates = scored.filter((s) => s.v === scored[0]?.v).map((s) => s.x);
    if (!candidates.length && projects.length) candidates = open.filter((x) => x.projectId === projects[0].id);
    if (!candidates.length) {
      const entry = t.newEntry(clean(t.raw));
      t.ask(type, open.slice(0, 4).map((x) => ({ id: x.id, label: short(x.title, 70) })), entry.id, entry.text);
      return t.done(`Не нашёл задачу по этим словам. Выберите: ${numbered(t.ctx.pending!.choices)} Или скажите «отмена».`);
    }
  } else {
    const recent = open.filter((x) => t.ctx.lastTaskIds.includes(x.id));
    const inProject = open.filter((x) => x.projectId && x.projectId === t.ctx.projectId);
    candidates = recent.length ? recent : inProject.length ? inProject : open;
  }
  const entry = t.newEntry(clean(t.raw), { projectId: candidates.length === 1 ? candidates[0].projectId : undefined });
  if (candidates.length === 1) return applyStatus(t, candidates[0], type, entry);
  t.ask(type, candidates.map((x) => ({ id: x.id, label: short(x.title, 70) })), entry.id, entry.text);
  return t.done(`Какую задачу отметить? ${numbered(t.ctx.pending!.choices)}`);
}

function unresolved(t: Turn, raw: string): Result {
  const p = mentioned(raw, live(t.data.projects))[0];
  const list = t.openIssues(p?.id);
  list.slice(0, 8).forEach((i) => t.refs.push({ collection: 'issues', id: i.id }));
  if (!list.length) return t.done(p ? `По проекту «${p.name}» открытых проблем в записях нет.` : 'Открытых проблем в записях нет.');
  return t.done(`${list.length} ${plural(list.length, 'открытая проблема', 'открытые проблемы', 'открытых проблем')}: ${list.slice(0, 5).map((i) => `${t.projectName(i.projectId) ?? 'без проекта'} — ${lower(i.title)}`).join('; ')}.`);
}

function allProblems(t: Turn, raw: string): Result {
  const p = mentioned(raw, live(t.data.projects))[0];
  const list = live(t.data.issues).filter((i) => !p || i.projectId === p.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  list.slice(0, 12).forEach((i) => t.refs.push({ collection: 'issues', id: i.id }));
  if (!list.length) return t.done(p ? `По теме «${p.name}» проблем в записях нет.` : 'Проблем в записях нет.');
  const open = list.filter((i) => i.status === 'open').length;
  return t.done(`${p ? `«${p.name}»: ` : ''}${list.length} ${plural(list.length, 'проблема', 'проблемы', 'проблем')} в записях, не решено: ${open}. Список ниже.`);
}

function listTasks(t: Turn, raw: string): Result {
  const p = mentioned(raw, live(t.data.projects))[0];
  const when = has(raw, 'сегодня') ? dayKey(t.now) : has(raw, 'завтра') ? dayKey(addDays(t.now, 1)) : undefined;
  const list = live(t.data.tasks).filter((x) => x.status !== 'done' && (!p || x.projectId === p.id) && (!when || (x.due && (when === dayKey(t.now) ? x.due <= when : x.due === when))))
    .sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'));
  list.slice(0, 10).forEach((x) => t.refs.push({ collection: 'tasks', id: x.id }));
  t.ctx.lastTaskIds = list.length === 1 ? [list[0].id] : [];
  if (!list.length) return t.done('Таких открытых задач нет.');
  return t.done(`${list.length} ${plural(list.length, 'задача', 'задачи', 'задач')}: ${list.slice(0, 5).map((x) => lower(x.title) + (x.due ? ` (${human(x.due, t.now)})` : '')).join('; ')}.`);
}

function recall(t: Turn, raw: string): Result {
  const period = parsePeriod(raw, t.now);
  const p = mentioned(raw, live(t.data.projects))[0];
  let list = live(t.data.entries).filter((e) => (!p || e.projectId === p.id || e.alsoProjectIds.includes(p.id)));
  if (period) list = list.filter((e) => { const d = dayKey(new Date(e.createdAt)); return d >= period.from && d <= period.to; });
  list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!period) list = list.slice(-5);
  list.slice(-20).forEach((e) => t.refs.push({ collection: 'entries', id: e.id }));
  if (!list.length) return t.done(`Записей ${period?.label ?? ''} не нашёл.`.replace('  ', ' '));
  return t.done(`${cap(period?.label ?? 'последнее')} — ${list.length} ${plural(list.length, 'запись', 'записи', 'записей')}. ${list.slice(-4).map((e) => `«${short(e.text, 100)}»`).join(' ')}`);
}

function history(t: Turn, query: string): Result {
  const p = mentioned(query, live(t.data.projects))[0] ?? (tokens(query).length ? undefined : t.get('projects', t.ctx.projectId));
  const list = p
    ? live(t.data.entries).filter((e) => e.projectId === p.id || e.alsoProjectIds.includes(p.id))
    : search(t.data, query, t.now, ['entries']).map((h) => t.get('entries', h.id)!);
  list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  list.slice(-30).forEach((e) => t.refs.push({ collection: 'entries', id: e.id }));
  if (p) t.ctx.projectId = p.id;
  if (!list.length) return t.done('Истории по этому запросу в записях нет.');
  const last = list[list.length - 1];
  const open = p ? t.openIssues(p.id).length : 0;
  return t.done(`${p ? `«${p.name}»` : 'По запросу'}: ${list.length} ${plural(list.length, 'запись', 'записи', 'записей')}${open ? `, открытых проблем: ${open}` : ''}. Последняя, ${human(dayKey(new Date(last.createdAt)), t.now)}: «${short(last.text, 120)}»`);
}

/** «Как мы паяли значки в прошлый раз?» — отвечаем только сохранённым. */
function howto(t: Turn, query: string): Result {
  const wanted = mentioned(query, live(t.data.projects));
  const relevant = (x: { projectId?: string; alsoProjectIds?: string[] }) => {
    const ids = [x.projectId, ...(x.alsoProjectIds ?? [])];
    // Если названо изделие, чужие изделия не подставляем.
    const product = wanted.find((p) => p.kind === 'product');
    return !product || ids.includes(product.id);
  };
  const order: Record<Level, number> = { verified: 0, experimental: 1, hypothesis: 2 };
  const docs = search(t.data, query, t.now, ['knowledge'])
    .map((h) => ({ h, k: t.get('knowledge', h.id) as Knowledge })).filter((x) => relevant(x.k))
    .sort((a, b) => b.h.score - a.h.score || order[a.k.level] - order[b.k.level] || b.k.updatedAt.localeCompare(a.k.updatedAt));
  const notes = search(t.data, query, t.now, ['entries'])
    .map((h) => t.get('entries', h.id) as Entry).filter(relevant)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const techHit = bestTech(matchTechs(query, live(t.data.techs), live(t.data.projects)));
  const tech = techHit.tech ?? techHit.ambiguous[0];
  if (tech) {
    t.refs.push({ collection: 'techs', id: tech.id });
    const runs = live(t.data.sessions).filter((s) => s.techId === tech.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const last = runs[0];
    const remarks = last ? live(t.data.entries).filter((e) => e.sessionId === last.id).slice(-3) : [];
    remarks.forEach((e) => t.refs.push({ collection: 'entries', id: e.id }));
    const lvl = tech.level === 'verified' ? '' : tech.level === 'experimental' ? ' Метод не отмечен как проверенный.' : ' Это неподтверждённое предположение.';
    return t.done(`Технология «${tech.name}»: ${tech.steps.length ? tech.steps.map((x, i) => `${i + 1}) ${x.title}`).join('; ') : 'этапы ещё не заполнены'}.${lvl}${last ? ` Последний раз запускали ${human(dayKey(new Date(last.startedAt)), t.now)}${remarks.length ? `, замечания ниже` : ''}.` : ''}`);
  }
  docs.slice(0, 5).forEach((d) => t.refs.push({ collection: 'knowledge', id: d.k.id }));
  notes.forEach((e) => t.refs.push({ collection: 'entries', id: e.id }));
  if (docs.length) {
    const k = docs[0].k;
    const warn = k.level === 'verified' ? '' : k.level === 'experimental' ? ' Внимание: метод не отмечен как проверенный.' : ' Внимание: это неподтверждённое предположение.';
    return t.done(`Нашёл «${k.title}» (${LEVEL_NAME[k.level]}).${warn}\n${k.body}${notes.length ? '\nСвязанные записи показаны ниже.' : ''}`);
  }
  if (notes.length) return t.done(`Сохранённой технологии нет. Есть записи в журнале — это не проверенная инструкция. Последняя, ${human(dayKey(new Date(notes[0].createdAt)), t.now)}: «${notes[0].text}»`);
  return t.done('В ваших записях этого нет. Придумывать технологию не буду.');
}

function find(t: Turn, query: string): Result {
  const hits = search(t.data, query, t.now).slice(0, 12);
  t.refs.push(...hits.map((h) => ({ collection: h.collection, id: h.id })));
  return t.done(hits.length ? `Нашёл: ${hits.length}. Показываю ниже.` : 'Ничего не нашёл.');
}

function saveKnowledge(t: Turn, entry: Entry): Knowledge {
  const body = entry.text;
  const level: Level = isUncertain(body) ? 'hypothesis'
    : has(body, 'проверено|проверенный способ|точно работает') && !has(body, 'не проверено|еще не проверено') ? 'verified' : 'experimental';
  const name = t.projectName(entry.projectId);
  const k = t.put('knowledge', { ...t.base(), title: `${name ? name + ': ' : ''}${short(body, 60)}`, body, level, projectId: entry.projectId, entryIds: [entry.id] }) as Knowledge;
  t.refs.push({ collection: 'knowledge', id: k.id });
  return k;
}

/** Запись, на которую ссылается «это». */
function target(t: Turn, query: string): { entry?: Entry; prior: string } {
  if (tokens(query).length >= 2) {
    const r = note(t, cap(query), true);
    return { entry: t.get('entries', t.ctx.lastEntryId), prior: r.reply + ' ' };
  }
  const previous = t.get('entries', t.ctx.lastEntryId);
  return { entry: previous, prior: '' };
}

function remember(t: Turn, query: string): Result {
  const { entry, prior } = target(t, query);
  if (!entry) return t.done('Что запомнить? Расскажите, и повторите «запомни».');
  t.update('entries', entry, { pinned: true });
  t.refs.push({ collection: 'entries', id: entry.id });
  return t.done(`${prior}Запомнил и закрепил: «${short(entry.text, 100)}».`);
}

function technology(t: Turn, query: string): Result {
  const { entry, prior } = target(t, query);
  if (!entry) return t.done('Что добавить в технологию? Расскажите, и повторите команду.');
  const k = saveKnowledge(t, entry);
  return t.done(`${prior}Добавил в базу знаний с пометкой «${LEVEL_NAME[k.level]}». Статус «проверено» можно поставить в карточке.`);
}

function remindPrevious(t: Turn, command: string): Result {
  const when = parseWhen(command, t.now);
  if (!when.due) return t.done('Когда напомнить? Скажите, например: «Напомни это завтра в 10 часов».');
  const last = t.ctx.lastTaskIds.length === 1 ? (t.get('tasks', t.ctx.lastTaskIds[0]) as Task | undefined) : undefined;
  const entry = t.get('entries', t.ctx.lastEntryId) as Entry | undefined;
  const at = when.remindAt ? ` в ${timeOf(when.remindAt)}` : '';
  if (last && last.status !== 'done') {
    t.update('tasks', last, { due: when.due, remindAt: when.remindAt, remindedAt: undefined });
    t.refs.push({ collection: 'tasks', id: last.id });
    return t.done(`Напоминание на ${human(when.due, t.now)}${at}: ${lower(last.title)}.`);
  }
  if (!entry) return t.done('О чём напомнить?');
  const task = t.addTask(short(entry.text, 120), { projectId: entry.projectId, entryId: entry.id, due: when.due, remindAt: when.remindAt });
  t.update('entries', entry, { taskIds: [...new Set([...entry.taskIds, task.id])] });
  t.ctx.lastTaskIds = [task.id];
  t.refs.push({ collection: 'tasks', id: task.id });
  return t.done(`Напоминание на ${human(when.due, t.now)}${at}: ${lower(task.title)}.`);
}
