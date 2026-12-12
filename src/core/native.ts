/**
 * Мост к Android через Capacitor. Пакеты Capacitor в веб-сборку не входят: в приложении мост
 * подставляет `window.Capacitor`, а плагины берутся из `Capacitor.Plugins`. В браузере всё это
 * отсутствует, и приложение работает как раньше.
 */
import type { Task } from './types';

const cap = (): any => (typeof window !== 'undefined' ? (window as any).Capacitor : undefined);
export const isNative = (): boolean => { try { return !!cap()?.isNativePlatform?.(); } catch { return false; } };
export const plugin = (name: string): any => (isNative() ? cap()?.Plugins?.[name] : undefined);

/* ---------- Файлы: в WebView ссылка <a download> не работает ---------- */
export async function shareFile(name: string, content: string, title = name): Promise<boolean> {
  const fs = plugin('Filesystem'), share = plugin('Share');
  if (!fs || !share) return false;
  const written = await fs.writeFile({ path: name, data: content, directory: 'CACHE', encoding: 'utf8' });
  await share.share({ title, url: written.uri, dialogTitle: title });
  return true;
}

/* ---------- Напоминания: сигнал приходит и при закрытом приложении, и без сети ---------- */
/** Устойчивое число из id задачи: Android требует целый идентификатор уведомления. */
export const notificationId = (id: string): number => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 2147483000 + 1; };

export function reminderTime(t: Task, now = Date.now()): number | undefined {
  if (t.deletedAt || t.status === 'done') return undefined;
  let at = t.remindAt ? Date.parse(t.remindAt) : undefined;
  if (at === undefined && t.due) { const [y, m, d] = t.due.split('-').map(Number); at = new Date(y, m - 1, d, 9, 0).getTime(); }
  return at !== undefined && at > now + 5000 ? at : undefined;
}

let lastSync = '';
export async function syncReminders(tasks: Task[]): Promise<void> {
  const ln = plugin('LocalNotifications');
  if (!ln) return;
  const wanted = tasks.map((t) => ({ t, at: reminderTime(t) })).filter((x): x is { t: Task; at: number } => x.at !== undefined).slice(0, 60);
  const key = JSON.stringify(wanted.map((x) => [x.t.id, x.t.title, x.at]));
  if (key === lastSync) return;
  try {
    const perm = await ln.checkPermissions?.();
    if (perm?.display !== 'granted') { const r = await ln.requestPermissions?.(); if (r?.display !== 'granted') return; }
    const pending = await ln.getPending?.();
    if (pending?.notifications?.length) await ln.cancel({ notifications: pending.notifications.map((n: any) => ({ id: n.id })) });
    if (wanted.length) await ln.schedule({ notifications: wanted.map(({ t, at }) => ({ id: notificationId(t.id), title: 'МАСТЕР', body: t.title, schedule: { at: new Date(at), allowWhileIdle: true }, extra: { taskId: t.id } })) });
    lastSync = key;
  } catch { /* повторим при следующем изменении данных */ }
}

/* ---------- Распознавание речи Android (SpeechRecognizer) ---------- */
import type { Recognizer } from './speech';

export function nativeRecognizer(): Recognizer {
  const P = () => plugin('SpeechRecognition');
  let active = false, handles: any[] = [];
  const cleanup = async () => { for (const h of handles) { try { await h.remove(); } catch { /* уже снят */ } } handles = []; };
  return {
    start({ onText, onEnd }) {
      active = true;
      let committed = '', current = '', failure: string | undefined, restarts = 0, finished = false;
      const finish = async () => { if (finished) return; finished = true; active = false; await cleanup(); try { await P().stop(); } catch { /* уже остановлен */ } onEnd(failure); };
      const join = () => [committed, current].filter(Boolean).join(' ').trim();
      const run = async () => {
        const p = P();
        try {
          const perm = await p.requestPermissions();
          if (perm?.speechRecognition !== 'granted') { failure = 'Нет доступа к микрофону. Разрешите его в настройках приложения.'; return finish(); }
          if (p.available && !(await p.available()).available) { failure = 'На телефоне нет службы распознавания речи. Установите приложение «Google» и русский язык для голосового ввода.'; return finish(); }
          await cleanup();
          handles.push(await p.addListener('partialResults', (d: any) => { current = String(d?.matches?.[0] ?? ''); onText(join(), ''); }));
          handles.push(await p.addListener('listeningState', async (s: any) => {
            if (s?.status !== 'stopped') return;
            // Android завершает сессию после паузы: сохраняем сказанное и слушаем дальше, пока вы не нажали «Закончить».
            if (current) { committed = join(); current = ''; restarts = 0; } else restarts++;
            onText(committed, '');
            if (active && restarts < 4) { try { await p.start({ language: 'ru-RU', maxResults: 1, partialResults: true, popup: false }); } catch { await finish(); } }
            else await finish();
          }));
          await p.start({ language: 'ru-RU', maxResults: 1, partialResults: true, popup: false });
        } catch (e) { failure = `Ошибка распознавания: ${(e as Error)?.message ?? e}`; await finish(); }
      };
      run();
    },
    stop() { active = false; const p = P(); Promise.resolve(p?.stop?.()).catch(() => {}); },
    abort() { active = false; const p = P(); Promise.resolve(p?.stop?.()).catch(() => {}); cleanup(); },
  };
}
