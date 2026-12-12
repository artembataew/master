import { useEffect, useState } from 'react';
import { dayLabel, allDone, goTo, progress, setStatus, stepBack, stepDone, stepSkip } from '../core/work';
import { live } from '../core/search';
import type { Session, SessionStep, Write } from '../core/types';
import { buzz, useStore } from './app-state';
import { EntryCard, go, Icon, PhotoStrip } from './common';

const Block = ({ label, text, tone = '' }: { label: string; text: string; tone?: string }) =>
  text.trim() ? <div className={`rounded-2xl p-4 ${tone || 'bg-surface'}`}><div className="mb-1 text-sm text-muted">{label}</div><div className="text-lg leading-relaxed whitespace-pre-line">{text}</div></div> : null;

/** Полноэкранный рабочий режим: один этап крупно, управление внизу. Инструкции только на экране, без озвучки. */
export function WorkPage({ id }: { id: string }) {
  const { data, save, voice, create, confirm } = useStore();
  const s = data!.sessions.find((x) => x.id === id && !x.deletedAt);
  const [sheet, setSheet] = useState<'list' | 'remark' | null>(null);
  const [remark, setRemark] = useState('');

  // Экран не гаснет, пока идёт работа.
  useEffect(() => {
    if (s?.status !== 'active') return;
    let lock: any;
    const take = () => (navigator as any).wakeLock?.request('screen').then((w: any) => (lock = w)).catch(() => {});
    take();
    const again = () => { if (!document.hidden) take(); };
    document.addEventListener('visibilitychange', again);
    return () => { document.removeEventListener('visibilitychange', again); lock?.release?.(); };
  }, [s?.status]);

  if (!s) return <div className="grid h-dvh place-items-center p-6 text-center"><div><p className="text-muted">Работа не найдена или удалена.</p><button className="btn mt-4" onClick={() => go('/')}>На главную</button></div></div>;
  if (s.status === 'done') return <Summary s={s} />;

  const apply = (next: Session, extra: Write[] = []) => { buzz(30); return save([{ collection: 'sessions', record: next }, ...extra], 'ход работы'); };
  const step: SessionStep | undefined = s.steps[s.index];
  const p = progress(s);
  const last = s.index >= s.steps.length - 1;
  const stepDoneNow = !!step && s.doneIds.includes(step.id);
  const now = () => new Date();
  const notes = live(data!.entries).filter((e) => e.sessionId === s.id && e.stepId === step?.id);

  const primary = s.status === 'paused'
    ? { label: 'Продолжить', run: () => apply(setStatus(s, 'active', now())) }
    : last && stepDoneNow && allDone(s) ? { label: 'Завершить работу', run: () => apply(setStatus(s, 'done', now())) }
    : last && stepDoneNow ? { label: 'Завершить работу', run: () => apply(setStatus(s, 'done', now())) }
    : { label: last ? 'Выполнено' : 'Выполнено / Далее', run: () => apply(stepDone(s, now())) };

  const saveRemark = async () => {
    const text = remark.trim();
    if (!text) return;
    const iso = new Date().toISOString(), eid = crypto.randomUUID();
    await save([
      { collection: 'entries', record: { id: eid, createdAt: iso, updatedAt: iso, rev: 1, raw: text, text, summary: text.slice(0, 140), items: [{ kind: 'observation', text, uncertain: false }], projectId: s.projectId, alsoProjectIds: [], taskIds: [], issueIds: [], source: 'text', processedBy: 'local', sessionId: s.id, techId: s.techId, stepId: step?.id } },
      { collection: 'sessions', record: { ...s, rev: s.rev + 1, updatedAt: iso, log: [...s.log, { at: iso, type: 'note', text, stepId: step?.id, entryId: eid }] } },
    ], 'замечание в работе');
    buzz(30); setRemark(''); setSheet(null);
  };

  if (!step) return <div className="p-6"><p>В этой работе нет этапов.</p><button className="btn mt-4" onClick={() => go('/')}>На главную</button></div>;

  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col bg-graphite">
      <header className="px-4 pt-[env(safe-area-inset-top)]">
        <div className="flex min-h-14 items-center gap-1">
          <button className="icon-btn -ml-3" onClick={() => go('/')} aria-label="На главную (работа сохранена)"><Icon name="back" /></button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-bold tracking-wider uppercase">{s.techName}</h1>
          <button className="icon-btn -mr-2" onClick={() => setSheet('list')} aria-label="Список этапов"><Icon name="list" /></button>
        </div>
        <div className="flex items-center justify-between text-lg"><span className="font-semibold">Этап {s.index + 1} из {s.steps.length}</span><span className="text-sm text-muted">{s.status === 'paused' ? 'на паузе' : `выполнено ${p.done}`}</span></div>
        <div className="mt-2 mb-2 h-2 overflow-hidden rounded-full bg-surface"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${p.pct}%` }} /></div>
      </header>

      <main className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
        <h2 className="pt-2 text-3xl leading-tight font-bold break-words">{step.title || 'Без названия'}</h2>
        {stepDoneNow && <span className="badge bg-ok/15 text-ok">этап выполнен</span>}
        {s.skippedIds.includes(step.id) && <span className="badge bg-white/10 text-muted">пропущен</span>}
        {step.description.trim() ? <p className="text-xl leading-relaxed whitespace-pre-line">{step.description}</p> : <p className="text-muted">Описание этапа не заполнено. Добавьте его в редакторе технологии.</p>}
        <Block label="Предупреждение" text={step.warnings} tone="border border-danger/50 bg-danger/10" />
        <Block label="Параметры оборудования" text={step.params} />
        <Block label="Инструменты" text={step.tools} />
        <Block label="Материалы" text={step.materials} />
        <Block label="Примечания" text={step.notes} />
        <PhotoStrip ids={step.photos} />
        {notes.length > 0 && <div className="space-y-2"><div className="text-sm text-muted">Замечания к этому этапу</div>{notes.map((e) => <EntryCard key={e.id} entry={e} />)}</div>}
      </main>

      <footer className="space-y-2 border-t border-line bg-graphite px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <button className="btn min-h-16 text-lg" disabled={s.index === 0 || s.status === 'paused'} onClick={() => apply(stepBack(s, now()))}>Назад</button>
          <button className="btn-primary min-h-16 text-xl font-semibold" onClick={primary.run}>{primary.label}</button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button className="btn flex-col !gap-0 text-sm" onClick={() => setSheet('remark')}><Icon name="note" size={22} />Замечание</button>
          <button className={`btn flex-col !gap-0 text-sm ${voice.listening ? '!bg-danger text-graphite' : ''}`} onClick={voice.toggleMic} disabled={!voice.supported} aria-label={voice.listening ? 'Закончить запись' : 'Говорить'}><Icon name={voice.listening ? 'stop' : 'mic'} size={22} />{voice.listening ? 'Закончить' : 'Говорить'}</button>
          <button className="btn flex-col !gap-0 text-sm" onClick={() => (s.status === 'paused' ? apply(setStatus(s, 'active', now())) : apply(setStatus(s, 'paused', now())))}><Icon name={s.status === 'paused' ? 'play' : 'pause'} size={22} />{s.status === 'paused' ? 'Продолжить' : 'Пауза'}</button>
        </div>
      </footer>

      {sheet && <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70" onClick={() => setSheet(null)}>
        <div className="max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-surface p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]" onClick={(e) => e.stopPropagation()}>
          {sheet === 'remark' ? (
            <div className="space-y-3">
              <h2 className="text-lg font-semibold">Замечание к этапу {s.index + 1}</h2>
              <textarea className="input min-h-32 w-full" autoFocus value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="Например: припой плохо растекается" aria-label="Текст замечания" />
              <p className="text-sm text-muted">Замечание сохранится в журнале и привяжется к этому этапу. Технология не изменится.</p>
              <div className="grid grid-cols-2 gap-2"><button className="btn" onClick={() => setSheet(null)}>Отмена</button><button className="btn-primary" disabled={!remark.trim()} onClick={saveRemark}>Сохранить</button></div>
            </div>
          ) : (
            <div>
              <h2 className="mb-2 text-lg font-semibold">Этапы</h2>
              <div className="space-y-1.5">{s.steps.map((x, i) => (
                <button key={x.id} className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 text-left ${i === s.index ? 'bg-raised ring-2 ring-accent' : 'bg-graphite'}`} onClick={() => { apply(goTo(s, i, now())); setSheet(null); }}>
                  <span className={`grid size-8 shrink-0 place-items-center rounded-full text-sm ${s.doneIds.includes(x.id) ? 'bg-ok text-graphite' : s.skippedIds.includes(x.id) ? 'bg-white/20' : 'border border-muted text-muted'}`}>{s.doneIds.includes(x.id) ? <Icon name="check" size={18} /> : i + 1}</span>
                  <span className="min-w-0 flex-1 break-words">{x.title || 'Без названия'}</span>
                </button>))}</div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn" onClick={() => { apply(stepSkip(s, now())); setSheet(null); }}><Icon name="skip" size={20} />Пропустить этап</button>
                <button className="btn-danger" onClick={async () => { setSheet(null); if (await confirm('Завершить работу?', `Выполнено этапов: ${p.done} из ${p.total}. Итог можно будет открыть, а работу вернуть.`, 'Завершить')) apply(setStatus(s, 'done', new Date())); }}>Завершить работу</button>
              </div>
            </div>
          )}
        </div></div>}
    </div>
  );
}

function Summary({ s }: { s: Session }) {
  const { data, save, create } = useStore();
  const [text, setText] = useState(s.result ?? '');
  const [saved, setSaved] = useState(false);
  const p = progress(s);
  const notes = live(data!.entries).filter((e) => e.sessionId === s.id);
  const minutes = s.finishedAt ? Math.max(1, Math.round((Date.parse(s.finishedAt) - Date.parse(s.startedAt)) / 60000)) : 0;
  const skipped = s.steps.filter((x) => !s.doneIds.includes(x.id));
  const saveResult = async () => {
    const t = text.trim();
    if (!t) return;
    const iso = new Date().toISOString(), eid = crypto.randomUUID();
    await save([
      { collection: 'entries', record: { id: eid, createdAt: iso, updatedAt: iso, rev: 1, raw: t, text: `Результат: ${t}`, summary: `Результат: ${t}`.slice(0, 140), items: [{ kind: 'observation', text: t, uncertain: false }], projectId: s.projectId, alsoProjectIds: [], taskIds: [], issueIds: [], source: 'text', processedBy: 'local', sessionId: s.id, techId: s.techId } },
      { collection: 'sessions', record: { ...s, result: t, rev: s.rev + 1, updatedAt: iso, log: [...s.log, { at: iso, type: 'note', text: `Результат: ${t}`, entryId: eid }] } },
    ], 'результат работы');
    setSaved(true); buzz(30);
  };
  void create;
  return (
    <div className="mx-auto h-dvh max-w-xl overflow-y-auto px-4 pt-[env(safe-area-inset-top)] pb-8">
      <header className="flex min-h-14 items-center gap-1"><button className="icon-btn -ml-3" onClick={() => go('/')} aria-label="На главную"><Icon name="back" /></button><h1 className="text-lg font-bold tracking-wider uppercase">Работа завершена</h1></header>
      <h2 className="mt-2 text-3xl font-bold">{s.techName}</h2>
      <p className="meta mt-1"><span>{dayLabel(s.startedAt)}</span>{minutes > 0 && <span>{minutes} мин</span>}</p>
      <div className="card mt-4 p-4"><div className="text-4xl font-bold">{p.done}<span className="text-xl text-muted"> из {p.total}</span></div><div className="text-muted">этапов выполнено</div>{skipped.length > 0 && <p className="mt-2 text-sm text-muted">Не выполнено: {skipped.map((x) => x.title).join('; ')}</p>}</div>
      <section className="mt-5"><h2 className="mb-2 font-semibold">Что получилось?</h2>
        <textarea className="input min-h-28 w-full" value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} placeholder="Результат, замечания на будущее (по желанию)" aria-label="Результат работы" />
        <button className="btn-primary mt-2 w-full" disabled={!text.trim() || saved} onClick={saveResult}>{saved ? 'Сохранено в журнале' : 'Сохранить результат'}</button>
        <p className="mt-2 text-sm text-muted">Технология при этом не меняется. Чтобы изменить этапы, откройте её в редакторе.</p>
      </section>
      {notes.length > 0 && <section className="mt-5 space-y-2"><h2 className="font-semibold">Замечания за работу</h2>{notes.map((e) => <EntryCard key={e.id} entry={e} />)}</section>}
      <div className="mt-6 grid grid-cols-2 gap-2"><button className="btn" onClick={() => save([{ collection: 'sessions', record: setStatus(s, 'active', new Date()) }], 'возврат в работу')}>Вернуть в работу</button><button className="btn-primary" onClick={() => go('/')}>На главную</button></div>
      <button className="btn mt-2 w-full" onClick={() => go(`/tech/${s.techId}`)}>Открыть технологию</button>
    </div>
  );
}
