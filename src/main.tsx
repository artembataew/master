import { createRoot } from 'react-dom/client';
import { isNative } from './core/native';
import { AppProvider } from './ui/app-state';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<AppProvider><App /></AppProvider>);

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !isNative()) navigator.serviceWorker.register('./sw.js').catch(() => {});
