/** Событие для календаря телефона: надёжное напоминание без сервера уведомлений. */
import { fromKey } from './dates';
import type { Task } from './types';

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

export function taskToIcs(task: Task, project?: string): string {
  const start = task.remindAt ? new Date(task.remindAt) : new Date(fromKey(task.due!).setHours(9, 0, 0, 0));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MASTER//RU', 'BEGIN:VEVENT', `UID:${task.id}@master`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 15 * 60000))}`, `SUMMARY:${esc(task.title)}`,
    `DESCRIPTION:${esc(['МАСТЕР', project, task.note && 'Предположение: ' + task.note].filter(Boolean).join(' · '))}`,
    'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${esc(task.title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
