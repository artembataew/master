/**
 * Производственный процесс: запуск технологии, этапы, замечания, пауза, голосовые команды.
 * Чистые функции: принимают данные и возвращают список изменений. Инструкции здесь
 * только копируются из сохранённых технологий — ничего не придумывается.
 */
import { human, timeOf, dayKey } from './dates';
import { bestTech, matchTechs } from './techmatch';
import { live } from './search';
import { cap, clean, norm, trimPunct, word } from './text';
import type { Choice, Context, Entry, Result, Session, SessionStep, Snapshot, Step, Tech, TechEdit, Write } from './types';

export const emptyStep = (id: string, title = ''): Step => ({ id, title, description: '', tools: '', materials: '', params: '', warnings: '', notes: '', photos: [] });
const snap = (s: Step): SessionStep => ({ ...s, photos: [...s.photos] });

export const openSessions = (data: Snapshot) =>
  live(data.sessions).filter((s) => s.status !== 'done').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export const activeSession = (data: Snapshot) => openSessions(data).find((s) => s.status === 'active');
export const progress = (s: Session) => ({ done: s.doneIds.length, total: s.steps.length, pct: s.steps.length ? Math.round((s.doneIds.length / s.steps.length) * 100) : 0 });

const touch = <T extends { rev: number; updatedAt: string }>(r: T, patch: Partial<T>, iso: string): T => ({ ...r, ...patch, rev: r.rev + 1, updatedAt: iso });

/* ---------- Операции над сессией (используются и кнопками, и голосом) ---------- */
export function newSession(tech: Tech, now: Date, id: string): Session {
  const iso = now.toISOString();
  return {
    id, createdAt: iso, updatedAt: iso, rev: 1, techId: tech.id, techName: tech.name, techRev: tech.rev,
    projectId: tech.projectIds[0], steps: tech.steps.map(snap), index: 0, doneIds: [], skippedIds: [],
    status: 'active', startedAt: iso, log: [{ at: iso, type: 'start' }],
  };
}

export function stepDone(s: Session, now: Date): Session {
  const cur = s.steps[s.index];
  if (!cur) return s;
  const iso = now.toISOString();
  const doneIds = s.doneIds.includes(cur.id) ? s.doneIds : [...s.doneIds, cur.id];
  const last = s.index >= s.steps.length - 1;
  return touch(s, { doneIds, skippedIds: s.skippedIds.filter((x) => x !== cur.id), index: last ? s.index : s.index + 1, log: [...s.log, { at: iso, type: 'done', stepId: cur.id }] }, iso);
}
export function stepSkip(s: Session, now: Date): Session {
  const cur = s.steps[s.index];
  const iso = now.toISOString();
  return cur ? touch(s, { skippedIds: [...new Set([...s.skippedIds, cur.id])], index: Math.min(s.index + 1, s.steps.length - 1), log: [...s.log, { at: iso, type: 'skip', stepId: cur.id }] }, iso) : s;
}
export const stepBack = (s: Session, now: Date): Session => touch(s, { index: Math.max(0, s.index - 1), log: [...s.log, { at: now.toISOString(), type: 'back' }] }, now.toISOString());
export const goTo = (s: Session, index: number, now: Date): Session => touch(s, { index: Math.max(0, Math.min(index, s.steps.length - 1)) }, now.toISOString());
export const setStatus = (s: Session, status: Session['status'], now: Date, result?: string): Session => {
  const iso = now.toISOString();
  return touch(s, { status, finishedAt: status === 'done' ? iso : undefined, result: result ?? s.result, log: [...s.log, { at: iso, type: status === 'done' ? 'finish' : status === 'paused' ? 'pause' : 'resume' }] }, iso);
};
export const allDone = (s: Session) => s.steps.length > 0 && s.steps.every((x) => s.doneIds.includes(x.id));

/* ---------- Изменение технологии (всегда после подтверждения) ---------- */
export function applyEdit(tech: Tech, e: TechEdit, now: Date, newId: () => string): Tech {
  const iso = now.toISOString();
  let steps = tech.steps;
  if (e.op === 'add') {
    const at = e.afterIndex === undefined ? steps.length : e.afterIndex + 1;
    steps = [...steps.slice(0, at), emptyStep(newId(), e.title), ...steps.slice(at)];
  } else steps = steps.filter((x) => x.id !== e.stepId);
  // Правка меняет проверенную технологию — она снова становится «экспериментальной», пока вы не подтвердите её сами.
  return touch(tech, { steps, level: tech.level === 'verified' ? 'experimental' : tech.level }, iso);
}

/* ---------- Разбор команд ---------- */
const START = 'начина(?:ю|ем|ли)|начну|начн[её]м|начал[аи]?|буду|будем|сейчас буду|сейчас будем|запуска(?:ю|ем)|запущу|запустил[аи]?|приступа(?:ю|ем)|приступлю|приступим|стартую|стартуем|поехали|пошёл|пошел|пойду|включаю|берусь за|беру в работу|берем в работу|работаю по|давай';
const CONTINUE = 'продолжа(?:ю|ем)|продолжу|продолжим|возобновля(?:ю|ем)|возобновлю|вернусь к|вернемся к|вернёмся к|вернуться к|доделываю|доделаем|доделаю|дальше по';

export type Command =
  | { type: 'start'; query: string; resume: boolean }
  | { type: 'next' } | { type: 'skip' } | { type: 'back' } | { type: 'pause' } | { type: 'resume' }
  | { type: 'finish'; query: string }
  | { type: 'remark'; text: string; kind: 'note' | 'result' }
  | { type: 'edit'; text: string };

export function parseCommand(input: string, hasSession: boolean): Command | undefined {
  const text = trimPunct(clean(input).replace(/^(?:мастер|слушай)[,!]?\s+/i, ''));
  const s = norm(text);
  const lead = (p: string) => new RegExp(`^(?:а |и |ну |так |вот |теперь |давайте |давай )?(?:${p})(?![а-я])`).exec(s);
  let m: RegExpExecArray | null;

  if (word('(?:в|для) технологи[ииюе]|технологи[июи]|технологическ[а-я]+ карт[аеуы]').test(s) && /(?:добав|удали|убери|вставь)/.test(s) && /этап/.test(s)) return { type: 'edit', text };

  if (hasSession) {
    if (lead('(?:добавь|добавить|запиши|запишите|сделай)(?: мне)? (?:замечание|заметку|примечание)|замечание|заметка')) {
      const rest = trimPunct(text.replace(/^[^:]*?(?:замечание|заметку|примечание|заметка)[:,\-—\s]*/i, ''));
      return { type: 'remark', text: rest, kind: 'note' };
    }
    if ((m = lead('запиши,? что|запиши|отметь,? что|отметь|зафиксируй,? что|зафиксируй'))) {
      const rest = trimPunct(text.slice(m[0].length));
      if (rest.split(/\s+/).length >= 2) return { type: 'remark', text: cap(rest), kind: /получил|вышло|стало (?:лучше|нормально|хуже)|результат/.test(norm(rest)) ? 'result' : 'note' };
    }
    if (lead('(?:следующий|следующая|дальше|далее|вперед|вперёд)(?: этап| шаг)?|этот этап (?:выполнил[аи]?|готов|сделан|закончил[аи]?)|этап (?:выполнен|готов|сделан)|выполнено|выполнил[аи]? этап|переходи дальше|давай дальше|готово')) return { type: 'next' };
    if (lead('пропусти(?:ть)?(?: этот| текущий)?(?: этап| шаг)?')) return { type: 'skip' };
    if (lead('(?:вернись|вернитесь|верни)(?: на)?(?: этап)? назад|назад|(?:предыдущий|прошлый) (?:этап|шаг)|на (?:предыдущий|прошлый) этап')) return { type: 'back' };
    if (lead('приостанови(?:ть)?(?: работу| процесс| пайку)?|поставь на паузу|пауза|останови(?:ть)? работу|перерыв')) return { type: 'pause' };
    if (lead('(?:закончил[аи]?|завершил[аи]?|завершаю|заканчиваю|закончили|хватит|завершить|заверши|закончи)')) return { type: 'finish', query: text };
  } else if (s.split(/\s+/).length <= 4 && lead('приостанови(?:ть)?(?: работу| процесс)?|закончил[аи]?(?: работу)?|заверши(?:ть)?(?: работу)?|следующий этап|вернись назад|этот этап выполнил[аи]?')) {
    return { type: 'finish', query: '' }; // «нет активной работы» — ответ ниже
  }
  if (lead(CONTINUE)) return { type: 'start', query: text, resume: true };
  if (lead(START) || /^(?:сейчас |теперь )?(?:буду|будем)/.test(s)) {
    // «Начинаю работу со штампом, он плохо скользит» — это рассказ, а не запуск, если нет глагола действия/технологии. Решает поиск технологии.
    return { type: 'start', query: text, resume: false };
  }
  return undefined;
}

/* ---------- Выполнение команд ---------- */
export interface WorkOptions { now?: Date; newId?: () => string; source?: 'voice' | 'text'; }

class W {
  writes: Write[] = [];
  now: Date;
  constructor(public data: Snapshot, public ctx: Context, public o: WorkOptions) { this.now = o.now ?? new Date(); }
  id() { return this.o.newId ? this.o.newId() : crypto.randomUUID(); }
  put(w: Write) {
    const i = this.writes.findIndex((x) => x.collection === w.collection && x.record.id === w.record.id);
    if (i >= 0) this.writes[i] = w; else this.writes.push(w);
  }
  done(reply: string, extra: Partial<Result> = {}): Result {
    this.ctx.at = this.now.getTime();
    return { reply, writes: this.writes, context: this.ctx, refs: [], ...extra };
  }
}

const short = (s: string, n = 80) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const lower = (s: string) => (s && !/^[А-ЯA-Z]{2}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/**
 * Возвращает undefined, если фраза — не команда процесса (тогда её обработает обычный разбор записей).
 */
export function workHandle(input: string, data: Snapshot, context: Context, o: WorkOptions = {}): Result | undefined {
  const w = new W(data, { ...context }, o);
  const raw = input.trim();
  const active = openSessions(data);
  const current = active.find((s) => s.status === 'active') ?? active[0];

  if (w.ctx.pending && (w.ctx.pending.type === 'tech' || w.ctx.pending.type === 'techEdit')) return answerPending(w, raw);
  if (!raw) return undefined;

  const cmd = parseCommand(raw, !!current);
  if (!cmd) return undefined;

  switch (cmd.type) {
    case 'edit': return proposeEdit(w, cmd.text);
    case 'start': return startFromSpeech(w, cmd.query, cmd.resume);
    case 'remark': {
      if (!current) return undefined;
      if (!cmd.text) return w.done('Что записать? Скажите: «Добавь замечание: …».');
      return remark(w, current, cmd.text, cmd.kind);
    }
    case 'finish':
      if (!current) return w.done('Сейчас нет запущенной работы.');
      if (/(?:этап|шаг)/.test(norm(cmd.query)) && !/работ|процесс|пайк|штамп|покрас|фрез|эмал/.test(norm(cmd.query))) return w.done('Уточните: закончили этап или всю работу? Скажите «этап выполнил» или «закончил работу».');
      return finish(w, current);
    default: break;
  }
  if (!current) return cmd.type === 'resume' ? undefined : w.done('Сейчас нет запущенной работы. Скажите, например: «Начинаю паять значки».');
  const s0 = current;
  let s = s0;
  const open = `/work/${s.id}`;
  switch (cmd.type) {
    case 'next': {
      if (s.status === 'paused') s = setStatus(s, 'active', w.now);
      const was = s.index, last = was >= s.steps.length - 1;
      s = stepDone(s, w.now);
      w.put({ collection: 'sessions', record: s });
      const done = s.steps[was];
      if (last) return w.done(`Этап «${done.title}» выполнен. Это был последний этап. Скажите «закончил работу», когда будете готовы.`, { open });
      return w.done(`Этап «${done.title}» выполнен. Дальше — этап ${s.index + 1}: ${s.steps[s.index].title}.`, { open });
    }
    case 'skip': s = stepSkip(s, w.now); w.put({ collection: 'sessions', record: s }); return w.done(`Пропустил этап. Сейчас этап ${s.index + 1}: ${s.steps[s.index]?.title ?? ''}.`, { open });
    case 'back': {
      if (s.index === 0) return w.done('Это первый этап.', { open });
      s = stepBack(s, w.now); w.put({ collection: 'sessions', record: s });
      return w.done(`Вернулся на этап ${s.index + 1}: ${s.steps[s.index].title}.`, { open });
    }
    case 'pause': w.put({ collection: 'sessions', record: setStatus(s, 'paused', w.now) }); return w.done(`Работа «${s.techName}» на паузе. Состояние сохранено. Чтобы вернуться, скажите «Продолжаю ${lower(s.techName)}».`);
    case 'resume': w.put({ collection: 'sessions', record: setStatus(s, 'active', w.now) }); return w.done('Продолжаем.', { open });
  }
  return undefined;
}

function remark(w: W, s: Session, text: string, kind: 'note' | 'result'): Result {
  const iso = w.now.toISOString();
  const step = s.steps[s.index];
  const entry: Entry = {
    id: w.id(), createdAt: iso, updatedAt: iso, rev: 1, raw: text, text: kind === 'result' ? `Результат: ${text}` : text, summary: short(text, 140),
    items: [{ kind: kind === 'result' ? 'observation' : 'observation', text, uncertain: false }], projectId: s.projectId, alsoProjectIds: [], taskIds: [], issueIds: [],
    source: w.o.source ?? 'voice', processedBy: 'local', sessionId: s.id, techId: s.techId, stepId: step?.id,
  };
  w.put({ collection: 'entries', record: entry });
  w.put({ collection: 'sessions', record: touch(s, { log: [...s.log, { at: iso, type: 'note', text, stepId: step?.id, entryId: entry.id }] }, iso) });
  return w.done(`${kind === 'result' ? 'Записал результат' : 'Добавил замечание'} к этапу ${s.index + 1}: «${short(text, 70)}». Технологию это не меняет.`, { refs: [{ collection: 'entries', id: entry.id }] });
}

function finish(w: W, s: Session): Result {
  const done = s.doneIds.length, total = s.steps.length;
  w.put({ collection: 'sessions', record: setStatus(s, 'done', w.now) });
  return w.done(`Работа «${s.techName}» завершена: выполнено этапов ${done} из ${total}. Итог открыт на экране — там можно записать результат.`, { open: `/work/${s.id}` });
}

function techChoices(techs: Tech[], query: string): Choice[] {
  return [...techs.slice(0, 3).map((t) => ({ id: t.id, label: t.name })), { id: 'new:' + query, label: `Создать новую технологию «${query}»` }];
}

/** Название технологии из фразы запуска: остаток после глагола. */
function techNameFrom(text: string): string {
  const rest = trimPunct(text.replace(new RegExp(`^(?:а |и |ну |так |вот |теперь |давайте |давай )?(?:${START}|${CONTINUE})(?![а-я])`, 'i'), '').replace(/^(?:сейчас|вчерашнюю|вчерашний|вчерашнее|сегодняшнюю|работу|работать|по|с)\s+/i, ''));
  return cap(rest);
}

function startFromSpeech(w: W, text: string, resume: boolean): Result | undefined {
  const techs = live(w.data.techs);
  const projects = live(w.data.projects);
  const hits = matchTechs(text, techs, projects);
  const { tech, ambiguous } = bestTech(hits);

  if (resume) {
    const open = openSessions(w.data);
    const matched = open.filter((s) => (tech ? s.techId === tech.id : ambiguous.length ? ambiguous.some((t) => t.id === s.techId) : false));
    const pick = matched[0] ?? (hits.length === 0 ? open[0] : undefined);
    if (pick) {
      if (open.some((s) => s.id !== pick.id && s.status === 'active')) for (const s of open) if (s.id !== pick.id && s.status === 'active') w.put({ collection: 'sessions', record: setStatus(s, 'paused', w.now) });
      w.put({ collection: 'sessions', record: pick.status === 'paused' ? setStatus(pick, 'active', w.now) : pick });
      return w.done(`Продолжаем «${pick.techName}» с этапа ${pick.index + 1}: ${pick.steps[pick.index]?.title ?? ''}.`, { open: `/work/${pick.id}` });
    }
    // Незавершённой работы нет — запускаем заново.
  }

  if (!tech && !ambiguous.length) {
    // Это может быть обычный рассказ («Начинаю работу со штампом, он плохо скользит»). Запуском считаем только фразу, где назван процесс.
    const name = techNameFrom(text);
    const looksLikeStart = /^(?:начина|начну|начн|буду|будем|сейчас буду|запуска|запущу|приступа|приступлю|стартую|продолжа|возобновля|включаю|берусь)/.test(norm(text)) && name.split(/\s+/).filter(Boolean).length <= 5 && !/[,.!?]/.test(text.replace(/[.!?]+$/, ''));
    if (!looksLikeStart || !name) return undefined;
    const all = [...techs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const choices = techChoices(all, name);
    w.ctx.pending = { type: 'tech', choices, entryId: '', text: name };
    return w.done(techs.length
      ? `Технологии «${lower(name)}» среди сохранённых нет. Выберите существующую или создайте новую: ${choices.map((c, i) => `${i + 1}) ${c.label}`).join('; ')}.`
      : `Сохранённых технологий пока нет. Создать «${name}»? Я не буду придумывать этапы — вы заполните их сами.`);
  }
  if (!tech) {
    const choices = ambiguous.slice(0, 4).map((t) => ({ id: t.id, label: t.name }));
    w.ctx.pending = { type: 'tech', choices, entryId: '', text };
    return w.done(`Подходит несколько технологий. Какую запустить? ${choices.map((c, i) => `${i + 1}) ${c.label}`).join('; ')}.`);
  }
  return launch(w, tech);
}

export function launch(w: W, tech: Tech): Result {
  if (!tech.steps.length) return w.done(`В технологии «${tech.name}» пока нет этапов. Заполните их в редакторе — я их не придумываю.`, { open: `/tech/${tech.id}` });
  for (const s of openSessions(w.data)) if (s.status === 'active') w.put({ collection: 'sessions', record: setStatus(s, 'paused', w.now) });
  const s = newSession(tech, w.now, w.id());
  w.put({ collection: 'sessions', record: s });
  w.ctx.projectId = tech.projectIds[0] ?? w.ctx.projectId;
  const warn = tech.level === 'verified' ? '' : tech.level === 'experimental' ? ' Технология не отмечена как проверенная.' : ' Технология помечена как предположение.';
  return w.done(`Открываю «${tech.name}». Этап 1 из ${s.steps.length}: ${s.steps[0].title}.${warn}`, { open: `/work/${s.id}` });
}

function answerPending(w: W, raw: string): Result | undefined {
  const p = w.ctx.pending!;
  const s = norm(trimPunct(raw));
  if (/^(?:отмена|нет|не надо|не нужно|ничего|отменить)$/.test(s)) { w.ctx.pending = undefined; return w.done('Хорошо, ничего не меняю.'); }

  if (p.type === 'techEdit') {
    if (!/^(?:да|давай|подтверждаю|сохрани|согласен|ок|окей|верно|правильно|добавь|делай)$/.test(s)) { return undefined; }
    const e = p.edit!;
    const tech = live(w.data.techs).find((t) => t.id === e.techId);
    w.ctx.pending = undefined;
    if (!tech) return w.done('Эта технология уже удалена.');
    const next = applyEdit(tech, e, w.now, () => w.id());
    w.put({ collection: 'techs', record: next });
    return w.done(`Сохранил новую версию «${tech.name}». Прежняя версия осталась в истории.${tech.level === 'verified' ? ' Статус «проверено» снят до вашего подтверждения.' : ''}`, { open: `/tech/${tech.id}` });
  }

  let i = -1;
  const m = /^(?:номер )?([1-4])$/.exec(s);
  if (m) i = Number(m[1]) - 1; else if (s.split(' ').length <= 3) i = ['перв', 'втор', 'трет', 'четверт'].findIndex((o) => s.startsWith(o));
  let c: Choice | undefined = p.choices.find((x) => x.id === raw) ?? p.choices[i];
  if (!c && /^(?:созда[йт]ь?|новую|создай)/.test(s)) c = p.choices.find((x) => x.id.startsWith('new:'));
  if (!c) return undefined;
  w.ctx.pending = undefined;
  if (c.id.startsWith('new:')) {
    const name = cap(c.id.slice(4)) || 'Новая технология';
    const iso = w.now.toISOString();
    const tech: Tech = { id: w.id(), createdAt: iso, updatedAt: iso, rev: 1, name, projectIds: w.ctx.projectId ? [w.ctx.projectId] : [], aliases: '', steps: [], level: 'experimental' };
    w.put({ collection: 'techs', record: tech });
    return w.done(`Создал технологию «${name}». Добавьте этапы в редакторе.`, { open: `/tech/${tech.id}` });
  }
  const tech = live(w.data.techs).find((t) => t.id === c.id);
  return tech ? launch(w, tech) : w.done('Эта технология уже удалена.');
}

/* ---------- Голосовая правка технологии: только предложение, сохранение после «да» ---------- */
function gen(s: string): string {
  const t = trimPunct(s);
  return cap(t.replace(/^([а-яё]+?)ки(?=\s|$)/i, '$1ка').replace(/^([а-яё]+?)ии(?=\s|$)/i, '$1ия'));
}

function proposeEdit(w: W, text: string): Result {
  const s = norm(text);
  const techs = live(w.data.techs);
  const hits = matchTechs(text.replace(/этап.*$/i, ''), techs, live(w.data.projects));
  const { tech, ambiguous } = bestTech(hits);
  if (!tech) return w.done(ambiguous.length ? `Уточните, какую технологию менять: ${ambiguous.map((t) => t.name).join(', ')}.` : 'Не нашёл такую технологию. Назовите её так, как она записана.');
  const remove = /(?:удали|убери)/.test(s);
  const steps = tech.steps;
  const edit: TechEdit = { techId: tech.id, op: remove ? 'remove' : 'add', title: '' };

  if (remove) {
    const m = /этап(?:а|у)?\s+(?:номер\s+)?(\d{1,2})|этап(?:а|у)?\s+(.+)$/.exec(norm(text));
    const byNo = m?.[1] ? steps[Number(m[1]) - 1] : undefined;
    const q = m?.[2] ? trimPunct(m[2]).replace(/["«»]/g, '') : '';
    const byName = q ? steps.find((x) => norm(x.title) === norm(q)) ?? steps.find((x) => norm(x.title).includes(norm(q)) || norm(q).includes(norm(x.title))) : undefined;
    const target = byNo ?? byName;
    if (!target) return w.done('Не понял, какой этап удалить. Назовите его номер или название.');
    edit.stepId = target.id; edit.title = target.title;
  } else {
    const after = /(?:после|перед)\s+(.+?)\s+(?:добавь|добавить|вставь)\s+этап\s+(.+)$/i.exec(text);
    const simple = /(?:добавь|добавить|вставь)\s+этап\s+(.+?)(?:\s+(?:после|перед)\s+(.+))?$/i.exec(text);
    const title = after ? after[2] : simple?.[1];
    const anchor = after ? after[1] : simple?.[2];
    const before = /перед/.test(norm(after ? text.slice(0, text.search(/добав|вставь/i)) : anchor ? text.slice(text.indexOf(anchor) - 10, text.indexOf(anchor)) : ''));
    if (!title) return w.done('Какой этап добавить? Скажите: «В технологии пайки после подготовки добавь этап проверки булавок».');
    edit.title = gen(title.replace(/^["«]|["»]$/g, ''));
    if (anchor) {
      const q = norm(trimPunct(anchor));
      const idx = steps.findIndex((x) => norm(x.title).includes(q) || q.includes(norm(x.title)) || norm(x.title).split(' ').some((a) => a.length > 4 && q.startsWith(a.slice(0, 5))));
      if (idx < 0) return w.done(`В «${tech.name}» нет этапа «${trimPunct(anchor)}». Этапы: ${steps.map((x, i) => `${i + 1}) ${x.title}`).join('; ') || 'пока нет'}.`);
      edit.afterIndex = before ? idx - 1 : idx;
    }
  }
  w.ctx.pending = { type: 'techEdit', choices: [{ id: 'да', label: 'Да, сохранить' }, { id: 'нет', label: 'Нет' }], entryId: '', text, edit };
  const where = edit.op === 'add' ? (edit.afterIndex === undefined ? 'в конец' : edit.afterIndex < 0 ? 'в начало' : `после этапа ${edit.afterIndex + 1} «${steps[edit.afterIndex].title}»`) : '';
  const verified = tech.level === 'verified' ? ' Технология отмечена как проверенная: после правки статус будет снят.' : '';
  return w.done(`${edit.op === 'add' ? `Добавить в «${tech.name}» этап «${edit.title}» ${where}` : `Удалить из «${tech.name}» этап «${edit.title}»`}? Прежняя версия сохранится.${verified} Скажите «да» или «нет».`, { refs: [{ collection: 'techs', id: tech.id }] });
}

export const dayLabel = (iso: string) => `${human(dayKey(new Date(iso)))}, ${timeOf(iso)}`;

/** Новые записи, сделанные во время активной работы, автоматически привязываются к ней. */
export function attachToSession(writes: Write[], s: Session | undefined, now: Date): Write[] {
  if (!s || s.status !== 'active') return [];
  const step = s.steps[s.index];
  const iso = now.toISOString();
  let log = s.log;
  for (const w of writes) {
    if (w.collection !== 'entries' || w.record.rev !== 1 || w.record.sessionId) continue;
    w.record.sessionId = s.id; w.record.techId = s.techId; w.record.stepId = step?.id;
    if (!w.record.projectId && s.projectId) w.record.projectId = s.projectId;
    log = [...log, { at: iso, type: 'note', text: w.record.summary, stepId: step?.id, entryId: w.record.id }];
  }
  return log === s.log ? [] : [{ collection: 'sessions', record: touch(s, { log }, iso) }];
}
