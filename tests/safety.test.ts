import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../src/core/llm';
import { mergeBackup, parseBackup, makeBackup } from '../src/core/backup';
import worker from '../server/worker.js';

const now = new Date(2026, 11, 1, 12);

test('AI: выдуманные факты отбрасываются, сроки считает приложение', () => {
  const said = 'Припой плохо растекается, завтра надо проверить поверхность';
  const r = validate({
    items: [
      { kind: 'problem', quote: 'Припой плохо растекается' },
      { kind: 'solution', quote: 'нужно греть до 450 градусов' },
      { kind: 'task', quote: 'завтра надо проверить поверхность', title: 'Заменить флюс на буру и прогреть до 700 градусов', dueQuote: null },
    ],
    summary: 'Выдумка', project: 'Кубки',
  }, said, '', now)!;
  assert.equal(r.items.length, 2);
  assert.equal(r.items[1].text, 'Завтра надо проверить поверхность');
  assert.equal(r.items[1].when!.due, '2026-12-02');
  assert.equal(r.projectName, undefined);
  assert.doesNotMatch(r.summary!, /Выдумка/);
});

test('AI: сомнение не превращается в решение', () => {
  const r = validate({ items: [{ kind: 'solution', quote: 'кажется, дело в грязи' }] }, 'Кажется, дело в грязи.', '', now)!;
  assert.equal(r.items[0].kind, 'hypothesis');
});

test('резервная копия: проверка и объединение', () => {
  const rec = (t: string, title: string) => ({ id: 'a', createdAt: t, updatedAt: t, rev: 1, title, status: 'todo' as const });
  const empty = { projects: [], entries: [], tasks: [], issues: [], knowledge: [], techs: [], sessions: [] };
  const incoming = parseBackup(JSON.stringify(makeBackup({ ...empty, tasks: [rec('2026-02-01', 'новая')] }, [])));
  const m = mergeBackup({ ...empty, tasks: [rec('2026-01-01', 'старая')] }, incoming);
  assert.equal(m.updated, 1);
  assert.equal((m.history[0].before as any).title, 'старая');
  assert.throws(() => parseBackup('{"app":"x"}'));
  assert.throws(() => parseBackup(JSON.stringify(makeBackup({ ...empty, tasks: [{ id: 'z' } as any] }, []))));
});

test('прокси не пускает без токена и с чужого адреса', async () => {
  const env = { ANTHROPIC_API_KEY: 'k', APP_TOKEN: 't', ALLOWED_ORIGIN: 'https://me.github.io' };
  const req = (origin: string, token: string) => new Request('https://p.example', { method: 'POST', headers: { origin, authorization: `Bearer ${token}` }, body: '{}' });
  assert.equal((await worker.fetch(req('https://evil.example', 't'), env)).status, 403);
  assert.equal((await worker.fetch(req('https://me.github.io', 'x'), env)).status, 401);
  assert.equal((await worker.fetch(req('https://me.github.io', 't'), env)).status, 400);
});

test('старая копия (версия 1, без технологий) импортируется', () => {
  const old = { app: 'master', version: 1, exportedAt: '2026-12-01', data: { projects: [], entries: [], tasks: [], issues: [], knowledge: [] }, history: [] };
  const b = parseBackup(JSON.stringify(old));
  assert.deepEqual(b.data.techs, []); assert.deepEqual(b.data.sessions, []);
});
