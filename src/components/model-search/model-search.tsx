import { useEffect, useRef } from 'react';
import { hubQuery } from '../../lib/hub';
import { catalogueSearch } from '../../data/catalogue';
import { SearchIcon } from '../icons/icons';
import styles from './model-search.module.css';

type ModelSearchProps = {
  id: string;
  size?: 'small' | 'large';
  placeholder?: string;
  className?: string;
};

// Searching opens the catalogue with the query. The site's CSP forbids form submission, so navigation happens in script.
// Render one per page: each instance claims the "/" shortcut.
export function ModelSearch({ id, size = 'small', placeholder = 'Model or Hugging Face URL', className }: ModelSearchProps) {
  const inputRef = useRef<HTMLInputElement>(null);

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
    <search className={`${styles.search} ${className ?? ''}`} data-size={size}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const query = inputRef.current?.value.trim() ?? '';
          const hub = hubQuery(query);
          window.location.assign(hub ?? (/^https?:\/\//i.test(query) ? '#/hub' : query ? catalogueSearch(query) : '#/models'));
        }}
      >
        <label htmlFor={id} className='visually-hidden'>
          Search models
        </label>
        <SearchIcon size={size === 'large' ? 18 : 14} className={styles.icon} />
        <input ref={inputRef} id={id} type='search' placeholder={placeholder} autoComplete='off' autoCapitalize='none' spellCheck={false} enterKeyHint='search' />
        <kbd className={styles.kbd} aria-hidden='true'>
          /
        </kbd>
        {size === 'large' && (
          <button type='submit' className={`button button-primary ${styles.submit}`} aria-label='Search'>
            <span>Search</span>
            <SearchIcon size={18} />
          </button>
        )}
      </form>
    </search>
  );
}
