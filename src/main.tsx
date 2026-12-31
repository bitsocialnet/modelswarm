import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/oxanium/index.css';
import '@fontsource-variable/red-hat-mono/index.css';
import './index.css';
import { App } from './app';
import { MemoryProvider } from './components/run-setup/memory-controls';
import { legacyRoute } from './lib/routes';
import { takeRunLink } from './lib/run-link';

if (import.meta.env.DEV) void import('./lib/dev-tools');

function normalizeRoute() {
  takeRunLink(window);
  const redirect = legacyRoute(window.location);
  if (redirect) window.history.replaceState(window.history.state, '', redirect);
}

// Normalize before HashRouter reads both initial and same-document navigations.
normalizeRoute();
window.addEventListener('popstate', normalizeRoute);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Catalogue filters are controlled by the URL. Deferring updates drops rapid keystrokes. */}
    <HashRouter useTransitions={false}>
      <MemoryProvider>
        <App />
      </MemoryProvider>
    </HashRouter>
  </StrictMode>,
);
