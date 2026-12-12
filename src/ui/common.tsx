import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dayKey, human, timeOf } from '../core/dates';
import { LEVEL_NAME } from '../core/assistant';
import { taskToIcs } from '../core/ics';
import { getPhoto, savePhoto } from '../core/store';
import { isNative, shareFile } from '../core/native';
import type { Entry, Issue, Knowledge, Level, Task, TaskStatus, Tech } from '../core/types';
import { useStore } from './app-state';

export const go = (path: string) => { location.hash = path; };
export function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => { const f = () => { setHash(location.hash); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [page = '', id] = path.split('/');
  return { page, id, query: new URLSearchParams(query) };
}

const PATHS: Record<string, string> = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v10h13V10', folder: 'M3 6h6l2 2.5h10V19H3z', journal: 'M6 3h13v18H6zM9.5 8h6M9.5 12h6M9.5 16h4M3.5 7h4M3.5 12h4M3.5 17h4',
  check: 'M4 12.5 9.5 18 20 6.5', book: 'M12 6c-2-2-5-2-8-1v14c3-1 6-1 8 1 2-2 5-2 8-1V5c-3-1-6-1-8 1zM12 6v14', mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3.5',
  stop: 'M7 7h10v10H7z', send: 'M4 12 20 4l-5 16-3-6.5z', x: 'M6 6l12 12M18 6 6 18', search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 21 21',
  gear: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 4.5v5M10 14.5v5', back: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14',
  play: 'M8 5v14l11-7z', pause: 'M8 5v14M16 5v14', list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 15h8', chevron: 'M9 5l7 7-7 7', camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', note: 'M5 4h14v16H5zM9 9h6M9 13h6', edit: 'M4 20l4-1 11-11-3-3L5 16z', skip: 'M5 5l9 7-9 7zM18 5v14',
};
export const Icon = ({ name, size = 24 }: { name: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Page = ({ title, back, action, children }: { title: string; back?: boolean; action?: ReactNode; children: ReactNode }) => (
  <div className="px-4 pb-8">
    <header className="sticky top-0 z-10 -mx-4 mb-3 flex min-h-16 items-center gap-2 bg-graphite/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur">
      {back && <button className="icon-btn -ml-2" onClick={() => history.back()} aria-label="Назад"><Icon name="back" /></button>}
      <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">{title}</h1>{action}
    </header>
    {children}
  </div>
);

export const Section = ({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) => (
  <section className="mt-6"><div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-medium text-muted">{title}</h2>{more}</div><div className="space-y-2">{children}</div></section>
);
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-2xl border border-dashed border-line p-5 text-center text-muted">{children}</p>;

const LEVEL_CLASS: Record<Level, string> = { verified: 'bg-ok/15 text-ok', experimental: 'bg-accent/15 text-accent', hypothesis: 'bg-white/10 text-muted' };
export const LevelBadge = ({ level }: { level: Level }) => <span className={`badge ${LEVEL_CLASS[level]}`}>{LEVEL_NAME[level]}</span>;

export const STATUS: Record<TaskStatus, string> = { todo: 'Нужно сделать', doing: 'В работе', done: 'Выполнено' };

export const useProjectName = () => { const { data } = useStore(); return (id?: string) => data!.projects.find((p) => p.id === id && !p.deletedAt)?.name; };

export function download(name: string, content: string, type: string) {
  // В приложении Android ссылка-скачивание не работает: файл отдаётся через системное меню «Поделиться».
  if (isNative()) { shareFile(name, content).catch(() => {}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function TaskRow({ task }: { task: Task }) {
  const { update } = useStore();
  const name = useProjectName();
  const overdue = task.due && task.status !== 'done' && task.due < dayKey(new Date());
  const toggle = () => update('tasks', task, task.status === 'done' ? { status: 'todo', completedAt: undefined, completedByEntryId: undefined } : { status: 'done', completedAt: new Date().toISOString() }, 'статус задачи');
  return (
    <div className="card flex items-start gap-1 p-1.5">
      <button onClick={toggle} className="icon-btn shrink-0" aria-label={task.status === 'done' ? 'Вернуть в работу' : 'Отметить выполненной'}>
        <span className={`grid size-7 place-items-center rounded-full border-2 ${task.status === 'done' ? 'border-ok bg-ok text-graphite' : task.status === 'doing' ? 'border-accent' : 'border-muted'}`}>{task.status === 'done' && <Icon name="check" size={18} />}</span>
      </button>
      <button onClick={() => go(`/task/${task.id}`)} className="min-w-0 flex-1 py-2 pr-2 text-left">
        <div className={task.status === 'done' ? 'text-muted line-through' : ''}>{task.title}</div>
        <div className="meta">
          {task.status === 'doing' && <span className="text-accent">в работе</span>}
          {task.due && <span className={overdue ? 'text-danger' : ''}>{overdue ? 'просрочено: ' : ''}{human(task.due)}{task.remindAt && ` ${timeOf(task.remindAt)}`}</span>}
          {name(task.projectId) && <span>{name(task.projectId)}</span>}
          {task.note && <span>есть предположение</span>}
        </div>
      </button>
    </div>
  );
}

export function EntryCard({ entry }: { entry: Entry }) {
  const name = useProjectName();
  return (
    <button onClick={() => go(`/entry/${entry.id}`)} className="card block w-full p-3.5 text-left">
      <div className="meta mb-1"><span>{human(dayKey(new Date(entry.createdAt)))}, {timeOf(entry.createdAt)}</span><span>{name(entry.projectId) ?? 'без проекта'}</span>{entry.pinned && <span className="text-accent">закреплено</span>}</div>
      <div className="line-clamp-3">{entry.summary}</div>
      {entry.taskIds.length > 0 && <div className="meta mt-1"><span>задач: {entry.taskIds.length}</span></div>}
    </button>
  );
}

export function IssueCard({ issue }: { issue: Issue }) {
  const { update } = useStore();
  const name = useProjectName();
  return (
    <div className="card p-3.5">
      <div className="meta mb-1"><span className={issue.status === 'open' ? 'text-accent' : 'text-ok'}>{issue.status === 'open' ? 'не решена' : 'решена'}</span><span>{name(issue.projectId) ?? 'без проекта'}</span><span>{human(dayKey(new Date(issue.createdAt)))}</span></div>
      <button className="block w-full text-left" onClick={() => go(`/entry/${issue.entryIds[0]}`)}>{issue.title}</button>
      {issue.resolution && <p className="mt-2 border-l-2 border-ok pl-3 text-sm text-muted">{issue.resolution}</p>}
      <button className="btn-ghost mt-2" onClick={() => update('issues', issue, issue.status === 'open' ? { status: 'resolved', resolvedAt: new Date().toISOString() } : { status: 'open', resolution: undefined, resolvedAt: undefined }, 'статус проблемы')}>
        {issue.status === 'open' ? 'Отметить решённой' : 'Открыть снова'}
      </button>
    </div>
  );
}

export const KnowledgeCard = ({ doc }: { doc: Knowledge }) => (
  <button onClick={() => go(`/doc/${doc.id}`)} className="card block w-full p-3.5 text-left"><LevelBadge level={doc.level} /><div className="mt-1.5 line-clamp-2">{doc.title}</div></button>
);

export const addToCalendar = (task: Task, project?: string) => download('master-napominanie.ics', taskToIcs(task, project), 'text/calendar');

export function ConfirmDialog() {
  const { confirmation: c } = useStore();
  if (!c) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3" onClick={() => c.resolve(false)}>
      <div role="alertdialog" aria-modal="true" aria-label={c.title} className="w-full max-w-md rounded-3xl border border-line bg-surface p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">{c.title}</h2><p className="mt-2 text-muted">{c.text}</p>
        <div className="mt-5 grid grid-cols-2 gap-3"><button className="btn" onClick={() => c.resolve(false)} autoFocus>Отмена</button><button className="btn-danger" onClick={() => c.resolve(true)}>{c.action}</button></div>
      </div>
    </div>
  );
}

export const Logo = ({ size = 34 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2l16 9v18l-16 9-16-9V11z" fill="#1d1e22" stroke="#d8a64a" strokeWidth="2" /><text x="20" y="25.5" textAnchor="middle" fontSize="13" fontWeight="700" fill="#d8a64a" fontFamily="Georgia, serif">АБ</text></svg>
);

/** Фото из локальной базы. */
export function Photo({ id, className = '', onClick }: { id: string; className?: string; onClick?: () => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let u: string | undefined, gone = false;
    getPhoto(id).then((b) => { if (b && !gone) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { gone = true; if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url ? <img src={url} alt="Фото" className={`object-cover ${className}`} onClick={onClick} /> : <div className={`bg-raised ${className}`} />;
}

export function PhotoStrip({ ids, onChange, editable = false }: { ids: string[]; onChange?(ids: string[]): void; editable?: boolean }) {
  const [big, setBig] = useState<string>();
  const [busy, setBusy] = useState(false);
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try { const added: string[] = []; for (const f of Array.from(files)) added.push(await savePhoto(f)); onChange?.([...ids, ...added]); } finally { setBusy(false); }
  };
  if (!ids.length && !editable) return null;
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {ids.map((id) => (
          <div key={id} className="relative">
            <Photo id={id} className="size-24 rounded-xl" onClick={() => setBig(id)} />
            {editable && <button className="absolute -top-2 -right-2 grid size-8 place-items-center rounded-full bg-graphite text-danger" aria-label="Убрать фото" onClick={() => onChange?.(ids.filter((x) => x !== id))}><Icon name="x" size={16} /></button>}
          </div>
        ))}
      </div>
      {editable && (
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn flex-1" disabled={busy} onClick={() => camera.current?.click()}><Icon name="camera" size={20} />Снять</button>
          <button type="button" className="btn flex-1" disabled={busy} onClick={() => gallery.current?.click()}>Из галереи</button>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
        </div>
      )}
      {big && <div className="fixed inset-0 z-50 grid place-items-center bg-black/90 p-3" onClick={() => setBig(undefined)}><Photo id={big} className="max-h-full max-w-full rounded-xl !object-contain" /></div>}
    </div>
  );
}

export const TechCard = ({ tech }: { tech: Tech }) => {
  const name = useProjectName();
  return (
    <button onClick={() => go(`/tech/${tech.id}`)} className="card flex w-full items-center gap-3 p-3.5 text-left">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-raised text-accent"><Icon name="flask" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{tech.name}</span>
        <span className="meta"><span>{tech.steps.length} этапов</span><span>{LEVEL_NAME[tech.level]}</span>{tech.projectIds.length > 0 && <span>{tech.projectIds.map((id) => name(id)).filter(Boolean).join(', ')}</span>}</span>
      </span>
      <Icon name="chevron" size={20} />
    </button>
  );
};
