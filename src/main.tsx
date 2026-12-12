import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { startWorkingSessionBeforeMount } from './state/workingSession';
import { installExternalLinkHandler } from './desktop/external';
import { registerServiceWorker } from './pwa';
// Fonts ship with the app (no Google Fonts request), so the desktop build
// renders the same offline. Each weight file covers every subset through
// unicode-range; the webview only loads the ranges a page uses.
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import './index.css';

installExternalLinkHandler();
registerServiceWorker();

// Never let a stalled IndexedDB open keep the app from rendering: after 3 s the
// UI mounts anyway. A recovery read that completes later is never applied over
// work the user has started; it is kept as a separate recoverable copy that
// the recovery note offers to restore, download or discard.
const RECOVERY_RENDER_TIMEOUT_MS = 3000;
void startWorkingSessionBeforeMount(() => {
  ReactDOM.createRoot(document.getElementById('root')!, {
    // React otherwise logs caught errors and component stacks verbatim.
    onCaughtError: import.meta.env.DEV ? undefined : () => console.error('Astraea caught a UI error.'),
  }).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}, RECOVERY_RENDER_TIMEOUT_MS);

// Scripted smoke mode: only when the desktop shell was launched for it (it
// injects the flag before this script runs); otherwise nothing loads.
if ('__ASTRAEA_SMOKE__' in window) void import('./desktop/smoke').then((smoke) => smoke.runSmoke());
