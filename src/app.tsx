import { Topbar } from './components/topbar/topbar';
import { Hero } from './sections/hero';
import { Shelf } from './sections/shelf';
import { Explainer } from './sections/explainer';
import { Roadmap } from './sections/roadmap';
import { Faq } from './sections/faq';
import { Join } from './sections/join';
import { Footer } from './sections/footer';

// Catalogue first, then a short explanation; the engineering detail lives on how.html.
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
        <Explainer />
        <Roadmap />
        <Faq />
        <Join />
      </main>
      <Footer />
    </>
  );
}
