/** Работа с русским текстом. \b в JavaScript не понимает кириллицу, поэтому границы слов заданы явно. */
export const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

/** Регулярное выражение «целое слово/фраза» для нормализованного текста. */
export const word = (pattern: string, flags = '') =>
  new RegExp(`(?<![а-яa-z0-9])(?:${pattern})(?![а-яa-z0-9])`, flags);

export const has = (s: string, pattern: string) => word(pattern).test(norm(s));

export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const trimPunct = (s: string) => s.replace(/^[\s,.;:!?—–-]+|[\s,;:—–-]+$/g, '').replace(/\.+$/, '').trim();

/** Убирает звуки-паразиты. Смысловые слова («может», «кажется») не трогаются. */
export function clean(s: string): string {
  return s
    .replace(/(?<![а-яёa-z])(?:э+м*|м{2,}|ну вот|короче говоря|короче|как бы|это самое)(?![а-яёa-z])[,]?/gi, ' ')
    .replace(/(?<![а-яёa-z-])([а-яё]+)(?:\s+\1)(?![а-яёa-z-])/gi, '$1')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+/, '')
    .replace(/^(?:ну|так вот)[\s,]+/i, '')
    .trim();
}

const STOP = new Set(('и в во на с со по к ко у о об от за из до для при а но же ли бы не ни это этот эта эти тот та то так там тут вот как что чтобы который мы я он она оно они ты вы мне нам его ее их мой наш ' +
  'был была было были быть есть будет еще уже все всё надо нужно может можно очень потом сегодня завтра вчера раз прошлый прошлым прошлой покажи напомни найди расскажи говорил говорили делали сделали работа работу работы работой история историю записи записей про меня').split(' '));

const ENDINGS = /(?:иями|ями|ами|ией|иях|ого|его|ому|ему|ыми|ими|ешь|ете|ишь|ите|ала|али|ало|ила|или|ило|ать|ять|ить|еть|ов|ев|ей|ой|ый|ий|ая|яя|ое|ее|ые|ие|ом|ем|ам|ям|ах|ях|ую|юю|ет|ит|ут|ют|ат|ят|ал|ял|ил|ка|ки|ку|ке|а|я|о|е|ы|и|у|ю|ь|й)$/;

export function stem(w: string): string {
  // Беглые гласные и чередования частых производственных слов.
  if (/^(?:пая|пай|спая|запая|припая|перепая)/.test(w)) return 'пая';
  if (/^припо/.test(w)) return 'припо';
  if (/^знач(?:ок|к)/.test(w)) return 'значк';
  if (w.length <= 3) return w;
  const s = w.replace(/(?:ся|сь)$/, '').replace(ENDINGS, '');
  return s.length >= 3 ? s : w.slice(0, 3);
}

export const tokens = (s: string): string[] =>
  (norm(s).match(/[а-яa-z0-9]+/g) ?? []).filter((w) => !STOP.has(w) && (w.length > 1 || /\d/.test(w))).map(stem);

/** Доля слов запроса a, найденных в b. */
export function overlap(a: string, b: string): number {
  const qa = [...new Set(tokens(a))];
  if (!qa.length) return 0;
  const tb = new Set(tokens(b));
  return qa.filter((t) => tb.has(t)).length / qa.length;
}

export const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};
