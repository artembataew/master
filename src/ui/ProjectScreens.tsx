import { useState } from 'react';
import { stemsFor } from '../core/projects';
import { live } from '../core/search';
import { plural } from '../core/text';
import type { Project, Write } from '../core/types';
import { useStore } from './app-state';
import { Empty, EntryCard, go, Icon, IssueCard, KnowledgeCard, Page, PhotoStrip, Section, TaskRow, TechCard } from './common';
import { ByDay } from './Lists';

const bump = <T extends { rev: number }>(r: T, patch: object) => ({ ...r, ...patch, rev: r.rev + 1, updatedAt: new Date().toISOString() });

export function Projects() {
  const { data, create } = useStore();
  const [name, setName] = useState('');
  const [archive, setArchive] = useState(false);
  const all = live(data!.projects);
  const list = all.filter((p) => !p.archived), archived = all.filter((p) => p.archived);
  const card = (p: Project) => {
    const n = live(data!.entries).filter((e) => e.projectId === p.id || e.alsoProjectIds.includes(p.id)).length;
    const issues = live(data!.issues).filter((i) => i.projectId === p.id && i.status === 'open').length;
    const tasks = live(data!.tasks).filter((t) => t.projectId === p.id && t.status !== 'done').length;
    const techs = live(data!.techs).filter((t) => t.projectIds.includes(p.id)).length;
    return (
      <button key={p.id} onClick={() => go(`/project/${p.id}`)} className="card flex min-h-32 flex-col justify-between p-3.5 text-left">
        <span className="font-semibold break-words hyphens-auto">{p.name}</span>
        <span className="text-sm text-muted">{n} {plural(n, 'запись', 'записи', 'записей')} · технологий: {techs}<br />задач: {tasks}{issues > 0 && <span className="text-accent"> · проблем: {issues}</span>}</span>
      </button>
    );
  };
  return (
    <Page title="Проекты">
      <div className="grid grid-cols-2 gap-3">{list.map(card)}</div>
      <form className="mt-5 flex gap-2" onSubmit={async (e) => { e.preventDefault(); const n = name.trim(); if (!n) return; setName(''); go(`/project/${await create('projects', { name: n, stems: stemsFor(n), kind: 'product' })}`); }}>
        <input className="input min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Новый проект" aria-label="Название нового проекта" />
        <button className="btn-primary" aria-label="Создать проект"><Icon name="plus" /></button>
      </form>
      <p className="mt-2 text-sm text-muted">Голосом: «Создай проект кубки».</p>
      {archived.length > 0 && <><button className="btn-ghost mt-4" onClick={() => setArchive(!archive)}>{archive ? 'Скрыть архив' : `Архив (${archived.length})`}</button>{archive && <div className="mt-2 grid grid-cols-2 gap-3 opacity-80">{archived.map(card)}</div>}</>}
    </Page>
  );
}

export function ProjectPage({ id }: { id: string }) {
  const { data, context, setContext, update, save, confirm, create } = useStore();
  const p = data!.projects.find((x) => x.id === id && !x.deletedAt);
  const [editing, setEditing] = useState(false);
  const [mergeTo, setMergeTo] = useState('');
  if (!p) return <Page title="Проект" back><Empty>Проект не найден.</Empty></Page>;
  const newest = <T extends { createdAt: string }>(l: T[]) => [...l].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const entries = live(data!.entries).filter((e) => e.projectId === id || e.alsoProjectIds.includes(id));
  const issues = newest(live(data!.issues).filter((i) => i.projectId === id)).sort((a, b) => Number(a.status === 'resolved') - Number(b.status === 'resolved'));
  const tasks = live(data!.tasks).filter((t) => t.projectId === id && t.status !== 'done');
  const docs = newest(live(data!.knowledge).filter((k) => k.projectId === id));
  const techs = live(data!.techs).filter((t) => t.projectIds.includes(id));
  const unlinkedTechs = live(data!.techs).filter((t) => !t.projectIds.includes(id));
  const loose = { tasks: live(data!.tasks).filter((t) => !t.projectId && t.status !== 'done').slice(0, 8), entries: newest(live(data!.entries).filter((e) => !e.projectId)).slice(0, 8) };
  const active = context.projectId === id;
  const others = live(data!.projects).filter((x) => x.id !== id);

  /** Перенос всего содержимого в другой проект. Исходный проект уходит в корзину, а не стирается. */
  const merge = async () => {
    const target = others.find((x) => x.id === mergeTo);
    if (!target) return;
    if (!(await confirm(`Объединить с «${target.name}»?`, `Все записи, задачи, проблемы и технологии проекта «${p.name}» перейдут в «${target.name}». «${p.name}» окажется в корзине, откуда его можно вернуть.`, 'Объединить'))) return;
    const w: Write[] = [];
    for (const e of data!.entries) if (e.projectId === id || e.alsoProjectIds.includes(id)) {
      const main = e.projectId === id ? target.id : e.projectId;
      w.push({ collection: 'entries', record: bump(e, { projectId: main, alsoProjectIds: [...new Set(e.alsoProjectIds.map((x) => (x === id ? target.id : x)))].filter((x) => x !== main) }) });
    }
    for (const t of data!.tasks) if (t.projectId === id) w.push({ collection: 'tasks', record: bump(t, { projectId: target.id }) });
    for (const i of data!.issues) if (i.projectId === id) w.push({ collection: 'issues', record: bump(i, { projectId: target.id }) });
    for (const k of data!.knowledge) if (k.projectId === id) w.push({ collection: 'knowledge', record: bump(k, { projectId: target.id }) });
    for (const t of data!.techs) if (t.projectIds.includes(id)) w.push({ collection: 'techs', record: bump(t, { projectIds: [...new Set(t.projectIds.map((x) => (x === id ? target.id : x)))] }) });
    for (const s of data!.sessions) if (s.projectId === id) w.push({ collection: 'sessions', record: bump(s, { projectId: target.id }) });
    w.push({ collection: 'projects', record: bump(target, { stems: [...new Set([...target.stems, ...p.stems])], photos: [...(target.photos ?? []), ...(p.photos ?? [])], description: target.description || p.description }) });
    w.push({ collection: 'projects', record: bump(p, { deletedAt: new Date().toISOString() }) });
    await save(w, 'объединение проектов');
    go(`/project/${target.id}`);
  };

  return (
    <Page title={p.name} back>
      {p.archived && <p className="mb-2 rounded-xl bg-raised p-3 text-sm text-muted">Проект в архиве: скрыт из списков и быстрого доступа, история сохранена.</p>}
      <button className={active ? 'btn w-full' : 'btn-primary w-full'} onClick={() => setContext({ lastTaskIds: [], projectId: id, at: Date.now() })}>{active ? 'Это тема разговора. Говорите' : 'Говорить об этом проекте'}</button>
      {p.description && <p className="mt-3 text-lg leading-relaxed whitespace-pre-line">{p.description}</p>}
      <div className="mt-3"><PhotoStrip ids={p.photos ?? []} editable onChange={(photos) => update('projects', p, { photos })} /></div>

      <Section title="Технологии">
        {techs.length ? techs.map((t) => <TechCard key={t.id} tech={t} />) : <Empty>К проекту не привязано ни одной технологии.</Empty>}
        {unlinkedTechs.length > 0 && <select className="input w-full" value="" aria-label="Привязать технологию" onChange={(e) => { const t = data!.techs.find((x) => x.id === e.target.value); if (t) update('techs', t, { projectIds: [...t.projectIds, id] }, 'привязка к проекту'); }}><option value="">Привязать существующую технологию…</option>{unlinkedTechs.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        <button className="btn w-full" onClick={async () => go(`/tech/${await create('techs', { name: `${p.name}: новая технология`, projectIds: [id], aliases: '', steps: [], level: 'experimental' })}`)}><Icon name="plus" size={20} />Создать технологию</button>
      </Section>
      {tasks.length > 0 && <Section title="Задачи">{tasks.map((t) => <TaskRow key={t.id} task={t} />)}</Section>}
      {issues.length > 0 && <Section title="Проблемы">{issues.map((i) => <IssueCard key={i.id} issue={i} />)}</Section>}
      {docs.length > 0 && <Section title="Заметки базы знаний">{docs.map((k) => <KnowledgeCard key={k.id} doc={k} />)}</Section>}
      {entries.length ? <ByDay entries={entries} /> : <div className="mt-6"><Empty>Истории пока нет. Нажмите микрофон и расскажите.</Empty></div>}

      <Section title="Привязать существующие задачи и записи">
        {loose.tasks.length + loose.entries.length === 0 ? <p className="text-sm text-muted">Непривязанных задач и записей нет.</p> : (
          <>
            {loose.tasks.map((t) => <div key={t.id} className="card flex items-center gap-2 p-3"><span className="min-w-0 flex-1 truncate">{t.title}</span><button className="btn !min-h-10" onClick={() => update('tasks', t, { projectId: id }, 'привязка к проекту')}>Привязать</button></div>)}
            {loose.entries.map((e) => <div key={e.id} className="card flex items-center gap-2 p-3"><span className="min-w-0 flex-1 truncate">{e.summary}</span><button className="btn !min-h-10" onClick={() => update('entries', e, { projectId: id }, 'привязка к проекту')}>Привязать</button></div>)}
          </>
        )}
      </Section>

      <Section title="Управление проектом">
        {editing ? (
          <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget as HTMLFormElement); await update('projects', p, { name: String(f.get('name')).trim() || p.name, description: String(f.get('description')).trim(), stems: String(f.get('stems')).split(',').map((s) => s.trim().toLowerCase()).filter((s) => s.length > 2) }); setEditing(false); }}>
            <label className="label">Название<input className="input w-full" name="name" defaultValue={p.name} /></label>
            <label className="label">Описание<textarea className="input min-h-24 w-full" name="description" defaultValue={p.description ?? ''} /></label>
            <label className="label">Начала слов, по которым узнавать проект в речи (через запятую)<input className="input w-full" name="stems" defaultValue={p.stems.join(', ')} /></label>
            <div className="grid grid-cols-2 gap-2"><button type="button" className="btn" onClick={() => setEditing(false)}>Отмена</button><button className="btn-primary">Сохранить</button></div>
          </form>
        ) : <button className="btn w-full" onClick={() => setEditing(true)}><Icon name="edit" size={20} />Название, описание, слова</button>}
        <button className="btn w-full" onClick={() => update('projects', p, { archived: !p.archived }, p.archived ? 'из архива' : 'в архив').then(() => !p.archived && go('/projects'))}>{p.archived ? 'Вернуть из архива' : 'В архив'}</button>
        {others.length > 0 && (
          <div className="flex gap-2"><select className="input min-w-0 flex-1" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)} aria-label="Объединить с проектом"><option value="">Объединить с проектом…</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button className="btn" disabled={!mergeTo} onClick={merge}>Объединить</button></div>
        )}
        <button className="btn-danger w-full" onClick={async () => { if (await confirm('Удалить проект?', 'Записи и задачи останутся, но будут без проекта. Проект можно вернуть из корзины.')) { await update('projects', p, { deletedAt: new Date().toISOString() }, 'удаление'); go('/projects'); } }}>Удалить проект</button>
      </Section>
    </Page>
  );
}
