import { useState } from 'react';
import { human, dayKey } from '../core/dates';
import { stemsFor } from '../core/projects';
import { live, search } from '../core/search';
import { plural } from '../core/text';
import type { Entry, Level, TaskStatus } from '../core/types';
import { useStore } from './app-state';
import { Empty, EntryCard, go, Icon, IssueCard, KnowledgeCard, Page, Section, STATUS, TaskRow } from './common';
import { RefCard } from './Home';
import { TechList } from './Techs';

const newest = <T extends { createdAt: string }>(l: T[]) => [...l].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

export function ByDay({ entries }: { entries: Entry[] }) {
  const [limit, setLimit] = useState(40);
  const days = new Map<string, Entry[]>();
  for (const e of newest(entries).slice(0, limit)) { const k = dayKey(new Date(e.createdAt)); days.set(k, [...(days.get(k) ?? []), e]); }
  return <>{[...days].map(([d, list]) => <Section key={d} title={human(d)}>{list.map((e) => <EntryCard key={e.id} entry={e} />)}</Section>)}{entries.length > limit && <button className="btn mt-3 w-full" onClick={() => setLimit(limit + 40)}>Показать ещё</button>}</>;
}

export function Journal() {
  const { data } = useStore();
  const [project, setProject] = useState('');
  const entries = live(data!.entries).filter((e) => !project || e.projectId === project || e.alsoProjectIds.includes(project));
  return (
    <Page title="Производственный журнал">
      <select className="input w-full" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Проект">
        <option value="">Все проекты</option>{live(data!.projects).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {entries.length ? <ByDay entries={entries} /> : <div className="mt-4"><Empty>Записей пока нет.</Empty></div>}
    </Page>
  );
}

export function Tasks() {
  const { data, create } = useStore();
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [title, setTitle] = useState('');
  const all = live(data!.tasks);
  const list = all.filter((t) => t.status === status).sort((a, b) => status === 'done' ? (b.completedAt ?? '').localeCompare(a.completedAt ?? '') : (a.due ?? '9').localeCompare(b.due ?? '9'));
  return (
    <Page title="Задачи">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface p-1">
        {(Object.keys(STATUS) as TaskStatus[]).map((s) => <button key={s} onClick={() => setStatus(s)} className={`min-h-12 rounded-lg px-1 text-sm leading-tight ${status === s ? 'bg-raised font-medium' : 'text-muted'}`}>{STATUS[s]} {all.filter((t) => t.status === s).length}</button>)}
      </div>
      <div className="mt-3 space-y-2">{list.length ? list.map((t) => <TaskRow key={t.id} task={t} />) : <Empty>Здесь пусто.</Empty>}</div>
      <form className="mt-5 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!title.trim()) return; await create('tasks', { title: title.trim(), status: 'todo' }); setTitle(''); setStatus('todo'); }}>
        <input className="input min-w-0 flex-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Новая задача" aria-label="Новая задача" />
        <button className="btn-primary" aria-label="Добавить задачу"><Icon name="plus" /></button>
      </form>
    </Page>
  );
}

export function KnowledgeBase() {
  const { data, create } = useStore();
  const [tab, setTab] = useState<'techs' | 'notes'>(() => (location.hash.includes('tab=notes') ? 'notes' : 'techs'));
  const [level, setLevel] = useState<'' | Level>('');
  const [q, setQ] = useState('');
  const found = q.trim() ? search(data!, q, new Date(), ['knowledge']).map((h) => h.id) : undefined;
  const docs = newest(live(data!.knowledge)).filter((k) => (!level || k.level === level) && (!found || found.includes(k.id)));
  return (
    <Page title="База знаний">
      <div className="grid grid-cols-2 rounded-2xl bg-surface p-1">
        {([['techs', 'Технологии'], ['notes', 'Заметки']] as const).map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={`min-h-11 rounded-xl text-base font-medium ${tab === k ? 'bg-accent text-graphite' : 'text-muted'}`}>{label}</button>)}
      </div>
      <div className="mt-3">
        {tab === 'techs' ? <TechList /> : (
          <>
            <input className="input w-full" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по заметкам" aria-label="Поиск в базе знаний" />
            <select className="input mt-2 w-full" value={level} onChange={(e) => setLevel(e.target.value as Level)} aria-label="Достоверность">
              <option value="">Любая достоверность</option><option value="verified">Проверенные</option><option value="experimental">Экспериментальные</option><option value="hypothesis">Неподтверждённые предположения</option>
            </select>
            <div className="mt-3 space-y-2">{docs.length ? docs.map((k) => <KnowledgeCard key={k.id} doc={k} />) : <Empty>Расскажите о процессе и скажите «Добавь в технологию». Полноценные пошаговые карты — на вкладке «Технологии».</Empty>}</div>
            <button className="btn mt-3 w-full" onClick={async () => go(`/doc/${await create('knowledge', { title: 'Новая заметка', body: '', level: 'experimental', entryIds: [] })}?edit=1`)}><Icon name="plus" size={20} />Новая заметка</button>
          </>
        )}
      </div>
    </Page>
  );
}

export function SearchPage({ initial }: { initial: string }) {
  const { data } = useStore();
  const [q, setQ] = useState(initial);
  const hits = q.trim() ? search(data!, q).slice(0, 50) : [];
  return (
    <Page title="Поиск" back>
      <input className="input w-full" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="припой на прошлой неделе" aria-label="Поисковый запрос" />
      <div className="mt-3 space-y-2">{hits.map((h) => <RefCard key={h.collection + h.id} item={h} />)}{q.trim() && !hits.length && <Empty>Ничего не нашлось. Попробуйте меньше слов.</Empty>}</div>
    </Page>
  );
}

export { IssueCard };
