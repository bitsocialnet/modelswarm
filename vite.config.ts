import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import vercel from './vercel.json' with { type: 'json' };

const csp = vercel.headers.flatMap((rule) => rule.headers).find((header) => header.key === 'Content-Security-Policy')?.value;
if (!csp) throw new Error('Missing production content security policy');
const portablePolicy = csp.replace("frame-ancestors 'none'; ", '');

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
  },
  optimizeDeps: {
    // The dev-only inspectors in src/lib/dev-tools.ts. Discovered late, they were bundled in a second
    // optimizer pass with their own copy of React, which broke Agentation with an invalid hook call (seen in WeTube).
    include: ['react', 'react-dom/client', 'agentation', 'element-source'],
  },
});
