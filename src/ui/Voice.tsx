import { useEffect } from 'react';
import { useStore } from './app-state';
import { Icon } from './common';

/** Слой голоса: подсказка при записи, поле текста и краткий результат. Работает поверх любого экрана. */
export function VoiceLayer({ bottom }: { bottom: string }) {
  const { voice, busy, toast, setToast, context, send, messages } = useStore();
  const pending = !!context.pending && toast?.id === messages[messages.length - 1]?.id;

  // Результат скрывается сам, кроме случая, когда нужен ответ пользователя.
  useEffect(() => {
    if (!toast || pending) return;
    const t = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(t);
  }, [toast, pending, setToast]);

  return (
    <>
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-40 mx-auto max-w-xl px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
          <div className="pointer-events-auto rounded-[18px] border border-accent/40 bg-surface p-3.5 shadow-xl shadow-black/50" role="status" aria-live="polite">
            <div className="flex gap-2"><p className="min-w-0 flex-1 whitespace-pre-line">{toast.text.length > 260 ? toast.text.slice(0, 259) + '…' : toast.text}</p><button className="icon-btn !size-9 shrink-0" aria-label="Закрыть" onClick={() => setToast(null)}><Icon name="x" size={18} /></button></div>
            {toast.notice && <p className="mt-1 text-sm text-muted">{toast.notice}</p>}
            {pending && <div className="mt-2 space-y-2">{toast.choices?.map((c) => <button key={c.id} className="btn w-full !justify-start bg-raised text-left" onClick={() => send(c.id, 'text')}>{c.label}</button>)}<button className="btn-ghost" onClick={() => send('отмена', 'text')}>Отмена</button></div>}
          </div>
        </div>
      )}
      {(voice.listening || voice.typing) && (
        <div className="fixed inset-x-0 z-30 mx-auto max-w-xl px-3" style={{ bottom }}>
          <div className="rounded-[18px] border border-line bg-surface p-3 shadow-xl shadow-black/50">
            {voice.listening ? (
              <>
                <div className="mb-2 flex items-center gap-2 text-danger" aria-live="polite"><span className="size-3 animate-pulse rounded-full bg-danger" />Идёт запись. Микрофон включён</div>
                <div className="max-h-28 overflow-y-auto">{voice.draft ? <>{voice.interim ? voice.draft.slice(0, voice.draft.length - voice.interim.length) : voice.draft}<span className="text-muted">{voice.interim}</span></> : <span className="text-muted">Говорите. Паузы не мешают.</span>}</div>
                <div className="mt-3 grid grid-cols-2 gap-2"><button className="btn" onClick={voice.cancel}>Отменить</button><button className="btn-primary" onClick={voice.stop}><Icon name="stop" size={20} />Закончить</button></div>
              </>
            ) : (
              <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); voice.submit(voice.draft, 'text'); }}>
                <textarea className="input max-h-40 min-h-14 flex-1" rows={Math.min(5, Math.max(2, Math.ceil(voice.draft.length / 34)))} value={voice.draft} onChange={(e) => voice.setDraft(e.target.value)} placeholder="Напишите, что происходит" aria-label="Текст заметки" autoFocus />
                <button className="btn-primary size-14 shrink-0 !p-0" disabled={busy || !voice.draft.trim()} aria-label="Сохранить"><Icon name="send" /></button>
                <button type="button" className="icon-btn shrink-0" aria-label="Скрыть" onClick={() => voice.setTyping(false)}><Icon name="x" /></button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
