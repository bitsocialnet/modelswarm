import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import { Topbar } from './components/topbar/topbar';
import { Hero } from './sections/hero';
import { Shelf } from './sections/shelf';
import { Footer } from './sections/footer';
import { RouteBones } from './components/bones/route-bones';
import { isDesktop } from './lib/desktop';

const LocalModels = lazy(() => import('./sections/local-models'));
const Runs = lazy(() => import('./runs'));
const Hub = lazy(() => import('./hub'));
const Catalogue = lazy(() => import('./catalogue'));
const ModelPage = lazy(() => import('./model'));
const Release = lazy(() => import('./release'));
const Profile = lazy(() => import('./profile'));
const How = lazy(() => import('./how'));

function Home() {
  return (
    <>
      <Topbar search={false} />
      <main id='main'>
        <Hero />
        {isDesktop() && window.modelSwarmDesktop?.available && (
          <Suspense fallback={null}>
            <LocalModels />
          </Suspense>
        )}
        <Shelf />
      </main>
      <Footer />
    </>
  );
}

const titles: Record<string, string> = {
  '/': 'Open-weight AI models, peer to peer',
  '/models': 'Models',
  '/runs': 'Run reports',
  '/hub': 'Open a model',
  '/how': 'How it works',
  '/release': 'Qwen2.5-0.5B-Instruct',
  '/profile': 'ModelSwarm demo publisher',
};

function moveToPage(hash: string) {
  const section = hash ? document.getElementById(hash.slice(1)) : document.getElementById('main');
  if (!section) return false;
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
  if (hash) section.scrollIntoView({ behavior: 'instant' });
  else window.scrollTo({ top: 0, behavior: 'instant' });
  return true;
}

function PagePosition() {
  const { pathname, hash: fragment, search, state } = useLocation();
  // A modal has its own URL, but opening it must leave the page and its focus target in place.
  const hash = pathname === '/how' && fragment.endsWith('-comparison') ? (state?.comparisonOrigin ?? '#compare') : fragment;
  const model = pathname === '/model' || pathname === '/hub' || pathname === '/release' ? search : '';
  useEffect(() => {
    if (pathname !== '/model') document.title = (titles[pathname] ?? 'Page unavailable') + ' · ModelSwarm';
    if (moveToPage(hash) || !hash) return;
    // The discussion heading arrives after its bundled snapshot.
    const observer = new MutationObserver(() => {
      if (moveToPage(hash)) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    // A publisher badge can require an explicit file selection before the section exists.
    const awaitsHub = pathname === '/hub' && ['#setup', '#run-reports', '#discussion-title', '#publish'].includes(hash);
    const timeout = awaitsHub ? undefined : setTimeout(() => observer.disconnect(), 5000);
    return () => {
      observer.disconnect();
      clearTimeout(timeout);
    };
  }, [pathname, hash, model]);

  useEffect(() => {
    // Clicking a second time won't trigger a hashchange. The browser doesn't
    // know that the part after the second # names a section on this page.
    function revisit(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href^="#/"]') : null;
      if (!link || link.getAttribute('href') !== window.location.hash || link.hasAttribute('target')) return;
      if (moveToPage(hash)) event.preventDefault();
    }
    document.addEventListener('click', revisit);
    return () => document.removeEventListener('click', revisit);
  }, [hash]);
  return null;
}

// A tab kept open through a deployment may still refer to a removed chunk.
// A fresh document fetches the current route code and retries the same URL.
class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <>
        <Topbar search={false} />
        <main id='main' className='wrap route-error' role='alert'>
          <h1>This page couldn't open</h1>
          <p>Check your connection or reload to get the latest copy.</p>
          <button type='button' className='button button-primary' onClick={() => window.location.reload()}>
            Reload page
          </button>
          <a href='#/'>Back to search</a>
        </main>
      </>
    );
  }
}

export function App() {
  const { pathname } = useLocation();
  return (
    <RouteBoundary key={pathname}>
      <Suspense fallback={<RouteBones />}>
        <a
          className='skip'
          href='#main'
          onClick={(event) => {
            event.preventDefault();
            const main = document.getElementById('main');
            if (main) {
              main.tabIndex = -1;
              main.focus();
            }
          }}
        >
          Skip to content
        </a>
        <Routes>
          <Route path='/' element={<Home />} />
          <Route path='/runs' element={<Runs />} />
          <Route path='/hub' element={<Hub />} />
          <Route path='/models' element={<Catalogue />} />
          <Route path='/model' element={<ModelPage />} />
          <Route path='/release' element={<Release />} />
          <Route path='/profile' element={<Profile />} />
          <Route path='/how' element={<How />} />
          <Route
            path='*'
            element={
              <>
                <Topbar />
                <main className='wrap' id='main'>
                  <h1>Page unavailable</h1>
                  <a href='#/models'>Browse models</a>
                </main>
              </>
            }
          />
        </Routes>
        <PagePosition />
      </Suspense>
    </RouteBoundary>
  );
}
