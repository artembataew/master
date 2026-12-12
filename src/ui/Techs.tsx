import { useEffect, useState } from 'react';
import { LEVEL_NAME } from '../core/assistant';
import { revisions } from '../core/store';
import { live } from '../core/search';
import { dayLabel, emptyStep, workHandle } from '../core/work';
import type { Level, Revision, Step, Tech } from '../core/types';
import { splitSteps, type DraftStep } from '../core/steps';
import { buzz, useStore } from './app-state';
import { DictateButton } from './Dictate';
import { Empty, go, Icon, LevelBadge, Page, PhotoStrip, Section, TechCard } from './common';

export function TechList() {
  const { data, create } = useStore();
  const [project, setProject] = useState('');
  const techs = live(data!.techs).filter((t) => !project || t.projectIds.includes(project)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  return (
    <div>
      <select className="input w-full" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Проект"><option value="">Все проекты</option>{live(data!.projects).filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <div className="mt-3 space-y-2">{techs.length ? techs.map((t) => <TechCard key={t.id} tech={t} />) : <Empty>Технологий пока нет. Создайте первую и заполните этапы своими словами: я ничего не придумываю за вас.</Empty>}</div>
      <button className="btn-primary mt-4 w-full" onClick={async () => go(`/tech/${await create('techs', { name: 'Новая технология', projectIds: project ? [project] : [], aliases: '', steps: [], level: 'experimental' })}`)}><Icon name="plus" size={20} />Новая технология</button>
    </div>
  );
}

const FIELDS: [keyof Step, string, boolean][] = [
  ['description', 'Описание', true], ['warnings', 'Предупреждения', true], ['params', 'Параметры оборудования', true], ['tools', 'Необходимые инструменты', true], ['materials', 'Материалы', true], ['notes', 'Примечания', true],
];

interface Draft { name: string; aliases: string; description: string; projectIds: string[]; level: Level; steps: Step[]; }
const toDraft = (t: Tech): Draft => ({ name: t.name, aliases: t.aliases, description: t.description ?? '', projectIds: t.projectIds, level: t.level, steps: t.steps });

export function TechPage({ id, showHistory }: { id: string; showHistory: boolean }) {
  const { data, update, save, confirm } = useStore();
  const tech = data!.techs.find((t) => t.id === id && !t.deletedAt);
  const [d, setD] = useState<Draft>();
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<string>();
  const [versions, setVersions] = useState<Revision[]>();
  const [hist, setHist] = useState(showHistory);

  useEffect(() => { if (tech && (!d || !dirty)) setD(toDraft(tech)); }, [tech?.rev, id]);
  useEffect(() => { if (hist) revisions(id).then(setVersions); }, [hist, id, tech?.rev]);
  if (!tech || !d) return <Page title="Технология" back><Empty>Технология не найдена или удалена.</Empty></Page>;

  const set = (p: Partial<Draft>) => { setD({ ...d, ...p }); setDirty(true); };
  const setStep = (sid: string, p: Partial<Step>) => set({ steps: d.steps.map((s) => (s.id === sid ? { ...s, ...p } : s)) });
  const move = (i: number, by: number) => { const j = i + by; if (j < 0 || j >= d.steps.length) return; const a = [...d.steps]; [a[i], a[j]] = [a[j], a[i]]; set({ steps: a }); };
  const addStep = () => { const s = emptyStep(crypto.randomUUID()); set({ steps: [...d.steps, s] }); setOpen(s.id); };

  const saveAll = async () => {
    if (d.level === 'verified' && tech.level !== 'verified' && !(await confirm('Отметить как проверенную?', 'Подтверждайте, только если технология действительно проверена в работе.', 'Проверено'))) return;
    const level: Level = tech.level === 'verified' && d.level === 'verified' && JSON.stringify(d.steps) !== JSON.stringify(tech.steps) ? 'experimental' : d.level;
    await update('techs', tech, { ...d, name: d.name.trim() || tech.name, level }, 'правка технологии');
    setDirty(false); buzz(30);
  };
  const startWork = async () => {
    const res = workHandle(`Начинаю ${tech.name}`, data!, { lastTaskIds: [], at: Date.now() }, { now: new Date(), source: 'text' });
    if (res) { await save(res.writes, 'запуск работы'); if (res.open) go(res.open); }
  };

  const restore = async (r: Revision) => {
    const b: any = r.before;
    if (!(await confirm('Вернуть эту версию?', 'Текущая версия сохранится в истории. Проверенный статус будет снят.', 'Вернуть'))) return;
    await update('techs', tech, { name: b.name, aliases: b.aliases, projectIds: b.projectIds, steps: b.steps, description: b.description, level: tech.level === 'verified' ? 'experimental' : tech.level }, 'восстановление версии');
    setDirty(false);
  };

  return (
    <Page title={d.name || 'Технология'} back>
      <div className="flex flex-wrap items-center gap-2"><LevelBadge level={tech.level} /><span className="text-sm text-muted">версия {tech.rev}{dirty && <b className="text-accent"> · есть несохранённые изменения</b>}</span></div>
      {tech.level !== 'verified' && <p className="mt-2 rounded-xl bg-accent/10 p-3 text-sm text-accent">{tech.level === 'hypothesis' ? 'Неподтверждённое предположение.' : 'Не отмечена как проверенная.'} Замечания во время работы технологию не меняют: меняете её только вы.</p>}

      <div className="mt-4 space-y-3">
        <label className="label">Название<input className="input w-full text-lg" value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label className="label">Слова, по которым я узнаю технологию в речи (через пробел)<input className="input w-full" value={d.aliases} onChange={(e) => set({ aliases: e.target.value })} placeholder="паять пайка припой" /></label>
        <label className="label">Описание<textarea className="input min-h-20 w-full" value={d.description} onChange={(e) => set({ description: e.target.value })} /></label>
        <label className="label">Достоверность<select className="input w-full" value={d.level} onChange={(e) => set({ level: e.target.value as Level })}>{(Object.keys(LEVEL_NAME) as Level[]).map((l) => <option key={l} value={l}>{LEVEL_NAME[l]}</option>)}</select></label>
        <fieldset className="label"><legend className="mb-1">Проекты (можно несколько)</legend>
          <div className="flex flex-wrap gap-2">{live(data!.projects).filter((p) => !p.archived || d.projectIds.includes(p.id)).map((p) => { const on = d.projectIds.includes(p.id); return <button key={p.id} type="button" aria-pressed={on} className={`min-h-11 rounded-full px-4 text-base ${on ? 'bg-accent font-medium text-graphite' : 'bg-surface text-ink'}`} onClick={() => set({ projectIds: on ? d.projectIds.filter((x) => x !== p.id) : [...d.projectIds, p.id] })}>{p.name}</button>; })}</div>
        </fieldset>
      </div>

      <Section title={`Этапы · ${d.steps.length}`}>
        {d.steps.length === 0 && <Empty>Этапов нет. Добавьте их кнопкой ниже или голосом: «В технологии … добавь этап …».</Empty>}
        {d.steps.map((s, i) => (
          <div key={s.id} className="card p-3">
            <div className="flex items-center gap-1">
              <button className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setOpen(open === s.id ? undefined : s.id)} aria-expanded={open === s.id}>
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-raised text-sm">{i + 1}</span><span className="min-w-0 flex-1 truncate">{s.title || 'Без названия'}</span>
              </button>
              <button className="icon-btn !size-11" aria-label="Выше" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={20} /></button>
              <button className="icon-btn !size-11" aria-label="Ниже" disabled={i === d.steps.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={20} /></button>
            </div>
            {open === s.id && (
              <div className="mt-3 space-y-3 border-t border-line pt-3">
                <label className="label">Название этапа<input className="input w-full" value={s.title} onChange={(e) => setStep(s.id, { title: e.target.value })} autoFocus={!s.title} /></label>
                {FIELDS.map(([k, label]) => <div key={k} className="label"><label className="flex flex-col gap-1">{label}<textarea className="input min-h-20 w-full" value={s[k] as string} onChange={(e) => setStep(s.id, { [k]: e.target.value } as Partial<Step>)} /></label><DictateButton label="Продиктовать" onText={(t) => setStep(s.id, { [k]: ((s[k] as string) ? (s[k] as string) + ' ' : '') + t } as Partial<Step>)} /></div>)}
                <div className="label">Фото<PhotoStrip editable ids={s.photos} onChange={(photos) => setStep(s.id, { photos })} /></div>
                <button className="btn-danger w-full" onClick={async () => { if (await confirm('Удалить этап?', `«${s.title || 'Без названия'}» исчезнет из черновика. Сохранённая версия технологии не изменится, пока вы не нажмёте «Сохранить».`)) set({ steps: d.steps.filter((x) => x.id !== s.id) }); }}><Icon name="trash" size={20} />Удалить этап</button>
              </div>
            )}
          </div>
        ))}
        <button className="btn w-full" onClick={addStep}><Icon name="plus" size={20} />Добавить этап</button>
        <StepImport startOpen={d.steps.length === 0} onAdd={(list) => set({ steps: [...d.steps, ...list.map((x) => ({ ...emptyStep(crypto.randomUUID(), x.title), description: x.description }))] })} />
      </Section>

      <div className="sticky bottom-0 -mx-4 mt-5 grid grid-cols-2 gap-2 border-t border-line bg-graphite/95 px-4 pt-3 pb-9 backdrop-blur">
        <button className="btn-primary" disabled={!dirty} onClick={saveAll}>{dirty ? 'Сохранить' : 'Сохранено'}</button>
        <button className="btn" disabled={dirty || !d.steps.length} onClick={startWork}><Icon name="play" size={20} />Начать работу</button>
      </div>

      <Section title="История версий">
        {!hist ? <button className="btn w-full" onClick={() => setHist(true)}>Показать прежние версии</button> : !versions?.length ? <Empty>Прежних версий нет: технологию ещё не меняли после создания.</Empty> : versions.map((r) => {
          const b: any = r.before;
          return <div key={r.id} className="card p-3 text-sm"><div className="meta mb-1"><span>версия {b.rev}</span><span>заменена {dayLabel(r.at)}</span><span>{r.reason}</span></div><div className="font-medium">{b.name}</div><div className="mt-1 text-muted">{(b.steps ?? []).length ? (b.steps as Step[]).map((s, i) => `${i + 1}) ${s.title}`).join('; ') : 'без этапов'}</div><button className="btn mt-2 w-full" onClick={() => restore(r)}>Вернуть эту версию</button></div>;
        })}
      </Section>

      <Section title="Действия"><button className="btn-danger w-full" onClick={async () => { if (await confirm('Удалить технологию?', 'Она попадёт в корзину, откуда её можно вернуть. Уже запущенные работы продолжатся по своей копии этапов.')) { await update('techs', tech, { deletedAt: new Date().toISOString() }, 'удаление'); go('/knowledge'); } }}>Удалить технологию</button></Section>
    </Page>
  );
}

/** Быстрое заполнение этапов: рассказать, вставить список или продиктовать. Сначала черновик, потом добавление. */
function StepImport({ onAdd, startOpen }: { onAdd(steps: DraftStep[]): void; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<DraftStep[]>();
  if (!open) return <button className="btn w-full" onClick={() => setOpen(true)}><Icon name="mic" size={20} />Надиктовать или вставить этапы списком</button>;
  return (
    <div className="card space-y-3 p-3">
      <h3 className="font-semibold">Заполнить этапы быстро</h3>
      {!draft ? (
        <>
          <p className="text-sm text-muted">Расскажите процесс своими словами («Сначала обезжириваем, потом наносим флюс, затем греем…») или вставьте список по строкам. Я разобью на этапы, а вы проверите.</p>
          <textarea className="input min-h-40 w-full" value={text} onChange={(e) => setText(e.target.value)} placeholder="Расскажите или вставьте этапы" aria-label="Текст с этапами" />
          <div className="grid grid-cols-2 gap-2"><DictateButton onText={(t) => setText((x) => (x ? x + ' ' : '') + t)} /><button className="btn-primary" disabled={!text.trim()} onClick={() => setDraft(splitSteps(text))}>Разобрать</button></div>
          <button className="btn-ghost" onClick={() => setOpen(false)}>Закрыть</button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">Получилось этапов: {draft.length}. Поправьте названия и уберите лишнее. Полная фраза сохранится в описании этапа.</p>
          {draft.map((s, i) => (
            <div key={i} className="flex gap-2"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-raised text-sm">{i + 1}</span><input className="input min-w-0 flex-1" value={s.title} aria-label={`Название этапа ${i + 1}`} onChange={(e) => setDraft(draft.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} /><button className="icon-btn !size-11" aria-label="Убрать" onClick={() => setDraft(draft.filter((_, k) => k !== i))}><Icon name="x" size={18} /></button></div>
          ))}
          <div className="grid grid-cols-2 gap-2"><button className="btn" onClick={() => setDraft(undefined)}>Назад к тексту</button><button className="btn-primary" disabled={!draft.length} onClick={() => { onAdd(draft); setDraft(undefined); setText(''); setOpen(false); }}>Добавить в технологию</button></div>
        </>
      )}
    </div>
  );
}
