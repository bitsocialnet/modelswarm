// A path gateway serves unrelated sites on the same origin. Their scripts can read
// that origin's storage. A subdomain gateway gives each CID or name a separate origin.
export function isSharedGatewayPath(pathname: string): boolean {
  try {
    return /(?:^|\/)ip(?:fs|ns)\//i.test(decodeURIComponent(pathname));
  } catch {
    // A malformed encoded path cannot safely be classified as an isolated site.
    return true;
  }
}
