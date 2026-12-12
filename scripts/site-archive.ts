import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';

const archive = 'modelswarm.zip';

export function packageSite(root: string) {
  const files: Record<string, Uint8Array> = Object.create(null);
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
  for (const path of paths) {
    if (path === archive || path === archive + '.sha256' || path.split('/').some((name) => name.startsWith('.'))) continue;
    const bytes = readFileSync(join(root, path));
    if (path.endsWith('.html')) {
      const html = bytes.toString().replace(/<script\b[^>]*src="\/_vercel\/insights\/script\.js"[^>]*><\/script>/gu, '');
      if (html.includes('/_vercel/')) throw new Error('Unexpected host dependency in ' + path);
      files[path] = Buffer.from(html);
    } else files[path] = bytes;
  }
  if (!files['index.html']) throw new Error('Missing index.html in ' + root);
  // ZIP timestamps use local time. Set the same local date on every host.
  const bytes = zipSync(files, { mtime: new Date(2000, 0, 1), level: 6 });
  const digest = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(root, archive), bytes);
  writeFileSync(join(root, archive + '.sha256'), digest + '  ' + archive + '\n');
  return digest;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  writeFileSync('build/LICENSE.txt', readFileSync('LICENSE'));
  writeFileSync('build/wllama-license.txt', readFileSync('node_modules/@wllama/wllama/LICENCE'));
  console.log('Built portable build/' + archive + ' with SHA-256 ' + packageSite('build'));
}
