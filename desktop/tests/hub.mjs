// Default: public 105 MB Hub file. --loopback: packaged extra variant with a missing origin.
import { execFileSync } from 'node:child_process';
// The second launch uses the same temporary profile with renderer requests blocked.
import { _electron as electron } from 'playwright-core';
import { createHash } from 'node:crypto';
import { createReadStream, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { executable, mac, native, python } from './app.mjs';

const loopback = process.argv[2] === '--loopback';
assert.ok(process.argv.length === 2 || (loopback && process.argv.length === 4), 'Use --loopback <path to SmolLM2 Q5_K_M>');
const profile = realpathSync.native(mkdtempSync(join(tmpdir(), 'modelswarm-public-hub-')));
const repo = loopback ? 'unsloth/SmolLM2-360M-Instruct-GGUF' : 'bartowski/SmolLM2-135M-Instruct-GGUF';
const revision = loopback ? '391ed11137586e383b1be0fab9acf01d282c2e11' : '09816acd5d99df7be770d85ea30822623dab342c';
const file = loopback ? 'SmolLM2-360M-Instruct-Q5_K_M.gguf' : 'SmolLM2-135M-Instruct-Q4_K_M.gguf';
const sha256 = loopback ? '0d3040f47b83cd279fc653877059829cbd6e17f972f82a03f686f7d5f3834440' : '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d';
const listing = 'https://huggingface.co/api/models/' + repo + '/revision/' + revision + '?blobs=true';
const target = join(profile, 'models', sha256, 'payload', 'weights.gguf');

const bytes = loopback ? 289944160 : 105454432;

function recover() {
  const log = execFileSync(python, ['-IBS', 'tests/hub_loopback.py', native, profile, resolve(process.argv[3])], {
    env: { ...process.env, HOME: profile },
    input: JSON.stringify({ target: { repo, revision, path: file, bytes }, sha256 }),
    encoding: 'utf8',
    timeout: 90_000,
  });
  const events = log
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.ok(events.some((row) => row.event === 'source' && row.source.includes('BitTorrent only')));
  assert.equal(events.at(-1).event, 'result');
  assert.equal(events.at(-1).metrics.profile.sample_match, true);
  console.log('Recovered', bytes, 'bytes via loopback without the origin.', events.at(-1).answer);
  return events.find((row) => row.event === 'identity').root;
}

async function exercise(cold) {
  const client = await electron.launch({
    env: { ...process.env, HOME: profile },
    executablePath: executable,
    args: [
      `--user-data-dir=${profile}`,
      ...(cold && !loopback ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>']),
    ],
    timeout: 20_000,
  });
  try {
    assert.equal(await client.evaluate(({ app }) => app.getPath('userData')), profile);
    await client.evaluate(
      ({ session }, allowed) => {
        globalThis.remote = [];
        session.defaultSession.webRequest.onBeforeRequest((request, done) => {
          const url = new URL(request.url);
          const external = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol);
          if (external) globalThis.remote.push(request.url === allowed ? 'listing' : url.origin);
          done({ cancel: external && request.url !== allowed });
        });
      },
      cold && !loopback ? listing : '',
    );
    const page = await client.firstWindow({ timeout: 15_000 });
    page.setDefaultTimeout(25_000);
    // A small screen gives a narrower window, where the search box is only on the Models page.
    await page.setViewportSize({ width: 1190, height: 800 });
    const requests = () => client.evaluate(() => globalThis.remote);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && m.text().includes('Content Security Policy')) errors.push(m.text().slice(0, 150));
    });
    // Live posts contact Bitsocial routers from every page. Turn them off to see what a file asks for by itself.
    await page.evaluate(() => localStorage.setItem('modelswarm.social.v1', JSON.stringify({ live: false })));
    await client.evaluate(() => {
      globalThis.remote = [];
    });
    await page.reload({ waitUntil: 'networkidle' });
    if (cold) {
      const input = page.getByRole('searchbox', { name: 'Search models' });
      await input.fill('https://huggingface.co/' + repo + '/resolve/' + revision + '/' + file);
      await input.press('Enter');
      if (loopback) {
        const consent = page.getByRole('checkbox', { name: /Use BitTorrent alongside HTTPS/ });
        await consent.waitFor();
        assert.equal(await consent.isChecked(), false);
        assert.equal(await page.locator('#weight').inputValue(), file);
        await consent.check();
        await page.locator('#weight').selectOption({ index: 0 });
        await consent.waitFor();
        assert.equal(await consent.isChecked(), false);
        assert.deepEqual(await requests(), []);
        assert.deepEqual(errors, []);
        return;
      }
      // Searching for an address asks for its listing and nothing else.
      await page.getByRole('button', { name: 'Save file link for offline use' }).click();
      await page.getByRole('button', { name: 'Remove saved link' }).waitFor();
      assert.deepEqual(await requests(), ['listing']);
      // Only the Mac app can reuse another app's files.
      const reuse = page.getByRole('checkbox', { name: /Check local ModelSwarm/ });
      if (mac) assert.equal(await reuse.isChecked(), false);
      else assert.equal(await reuse.count(), 0);
      console.log('Confirmed one listing request for', file);
    } else {
      const library = page.getByRole('region', { name: 'On this computer' });
      await library.getByText(file, { exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Load files from Hugging Face' }).count(), 0);
      assert.ok(page.url().includes(sha256));
    }
    await page.locator('#setup').getByText(file, { exact: true }).first().waitFor();
    const start = Date.now();
    await page.getByRole('button', { name: cold ? /^Download & run/ : 'Run on this computer' }).click();
    const review = page.getByRole('link', { name: 'Review run report', exact: true });
    await review.or(page.locator('#setup [role=alert]')).first().waitFor({ timeout: 180_000 });
    if (!(await review.isVisible())) throw new Error(await page.locator('#setup [role=alert]').first().innerText());
    const elapsed = Date.now() - start;
    await page.evaluate(() =>
      window.addEventListener(
        'modelswarm:review-report',
        (e) => {
          window.measured = e.detail;
        },
        { once: true },
      ),
    );
    await review.click();
    const { file: reported, report } = await page.evaluate(() => window.measured);
    assert.equal(reported.sha256, sha256);
    assert.equal(reported.path, file);
    assert.match(reported.pieces_root, /^[a-f0-9]{64}$/);
    assert.equal(report.verdict, 'works');
    assert.equal(report.profile.workload, 'planet-v1');
    assert.ok(report.generation_tokens_per_second > 0);
    await page.locator('#run-report-hardware').waitFor();
    assert.deepEqual(await requests(), cold ? ['listing'] : []);
    assert.deepEqual(errors, []);
    console.log(cold ? 'First run' : 'After restart', {
      elapsedMs: elapsed,
      speed: report.generation_tokens_per_second,
      matched: report.profile.sample_match,
      root: reported.pieces_root,
    });
    return reported.pieces_root;
  } finally {
    await client.close();
  }
}

try {
  const first = await exercise(true);
  const root = loopback ? recover() : first;
  assert.equal(statSync(target).size, bytes);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  assert.equal(hash.digest('hex'), sha256);
  const original = statSync(target);
  assert.equal(await exercise(false), root);
  assert.equal(statSync(target).ino, original.ino);
  assert.equal(statSync(target).mtimeMs, original.mtimeMs);
} finally {
  rmSync(profile, { recursive: true, force: true });
}
