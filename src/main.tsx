import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@fontsource-variable/oxanium/index.css';
import '@fontsource-variable/red-hat-mono/index.css';
import './index.css';
import { App } from './app';
import { legacyRoute } from './lib/routes';

if (import.meta.env.DEV) void import('./lib/dev-tools');

// A saved .html URL still works on any static mirror, including nested IPFS paths.
const redirect = legacyRoute(window.location);
// A fragment-only replacement never reloads this document. Always mount the
// app after rewriting, including on old /#faq links.
if (redirect) window.history.replaceState(window.history.state, '', redirect);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Catalogue filters are controlled by the URL. Deferring updates drops rapid keystrokes. */}
    <HashRouter useTransitions={false}>
      <App />
    </HashRouter>
  </StrictMode>,
);
