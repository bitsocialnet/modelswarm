export function pageKind(): string {
  const page = location.hash.slice(1).split(/[?#]/, 1)[0];
  if (!page || page === '/') return 'Home';
  const pages = ['runs', 'hub', 'hubs', 'models', 'model', 'release', 'profile', 'you', 'share', 'how'];
  return pages.find((name) => page === '/' + name) ?? 'Other';
}

export async function connectReporter(signal: AbortSignal) {
  const { bitsocialRouters, checkSigningOrigin, closing, peerNetwork, startPkc } = await import('./discussion-client');
  checkSigningOrigin();
  // Reuse public hub discovery, without reading or saving a discussion identity.
  const pkc = await startPkc(peerNetwork(bitsocialRouters), signal);
  return { pkc, release: () => closing(pkc.destroy(), 3000) };
}
