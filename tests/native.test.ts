import { test } from 'node:test';
import assert from 'node:assert/strict';

function fakeCapacitor() {
  const calls: any[] = []; const listeners: Record<string, (d: any) => void> = {};
  const P: any = {
    SpeechRecognition: {
      requestPermissions: async () => ({ speechRecognition: 'granted' }), available: async () => ({ available: true }),
      addListener: async (n: string, f: any) => { listeners[n] = f; return { remove: async () => { delete listeners[n]; } }; },
      start: async (o: any) => { calls.push(['start', o]); }, stop: async () => { calls.push(['stop']); },
    },
    LocalNotifications: {
      checkPermissions: async () => ({ display: 'granted' }), getPending: async () => ({ notifications: [{ id: 5 }] }),
      cancel: async (o: any) => calls.push(['cancel', o]), schedule: async (o: any) => calls.push(['schedule', o]),
    },
    Filesystem: { writeFile: async (o: any) => { calls.push(['write', o]); return { uri: 'file:///cache/' + o.path }; } },
    Share: { share: async (o: any) => calls.push(['share', o]) },
  };
  (globalThis as any).window = globalThis;
  (globalThis as any).Capacitor = { isNativePlatform: () => true, Plugins: P };
  return { calls, listeners };
}

test('Android: распознавание склеивает сессии и завершается по «Закончить»', async () => {
  const f = fakeCapacitor();
  const { nativeRecognizer } = await import('../src/core/native');
  let text = '', ended = false;
  const r = nativeRecognizer();
  r.start({ onText: (t) => { text = t; }, onEnd: () => { ended = true; } });
  await new Promise((x) => setTimeout(x, 20));
  f.listeners.partialResults({ matches: ['сначала обезжириваем'] });
  await f.listeners.listeningState({ status: 'stopped' });          // пауза: сессия закончилась сама
  await new Promise((x) => setTimeout(x, 10));
  assert.equal(f.calls.filter((c) => c[0] === 'start').length, 2, 'слушание продолжилось');
  f.listeners.partialResults({ matches: ['потом наносим флюс'] });
  assert.equal(text, 'сначала обезжириваем потом наносим флюс');
  r.stop(); await f.listeners.listeningState({ status: 'stopped' });
  await new Promise((x) => setTimeout(x, 20));
  assert.equal(ended, true);
});

test('Android: напоминания ставятся в системный планировщик, прошедшие и выполненные пропускаются', async () => {
  const f = fakeCapacitor();
  const { syncReminders, notificationId } = await import('../src/core/native');
  const base = { createdAt: '', updatedAt: '', rev: 1 } as any;
  const soon = new Date(Date.now() + 3600e3).toISOString();
  await syncReminders([
    { ...base, id: 'a', title: 'Проверить припой', status: 'todo', remindAt: soon },
    { ...base, id: 'b', title: 'Старое', status: 'todo', remindAt: new Date(Date.now() - 3600e3).toISOString() },
    { ...base, id: 'c', title: 'Готово', status: 'done', remindAt: soon },
  ]);
  const sched = f.calls.find((c) => c[0] === 'schedule')![1].notifications;
  assert.equal(sched.length, 1); assert.equal(sched[0].body, 'Проверить припой'); assert.equal(sched[0].id, notificationId('a'));
  assert.ok(f.calls.some((c) => c[0] === 'cancel'), 'прежние сигналы заменены');
});

test('Android: файл экспорта отдаётся через «Поделиться»', async () => {
  const f = fakeCapacitor();
  const { shareFile } = await import('../src/core/native');
  assert.equal(await shareFile('backup.json', '{}'), true);
  assert.deepEqual(f.calls.map((c) => c[0]), ['write', 'share']);
});
