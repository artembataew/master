/**
 * Подключаемое распознавание речи. Реализация по умолчанию — Web Speech API браузера.
 * В Chrome на Android звук обрабатывается сервисом Google и обычно требуется интернет.
 * Другой движок (серверный или офлайн) должен реализовать интерфейс Recognizer.
 */
export interface Recognizer {
  start(h: { onText(finalText: string, interim: string): void; onEnd(error?: string): void }): void;
  /** Завершить и получить результат через onEnd. */
  stop(): void;
  abort(): void;
}

const Ctor = () => (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
import { isNative, nativeRecognizer, plugin } from './native';
export const speechSupported = () => typeof window !== 'undefined' && (!!plugin('SpeechRecognition') || !!Ctor());

const MESSAGES: Record<string, string> = {
  'not-allowed': 'Нет доступа к микрофону. Разрешите его в настройках сайта.',
  'service-not-allowed': 'Браузер запретил службу распознавания.',
  network: 'Распознаванию нужен интернет. Сказанное до обрыва сохранено в поле ввода.',
  'audio-capture': 'Микрофон не найден или занят.',
  'language-not-supported': 'Русское распознавание недоступно на этом устройстве.',
};

/** В приложении на Android — распознавание телефона, в браузере — Web Speech API. */
export const createRecognizer = (): Recognizer => (plugin('SpeechRecognition') ? nativeRecognizer() : browserRecognizer());
export { isNative };

export function browserRecognizer(): Recognizer {
  let rec: any, active = false;
  return {
    start({ onText, onEnd }) {
      active = true;
      let committed = '', failure: string | undefined, quickEnds = 0;
      // Сессии перезапускаются, чтобы паузы не обрывали рассказ.
      // continuous=false: в Chrome на Android непрерывный режим дублирует фразы.
      let finished = false; // итог отдаётся ровно один раз
      const run = () => {
        const started = Date.now();
        let sessionFinal = '', interim = '';
        rec = new (Ctor())();
        rec.lang = 'ru-RU'; rec.interimResults = true; rec.continuous = false;
        rec.onresult = (e: any) => {
          sessionFinal = ''; interim = '';
          for (let i = 0; i < e.results.length; i++) (e.results[i].isFinal ? (sessionFinal += e.results[i][0].transcript + ' ') : (interim += e.results[i][0].transcript));
          onText((committed + sessionFinal).trim(), interim.trim());
        };
        rec.onerror = (e: any) => { if (e.error !== 'no-speech' && e.error !== 'aborted') { failure = MESSAGES[e.error] ?? `Ошибка распознавания: ${e.error}`; active = false; } };
        let ended = false;
        rec.onend = () => {
          if (ended || finished) return;
          ended = true;
          committed += sessionFinal || (interim ? interim + ' ' : '');
          onText(committed.trim(), '');
          quickEnds = Date.now() - started < 700 && !sessionFinal ? quickEnds + 1 : 0;
          if (active && quickEnds < 4) { try { run(); return; } catch { failure = 'Не удалось продолжить запись.'; } }
          active = false;
          finished = true;
          onEnd(failure);
        };
        rec.start();
      };
      try { run(); } catch { active = false; onEnd('Не удалось включить микрофон.'); }
    },
    stop() { active = false; rec?.stop(); },
    abort() { active = false; if (rec) { rec.onend = null; rec.onresult = null; rec.abort(); } },
  };
}

export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

export function speak(text: string, onEnd?: () => void) {
  if (!ttsSupported()) return onEnd?.();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 600));
  u.lang = 'ru-RU';
  const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith('ru'));
  if (voice) u.voice = voice;
  u.onend = () => onEnd?.();
  speechSynthesis.speak(u);
}
export const hush = () => { if (ttsSupported()) speechSynthesis.cancel(); };
