import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, emptyContext } from '../src/core/assistant';
import { DEFAULT_PROJECTS } from '../src/core/projects';
import { parseWhen } from '../src/core/dates';
import type { Context, Snapshot, Result } from '../src/core/types';

function world() {
  let n = 0;
  let now = new Date(2026, 11, 1, 12, 0); // вторник
  const data: Snapshot = { projects: DEFAULT_PROJECTS.map((p) => ({ ...p, createdAt: now.toISOString(), updatedAt: now.toISOString(), rev: 1 })), entries: [], tasks: [], issues: [], knowledge: [], techs: [], sessions: [] };
  let ctx: Context = emptyContext();
  return {
    data,
    at(d: Date) { now = d; },
    say(text: string): Result {
      now = new Date(now.getTime() + 20000);
      const r = handle(text, structuredClone(data), ctx, { now, newId: () => `id${++n}` });
      ctx = r.context;
      for (const w of r.writes) {
        const list = data[w.collection] as any[];
        const i = list.findIndex((x) => x.id === w.record.id);
        if (i >= 0) list[i] = w.record; else list.push(w.record);
      }
      return r;
    },
  };
}

test('пример со штампом: проблема, задача на завтра, предположение не факт', () => {
  const w = world();
  w.say('Работаю со штампом. Он плохо скользит. Надо завтра посмотреть, может, зачистить рабочую поверхность мелкой шкуркой.');
  assert.equal(w.data.entries[0].projectId, 'p-stamps');
  assert.equal(w.data.tasks.length, 1);
  assert.equal(w.data.tasks[0].due, '2026-12-02');
  assert.match(w.data.tasks[0].note!, /может/i);
  assert.match(w.data.tasks[0].title, /скользит/);
  assert.equal(w.data.issues.length, 1);
  assert.equal(w.data.knowledge.length, 0);
});

test('та же фраза без знаков препинания (как даёт распознавание)', () => {
  const w = world();
  w.say('работаю со штампом он плохо скользит надо завтра посмотреть может зачистить рабочую поверхность мелкой шкуркой');
  assert.equal(w.data.tasks.length, 1);
  assert.equal(w.data.tasks[0].due, '2026-12-02');
  assert.equal(w.data.tasks[0].title, 'Посмотреть: он плохо скользит');
  assert.equal(w.data.issues.length, 1);
  assert.ok(w.data.entries[0].items.some((i) => i.kind === 'hypothesis' && i.uncertain));
});

test('диалог о пайке: контекст сохраняется', () => {
  const w = world();
  const a = w.say('Сегодня паяли значки. Припой плохо растекается.');
  assert.match(a.reply, /Что удалось выяснить/);
  const b = w.say('Возможно, плохо подготовили поверхность. Завтра попробуем проверить.');
  assert.match(b.reply, /задачу на завтра/);
  assert.match(w.data.tasks[0].title, /поверхность/);
  assert.equal(w.data.tasks[0].projectId, 'p-badges');
  assert.equal(w.data.entries[1].projectId, 'p-badges');
  assert.equal(w.data.issues.length, 1);
  assert.equal(w.data.issues[0].entryIds.length, 2);
});

test('решение на следующий день закрывает проблему и не стирает историю', () => {
  const w = world();
  w.say('Штамп плохо скользит.');
  w.at(new Date(2026, 11, 2, 10));
  w.say('Со штампом разобрались, проблема была в загрязнении.');
  assert.equal(w.data.issues[0].status, 'resolved');
  assert.match(w.data.issues[0].resolution!, /загрязнении/);
  assert.equal(w.data.entries.length, 2);
  assert.equal(w.data.entries[0].raw, 'Штамп плохо скользит.');
});

test('отрицание и сомнение не закрывают проблему', () => {
  const w = world();
  w.say('Штамп плохо скользит.');
  w.say('Со штампом пока не разобрались.');
  w.say('Кажется, со штампом разобрались.');
  assert.equal(w.data.issues[0].status, 'open');
});

test('несколько проблем — уточняет, ответ номером', () => {
  const w = world();
  w.say('Штамп плохо скользит.');
  w.say('На штампе появилась трещина.');
  const r = w.say('Со штампом разобрались.');
  assert.match(r.reply, /Какую закрыть/);
  assert.ok(w.data.issues.every((i) => i.status === 'open'));
  w.say('первую');
  assert.equal(w.data.issues.filter((i) => i.status === 'resolved').length, 1);
});

test('«не надо», «надо было», вопрос и «может надо» не создают задач', () => {
  const w = world();
  for (const s of ['Фрезу менять не надо.', 'Надо было раньше проверить штамп.', 'Может, надо взять другой припой.', 'Надо ли греть сильнее?']) w.say(s);
  assert.equal(w.data.tasks.length, 0);
});

test('голосовое завершение задачи', () => {
  const w = world();
  w.say('Завтра надо заказать флюс.');
  w.say('Отметь, что сделали.');
  assert.equal(w.data.tasks[0].status, 'done');
});

test('несколько задач — не угадывает; выбирает по словам', () => {
  const w = world();
  w.say('Надо заказать флюс.');
  w.say('Надо заточить фрезу.');
  w.at(new Date(2026, 11, 3));
  assert.match(w.say('Отметь, что сделали').reply, /Какую задачу/);
  w.say('отмена');
  w.say('Отметь что сделали заточить фрезу');
  assert.deepEqual(w.data.tasks.map((t) => t.status), ['todo', 'done']);
});

test('технология, уровни достоверности и вопрос «как паяли»', () => {
  const w = world();
  w.say('Паяли значки. Сначала обезжирили поверхность, потом нанесли флюс и прогрели.');
  w.say('Добавь в технологию');
  assert.equal(w.data.knowledge[0].level, 'experimental');
  const r = w.say('Напомни, как мы паяли значки в прошлый раз');
  assert.match(r.reply, /обезжирили/);
  assert.match(r.reply, /не отмечен как проверенный/);
  assert.equal(w.data.entries.length, 1, 'вопросы не засоряют журнал');
  assert.match(w.say('Напомни, как мы делали оклады').reply, /этого нет/);
});

test('напомни это, запомни это, вопросы к памяти', () => {
  const w = world();
  w.say('На окладе тонкий металл у края.');
  w.say('Запомни это');
  assert.equal(w.data.entries[0].pinned, true);
  w.say('Напомни завтра');
  assert.equal(w.data.tasks[0].due, '2026-12-02');
  w.at(new Date(2026, 11, 2, 9));
  assert.match(w.say('Что я говорил вчера?').reply, /тонкий металл/);
  assert.match(w.say('Какие проблемы ещё не решили?').reply, /Открытых проблем/);
  assert.match(w.say('Покажи историю работы с окладом').reply, /Оклады икон/);
});

test('напомни + действие, плакеты создаются автоматически', () => {
  const w = world();
  w.say('Напомни в пятницу в 10 часов отправить плакеты');
  assert.equal(w.data.tasks[0].title, 'Отправить плакеты');
  assert.equal(w.data.tasks[0].due, '2026-12-04');
  assert.equal(new Date(w.data.tasks[0].remindAt!).getHours(), 10);
  assert.ok(w.data.projects.some((p) => p.name === 'Плакеты'));
});

test('даты: самоисправление, числа и размеры не даты', () => {
  const now = new Date(2026, 11, 1, 12);
  assert.equal(parseWhen('надо завтра, нет, лучше в пятницу', now).due, '2026-12-04');
  assert.equal(parseWhen('не завтра, а послезавтра', now).due, '2026-12-03');
  assert.equal(parseWhen('к 15 января', now).due, '2027-01-15');
  assert.equal(parseWhen('через неделю', now).due, '2026-12-08');
  assert.equal(parseWhen('увеличить в 3 раза, толщина 1.50 мм', now).due, undefined);
});

test('«сделали оснастку» — рассказ, а не закрытие задачи', () => {
  const w = world();
  w.say('Надо проверить оснастку для значков.');
  w.say('Сделали новую оснастку');
  assert.equal(w.data.tasks[0].status, 'todo');
  w.say('Сделали, готово');
  w.say('Это уже сделано');
  assert.equal(w.data.tasks[0].status, 'done');
});
