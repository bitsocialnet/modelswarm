import { Topbar } from './components/topbar/topbar';
import { Hero } from './sections/hero';
import { Shelf } from './sections/shelf';
import { Authors } from './sections/authors';
import { Explainer } from './sections/explainer';
import { Faq } from './sections/faq';
import { Footer } from './sections/footer';

// Catalogue first, then the pitch to model authors and a short explanation; the engineering detail and the roadmap live on how.html.
export function App() {
  return (
    <>
      <a className='skip' href='#main'>
        Skip to content
      </a>
      <Topbar search={false} />
      <main id='main'>
        <Hero />
        <Shelf />
        <Authors />
        <Explainer />
        <Faq />
      </main>
      <Footer />
    </>
  );
}
