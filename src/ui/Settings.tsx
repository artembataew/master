import { useRef, useState } from 'react';
import { dayKey, human } from '../core/dates';
import { makeBackup, mergeBackup, parseBackup } from '../core/backup';
import { speechSupported, ttsSupported, speak, isNative } from '../core/speech';
import * as store from '../core/store';
import { COLLECTIONS, type Collection } from '../core/types';
import { useStore } from './app-state';
import { download, Empty, go, Page, Section } from './common';

const Toggle = ({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange(v: boolean): void }) => (
  <label className="card flex min-h-16 items-center justify-between gap-3 p-3.5"><span>{label}{hint && <span className="block text-sm text-muted">{hint}</span>}</span><input type="checkbox" className="size-6 shrink-0 accent-accent" checked={value} onChange={(e) => onChange(e.target.checked)} /></label>
);

export function SettingsPage() {
  const { data, settings, setSettings, reload, confirm, clearChat } = useStore();
  const [status, setStatus] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const mode = useRef<'merge' | 'replace'>('merge');
  const [permission, setPermission] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));

  const exportAll = async () => {
    download(`master-backup-${dayKey(new Date())}.json`, JSON.stringify(makeBackup(await store.loadAll(), await store.dumpHistory(), await store.dumpBlobs())), 'application/json');
    setStatus('Файл сохранён в загрузки. Храните копию вне телефона.');
  };
  const importFile = async (f: File) => {
    try {
      const backup = parseBackup(await f.text());
      if (mode.current === 'replace') {
        if (!(await confirm('Заменить всю базу?', `Текущие записи будут стёрты и заменены данными из файла от ${new Date(backup.exportedAt).toLocaleDateString('ru-RU')}. Сначала сделайте экспорт.`, 'Заменить'))) return;
        await store.importData(backup.data, backup.history, true, backup.blobs); clearChat(); setStatus('База заменена.');
      } else {
        const m = mergeBackup(await store.loadAll(), backup);
        if (!(await confirm('Объединить базы?', `Новых записей: ${m.added}, обновится: ${m.updated}. Прежние версии сохранятся в истории.`, 'Объединить'))) return;
        await store.importData(m.data, m.history, false, backup.blobs); setStatus('Импорт выполнен.');
      }
      await reload();
    } catch (e) { setStatus((e as Error).message); }
  };
  const pick = (m: 'merge' | 'replace') => { mode.current = m; file.current!.click(); };
  const insecure = settings.aiUrl && !/^https:\/\//.test(settings.aiUrl);

  return (
    <Page title="Настройки" back>
      <Section title="Голос">
        <Toggle label="Короткие голосовые подтверждения" hint="Инструкции технологий никогда не озвучиваются" value={settings.voiceReplies} onChange={(voiceReplies) => setSettings({ voiceReplies })} />
        <Toggle label="Проверять текст перед сохранением" hint="Удобно в шумном цеху" value={settings.reviewBeforeSend} onChange={(reviewBeforeSend) => setSettings({ reviewBeforeSend })} />
        <Toggle label="Продолжать диалог" hint="После ответа микрофон включается снова и виден индикатор записи. Скрытой записи нет" value={settings.handsFree} onChange={(handsFree) => setSettings({ handsFree })} />
        <p className="text-sm text-muted">Распознавание: {isNative() ? (speechSupported() ? 'службой телефона. Без интернета работает, если скачан русский офлайн-пакет (Настройки → Google → Голосовой ввод → Офлайн-распознавание)' : 'недоступно на этом телефоне') : speechSupported() ? 'доступно в браузере. В Chrome звук обрабатывает сервис Google, обычно нужен интернет' : 'недоступно в этом браузере'}. Синтез речи: {ttsSupported() ? 'доступен' : 'недоступен'}.</p>
        {ttsSupported() && <button className="btn w-full" onClick={() => speak('Проверка голоса. Мастер на связи.')}>Проверить голос</button>}
      </Section>
      <Section title="Интеллектуальный разбор (необязательно)">
        <p className="text-sm text-muted">Без настройки речь разбирается правилами на устройстве. С прокси ваша реплика и немного контекста (последние записи по теме, названия проектов и открытых проблем) отправляются языковой модели.</p>
        <label className="label">Адрес прокси<input className="input w-full" type="url" inputMode="url" autoCapitalize="off" value={settings.aiUrl} onChange={(e) => setSettings({ aiUrl: e.target.value.trim() })} placeholder="https://…workers.dev" /></label>
        <label className="label">Токен приложения (APP_TOKEN, не ключ API)<input className="input w-full" type="password" autoComplete="off" value={settings.aiToken} onChange={(e) => setSettings({ aiToken: e.target.value.trim() })} /></label>
        {insecure && <p className="text-sm text-danger">Нужен адрес https://</p>}
        {settings.aiToken.startsWith('sk-') && <p className="text-sm text-danger">Похоже на ключ API. Не вводите его здесь: он должен храниться только на прокси.</p>}
      </Section>
      <Section title="Напоминания">
        <p className="text-sm text-muted">Без сервера уведомлений сигнал приходит, только пока приложение открыто. Пропущенные покажутся при следующем запуске. Надёжный вариант — кнопка «Добавить в календарь» в задаче.</p>
        {permission === 'default' ? <button className="btn w-full" onClick={async () => setPermission(await Notification.requestPermission())}>Разрешить уведомления</button> : <p>Уведомления: {permission === 'granted' ? 'разрешены' : permission === 'denied' ? 'запрещены в настройках браузера' : 'не поддерживаются'}</p>}
      </Section>
      <Section title="Данные">
        <p className="text-sm text-muted">Всё хранится только в этом браузере. Очистка данных сайта удалит записи. Делайте экспорт регулярно. Фото входят в экспорт (файл может быть большим). Записей сейчас: {data!.entries.filter((e) => !e.deletedAt).length}.</p>
        <button className="btn-primary w-full" onClick={exportAll}>Экспорт базы</button>
        <button className="btn w-full" onClick={() => pick('merge')}>Импорт: объединить</button>
        <button className="btn w-full" onClick={() => pick('replace')}>Импорт: заменить всё</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
        <button className="btn w-full" onClick={() => go('/trash')}>Корзина</button>
        {status && <p role="status" className="text-accent">{status}</p>}
      </Section>
    </Page>
  );
}

const NAMES: Record<Collection, string> = { projects: 'Проект', entries: 'Запись', tasks: 'Задача', issues: 'Проблема', knowledge: 'Статья' };

export function Trash() {
  const { data, update, reload, confirm, clearChat } = useStore();
  const items = COLLECTIONS.flatMap((c) => (data![c] as any[]).filter((r) => r.deletedAt && !r.purged).map((r) => ({ c, r }))).sort((a, b) => b.r.deletedAt.localeCompare(a.r.deletedAt));
  const erase = async (list: typeof items) => {
    if (!(await confirm('Удалить навсегда?', 'Содержимое и история изменений будут стёрты без возможности восстановления. Копии в ранее сделанных экспортах и связанные задачи и статьи, не лежащие в корзине, останутся.', 'Удалить навсегда'))) return;
    await store.purge(list.map(({ c, r }) => ({ collection: c, id: r.id }))); clearChat(); await reload();
  };
  return (
    <Page title="Корзина" back>
      {!items.length && <Empty>Корзина пуста.</Empty>}
      <div className="space-y-2">{items.map(({ c, r }) => (
        <div key={r.id} className="card p-3.5"><div className="meta mb-1"><span>{NAMES[c]}</span><span>удалено {human(dayKey(new Date(r.deletedAt)))}</span></div><div className="line-clamp-3">{r.text ?? r.title ?? r.name}</div>
          <div className="mt-2 grid grid-cols-2 gap-2"><button className="btn" onClick={() => update(c, r, { deletedAt: undefined }, 'восстановление')}>Вернуть</button><button className="btn-danger" onClick={() => erase([{ c, r }])}>Навсегда</button></div></div>))}</div>
      {items.length > 1 && <button className="btn-danger mt-4 w-full" onClick={() => erase(items)}>Очистить корзину</button>}
    </Page>
  );
}
