/** Общие поля синхронизируемых записей: UUID, метки времени и «надгробие» вместо физического удаления. */
export interface Base {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  rev: number;
}

export interface Project extends Base {
  name: string;
  /** Основы слов, по которым проект узнаётся в речи. */
  stems: string[];
  /** product — изделие (приоритетнее), process — операция. */
  kind: 'product' | 'process';
  description?: string;
  archived?: boolean;
  /** id фотографий в хранилище blobs */
  photos?: string[];
}

export type ItemKind = 'observation' | 'problem' | 'hypothesis' | 'idea' | 'task' | 'instruction' | 'solution';

export interface Item {
  kind: ItemKind;
  text: string;
  /** Сказано с сомнением: не считается установленным фактом. */
  uncertain: boolean;
}

export interface Attachment { id: string; type: 'photo' | 'video'; name: string; blobId: string; }

export interface Entry extends Base {
  /** Исходная расшифровка. Не изменяется никогда. */
  raw: string;
  /** Текущий текст (можно исправлять ошибки распознавания). */
  text: string;
  summary: string;
  items: Item[];
  projectId?: string;
  alsoProjectIds: string[];
  taskIds: string[];
  issueIds: string[];
  source: 'voice' | 'text';
  processedBy: 'local' | 'ai';
  pinned?: boolean;
  attachments?: Attachment[];
  /** Запись сделана во время производственного процесса. */
  sessionId?: string;
  techId?: string;
  stepId?: string;
}

export type TaskStatus = 'todo' | 'doing' | 'done';

export interface Task extends Base {
  title: string;
  status: TaskStatus;
  /** YYYY-MM-DD по местному времени */
  due?: string;
  /** ISO, момент напоминания */
  remindAt?: string;
  remindedAt?: string;
  projectId?: string;
  entryId?: string;
  completedAt?: string;
  completedByEntryId?: string;
  /** Непроверенное предположение, связанное с задачей. */
  note?: string;
}

export interface Issue extends Base {
  title: string;
  status: 'open' | 'resolved';
  projectId?: string;
  entryIds: string[];
  /** Дословные слова пользователя о решении. */
  resolution?: string;
  resolvedAt?: string;
}

export type Level = 'verified' | 'experimental' | 'hypothesis';

export interface Knowledge extends Base {
  title: string;
  body: string;
  level: Level;
  projectId?: string;
  entryIds: string[];
}

export interface Step {
  id: string;
  title: string;
  description: string;
  tools: string;
  materials: string;
  params: string;
  warnings: string;
  notes: string;
  photos: string[];
}

/** Технологическая карта. Каждое сохранение прежней версии попадает в history. */
export interface Tech extends Base {
  name: string;
  /** Проекты, к которым привязана технология (их может быть несколько). */
  projectIds: string[];
  /** Слова, по которым технологию узнают в речи («паять, пайка»). */
  aliases: string;
  steps: Step[];
  level: Level;
  description?: string;
}

export interface SessionStep { id: string; title: string; description: string; tools: string; materials: string; params: string; warnings: string; notes: string; photos: string[]; }
export interface LogItem { at: string; type: 'start' | 'done' | 'skip' | 'back' | 'note' | 'pause' | 'resume' | 'finish'; text?: string; stepId?: string; entryId?: string; }

/** Производственная сессия: ход одного запуска технологии. Этапы копируются на момент запуска. */
export interface Session extends Base {
  techId: string;
  techName: string;
  techRev: number;
  projectId?: string;
  steps: SessionStep[];
  index: number;
  doneIds: string[];
  skippedIds: string[];
  status: 'active' | 'paused' | 'done';
  startedAt: string;
  finishedAt?: string;
  log: LogItem[];
  result?: string;
}

export interface DataMap {
  projects: Project;
  entries: Entry;
  tasks: Task;
  issues: Issue;
  knowledge: Knowledge;
  techs: Tech;
  sessions: Session;
}
export type Collection = keyof DataMap;
export const COLLECTIONS: Collection[] = ['projects', 'entries', 'tasks', 'issues', 'knowledge', 'techs', 'sessions'];
export type Snapshot = { [K in Collection]: DataMap[K][] };

/** Прежняя версия записи: сохраняется перед каждым изменением. */
export interface Revision {
  id: string;
  at: string;
  collection: Collection;
  recordId: string;
  before: DataMap[Collection];
  reason: string;
}

export type Write = { [K in Collection]: { collection: K; record: DataMap[K] } }[Collection];

export interface Choice { label: string; id: string; }
export interface Pending {
  type: 'complete' | 'start' | 'resolve' | 'tech' | 'techEdit';
  /** Для techEdit: предложенное изменение. */
  edit?: TechEdit;
  choices: Choice[];
  entryId: string;
  /** Дословный текст решения (для resolve). */
  text: string;
}

export interface TechEdit { techId: string; op: 'add' | 'remove'; title: string; afterIndex?: number; stepId?: string; }

export interface Context {
  projectId?: string;
  lastEntryId?: string;
  lastTaskIds: string[];
  /** Время последней реплики, мс: контекст устаревает. */
  at: number;
  pending?: Pending;
}

export interface Ref { collection: Collection; id: string; }

export interface Result {
  reply: string;
  writes: Write[];
  context: Context;
  refs: Ref[];
  /** Куда перейти в интерфейсе (hash-маршрут). */
  open?: string;
}
