import { useEffect, useState } from 'react';
import { LEVEL_NAME } from '../core/assistant';
import { dayKey, human, timeOf } from '../core/dates';
import { analyze } from '../core/nlu';
import { revisions } from '../core/store';
import { live } from '../core/search';
import type { Entry, ItemKind, Knowledge, Level, Revision, Task, TaskStatus, Write } from '../core/types';
import { useStore } from './app-state';
import { addToCalendar, Empty, EntryCard, go, IssueCard, LevelBadge, Page, Section, STATUS, TaskRow, useProjectName } from './common';

const KIND: Record<ItemKind, string> = { observation: 'Наблюдение', problem: 'Проблема', hypothesis: 'Предположение', idea: 'Идея', task: 'Задача', instruction: 'Инструкция', solution: 'Решение' };
const stamp = (iso: string) => `${human(dayKey(new Date(iso)))}, ${timeOf(iso)}`;

function History({ id }: { id: string }) {
  const [list, setList] = useState<Revision[]>();
  const { data } = useStore();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (open) revisions(id).then(setList); }, [open, id, data]);
  return (
    <Section title="История изменений">
      {!open ? <button className="btn w-full" onClick={() => setOpen(true)}>Показать прежние версии</button> : !list?.length ? <Empty>Изменений не было.</Empty> : list.map((r) => {
        const b: any = r.before;
        return <div key={r.id} className="card p-3 text-sm"><div className="meta mb-1"><span>до изменения {stamp(r.at)}</span><span>{r.reason}</span></div><div className="whitespace-pre-line">{b.text ?? b.body ?? b.title ?? b.name}</div>{b.status && <div className="meta">статус: {STATUS[b.status as TaskStatus] ?? (b.status === 'open' ? 'не решена' : 'решена')}</div>}{b.due && <div className="meta">срок: {b.due}</div>}{b.level && <div className="meta">{LEVEL_NAME[b.level as Level]}</div>}</div>;
      })}
    </Section>
  );
}

const ProjectSelect = ({ value, onChange }: { value?: string; onChange(v?: string): void }) => {
  const { data } = useStore();
  return <label className="label">Проект<select className="input w-full" value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">без проекта</option>{live(data!.projects).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>;
};

const bump = (r: any, patch: object) => ({ ...r, ...patch, rev: r.rev + 1, updatedAt: new Date().toISOString() });

export function EntryPage({ id }: { id: string }) {
  const { data, update, save, confirm } = useStore();
  const name = useProjectName();
  const e = data!.entries.find((x) => x.id === id && !x.deletedAt) as Entry | undefined;
  const [draft, setDraft] = useState<string>();
  if (!e) return <Page title="Запись" back><Empty>Запись не найдена или удалена.</Empty></Page>;
  const tasks = live(data!.tasks).filter((t) => e.taskIds.includes(t.id));
  const issues = live(data!.issues).filter((i) => e.issueIds.includes(i.id));
  const related = live(data!.entries).filter((x) => x.id !== id && x.issueIds.some((i) => e.issueIds.includes(i)));

  const saveText = async () => {
    const text = draft!.trim();
    if (!text) return;
    const items = analyze(text, new Date(e.createdAt)).items.map(({ kind, text, uncertain }) => ({ kind, text, uncertain }));
    await update('entries', e, { text, items, summary: text.slice(0, 140), processedBy: 'local' }, 'исправление текста');
    setDraft(undefined);
  };
  const move = (projectId?: string) => {
    const writes: Write[] = [{ collection: 'entries', record: bump(e, { projectId }) }];
    for (const t of data!.tasks.filter((t) => t.entryId === id)) writes.push({ collection: 'tasks', record: bump(t, { projectId }) });
    for (const i of data!.issues.filter((i) => i.entryIds[0] === id)) writes.push({ collection: 'issues', record: bump(i, { projectId }) });
    save(writes, 'смена проекта');
  };
  const remove = async () => {
    if (!(await confirm('Удалить запись?', 'Она попадёт в корзину, откуда её можно вернуть. Задачи и статьи базы знаний останутся. Проблема, описанная только в этой записи, тоже уйдёт в корзину.'))) return;
    const at = new Date().toISOString();
    const orphan = issues.filter((i) => i.entryIds.every((x) => x === id || !live(data!.entries).some((en) => en.id === x)));
    await save([{ collection: 'entries', record: bump(e, { deletedAt: at }) }, ...orphan.map((i) => ({ collection: 'issues' as const, record: bump(i, { deletedAt: at }) }))], 'удаление');
    history.back();
  };

  return (
    <Page title={name(e.projectId) ?? 'Запись'} back>
      <p className="meta"><span>{stamp(e.createdAt)}</span><span>{e.source === 'voice' ? 'голосом' : 'текстом'}</span><span>разбор: {e.processedBy === 'ai' ? 'AI' : 'на устройстве'}</span></p>
      <div className="card mt-2 p-4">
        {draft === undefined ? <p className="text-lg leading-relaxed whitespace-pre-line">{e.text}</p> : <textarea className="input min-h-40 w-full" value={draft} onChange={(x) => setDraft(x.target.value)} aria-label="Текст записи" autoFocus />}
        {draft === undefined ? <button className="btn mt-3" onClick={() => setDraft(e.text)}>Исправить текст</button> : <><p className="mt-2 text-sm text-muted">Разбор записи обновится. Уже созданные задачи не меняются: их можно исправить отдельно.</p><div className="mt-2 grid grid-cols-2 gap-2"><button className="btn" onClick={() => setDraft(undefined)}>Отмена</button><button className="btn-primary" onClick={saveText}>Сохранить</button></div></>}
      </div>
      <details className="card mt-2 p-3.5"><summary className="cursor-pointer text-muted">Исходная расшифровка (не изменяется)</summary><p className="mt-2 whitespace-pre-line">{e.raw}</p></details>

      {e.items.length > 0 && <Section title="Как понял">{e.items.map((item, i) => (
        <div key={i} className="card p-3">
          <select className="mb-1 min-h-9 rounded-lg bg-raised px-2 text-sm text-accent" value={item.kind} aria-label="Тип фрагмента" onChange={(x) => update('entries', e, { items: e.items.map((it, k) => (k === i ? { ...it, kind: x.target.value as ItemKind } : it)) })}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          {item.uncertain && <span className="badge ml-2 bg-white/10 text-muted">не подтверждено</span>}<div>{item.text}</div>
        </div>))}</Section>}
      {tasks.length > 0 && <Section title="Связанные задачи">{tasks.map((t) => <TaskRow key={t.id} task={t} />)}</Section>}
      {issues.length > 0 && <Section title="Связанные проблемы">{issues.map((i) => <IssueCard key={i.id} issue={i} />)}</Section>}
      {related.length > 0 && <Section title="Связанные записи">{related.map((x) => <EntryCard key={x.id} entry={x} />)}</Section>}
      <Section title="Действия">
        <ProjectSelect value={e.projectId} onChange={move} />
        <button className="btn w-full" onClick={() => update('entries', e, { pinned: !e.pinned })}>{e.pinned ? 'Открепить' : 'Закрепить'}</button>
        <button className="btn-danger w-full" onClick={remove}>Удалить запись</button>
      </Section>
      <History id={id} />
    </Page>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

export function TaskPage({ id }: { id: string }) {
  const { data, update, confirm } = useStore();
  const name = useProjectName();
  const t = data!.tasks.find((x) => x.id === id && !x.deletedAt) as Task | undefined;
  const [form, setForm] = useState<{ title: string; due: string; time: string; projectId?: string }>();
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (t) setForm({ title: t.title, due: t.due ?? '', time: t.remindAt ? `${pad(new Date(t.remindAt).getHours())}:${pad(new Date(t.remindAt).getMinutes())}` : '', projectId: t.projectId }); }, [t?.rev, id]);
  if (!t || !form) return <Page title="Задача" back><Empty>Задача не найдена или удалена.</Empty></Page>;
  const source = live(data!.entries).filter((e) => e.id === t.entryId || e.id === t.completedByEntryId);
  const set = (p: Partial<typeof form>) => { setForm({ ...form, ...p }); setSaved(false); };
  const submit = async () => {
    const remindAt = form.due && form.time ? new Date(`${form.due}T${form.time}`).toISOString() : undefined;
    await update('tasks', t, { title: form.title.trim() || t.title, due: form.due || undefined, remindAt, remindedAt: remindAt === t.remindAt ? t.remindedAt : undefined, projectId: form.projectId });
    setSaved(true);
  };
  return (
    <Page title="Задача" back>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface p-1">{(Object.keys(STATUS) as TaskStatus[]).map((s) => <button key={s} className={`min-h-12 rounded-lg px-1 text-sm leading-tight ${t.status === s ? 'bg-accent font-semibold text-graphite' : 'text-muted'}`} onClick={() => update('tasks', t, { status: s, completedAt: s === 'done' ? new Date().toISOString() : undefined }, 'статус задачи')}>{STATUS[s]}</button>)}</div>
      <div className="mt-4 space-y-3">
        <label className="label">Что сделать<textarea className="input min-h-24 w-full" value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-2"><label className="label">Срок<input type="date" className="input w-full" value={form.due} onChange={(e) => set({ due: e.target.value })} /></label><label className="label">Напомнить в<input type="time" className="input w-full" value={form.time} onChange={(e) => set({ time: e.target.value })} /></label></div>
        <ProjectSelect value={form.projectId} onChange={(projectId) => set({ projectId })} />
        <button className="btn-primary w-full" onClick={submit}>{saved ? 'Сохранено' : 'Сохранить изменения'}</button>
        {t.note && <div className="card border-dashed p-3.5"><div className="text-sm text-muted">Предположение, не проверенный факт</div>{t.note}</div>}
        {t.due && <><button className="btn w-full" onClick={() => addToCalendar(t, name(t.projectId))}>Добавить в календарь телефона</button><p className="text-sm text-muted">Напоминание приложения срабатывает, только пока оно открыто. Для надёжного сигнала добавьте событие в календарь{!t.remindAt && ' (без времени — на 9:00)'}.</p></>}
        <button className="btn-danger w-full" onClick={async () => { if (await confirm('Удалить задачу?', 'Она попадёт в корзину, откуда её можно вернуть.')) { await update('tasks', t, { deletedAt: new Date().toISOString() }, 'удаление'); history.back(); } }}>Удалить задачу</button>
      </div>
      {source.length > 0 && <Section title="Откуда задача">{source.map((e) => <EntryCard key={e.id} entry={e} />)}</Section>}
      <History id={id} />
    </Page>
  );
}

export function DocPage({ id, startEdit }: { id: string; startEdit: boolean }) {
  const { data, update, confirm } = useStore();
  const name = useProjectName();
  const k = data!.knowledge.find((x) => x.id === id && !x.deletedAt) as Knowledge | undefined;
  const [edit, setEdit] = useState<{ title: string; body: string; projectId?: string } | undefined>(() => (startEdit && k ? { title: k.title, body: k.body, projectId: k.projectId } : undefined));
  const [large, setLarge] = useState(false);
  if (!k) return <Page title="Инструкция" back><Empty>Статья не найдена или удалена.</Empty></Page>;
  const source = live(data!.entries).filter((e) => k.entryIds.includes(e.id));
  const linked = new Set(source.flatMap((e) => e.issueIds));
  const notes = live(data!.entries).filter((e) => !k.entryIds.includes(e.id) && (e.issueIds.some((i) => linked.has(i)) || (k.projectId && e.projectId === k.projectId && e.items.some((i) => ['problem', 'solution', 'idea', 'hypothesis'].includes(i.kind))))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  // Длинная инструкция читается по шагам: абзацы или предложения.
  const steps = k.body.split(k.body.includes('\n') ? /\n+/ : /(?<=[.!?])\s+/).filter((s) => s.trim());
  const setLevel = async (level: Level) => {
    if (level === 'verified' && !(await confirm('Отметить как проверенную?', 'Подтверждайте, только если метод действительно проверен в работе.', 'Проверено'))) return;
    update('knowledge', k, { level }, 'достоверность');
  };
  return (
    <Page title={name(k.projectId) ?? 'База знаний'} back>
      {edit ? (
        <div className="space-y-3">
          <label className="label">Название<input className="input w-full" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
          <label className="label">Инструкция (каждый шаг с новой строки)<textarea className="input min-h-[50vh] w-full leading-relaxed" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
          <ProjectSelect value={edit.projectId} onChange={(projectId) => setEdit({ ...edit, projectId })} />
          {k.level === 'verified' && <p className="text-sm text-accent">После правки текста статус «проверено» будет снят.</p>}
          <div className="grid grid-cols-2 gap-2"><button className="btn" onClick={() => setEdit(undefined)}>Отмена</button><button className="btn-primary" onClick={async () => { await update('knowledge', k, { ...edit, level: k.level === 'verified' && edit.body !== k.body ? 'experimental' : k.level }); setEdit(undefined); }}>Сохранить</button></div>
        </div>
      ) : (
        <>
          <LevelBadge level={k.level} /><h2 className="mt-2 text-xl font-semibold">{k.title}</h2>
          {k.level !== 'verified' && <p className="mt-2 rounded-xl bg-accent/10 p-3 text-sm text-accent">{k.level === 'hypothesis' ? 'Неподтверждённое предположение. Не используйте как технологию без проверки.' : 'Экспериментальный метод: ещё не отмечен как проверенный.'}</p>}
          <ol className={`mt-4 space-y-3 ${large ? 'text-xl' : 'text-base'}`}>{steps.map((s, i) => <li key={i} className="flex gap-3 leading-relaxed"><span className="w-6 shrink-0 text-right font-mono text-accent">{i + 1}</span><span>{s}</span></li>)}</ol>
          <div className="mt-5 grid grid-cols-2 gap-2"><button className="btn" onClick={() => setLarge(!large)}>{large ? 'Обычный шрифт' : 'Крупный шрифт'}</button><button className="btn" onClick={() => setEdit({ title: k.title, body: k.body, projectId: k.projectId })}>Редактировать</button></div>
        </>
      )}
      <Section title="Достоверность"><select className="input w-full" value={k.level} onChange={(e) => setLevel(e.target.value as Level)} aria-label="Достоверность">{(Object.keys(LEVEL_NAME) as Level[]).map((l) => <option key={l} value={l}>{LEVEL_NAME[l]}</option>)}</select></Section>
      {source.length > 0 && <Section title="Источник">{source.map((e) => <EntryCard key={e.id} entry={e} />)}</Section>}
      {notes.length > 0 && <Section title="Связанные замечания">{notes.map((e) => <EntryCard key={e.id} entry={e} />)}</Section>}
      <Section title="Действия"><button className="btn-danger w-full" onClick={async () => { if (await confirm('Удалить статью?', 'Она попадёт в корзину, откуда её можно вернуть.')) { await update('knowledge', k, { deletedAt: new Date().toISOString() }, 'удаление'); go('/knowledge'); } }}>Удалить статью</button></Section>
      <History id={id} />
    </Page>
  );
}
