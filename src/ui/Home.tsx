import { useState } from 'react';
import { dayKey } from '../core/dates';
import { live } from '../core/search';
import { openSessions, progress, setStatus } from '../core/work';
import type { Ref } from '../core/types';
import { buzz, DEFAULT_QUICK, useStore, type Message } from './app-state';
import { Empty, EntryCard, go, Icon, IssueCard, KnowledgeCard, Logo, Page, TaskRow, TechCard } from './common';

export function RefCard({ item }: { item: Ref }) {
  const { data } = useStore();
  const r: any = (data![item.collection] as any[]).find((x) => x.id === item.id && !x.deletedAt);
  if (!r) return null;
  if (item.collection === 'tasks') return <TaskRow task={r} />;
  if (item.collection === 'entries') return <EntryCard entry={r} />;
  if (item.collection === 'issues') return <IssueCard issue={r} />;
  if (item.collection === 'knowledge') return <KnowledgeCard doc={r} />;
  if (item.collection === 'techs') return <TechCard tech={r} />;
  if (item.collection === 'projects') return <button className="btn w-full" onClick={() => go(`/project/${r.id}`)}>{r.name}</button>;
  return null;
}

function Bubble({ message, latest }: { message: Message; latest: boolean }) {
  const { send, context } = useStore();
  const [all, setAll] = useState(false);
  if (message.from === 'me') return <div className="ml-10 rounded-2xl rounded-br-md bg-raised p-3.5">{message.text}</div>;
  const refs = message.refs ?? [];
  return (
    <div className="space-y-2">
      <div className="border-l-2 border-accent py-1 pl-3 whitespace-pre-line">{message.text}</div>
      {message.notice && <p className="pl-3 text-sm text-muted">{message.notice}</p>}
      {latest && context.pending && message.choices?.map((c) => <button key={c.id} className="btn w-full !justify-start text-left" onClick={() => send(c.id, 'text')}>{c.label}</button>)}
      {(all ? refs : refs.slice(0, 3)).map((r) => <RefCard key={r.collection + r.id} item={r} />)}
      {!all && refs.length > 3 && <button className="btn-ghost" onClick={() => setAll(true)}>Показать все ({refs.length})</button>}
    </div>
  );
}

export function ChatPage() {
  const { messages, clearChat } = useStore();
  return (
    <Page title="Разговор" back>
      <div className="space-y-3">
        {!messages.length && <Empty>Разговор пуст. Нажмите микрофон.</Empty>}
        {messages.map((m, i) => <Bubble key={m.id} message={m} latest={i === messages.length - 1} />)}
        {messages.length > 0 && <button className="btn-ghost" onClick={clearChat}>Начать новый разговор</button>}
      </div>
    </Page>
  );
}

const Dots = ({ done, total, current }: { done: number; total: number; current: number }) =>
  total <= 8 ? (
    <div className="flex items-center gap-2" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => <span key={i} className={`size-3.5 rounded-full ${i < done ? 'bg-accent' : i === current ? 'bg-accent/40 ring-2 ring-accent' : 'bg-raised'}`} />)}
    </div>
  ) : <div className="h-2 overflow-hidden rounded-full bg-raised"><div className="h-full bg-accent" style={{ width: `${(done / total) * 100}%` }} /></div>;

export function Home() {
  const { data, settings, setSettings, voice, startTech, update, save } = useStore();
  const [editQuick, setEditQuick] = useState(false);
  const [newQuick, setNewQuick] = useState('');
  const sessions = openSessions(data!);
  const session = sessions.find((s) => s.status === 'active') ?? sessions[0];
  const today = dayKey(new Date());
  const tasks = live(data!.tasks).filter((t) => t.status !== 'done' && t.due && t.due <= today).sort((a, b) => (a.due! + (a.remindAt ?? '')).localeCompare(b.due! + (b.remindAt ?? '')));
  const entries = live(data!.entries).length, techs = live(data!.techs);
  const quick = settings.quick ?? DEFAULT_QUICK;

  return (
    <div className="px-4 pb-6">
      <header className="sticky top-0 z-10 -mx-4 flex min-h-16 items-center gap-3 bg-graphite/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur">
        <Logo />
        <div className="min-w-0 flex-1"><h1 className="text-xl font-bold tracking-[0.2em]">МАСТЕР</h1></div>
        <button className="icon-btn" onClick={() => go('/search')} aria-label="Поиск"><Icon name="search" /></button>
        <button className="icon-btn -mr-2" onClick={() => go('/settings')} aria-label="Настройки"><Icon name="gear" /></button>
      </header>

      {/* Блок 1: голос */}
      <button onClick={voice.toggleMic} disabled={!voice.supported} aria-label={voice.listening ? 'Закончить и сохранить' : 'Говорить'}
        className={`mt-2 flex min-h-44 w-full flex-col items-center justify-center gap-3 rounded-[22px] p-4 text-graphite shadow-lg shadow-accent/10 transition-transform active:scale-[.99] disabled:opacity-50 ${voice.listening ? 'bg-danger' : 'bg-accent'}`}>
        <Icon name={voice.listening ? 'stop' : 'mic'} size={52} />
        <span className={`wave ${voice.listening ? 'live' : ''}`} aria-hidden="true">{Array.from({ length: 15 }, (_, i) => <span key={i} style={{ height: 6 + ((i * 7) % 5) * 3 }} />)}</span>
        <span className="text-2xl font-bold">{voice.listening ? 'Слушаю… нажмите, чтобы закончить' : 'Говорить'}</span>
        {!voice.listening && <span className="text-sm opacity-80">Скажите, что делаете, узнали или нужно сделать</span>}
      </button>
      {!voice.supported && <p className="mt-2 text-sm text-muted">Этот браузер не распознаёт речь. Откройте в Chrome или пишите текстом.</p>}
      <div className="mt-1 flex justify-between"><button className="btn-ghost" onClick={() => voice.setTyping(!voice.typing)}>Написать текстом</button><button className="btn-ghost" onClick={() => go('/chat')}>История разговора</button></div>

      {/* Блок 2: начать работу */}
      <section className="card mt-3 p-4">
        <div className="mb-3 flex items-center gap-3"><span className="grid size-10 place-items-center rounded-full border-2 border-accent text-accent"><Icon name="play" size={20} /></span><h2 className="flex-1 text-xl font-semibold">Начать работу</h2><button className="btn-ghost" onClick={() => setEditQuick(!editQuick)}>{editQuick ? 'Готово' : 'Изменить'}</button></div>
        <div className="space-y-2">
          {quick.map((q, i) => editQuick ? (
            <div key={q + i} className="flex gap-2"><input className="input min-w-0 flex-1" value={q} aria-label="Название кнопки" onChange={(e) => setSettings({ quick: quick.map((x, k) => (k === i ? e.target.value : x)) })} /><button className="icon-btn" aria-label="Убрать" onClick={() => setSettings({ quick: quick.filter((_, k) => k !== i) })}><Icon name="x" /></button></div>
          ) : (
            <button key={q + i} onClick={() => startTech(q)} className="flex min-h-14 w-full items-center justify-between rounded-2xl bg-raised px-4 text-left text-lg active:brightness-125">{q}<Icon name="chevron" size={20} /></button>
          ))}
          {editQuick && (
            <>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newQuick.trim()) { setSettings({ quick: [...quick, newQuick.trim()] }); setNewQuick(''); } }}>
                <input className="input min-w-0 flex-1" value={newQuick} onChange={(e) => setNewQuick(e.target.value)} placeholder="Новая кнопка" aria-label="Новая кнопка" /><button className="btn-primary" aria-label="Добавить"><Icon name="plus" /></button>
              </form>
              {techs.length > 0 && <select className="input w-full" value="" aria-label="Добавить сохранённую технологию" onChange={(e) => { if (e.target.value) setSettings({ quick: [...quick, e.target.value] }); }}><option value="">Добавить из сохранённых технологий…</option>{techs.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}</select>}
              <button className="btn-ghost" onClick={() => setSettings({ quick: DEFAULT_QUICK })}>Вернуть стандартный список</button>
            </>
          )}
          {!editQuick && <button className="flex min-h-12 w-full items-center justify-between px-4 text-muted" onClick={() => go('/knowledge')}>Другие технологии ({techs.length})<Icon name="chevron" size={18} /></button>}
        </div>
      </section>

      {/* Блок 3: текущая работа */}
      <section className="card mt-3 p-4">
        <div className="text-sm text-muted">Текущая работа{sessions.length > 1 ? ` · ещё ${sessions.length - 1} на паузе` : ''}</div>
        {session ? (() => { const p = progress(session); return (
          <>
            <h2 className="mt-1 text-2xl font-semibold">{session.techName}</h2>
            <div className="mt-3 mb-2 text-sm text-muted">Этап {Math.min(session.index + 1, session.steps.length)} из {session.steps.length}{session.status === 'paused' ? ' · на паузе' : ''}</div>
            <Dots done={p.done} total={session.steps.length} current={session.index} />
            <p className="mt-3 text-lg">{session.steps[session.index]?.title}</p>
            <button className="btn-primary mt-4 min-h-14 w-full text-lg" onClick={() => { buzz(); if (session.status === 'paused') save([{ collection: 'sessions', record: setStatus(session, 'active', new Date()) }], 'продолжение работы'); go(`/work/${session.id}`); }}>Продолжить<Icon name="chevron" size={20} /></button>
          </>); })() : <p className="mt-2 text-lg text-muted">Работа не запущена. Скажите: «Начинаю паять значки» или выберите выше.</p>}
      </section>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <button className="card p-4 text-left" onClick={() => go('/journal')}><Icon name="journal" /><div className="mt-2 text-lg font-semibold">Журнал</div><div className="text-sm text-muted">{entries} записей</div></button>
        <button className="card p-4 text-left" onClick={() => go('/knowledge')}><Icon name="flask" /><div className="mt-2 text-lg font-semibold">Технологии</div><div className="text-sm text-muted">{techs.length} карт</div></button>
      </div>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-semibold">Сегодня</h2><button className="btn-ghost" onClick={() => go('/tasks')}>Все задачи</button></div>
        <div className="space-y-2">{tasks.length ? tasks.slice(0, 4).map((t) => <TaskRow key={t.id} task={t} />) : <p className="card p-4 text-muted">На сегодня задач нет.</p>}</div>
      </section>
    </div>
  );
}
