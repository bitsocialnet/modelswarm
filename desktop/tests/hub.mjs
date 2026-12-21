// Explicit public download test for a pinned 105 MB file outside the catalogue.
// The second launch uses the same temporary profile with renderer requests blocked.
import { _electron as electron } from 'playwright-core';
import { createHash } from 'node:crypto';
import { createReadStream, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const app = resolve(process.env.MODELSWARM_APP ?? 'build/ModelSwarm-darwin-arm64/ModelSwarm.app');
const profile = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-public-hub-')));
const repo = 'bartowski/SmolLM2-135M-Instruct-GGUF';
const revision = '09816acd5d99df7be770d85ea30822623dab342c';
const file = 'SmolLM2-135M-Instruct-Q4_K_M.gguf';
const sha256 = '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d';
const listing = 'https://huggingface.co/api/models/' + repo + '/revision/' + revision + '?blobs=true';
const target = join(profile, 'models', sha256, 'payload', 'weights.gguf');

async function exercise(cold) {
  const client = await electron.launch({
    env: { ...process.env, HOME: profile },
    executablePath: join(app, 'Contents/MacOS/ModelSwarm'),
    args: [
      `--user-data-dir=${profile}`,
      ...(cold ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>']),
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
      cold ? listing : '',
    );
    const page = await client.firstWindow({ timeout: 15_000 });
    page.setDefaultTimeout(25_000);
    const requests = () => client.evaluate(() => globalThis.remote);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && m.text().includes('Content Security Policy')) errors.push(m.text().slice(0, 150));
    });
    await page.reload({ waitUntil: 'networkidle' });
    if (cold) {
      const input = page.getByRole('searchbox', { name: 'Search models' });
      await input.fill('https://huggingface.co/' + repo + '/resolve/' + revision + '/' + file);
      await input.press('Enter');
      const check = page.getByRole('button', { name: 'Check Hugging Face' });
      await check.waitFor();
      assert.deepEqual(await requests(), []);
      await check.click();
      await page.getByRole('button', { name: 'Save file link for offline use' }).click();
      await page.getByRole('button', { name: 'Remove saved link' }).waitFor();
      assert.deepEqual(await requests(), ['listing']);
      assert.equal(await page.getByRole('checkbox', { name: /Check local ModelSwarm/ }).isChecked(), false);
      console.log('Confirmed one explicit listing request for', file);
    } else {
      const library = page.getByRole('region', { name: 'On this Mac' });
      await library.getByText(file, { exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Check Hugging Face' }).count(), 0);
      assert.ok(page.url().includes(sha256));
    }
    await page.locator('#setup').getByText(file, { exact: true }).first().waitFor();
    const start = Date.now();
    await page.getByRole('button', { name: cold ? /^Download & run/ : 'Run on this Mac' }).click();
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
  const root = await exercise(true);
  assert.equal(statSync(target).size, 105454432);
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
