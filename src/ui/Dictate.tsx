import { useEffect, useRef, useState } from 'react';
import { createRecognizer, speechSupported } from '../core/speech';
import { buzz } from './app-state';
import { Icon } from './common';

/** Диктовка в конкретное поле. Отдельно от разговора с помощником: ничего не сохраняет, только добавляет текст. */
export function useDictation(onText: (text: string) => void) {
  const [on, setOn] = useState(false);
  const rec = useRef(createRecognizer());
  const keep = useRef(onText); keep.current = onText;
  useEffect(() => () => rec.current.abort(), []);
  const toggle = () => {
    buzz(30);
    if (on) { rec.current.stop(); return; }
    setOn(true);
    let got = '';
    rec.current.start({ onText: (f) => { got = f; }, onEnd: () => { setOn(false); if (got.trim()) keep.current(got.trim()); } });
  };
  return { on, toggle, supported: speechSupported() };
}

export function DictateButton({ onText, label = 'Диктовать' }: { onText: (t: string) => void; label?: string }) {
  const d = useDictation(onText);
  if (!d.supported) return null;
  return <button type="button" onClick={d.toggle} className={`btn min-h-11 ${d.on ? '!bg-danger text-graphite' : ''}`} aria-label={d.on ? 'Закончить диктовку' : label}><Icon name={d.on ? 'stop' : 'mic'} size={20} />{d.on ? 'Закончить' : label}</button>;
}
