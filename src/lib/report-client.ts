export function pageKind(): string {
  const page = location.hash.slice(1).split(/[?#]/, 1)[0];
  if (!page || page === '/') return 'Home';
  const pages = ['runs', 'hub', 'hubs', 'models', 'model', 'release', 'profile', 'you', 'share', 'how'];
  return pages.find((name) => page === '/' + name) ?? 'Other';
}

export async function connectReporter(signal: AbortSignal) {
  const { bitsocialRouters } = await import('./social-state');
  const { checkSigningOrigin, closing, peerNetwork, startPkc } = await import('./discussion-client');
  checkSigningOrigin();
  // The reader added the reports hub for this send only. Never change their followed hubs.
  const pkc = await startPkc(peerNetwork(bitsocialRouters), signal);
  return { pkc, release: () => closing(pkc.destroy(), 3000) };
}
