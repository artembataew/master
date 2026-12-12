/** Локальный разбор речи по правилам. Ничего не придумывает: все тексты — слова пользователя. */
import { parseWhen, type When } from './dates';
import { cap, clean, has, norm, trimPunct, word } from './text';
import type { Item, ItemKind } from './types';

export const HEDGE = 'может(?: быть)?|возможно|наверное|наверно|кажется|вероятно|видимо|похоже|по-?моему|думаю|предполагаю|скорее всего|не уверен[а]?|не факт|мне кажется';

/** Места, где начинается новая мысль, даже если распознавание не расставило знаки препинания. */
const BREAKS = [
  '(?:(?:надо|нужно)(?: будет)? )?(?:(?:завтра|послезавтра) )?(?:надо|нужно|необходимо)',
  '(?:завтра|послезавтра) (?:(?:по)?пробуем|(?:по)?пробую|проверим|проверю|посмотрим|посмотрю|сделаем|сделаю|переделаем|переделаю)',
  'напомни', 'не забыть', 'возможно', 'может(?: быть)?', 'наверное', 'кстати', 'есть идея', 'идея', 'запомни', 'добавь в технологию',
];

export function segments(text: string): string[] {
  const out: string[] = [];
  for (const sentence of clean(text).split(/(?<=[.!?…])\s+|\s*[;\n]\s*/)) {
    const s = norm(sentence);
    const cuts = new Set<number>([0]);
    const re = word(BREAKS.join('|'), 'g');
    let m: RegExpExecArray | null;
    let coveredTo = 0;
    while ((m = re.exec(s))) {
      if (m.index < coveredTo) continue;
      coveredTo = m.index + m[0].length;
      let at = m.index;
      // Дата и вводные слова перед маркером принадлежат новой мысли.
      const lead = /(?:(?<![а-я])(?:а|и|но|так что|значит|еще|завтра|послезавтра|сегодня|потом|в понедельник|во вторник|в среду|в четверг|в пятницу|в субботу|может(?: быть)?,?|возможно,?|наверное,?)\s+)+$/.exec(s.slice(0, at));
      if (lead) at = lead.index;
      const before = s.slice(0, at).trim();
      // «Он, может, треснул», «это нужно» не разрываем посреди короткой фразы.
      if (!before || /(?:^|\s)(?:надо|нужно|напомни|не|мне|нам|если|что|чтобы|как|где|когда|он|она|оно|они|это)$/.test(before)) continue;
      cuts.add(at);
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    sorted.forEach((c, i) => {
      const part = trimPunct(sentence.slice(c, sorted[i + 1]));
      if (part) out.push(part + (/\?\s*$/.test(sentence) && i === sorted.length - 1 && !part.endsWith('?') ? '?' : ''));
    });
  }
  return out;
}

const PROBLEM = 'плохо|не получается|не получилось|не получаются|не работает|не растекается|не скользит|не держит(?:ся)?|не пропаивается|не пропаялось|не режет|не выходит|не садится|не прилегает|проблем[аыуе]|брак[ау]?|трещин[аыу]?|треснул[аио]?|лопнул[аио]?|сломал(?:ся|ась|ось|и|а)?|заедает|клинит|царапает(?:ся)?|царапин[аыу]|перегрел[аио]?|перегревается|отваливается|отвалил(?:ся|ась|ось|и)|отслаивается|пузыр[иья]|раковин[аыу]|непропай|деформировал[а-я]*|повел[ао]|вибрирует|вибраци[яию]|горит|подгорает|мутн[а-я]+|криво|неровно|дефект[ыа]?';
const RESOLVED = 'разобрались|разобрался|разобралась|решили проблему|проблем[ау] решили|проблема решена|решил(?:и|а)? проблему|устранили|устранил[а]?|исправили|исправил[а]?|заработал[аои]?|проблема была|причина была|дело было|оказалось,? (?:что )?(?:дело|причина|проблема)';
const NOT_RESOLVED = 'не (?:разобрались|разобрался|решили|решил|решена|устранили|устранил|исправили|исправил|заработал[аои]?)|пока не|так и не';
const OBLIGATION = 'надо|нужно|необходимо|не забыть|следует|требуется|напомни(?:те)?(?: мне)?|задача:?';
const INTENT = '(?:по)?пробуем|(?:по)?пробую|проверим|проверю|посмотрим|посмотрю|сделаем|сделаю|переделаем|переделаю|закажем|закажу|куплю|купим|позвоню|отправлю|отправим|доделаем|доделаю|зачистим|зачищу|отполируем|отполирую|припаяем|припаяю';
const NOT_OBLIGATION = 'не (?:надо|нужно)|(?:надо|нужно) было|нет необходимости';
const IDEA = 'идея|придумал[а]?|а что если|что если|хорошо бы|было бы неплохо|интересно попробовать|как вариант';
const INSTRUCTION = 'сначала|сперва|порядок такой|технология такая|делаем так|делается так|делать так|последовательность|режим(?:ы)?:|инструкция';

export const isUncertain = (s: string) => has(s, HEDGE);
export const isResolution = (s: string) => has(s, RESOLVED) && !has(s, NOT_RESOLVED) && !s.trim().endsWith('?');

export interface Parsed { items: (Item & { when?: When })[]; }

export function classify(segment: string, now: Date): ItemKind {
  const question = segment.trim().endsWith('?');
  if (isResolution(segment)) return isUncertain(segment) ? 'hypothesis' : 'solution';
  const when = parseWhen(segment, now);
  const obliged = has(segment, OBLIGATION) && !has(segment, NOT_OBLIGATION);
  const intends = !!when.due && has(segment, INTENT);
  if (!question && (obliged || intends)) {
    // «Может, надо…» без срока — лишь предположение, а не поручение.
    if (isUncertain(segment) && !when.due) return 'hypothesis';
    return 'task';
  }
  if (has(segment, IDEA)) return 'idea';
  if (isUncertain(segment)) return 'hypothesis';
  if (has(segment, PROBLEM)) return 'problem';
  if (has(segment, INSTRUCTION)) return 'instruction';
  return 'observation';
}

export function analyze(text: string, now: Date): Parsed {
  return {
    items: segments(text).map((s) => {
      const kind = classify(s, now);
      return { kind, text: cap(s), uncertain: isUncertain(s), when: kind === 'task' ? parseWhen(s, now) : undefined };
    }),
  };
}

/** Название задачи: убираем служебные слова и дату, остальное — дословно. */
export function taskTitle(segment: string, when?: When): string {
  let low = norm(segment); // та же длина, что и segment: позиции совпадают
  let out = segment;
  const cut = (re: RegExp) => {
    let m: RegExpExecArray | null;
    while ((m = re.exec(low))) {
      out = out.slice(0, m.index) + out.slice(m.index + m[0].length);
      low = low.slice(0, m.index) + low.slice(m.index + m[0].length);
    }
  };
  for (const match of when?.matches ?? []) cut(word(match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  cut(word('напомни(?:те)?(?: мне)?|не забыть|(?:мне |нам )?(?:надо|нужно)(?: будет)?|необходимо|следует|требуется|задача:?|пожалуйста'));
  cut(/^[\s,.:—-]*(?:а|и|но|так что|значит|еще|ещё|потом|что|чтобы)(?![а-я])/);
  out = out.replace(/^\s*(?:я\s+)?(?:думаю|наверное)[\s,]+/i, '').replace(/^\s*(?:по)?(?:пробуем|пробую)\s+(?=[а-яё]+(?:ть|ти)(?![а-яё]))/i, '');
  low = norm(out);
  return cap(trimPunct(out.replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/,\s*,/g, ',')));
}

/** Название из одного-двух общих слов без контекста бесполезно. */
export const isVague = (title: string) =>
  /^(?:(?:по)?пробу(?:ем|ю|й|ем проверить)|попробовать|проверить|проверим|проверю|посмотреть|посмотрим|посмотрю|сделать|разобраться|это сделать|это проверить|это посмотреть|(?:по)?пробуем это|это)?(?: это)?$/.test(norm(title));

export type Intent =
  | { type: 'note' }
  | { type: 'unresolved' }
  | { type: 'problems'; query: string }
  | { type: 'techHistory'; query: string }
  | { type: 'tasks' }
  | { type: 'recall'; query: string }
  | { type: 'history'; query: string }
  | { type: 'howto'; query: string }
  | { type: 'search'; query: string }
  /** soft — это может быть и обычный рассказ («сделали новую оснастку»). */
  | { type: 'complete'; query: string; soft?: boolean }
  | { type: 'start'; query: string }
  | { type: 'remember'; query: string }
  | { type: 'technology'; query: string }
  | { type: 'remindPrevious'; query: string }
  | { type: 'newProject'; query: string };

const after = (text: string, re: RegExp) => {
  const m = re.exec(norm(text));
  return m ? trimPunct(text.slice(m.index + m[0].length)) : '';
};

export function intent(input: string): Intent {
  const text = trimPunct(clean(input).replace(/^(?:мастер|слушай)[,!]?\s+/i, ''));
  const s = norm(text);
  const start = (p: string) => new RegExp(`^(?:а |и |ну |так )?(?:${p})(?![а-я])`).exec(s);
  let m: RegExpExecArray | null;

  if (start('(?:создай|заведи|открой)(?: новый)? проект')) return { type: 'newProject', query: after(text, /проект[:,]?/) };
  if (start('какие (?:у (?:меня|нас) )?(?:проблемы|трудности|неисправности) (?:возникали|были|встречались|случались|бывали)|какие (?:были )?проблемы (?:при|с|со|у|в)|все проблемы')) return { type: 'problems', query: text };
  if (word('(?:покажи|открой|расскажи)(?: мне)? (?:все |всю )?(?:изменения|версии|историю изменений|историю правок)(?: в| для| по)? технологи[июие]').test(s)) return { type: 'techHistory', query: text };
  if (start('какие (?:у (?:меня|нас) )?(?:еще )?(?:остались )?(?:есть )?(?:проблемы|вопросы)|что (?:еще )?не решен[оы]|(?:покажи )?(?:нерешенные|открытые) проблемы')) return { type: 'unresolved' };
  if (start('(?:какие|покажи|перечисли)(?: у меня| мои)?(?: есть)?(?: текущие)? задачи|что (?:у меня )?(?:надо|нужно) (?:с)?делать|что (?:у меня )?(?:запланировано|по плану|на сегодня|на завтра)')) return { type: 'tasks' };
  if (start('(?:что|о чем) (?:я|мы) (?:говорил[аи]?|делал[аи]?|записывал[аи]?|рассказывал[аи]?)')) return { type: 'recall', query: text };
  if (start('(?:покажи|открой|расскажи)(?: мне)? (?:всю )?историю')) return { type: 'history', query: after(text, /историю(?: работы)?/) };
  if (start('(?:напомни|расскажи|подскажи|покажи)(?: мне)?,? (?:как|какой|какая|какое|какие|каким|чем|почему|когда|что (?:мы|я)|при какой|технологию)(?![а-я])') || start('как (?:мы|я) [а-я]+(?:ли|л|ла)') || start('как мы (?:в прошлый раз )?[а-я]+'))
    return { type: 'howto', query: text };
  if ((m = start('найди|поищи|поиск'))) return { type: 'search', query: trimPunct(text.slice(m[0].length)) };
  if ((m = start('запомни(?:те)?(?:,? что| это)?'))) return { type: 'remember', query: trimPunct(text.slice(m[0].length)) };
  if (word('(?:добавь|запиши|внеси)(?: это)? в технологи[юи]').test(s)) return { type: 'technology', query: trimPunct(text.replace(/(?:добавь|запиши|внеси)(?: это)? в технологи[юи]/i, '')) };
  if ((m = start('напомни(?:те)?(?: мне)?(?: об этом| про это)?'))) {
    const rest = trimPunct(text.slice(m[0].length));
    const without = taskTitle(rest, parseWhen(rest, new Date()));
    if (!without || /^(?:об этом|про это|это)$/.test(norm(without))) return { type: 'remindPrevious', query: text };
  }
  if ((m = start('отметь(?:,)?(?: что)?(?: мы| я)?(?: это)?(?: уже)? (?:сделал[аи]?|выполнил[аи]?|выполнен[оа]|готов[оа])|(?:задача|задачу) (?:выполнен[аоу]|закрыта|закрой)|(?:закрой|заверши) задачу|отметь задачу(?: как)? выполненн?(?:ой|ую)')))
    return { type: 'complete', query: trimPunct(text.slice(m[0].length)) };
  if ((m = /^отметь (.+?) (?:как )?(?:выполненн(?:ым|ой|ое)|сделанн(?:ым|ой|ое))$/.exec(s))) return { type: 'complete', query: m[1] };
  if ((m = start('(?:это |все )?(?:уже )?(?:сделал[аи]?|выполнил[аи]?|сделано|готово)'))) {
    // Только короткий отчёт; длинный рассказ — это обычная запись.
    const rest = trimPunct(text.slice(m[0].length));
    if (rest.split(/\s+/).filter(Boolean).length <= 4 && !/[.!?]/.test(rest)) return { type: 'complete', query: rest, soft: true };
  }
  if ((m = start('(?:взял[аи]?|беру|возьми)(?: задачу)? в работу|(?:начал[аи]?|начинаю) задачу'))) return { type: 'start', query: trimPunct(text.slice(m[0].length)) };
  if ((m = start('отметь,? что(?: я| мы)?(?: уже)?'))) return { type: 'complete', query: trimPunct(text.slice(m[0].length)) };
  return { type: 'note' };
}
