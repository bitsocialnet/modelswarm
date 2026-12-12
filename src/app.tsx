import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import { Topbar } from './components/topbar/topbar';
import { Hero } from './sections/hero';
import { Shelf } from './sections/shelf';
import { Footer } from './sections/footer';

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
        <Shelf />
      </main>
      <Footer />
    </>
  );
}

const titles: Record<string, string> = {
  '/': 'Open-weight AI models, peer to peer',
  '/models': 'Models',
  '/how': 'How it works',
  '/release': 'Qwen2.5-0.5B-Instruct',
  '/profile': 'ModelSwarm demo publisher',
};

function PagePosition() {
  const { pathname, hash, search } = useLocation();
  const model = pathname === '/model' ? search : '';
  useEffect(() => {
    if (pathname !== '/model') document.title = (titles[pathname] ?? 'Page unavailable') + ' · ModelSwarm';
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (hash && !target) {
      // Sections in the discussion arrive with a separate, locally bundled snapshot.
      const observer = new MutationObserver(() => {
        const section = document.getElementById(hash.slice(1));
        if (!section) return;
        observer.disconnect();
        section.tabIndex = -1;
        section.focus({ preventScroll: true });
        section.scrollIntoView({ behavior: 'instant' });
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const timeout = setTimeout(() => observer.disconnect(), 5000);
      return () => {
        observer.disconnect();
        clearTimeout(timeout);
      };
    }
    const focus = target ?? document.getElementById('main');
    if (!focus) return;
    if (focus.tabIndex < 0) focus.tabIndex = -1;
    focus.focus({ preventScroll: true });
    if (target) target.scrollIntoView({ behavior: 'instant' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname, hash, model]);
  return null;
}

export function App() {
  return (
    <Suspense
      fallback={
        <p role='status' className='wrap'>
          Opening ModelSwarm…
        </p>
      }
    >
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
  );
}
