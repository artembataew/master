import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { emptyContext, handle, type AiAnalysis } from '../core/assistant';
import { analyzeRemote } from '../core/llm';
import { intent } from '../core/nlu';
import { mentioned } from '../core/projects';
import { live } from '../core/search';
import * as store from '../core/store';
import { createRecognizer, hush, speak, speechSupported } from '../core/speech';
import { activeSession, attachToSession, workHandle } from '../core/work';
import { matchTechs } from '../core/techmatch';
import { isNative, syncReminders } from '../core/native';
import type { Context, Ref, Result, Snapshot, Write } from '../core/types';

export interface Settings { voiceReplies: boolean; reviewBeforeSend: boolean; handsFree: boolean; aiUrl: string; aiToken: string; quick: string[]; }
export const DEFAULT_QUICK = ['Штамповка', 'Пайка', 'Покраска / эмаль', 'Фрезеровка'];
const DEFAULTS: Settings = { voiceReplies: isNative(), reviewBeforeSend: false, handsFree: false, aiUrl: '', aiToken: '', quick: DEFAULT_QUICK };

export interface Message { id: string; from: 'me' | 'master'; text: string; refs?: Ref[]; choices?: { id: string; label: string }[]; notice?: string; }

export const local = {
  get<T>(key: string, fallback: T): T { try { const v = localStorage.getItem('master.' + key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key: string, value: unknown) { try { localStorage.setItem('master.' + key, JSON.stringify(value)); } catch { /* квота или приватный режим */ } },
};

/** Короткий виброотклик, если устройство его поддерживает. */
export const buzz = (ms = 25) => { try { navigator.vibrate?.(ms); } catch { /* не поддерживается */ } };
const navigate = (path: string) => { location.hash = path; };

interface Confirm { title: string; text: string; action: string; resolve(ok: boolean): void; }

function useApp() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [settings, setSettingsState] = useState<Settings>(() => ({ ...DEFAULTS, ...local.get('settings', {}) }));
  const [messages, setMessages] = useState<Message[]>(() => local.get('chat', [] as Message[]));
  const [context, setContextState] = useState<Context>(() => local.get('context', emptyContext()));
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirm | null>(null);
  const [toast, setToast] = useState<Message | null>(null);
  const contextRef = useRef(context), settingsRef = useRef(settings), sending = useRef(false);
  settingsRef.current = settings;

  const reload = useCallback(async () => {
    try { setData(await store.loadAll()); setError(''); }
    catch (e) { setError(`Не удалось открыть локальную базу: ${(e as Error).message}`); }
  }, []);
  useEffect(() => {
    reload();
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel('master') : undefined;
    if (channel) channel.onmessage = () => reload();
    return () => channel?.close();
  }, [reload]);
  // В приложении напоминания ставятся в системный планировщик: сработают и без сети, и при закрытом приложении.
  useEffect(() => { if (data) syncReminders(data.tasks); }, [data]);
  const notifyTabs = () => { if ('BroadcastChannel' in window) { const c = new BroadcastChannel('master'); c.postMessage(1); c.close(); } };

  const setSettings = (patch: Partial<Settings>) => setSettingsState((s) => { const n = { ...s, ...patch }; local.set('settings', n); return n; });
  const setContext = (c: Context) => { contextRef.current = c; setContextState(c); local.set('context', c); };
  const push = (...m: Message[]) => setMessages((list) => { const n = [...list, ...m].slice(-60); local.set('chat', n); return n; });
  const clearChat = () => { setMessages([]); local.set('chat', []); setContext(emptyContext()); setToast(null); };

  const save = useCallback(async (writes: Write[], reason: string) => { await store.commit(writes, reason); await reload(); notifyTabs(); }, [reload]);
  const update = (collection: Write['collection'], record: any, patch: object, reason = 'правка вручную') =>
    save([{ collection, record: { ...record, ...patch, rev: record.rev + 1, updatedAt: new Date().toISOString() } }], reason);
  const create = (collection: Write['collection'], fields: object) => {
    const at = new Date().toISOString(), id = crypto.randomUUID();
    return save([{ collection, record: { ...fields, id, createdAt: at, updatedAt: at, rev: 1 } } as Write], 'создано').then(() => id);
  };
  const confirm = (title: string, text: string, action = 'Удалить') =>
    new Promise<boolean>((resolve) => setConfirmation({ title, text, action, resolve: (ok) => { setConfirmation(null); resolve(ok); } }));

  /** Сохраняет результат разбора, показывает краткий ответ, при необходимости открывает экран. */
  async function finishTurn(userText: string, r: Result, notice?: string, spoken = true, onSpoken?: () => void) {
    await store.commit(r.writes, 'разговор');
    setContext(r.context);
    const reply: Message = { id: crypto.randomUUID(), from: 'master', text: r.reply, refs: r.refs, choices: r.context.pending?.choices, notice };
    push({ id: crypto.randomUUID(), from: 'me', text: userText }, reply);
    setToast(reply);
    await reload(); notifyTabs();
    if (r.open) navigate(r.open);
    const quiet = !spoken || location.hash.startsWith('#/work') || !!r.open?.startsWith('/work');
    if (settingsRef.current.voiceReplies && !quiet) speak(r.reply, onSpoken); else onSpoken?.();
    navigator.storage?.persist?.();
  }

  /** Реплика пользователя. Возвращает true, когда она надёжно обработана. */
  async function send(text: string, source: 'voice' | 'text', onSpoken?: () => void): Promise<boolean> {
    if (sending.current || !text.trim()) return false;
    sending.current = true; setBusy(true);
    local.set('draft', text); // черновик переживёт сбой или закрытие приложения
    try {
      const now = new Date();
      const s = settingsRef.current;
      const snapshot = await store.loadAll();
      let notice: string | undefined;
      // Сначала команды процесса («начинаю паять», «следующий этап»), затем обычный разбор записей.
      let r = workHandle(text, snapshot, contextRef.current, { now, source });
      if (!r) {
        const session = activeSession(snapshot);
        let ai: AiAnalysis | undefined;
        if (s.aiUrl && !contextRef.current.pending && intent(text).type === 'note') {
          if (!navigator.onLine) notice = 'Нет сети: разобрано на устройстве.';
          else {
            const topic = session?.projectId ?? mentioned(text, live(snapshot.projects))[0]?.id ?? contextRef.current.projectId;
            try { ai = await analyzeRemote({ url: s.aiUrl, token: s.aiToken }, text, snapshot, topic, now); }
            catch (e) { notice = `AI недоступен (${(e as Error).message}). Разобрано на устройстве.`; }
          }
        }
        r = handle(text, snapshot, contextRef.current, { now, source, ai, projectId: session?.projectId });
        r.writes.push(...attachToSession(r.writes, session, now));
      }
      await finishTurn(text, r, notice, intent(text).type !== 'howto', onSpoken);
      local.set('draft', '');
      return true;
    } catch (e) {
      setError(`Не сохранено: ${(e as Error).message}. Текст остался в поле ввода.`);
      return false;
    } finally { sending.current = false; setBusy(false); }
  }

  /** Запуск технологии кнопкой («Пайка» в блоке «Начать работу»). Всегда только команда, не запись в журнал. */
  async function startTech(label: string) {
    buzz();
    const snapshot = await store.loadAll();
    // Технологии с таким названием ещё нет: сразу создаём пустую и открываем редактор, без лишних вопросов.
    if (!matchTechs(label, live(snapshot.techs), live(snapshot.projects)).length) {
      const id = await create('techs', { name: label, projectIds: [], aliases: '', steps: [], level: 'experimental' });
      setToast({ id: crypto.randomUUID(), from: 'master', text: `Создал технологию «${label}». Добавьте этапы: надиктуйте рассказ или вставьте список.` });
      navigate(`/tech/${id}`);
      return;
    }
    const r = workHandle(`Начинаю ${label}`, snapshot, contextRef.current, { now: new Date(), source: 'text' });
    if (r) await finishTurn(`Начать: ${label}`, r, undefined, false);
    else setError(`Не удалось запустить «${label}».`);
  }

  /* ---------- Голос: доступен на любом экране ---------- */
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [draft, setDraftState] = useState<string>(() => local.get('draft', ''));
  const [typing, setTyping] = useState(false);
  const recognizer = useRef(createRecognizer());
  const heard = useRef(''), prefix = useRef(''), wake = useRef<any>(null);
  const setDraft = (v: string) => { setDraftState(v); local.set('draft', v); };

  async function submit(value: string, source: 'voice' | 'text') {
    const ok = await send(value, source, source === 'voice' && settingsRef.current.handsFree ? () => { if (!document.hidden) start(); } : undefined);
    if (ok) { setDraftState(''); setTyping(false); } else setTyping(true);
  }
  function start() {
    hush(); setError(''); buzz(40);
    if (!navigator.onLine) setError('Нет сети: распознавание речи может не работать. Текстовые заметки сохраняются.');
    prefix.current = local.get('draft', ''); heard.current = prefix.current;
    setTyping(false); setListening(true); setInterim('');
    (navigator as any).wakeLock?.request('screen').then((w: any) => (wake.current = w)).catch(() => {});
    recognizer.current.start({
      onText(final, now) { heard.current = [prefix.current, final, now].filter(Boolean).join(' '); setDraft(heard.current); setInterim(now); },
      onEnd(failure) {
        setListening(false); setInterim(''); wake.current?.release?.();
        const value = heard.current.trim();
        if (failure) { setError(failure); setTyping(true); return; }
        if (!value) return;
        if (settingsRef.current.reviewBeforeSend) setTyping(true); else submit(value, 'voice');
      },
    });
  }
  const stop = () => { buzz(40); recognizer.current.stop(); };
  const cancel = () => { recognizer.current.abort(); wake.current?.release?.(); setListening(false); setInterim(''); setDraft(prefix.current); };
  const toggleMic = () => (listening ? stop() : start());
  const voice = { listening, interim, draft, setDraft, typing, setTyping, start, stop, cancel, toggleMic, submit, supported: speechSupported() };

  return { data, error, setError, settings, setSettings, messages, clearChat, context, setContext, busy, send, startTech, save, update, create, reload, confirm, confirmation, toast, setToast, voice };
}

const Ctx = createContext<ReturnType<typeof useApp> | null>(null);
export const AppProvider = ({ children }: { children: ReactNode }) => <Ctx.Provider value={useApp()}>{children}</Ctx.Provider>;
export const useStore = () => useContext(Ctx)!;
