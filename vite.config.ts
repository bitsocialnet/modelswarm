import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import vercel from './vercel.json' with { type: 'json' };

const csp = vercel.headers.flatMap((rule) => rule.headers).find((header) => header.key === 'Content-Security-Policy')?.value;
if (!csp) throw new Error('Missing production content security policy');
// The host of a Bitsocial account service (BSIP-26). Off until Forge RPC, the service Bitsocial apps share, is public:
// then the default becomes the host of DEFAULT_ACCOUNT_SERVICE in @bitsocial/account-client. VITE_ACCOUNT_SERVICE names a
// service, such as accounts.example. With "off" the site has no accounts, and the code for them is left out. Test this
// constant directly at each branch: the bundler does not fold it across modules. An offline build has no accounts either.
const namedService = process.env.VITE_ACCOUNT_SERVICE?.trim() || 'off';
const accountService = process.env.VITE_DISCUSSION_OFFLINE === '1' || namedService === 'off' ? '' : namedService;
const localService = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(accountService) ? ` http://${accountService}` : '';
// Readers can choose their own routers, gateway and account service, so the policy allows any HTTPS host. It already
// allows Turnstile, the check some account services ask for.
const accountPolicy = (policy: string) => policy.replace("connect-src 'self'", "connect-src 'self'" + localService);
const sitePolicy = csp.replace("frame-ancestors 'none'; ", '');
const portablePolicy = accountService ? accountPolicy(sitePolicy) : sitePolicy;

const require = createRequire(import.meta.url);

// The commit the footer links to: Vercel's for its builds, the checkout's locally, empty outside Git.
const commitRef = (() => {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
})();

export default defineConfig({
  // Relative asset paths so the static build also works from an IPFS gateway path.
  base: './',
  plugins: [
    react(),
    {
      name: 'portable-csp',
      apply: 'build',
      transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: portablePolicy }, injectTo: 'head-prepend' }],
    },
    // Only Vercel deployments serve this endpoint. Local and IPFS builds omit the script.
    process.env.VERCEL === '1' && {
      name: 'vercel-web-analytics',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'script',
          attrs: { defer: true, src: '/_vercel/insights/script.js' },
          injectTo: 'body',
        },
      ],
    },
  ],
  resolve: {
    // PKC's browser export explicitly imports these Node-compatible browser packages.
    alias: { assert: require.resolve('assert/'), buffer: require.resolve('buffer/'), events: require.resolve('events/') },
  },
  server: {
    port: 5191,
  },
  build: {
    license: { fileName: 'third-party-licenses.md' },
    rolldownOptions: {
      input: {
        catalogue: fileURLToPath(new URL('./catalogue.html', import.meta.url)),
        home: fileURLToPath(new URL('./index.html', import.meta.url)),
        how: fileURLToPath(new URL('./how.html', import.meta.url)),
        model: fileURLToPath(new URL('./model.html', import.meta.url)),
        profile: fileURLToPath(new URL('./profile.html', import.meta.url)),
        release: fileURLToPath(new URL('./release.html', import.meta.url)),
      },
    },
    outDir: 'build',
    emptyOutDir: true,
  },
  define: {
    global: 'globalThis',
    'process.version': JSON.stringify(''),
    __dirname: '""',
    'import.meta.env.VITE_COMMIT_REF': JSON.stringify(commitRef),
    'import.meta.env.VITE_ACCOUNT_SERVICE': JSON.stringify(accountService),
  },
  optimizeDeps: {
    // The dev-only inspectors in src/lib/dev-tools.ts. Discovered late, they were bundled in a second
    // optimizer pass with their own copy of React, which broke Agentation with an invalid hook call (seen in WeTube).
    include: ['react', 'react-dom/client', 'agentation', 'element-source'],
  },
});
