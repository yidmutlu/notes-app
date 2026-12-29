import * as db from './db.js';
import { toast } from './ui.js';
import { startLibrary, refresh } from './library.js';
import { initEditor, openDoc } from './editor.js';

addEventListener('unhandledrejection', e => {
  if (e.reason?.name === 'RenderingCancelledException') return;
  console.error(e.reason);
  toast(e.reason?.name === 'QuotaExceededError' ? 'Storage is full. Your last change was not saved.' : 'Something went wrong: ' + (e.reason?.message || e.reason));
});
// Keep Safari from zooming or selecting the interface.
for (const t of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(t, e => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea')) e.preventDefault(); });

const pane = new URLSearchParams(location.search).get('pane'); // this copy of the app is the right half of a split screen
initEditor({ onExit: refresh, pane });
if (pane) { document.body.classList.add('pane'); document.getElementById('library').hidden = true; await openDoc(pane); } else await startLibrary();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Offline copy not available:', e.message));
