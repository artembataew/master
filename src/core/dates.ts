import { norm, word } from './text';

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const NUM: Record<string, number> = { один: 1, одну: 1, одни: 1, два: 2, две: 2, пару: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10, одиннадцать: 11, двенадцать: 12, пятнадцать: 15, двадцать: 20, тридцать: 30, сорок: 40 };
const NUM_RE = `\\d{1,3}|${Object.keys(NUM).join('|')}`;
const toNum = (s?: string) => (!s ? 1 : NUM[s] ?? Number(s));
const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'сред[уа]', 'четверг', 'пятниц[уа]', 'суббот[уа]'];

export interface When {
  due?: string;
  remindAt?: string;
  /** Фрагменты с датой и временем (для очистки названия задачи). */
  matches: string[];
}

/**
 * Срок из фразы. Берётся последнее упоминание: так учитываются самоисправления
 * («завтра… нет, лучше в пятницу»). «Не завтра» игнорируется.
 */
export function parseWhen(input: string, now: Date): When {
  const s = norm(input);
  const found: { at: number; date: Date; text: string }[] = [];
  const matches: string[] = [];
  const scan = (pattern: string, f: (m: RegExpExecArray) => Date | undefined) => {
    const re = word(pattern, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const date = f(m);
      if (!date) continue;
      matches.push(m[0]);
      if (!/(?<![а-я])не\s+$/.test(s.slice(0, m.index))) found.push({ at: m.index, date, text: m[0] });
    }
  };
  let exact: Date | undefined;

  scan('(?:на )?послезавтра', () => addDays(now, 2));
  scan('(?:на )?завтра(?:шний день)?', () => addDays(now, 1));
  scan('(?:на )?сегодня', () => addDays(now, 0));
  scan(`через (?:(${NUM_RE}) )?(?:день|дня|дней)`, (m) => addDays(now, toNum(m[1])));
  scan(`через (?:(${NUM_RE}) )?(?:неделю|недели|недель)`, (m) => addDays(now, 7 * toNum(m[1])));
  scan(`через (?:(${NUM_RE}|пол) ?)?(?:минуту|минуты|минут|часа|часов|час)`, (m) => {
    const minutes = /минут/.test(m[0]) ? toNum(m[1]) : m[1] === 'пол' ? 30 : 60 * toNum(m[1]);
    exact = new Date(now.getTime() + minutes * 60000);
    return exact;
  });
  scan('на следующей неделе', () => addDays(now, ((8 - now.getDay()) % 7) || 7));
  WEEKDAYS.forEach((name, i) =>
    scan(`(?:во?|к|ко|на|до) (?:следующ(?:ий|ую|ее) )?(?:${name}|${['воскресенью', 'понедельнику', 'вторнику', 'среде', 'четвергу', 'пятнице', 'субботе'][i]})`,
      () => addDays(now, ((i - now.getDay() + 7) % 7) || 7)));
  const calendar = (day: number, month: number, year?: number) => {
    let d = new Date(year ?? now.getFullYear(), month, day);
    if (d.getDate() !== day || d.getMonth() !== month) return undefined;
    if (!year && d < addDays(now, 0)) d = new Date(now.getFullYear() + 1, month, day);
    return d;
  };
  MONTHS.forEach((mon, i) =>
    scan(`(?:(?:к|до|на) )?(\\d{1,2})(?:-?го)? ${mon}[а-я]{0,2}`, (m) => calendar(Number(m[1]), i)));
  // Только с предлогом, иначе «1.5 мм» превратится в дату.
  scan('(?:к|до|на) (\\d{1,2})\\.(\\d{2})(?:\\.(\\d{4}))?', (m) => calendar(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : undefined));

  found.sort((a, b) => a.at - b.at || b.text.length - a.text.length);
  const chosen = found.length ? found[found.length - 1] : undefined;

  // Время суток.
  let hour: number | undefined, minute = 0;
  const timeRe = word(`в (\\d{1,2})(?::(\\d{2}))?(?: ?(час(?:а|ов)?))?(?: (утра|дня|вечера))?`, 'g');
  let t: RegExpExecArray | null;
  while ((t = timeRe.exec(s))) {
    if (!t[2] && !t[3] && !t[4]) continue; // «в 3 раза» — не время
    let h = Number(t[1]);
    if ((t[4] === 'вечера' || t[4] === 'дня') && h < 12) h += 12;
    if (h > 23 || Number(t[2] ?? 0) > 59) continue;
    hour = h; minute = Number(t[2] ?? 0); matches.push(t[0]);
  }
  if (hour === undefined) {
    const parts: [string, number][] = [['(?:с )?утра|утром', 9], ['после обеда', 14], ['вечером', 18]];
    for (const [p, h] of parts) {
      const m = word(p).exec(s);
      if (m) { hour = h; matches.push(m[0]); }
    }
  }

  const isRelativeTime = !!exact && chosen?.date === exact;
  let date = chosen?.date;
  if (!date && hour !== undefined) {
    date = addDays(now, 0);
    if (new Date(date).setHours(hour, minute) <= now.getTime()) date = addDays(now, 1);
  }
  if (!date) return { matches };
  let remind: Date | undefined;
  if (isRelativeTime) remind = date;
  else if (hour !== undefined) remind = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute);
  return { due: dayKey(date), remindAt: remind?.toISOString(), matches };
}

/** Период для вопросов о прошлом: «вчера», «на прошлой неделе». */
export function parsePeriod(input: string, now: Date): { from: string; to: string; label: string } | undefined {
  const s = norm(input);
  const one = (d: Date, label: string) => ({ from: dayKey(d), to: dayKey(d), label });
  if (word('позавчера').test(s)) return one(addDays(now, -2), 'позавчера');
  if (word('вчера').test(s)) return one(addDays(now, -1), 'вчера');
  if (word('сегодня').test(s)) return one(now, 'сегодня');
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  if (word('на прошлой неделе').test(s)) return { from: dayKey(addDays(monday, -7)), to: dayKey(addDays(monday, -1)), label: 'на прошлой неделе' };
  if (word('(?:на этой|за эту|за) недел[еюи]').test(s)) return { from: dayKey(monday), to: dayKey(now), label: 'на этой неделе' };
  return undefined;
}

export function human(key: string, now = new Date()): string {
  if (key === dayKey(now)) return 'сегодня';
  if (key === dayKey(addDays(now, 1))) return 'завтра';
  if (key === dayKey(addDays(now, -1))) return 'вчера';
  const d = fromKey(key);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
