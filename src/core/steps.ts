/** Разбор рассказа или списка на этапы. Слова берутся только из текста пользователя, ничего не добавляется. */
import { cap, clean, norm, trimPunct } from './text';

export interface DraftStep { title: string; description: string; }

const CONNECT = '(?:а )?(?:сначала|сперва|вначале|в начале|потом|затем|после этого|после чего|далее|дальше|следом|наконец|в конце|в итоге|и в конце|и потом|и затем|и после этого)';
const LEAD = new RegExp(`^(?:${CONNECT})[\\s,:-]*`, 'i');

const shortTitle = (s: string) => {
  const words = s.split(/\s+/);
  return cap(trimPunct(words.slice(0, 6).join(' ') + (words.length > 6 ? '…' : '')));
};

export function splitSteps(input: string): DraftStep[] {
  const text = input.replace(/\r/g, '').trim();
  if (!text) return [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const numbered = lines.filter((l) => /^(?:\d{1,2}[.)]|[-–—•*])\s+/.test(l));
  let parts: string[];
  if (numbered.length >= 2 || (lines.length >= 2 && numbered.length === lines.length)) {
    // Список: строка без номера продолжает предыдущий этап.
    parts = [];
    for (const l of lines) {
      if (/^(?:\d{1,2}[.)]|[-–—•*])\s+/.test(l) || !parts.length) parts.push(l.replace(/^(?:\d{1,2}[.)]|[-–—•*])\s*/, ''));
      else parts[parts.length - 1] += ' ' + l;
    }
  } else if (lines.length >= 3 && lines.every((l) => l.split(/\s+/).length <= 14)) {
    parts = lines; // каждая короткая строка — этап
  } else {
    // Рассказ: режем по связкам «сначала / потом / затем …» и по предложениям.
    const flat = clean(text.replace(/\n+/g, '. '));
    const cutRe = new RegExp(`(?<=[.!?;])\\s+|[,]?\\s+(?=${CONNECT}(?![а-яё]))`, 'gi');
    parts = flat.split(cutRe).filter(Boolean);
  }
  return parts
    .map((p) => trimPunct(p.replace(LEAD, '').replace(/^(?:и|а|но)\s+/i, '')))
    .filter((p) => norm(p).replace(/[^а-яa-z0-9]/g, '').length > 1)
    .map((p) => ({ title: shortTitle(p), description: p.split(/\s+/).length > 6 ? cap(p) : '' }));
}
