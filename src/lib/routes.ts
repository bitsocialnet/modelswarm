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
  return null;
}
