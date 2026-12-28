import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { hubQuery } from '../../lib/hub';
import { catalogueSearch } from '../../data/catalogue';
import { SearchIcon } from '../icons/icons';
import styles from './model-search.module.css';

// Searching opens the catalogue with the query. The site's CSP forbids form submission, so navigation happens in script.
// Render one per page: each instance claims the "/" shortcut.
export function ModelSearch({ id }: { id: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  // "/" focuses the search from anywhere except another text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <search className={styles.search}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const query = inputRef.current?.value.trim() ?? '';
          const hub = hubQuery(query);
          // Pasting an address and pressing Enter asks for its file list.
          if (hub) void navigate(hub.slice(1), { state: { check: true } });
          else window.location.assign(/^https?:\/\//i.test(query) ? '#/hub' : query ? catalogueSearch(query) : '#/models');
        }}
      >
        <label htmlFor={id} className='visually-hidden'>
          Search models or paste a Hugging Face URL
        </label>
        <SearchIcon size={14} className={styles.icon} />
        <input ref={inputRef} id={id} type='search' placeholder='Search models' autoComplete='off' autoCapitalize='none' spellCheck={false} enterKeyHint='search' />
        <kbd className={styles.kbd} aria-hidden='true'>
          /
        </kbd>
      </form>
    </search>
  );
}
