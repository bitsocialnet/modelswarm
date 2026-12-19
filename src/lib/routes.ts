const legacy: Record<string, string> = {
  'catalogue.html': '/models',
  'model.html': '/model',
  'release.html': '/release',
  'how.html': '/how',
  'profile.html': '/profile',
};
export function legacyRoute({ pathname, search, hash }: Pick<URL, 'pathname' | 'search' | 'hash'>) {
  const filename = pathname.split('/').at(-1) ?? '';
  const route = Object.hasOwn(legacy, filename) ? legacy[filename] : undefined;
  if (route) return './index.html#' + route + search + hash;
  if (hash === '#faq') return '#/how#faq';
  // Link formatters may escape the second #. Never decode a literal %23 in search data.
  if (/^#\/(?:release|how|profile|models)?%23[a-z][a-z0-9-]*$/.test(hash)) return hash.replace('%23', '#');
  if (/^#\/model\?[^#]+&(?:hash=[a-f0-9]{40}|file=[a-f0-9]{64})%23(run-reports|discussion-title|source|next|signed)$/.test(hash)) {
    return hash.replace(/%23([^%]+)$/, '#$1');
  }
  return null;
}
