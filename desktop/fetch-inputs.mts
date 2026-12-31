import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkInput, componentSources, inputsFor, type Input } from './inputs.mjs';

// Download the pinned archives for this system into build/ and check each one.
async function download(input: Input) {
  const path = join('build', input.name);
  if (existsSync(path)) return checkInput(input, path);
  const response = await fetch(input.url);
  if (!response.ok) throw new Error(`${response.status} for ${input.url}`);
  const partial = path + '.part';
  writeFileSync(partial, Buffer.from(await response.arrayBuffer()));
  checkInput(input, partial);
  renameSync(partial, path);
  console.log('Downloaded ' + input.name);
}

const { target: _, llama, electron, ...inputs } = inputsFor(process.env.MODELSWARM_TARGET ?? `${process.platform}-${process.arch}`);
const wanted = [...Object.values(inputs), ...componentSources];
// The packager reads and checks an archive that these point to.
if (!process.env.LLAMA_CPP_ARCHIVE) wanted.push(llama);
if (!process.env.ELECTRON_ZIP_DIR) wanted.push(electron);
mkdirSync('build', { recursive: true });
await Promise.all(wanted.map(download));
