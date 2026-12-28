import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatCount } from '../../data/catalogue';
import { hubPage, searchHub, type HubMatch } from '../../lib/hub';
import { SectionLink } from '../section-head/section-head';
import styles from './hub-search.module.css';

// The bundled catalogue is small and dated. This looks up anything else on
// Hugging Face, after a click, and opens it in the same file and run view.
export function HubSearch({ query }: { query: string }) {
  const [found, setFound] = useState<{ query: string; matches: HubMatch[] }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function search() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    setError('');
    try {
      setFound({ query, matches: await searchHub(query, controller.signal) });
    } catch (e) {
      if (pending.current === controller)
        setError(e instanceof Error && e.name === 'Error' ? e.message : 'Couldn’t reach Hugging Face. Check your connection, then try again.');
    } finally {
      window.clearTimeout(timer);
      if (pending.current === controller) setLoading(false);
    }
  }

  const current = found?.query === query ? found.matches : undefined;
  return (
    <section className={styles.search} aria-labelledby='hub-search'>
      <h2 id='hub-search'>
        <SectionLink target='hub-search'>More on Hugging Face</SectionLink>
      </h2>
      {!current && (
        <>
          <button type='button' className='button' disabled={loading} onClick={() => void search()}>
            {loading ? 'Searching…' : `Search Hugging Face for “${query}”`}
          </button>
          <p>Sends these words to huggingface.co. Any public GGUF opens here with sizes, checksums and a run command.</p>
        </>
      )}
      <p role='status'>{error || (current && !current.length ? 'Hugging Face lists no public GGUF for this search.' : '')}</p>
      {current && current.length > 0 && (
        <ul aria-label='Hugging Face results'>
          {current.map(({ repo, downloads, likes }) => (
            <li key={repo}>
              <Link to={hubPage({ repo, revision: 'main' }).slice(1)} state={{ check: true }}>
                {repo}
              </Link>
              <span>
                {formatCount(downloads)} downloads in 30 days · {formatCount(likes)} likes
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
