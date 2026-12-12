import { useEffect, useRef, useState } from 'react';
import { live } from '../core/search';
import { activeSession } from '../core/work';
import type { Task } from '../core/types';
import { useStore } from './app-state';
import { ConfirmDialog, go, Icon, useRoute } from './common';
import { DocPage, EntryPage, TaskPage } from './Details';
import { ChatPage, Home } from './Home';
import { Journal, KnowledgeBase, SearchPage, Tasks } from './Lists';
import { ProjectPage, Projects } from './ProjectScreens';
import { SettingsPage, Trash } from './Settings';
import { TechPage } from './Techs';
import { VoiceLayer } from './Voice';
import { WorkPage } from './Work';

const NAV = [['', 'home', 'Главная'], ['projects', 'folder', 'Проекты'], ['mic', 'mic', ''], ['tasks', 'check', 'Задачи'], ['knowledge', 'book', 'База']];

/** Напоминания, пока приложение открыто; пропущенные — при запуске. */
function useReminders() {
  const { data, update } = useStore();
  const [due, setDue] = useState<string[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 20000);
    const wake = () => setTick((x) => x + 1);
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', wake); };
  }, []);
  useEffect(() => {
    if (!data) return;
    const task = live(data.tasks).find((t) => t.status !== 'done' && t.remindAt && !t.remindedAt && Date.parse(t.remindAt) <= Date.now());
    if (!task) return;
    setDue((d) => (d.includes(task.id) ? d : [...d, task.id]));
    if ('Notification' in window && Notification.permission === 'granted')
      navigator.serviceWorker?.getRegistration().then((r) => r?.showNotification('МАСТЕР: напоминание', { body: task.title, tag: task.id, icon: 'icon-192.png' }));
    update('tasks', task, { remindedAt: new Date().toISOString() }, 'напоминание показано');
  }, [data, tick]);
  const tasks = due.map((id) => data?.tasks.find((t) => t.id === id)).filter((t): t is Task => !!t && !t.deletedAt && t.status !== 'done');
  return { tasks, dismiss: (id: string) => setDue((d) => d.filter((x) => x !== id)) };
}

export function App() {
  const { data, error, setError, voice } = useStore();
  const { page, id, query } = useRoute();
  const reminders = useReminders();
  const [online, setOnline] = useState(navigator.onLine);
  const resumed = useRef(false);
  useEffect(() => { const f = () => setOnline(navigator.onLine); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; }, []);

  // Холодный запуск: если работа шла, возвращаем на её экран.
  useEffect(() => {
    if (!data || resumed.current) return;
    resumed.current = true;
    const s = activeSession(data);
    if (s && !location.hash.replace('#', '').replace('/', '')) go(`/work/${s.id}`);
  }, [data]);

  if (!data) return <div className="grid h-dvh place-items-center p-6 text-center text-muted">{error || 'Открываю мастерскую…'}</div>;

  const work = page === 'work';
  const screen =
    page === 'projects' ? <Projects /> : page === 'project' ? <ProjectPage key={id} id={id!} /> : page === 'journal' ? <Journal /> : page === 'entry' ? <EntryPage key={id} id={id!} /> :
    page === 'tasks' ? <Tasks /> : page === 'task' ? <TaskPage key={id} id={id!} /> : page === 'knowledge' ? <KnowledgeBase /> : page === 'doc' ? <DocPage key={id} id={id!} startEdit={query.has('edit')} /> :
    page === 'tech' ? <TechPage key={id} id={id!} showHistory={query.has('history')} /> : page === 'chat' ? <ChatPage /> :
    page === 'search' ? <SearchPage initial={query.get('q') ?? ''} /> : page === 'settings' ? <SettingsPage /> : page === 'trash' ? <Trash /> : <Home />;
  const section = ({ project: 'projects', entry: 'journal', task: 'tasks', doc: 'knowledge', tech: 'knowledge' } as Record<string, string>)[page] ?? page;

  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col">
      {!online && <div className="bg-raised px-4 py-1.5 text-center text-sm">Нет сети. Записи и технологии доступны, текстовые заметки сохраняются.</div>}
      {error && <button className="bg-danger/20 px-4 py-2 text-left text-sm" onClick={() => setError('')} role="alert">{error} <u>Закрыть</u></button>}
      {reminders.tasks.map((t) => <div key={t.id} className="flex items-center gap-2 bg-accent px-4 py-2 text-graphite" role="alert"><button className="min-w-0 flex-1 text-left font-medium" onClick={() => { reminders.dismiss(t.id); go(`/task/${t.id}`); }}>Напоминание: {t.title}</button><button className="icon-btn" onClick={() => reminders.dismiss(t.id)} aria-label="Скрыть"><Icon name="x" /></button></div>)}
      {work ? <div className="min-h-0 flex-1"><WorkPage key={id} id={id!} /></div> : (
        <>
          <main className="min-h-0 flex-1 overflow-y-auto" key={page + (id ?? '')}>{screen}</main>
          <nav className="grid grid-cols-5 items-end border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
            {NAV.map(([path, icon, label]) => path === 'mic' ? (
              <button key="mic" onClick={voice.toggleMic} disabled={!voice.supported} aria-label={voice.listening ? 'Закончить и сохранить' : 'Говорить'}
                className={`mx-auto -mt-6 mb-2 grid size-16 place-items-center rounded-full text-graphite shadow-lg shadow-black/50 disabled:opacity-40 ${voice.listening ? 'mic-live bg-danger' : 'bg-accent'}`}><Icon name={voice.listening ? 'stop' : 'mic'} size={30} /></button>
            ) : (
              <a key={path} href={`#/${path}`} aria-current={section === path ? 'page' : undefined} className={`flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs ${section === path ? 'text-accent' : 'text-muted'}`}><Icon name={icon} />{label}</a>
            ))}
          </nav>
        </>
      )}
      <VoiceLayer bottom={work ? 'calc(10.5rem + env(safe-area-inset-bottom))' : 'calc(5.5rem + env(safe-area-inset-bottom))'} />
      <ConfirmDialog />
    </div>
  );
}
