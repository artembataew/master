import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, emptyContext } from '../src/core/assistant';
import { workHandle, emptyStep, openSessions, activeSession } from '../src/core/work';
import { DEFAULT_PROJECTS } from '../src/core/projects';
import type { Context, Snapshot, Tech, Result } from '../src/core/types';

function world() {
  let n = 0;
  let now = new Date(2026, 11, 2, 9, 0);
  const iso = now.toISOString();
  const data: Snapshot = { projects: DEFAULT_PROJECTS.map((p) => ({ ...p, createdAt: iso, updatedAt: iso, rev: 1 })), entries: [], tasks: [], issues: [], knowledge: [], techs: [], sessions: [] };
  let ctx: Context = emptyContext();
  const apply = (r: Result) => { ctx = r.context; for (const w of r.writes) { const l = data[w.collection] as any[]; const i = l.findIndex((x) => x.id === w.record.id); if (i >= 0) l[i] = w.record; else l.push(w.record); } };
  const tech = (name: string, titles: string[], projectIds: string[] = [], extra: Partial<Tech> = {}) => {
    data.techs.push({ id: 't' + (++n), createdAt: iso, updatedAt: iso, rev: 1, name, projectIds, aliases: '', level: 'experimental', steps: titles.map((t, i) => ({ ...emptyStep('s' + n + i, t), description: 'Описание ' + t })), ...extra });
    return data.techs[data.techs.length - 1];
  };
  return {
    data, tech, get ctx() { return ctx; },
    advance(ms = 60000) { now = new Date(now.getTime() + ms); },
    say(text: string): Result {
      this.advance(20000);
      const o = { now, newId: () => `id${++n}` };
      const r = workHandle(text, structuredClone(data), ctx, o) ?? handle(text, structuredClone(data), ctx, o);
      apply(r); return r;
    },
  };
}

test('«Начинаю паять значки» открывает сохранённую технологию', () => {
  const w = world();
  w.tech('Штамповка', ['Подготовка', 'Удар']);
  const t = w.tech('Пайка значков', ['Подготовка', 'Нагрев', 'Проверка'], ['p-badges']);
  const r = w.say('Начинаю паять значки');
  assert.equal(r.open, `/work/${w.data.sessions[0].id}`);
  assert.equal(w.data.sessions[0].techId, t.id);
  assert.match(r.reply, /Этап 1 из 3: Подготовка/);
});

test('разговорные формулировки выбирают нужную технологию', () => {
  const w = world();
  w.tech('Штамповка', ['Подготовка']);
  w.tech('Пайка значков', ['Подготовка'], ['p-badges']);
  w.tech('Покраска значков', ['Подготовка'], ['p-badges']);
  w.tech('Фрезеровка ЧПУ', ['Подготовка']);
  for (const [phrase, name] of [['Начинаю штамповать', 'Штамповка'], ['Сейчас буду красить значки', 'Покраска значков'], ['Запускаю фрезеровку', 'Фрезеровка ЧПУ'], ['Приступаю к пайке значков', 'Пайка значков']] as const) {
    w.data.sessions.length = 0;
    w.say(phrase);
    assert.equal(w.data.sessions[0]?.techName, name, phrase);
  }
});

test('технологии нет — предлагает выбрать или создать, не выдумывает этапы', () => {
  const w = world();
  w.tech('Штамповка', ['Подготовка']);
  const r = w.say('Начинаю паять значки');
  assert.match(r.reply, /нет/);
  assert.equal(w.data.sessions.length, 0);
  w.say('создай');
  const created = w.data.techs.find((t) => t.name !== 'Штамповка')!;
  assert.equal(created.steps.length, 0);
});

test('нет технологий — «Начинаю работу со штампом, он плохо скользит» остаётся рассказом', () => {
  const w = world();
  assert.equal(workHandle('Начинаю работу со штампом, он плохо скользит.', w.data, emptyContext()), undefined);
});

test('этапы: далее, назад, замечание, пауза, продолжение и завершение', () => {
  const w = world();
  w.tech('Пайка значков', ['Подготовка', 'Нагрев', 'Остывание'], ['p-badges']);
  w.say('Начинаю паять значки');
  w.say('Следующий этап');
  let s = w.data.sessions[0];
  assert.equal(s.index, 1); assert.equal(s.doneIds.length, 1);
  w.say('Вернись назад');
  assert.equal(w.data.sessions[0].index, 0);
  const r = w.say('Добавь замечание: припой плохо растекается');
  const entry = w.data.entries[0];
  assert.equal(entry.sessionId, s.id); assert.equal(entry.techId, s.techId); assert.equal(entry.projectId, 'p-badges');
  assert.match(r.reply, /Технологию это не меняет/);
  assert.equal(w.data.techs[0].rev, 1, 'замечание не меняет технологию');
  w.say('Приостанови работу');
  assert.equal(w.data.sessions[0].status, 'paused'); assert.equal(activeSession(w.data), undefined);
  w.advance(24 * 3600 * 1000);
  const c = w.say('Продолжаю вчерашнюю пайку');
  assert.equal(w.data.sessions[0].status, 'active'); assert.equal(w.data.sessions.length, 1);
  assert.match(c.reply, /Продолжаем/);
  w.say('Следующий этап'); w.say('Этот этап выполнил'); w.say('Далее');
  assert.equal(w.data.sessions[0].doneIds.length, 3);
  w.say('Закончил пайку');
  assert.equal(w.data.sessions[0].status, 'done'); assert.equal(openSessions(w.data).length, 0);
  assert.equal(w.data.sessions[0].log.filter((l) => l.type === 'note').length, 1);
});

test('обычная реплика во время работы привязывается к процессу, а не к случайному проекту', () => {
  const w = world();
  w.tech('Пайка значков', ['Подготовка'], ['p-badges']);
  w.say('Начинаю паять значки');
  assert.equal(workHandle('Припой плохо растекается', w.data, w.ctx), undefined);
  assert.equal(w.ctx.projectId, 'p-badges');
});

test('без работы команды процесса не ломают обычные записи', () => {
  const w = world();
  assert.match(w.say('Следующий этап').reply, /нет запущенной работы/);
  assert.equal(workHandle('Закончили покраску значков, получилось хорошо, только эмаль тянется.', w.data, emptyContext()), undefined);
});

test('голосовая правка: предложение → подтверждение → новая версия, проверенный статус снимается', () => {
  const w = world();
  const t = w.tech('Пайка значков', ['Подготовка', 'Нагрев'], ['p-badges'], { level: 'verified' });
  const r = w.say('В технологии пайки после подготовки добавь этап проверки булавок');
  assert.match(r.reply, /Добавить в «Пайка значков» этап «Проверка булавок» после этапа 1/);
  assert.equal(w.data.techs[0].steps.length, 2, 'до подтверждения ничего не меняется');
  w.say('да');
  const after = w.data.techs[0];
  assert.deepEqual(after.steps.map((s) => s.title), ['Подготовка', 'Проверка булавок', 'Нагрев']);
  assert.equal(after.rev, t.rev + 1);
  assert.equal(after.level, 'experimental');
});

test('голосовая правка: «нет» отменяет', () => {
  const w = world();
  w.tech('Пайка значков', ['Подготовка', 'Нагрев'], ['p-badges']);
  w.say('В технологии пайки после подготовки добавь этап проверки булавок');
  w.say('нет');
  assert.equal(w.data.techs[0].steps.length, 2);
});

test('вопросы: проблемы при пайке, как красили, изменения технологии', () => {
  const w = world();
  w.tech('Покраска значков', ['Грунт', 'Эмаль'], ['p-badges']);
  w.tech('Штамповка', ['Подготовка']);
  w.say('Пайка. Припой плохо растекается.');
  w.say('Сегодня лучше подготовил поверхность, стало нормально.');
  assert.match(w.say('Какие проблемы возникали при пайке?').reply, /1 проблема/);
  const a = w.say('Как мы красили значки в прошлый раз?');
  assert.match(a.reply, /1\) Грунт; 2\) Эмаль/);
  assert.match(w.say('Покажи все изменения технологии штамповки').open!, /^\/tech\/.+\?history=1$/);
});

test('нельзя утверждать причину: улучшение записывается как наблюдение, проблема остаётся открытой', () => {
  const w = world();
  w.say('Припой плохо растекается.');
  w.advance(86400000);
  w.say('Сегодня попробовал лучше подготовить поверхность, стало нормально.');
  assert.equal(w.data.issues[0].status, 'open');
});

import { splitSteps } from '../src/core/steps';
test('разбор рассказа на этапы без выдумок', () => {
  const r = splitSteps('Сначала обезжириваем поверхность, потом наносим флюс, затем греем до прозрачности кислоты, в конце промываем в воде');
  assert.deepEqual(r.map((x) => x.title), ['Обезжириваем поверхность', 'Наносим флюс', 'Греем до прозрачности кислоты', 'Промываем в воде']);
});
test('разбор нумерованного списка и строк', () => {
  assert.equal(splitSteps('1. Подготовка\n2) Нагрев\n3 Остывание').length >= 2, true);
  assert.deepEqual(splitSteps('1. Подготовка поверхности\n2. Нагрев\n   до прозрачности\n3. Остывание').map((x) => x.title), ['Подготовка поверхности', 'Нагрев до прозрачности', 'Остывание']);
  assert.equal(splitSteps('Подготовка\nНагрев\nОстывание').length, 3);
});
