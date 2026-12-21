import { _electron as electron } from 'playwright-core';
import { cpSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const fixture = process.env.QWEN_FILE;
if (!fixture) throw new Error('Set QWEN_FILE to an already downloaded Qwen Q4_K_M GGUF.');
const { weights } = JSON.parse(readFileSync('../src/data/demo-release.json'));
const { entries } = JSON.parse(readFileSync('../src/data/openface.json'));
const smol = entries.find((entry) => entry.name === 'unsloth/SmolLM2-360M-Instruct-GGUF');
const app = resolve(process.env.MODELSWARM_APP ?? 'build/ModelSwarm-darwin-arm64/ModelSwarm.app');
const profile = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-smoke-')));
const payload = join(profile, 'models', weights.sha256, 'payload');
let client;

try {
  mkdirSync(payload, { recursive: true, mode: 0o700 });
  cpSync(fixture, join(payload, weights.path));
  if (process.env.SMOLLM_FILE) {
    const [first] = smol.files;
    const folder = join(profile, 'models', first.sha256, 'payload');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    cpSync(process.env.SMOLLM_FILE, join(folder, first.path));
  }
  const blobs = join(profile, '.ollama', 'models', 'blobs');
  mkdirSync(blobs, { recursive: true });
  cpSync(fixture, join(blobs, 'sha256-' + weights.sha256));
  client = await electron.launch({
    env: { ...process.env, HOME: profile },
    executablePath: join(app, 'Contents/MacOS/ModelSwarm'),
    args: [`--user-data-dir=${profile}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>'],
    timeout: 20_000,
  });
  assert.equal(await client.evaluate(({ app }) => app.getPath('userData')), profile);
  assert.equal(await client.evaluate(() => process.env.HOME), profile);
  // Exercise the real IPC mapping without actually launching Finder.
  await client.evaluate(({ shell }) => {
    const record = (path) => {
      globalThis.revealedModel = path;
    };
    shell.showItemInFolder = record;
    if (shell.showItemInFolder !== record) throw new Error('Unable to intercept Finder in the test');
  });
  const page = await client.firstWindow({ timeout: 15_000 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) errors.push(message.text().slice(0, 180));
  });
  page.setDefaultTimeout(15_000);
  // Load again after installing the observer so even early startup traffic is captured.
  await client.evaluate(({ session }) => {
    globalThis.remoteOrigins = new Set();
    session.defaultSession.webRequest.onBeforeRequest((request, done) => {
      const url = new URL(request.url);
      const remote = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol);
      if (remote) globalThis.remoteOrigins.add(url.origin);
      done({ cancel: remote });
    });
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('#run-reports').waitFor();
  assert.deepEqual(await client.evaluate(() => [...globalThis.remoteOrigins]), []);
  await page.getByRole('button', { name: 'Run on this Mac' }).click();
  const answer = await page.getByRole('link', { name: 'Review run report before sharing' }).locator('..').innerText();
  assert.match(answer, /Jupiter/i);
  assert.match(answer, /tokens\/s/);
  assert.match(answer, /GiB peak memory/);
  assert.equal(await page.getByRole('checkbox', { name: /Seed Qwen/ }).isChecked(), false);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  await page.getByRole('button', { name: 'Show in Finder' }).click();
  assert.equal(await client.evaluate(() => globalThis.revealedModel), join(payload, weights.path));
  await page.screenshot({ path: 'build/desktop-smoke.png' });
  console.log(answer);
  await page.evaluate(() =>
    window.addEventListener(
      'modelswarm:review-report',
      (event) => {
        window.testResult = event.detail;
      },
      { once: true },
    ),
  );
  await page.getByRole('link', { name: 'Review run report before sharing' }).click();
  const report = await page.evaluate(() => window.testResult);
  assert.equal(report.file.sha256, weights.sha256);
  assert.ok(report.report.generation_tokens_per_second > 0);
  assert.equal(report.report.verdict, 'works');
  assert.ok(!JSON.stringify(report).includes('Jupiter'));
  assert.equal(await page.locator('#run-report-hardware').inputValue(), report.report.hardware);
  assert.equal(await page.locator('#run-report-runtime').inputValue(), report.report.runtime);
  assert.equal(await page.locator('#run-report-verdict').inputValue(), 'works');
  assert.equal(await page.evaluate(() => location.hash), '#/release#run-reports');
  await page.locator('#desktop-prompt').fill('This is a different question.');
  assert.equal(await page.getByRole('link', { name: 'Review run report before sharing' }).count(), 0);
  // Save an answer in the native process and verify it is not attached to a new prompt after navigation.
  await page.locator('#desktop-prompt').fill('Which is the largest planet?');
  await page.getByRole('button', { name: 'Run on this Mac' }).click();
  await page.getByRole('link', { name: 'Review run report before sharing' }).waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Run on this Mac' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Review run report before sharing' }).count(), 0);
  const open = async (entry) =>
    page.evaluate((row) => {
      location.hash = '#/model?m=' + encodeURIComponent(row.name) + '&hash=' + row.infohash;
    }, entry);
  const multiple = entries.find((entry) => entry.files.length > 1 && entry.name !== smol.name);
  await open(multiple);
  const dropdown = page.getByRole('combobox', { name: /Choose a file/ });
  await dropdown.selectOption({ index: 1 });
  await page.getByText(multiple.files[1].path, { exact: true }).first().waitFor();
  await page.getByRole('button', { name: /^Download [0-9]/ }).waitFor();
  assert.equal(await page.locator('#desktop-prompt').count(), 0);
  await open(smol);
  if (process.env.SMOLLM_FILE) {
    await page.locator('#desktop-prompt').fill('What is the capital of France? Give the city only.');
    // Capture the actual generating state even on a Mac that answers before Playwright polls.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('#desktop-prompt:disabled')) return;
        window.fileLocked = document.querySelector('#weight')?.disabled && !document.querySelector('nav[aria-label="Filter run reports by quantization"] a');
        observer.disconnect();
      });
      observer.observe(document.getElementById('main'), { attributes: true, attributeFilter: ['disabled'], childList: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Run on this Mac' }).click();
    await page.getByText('Paris', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.fileLocked), true);
    assert.ok(await dropdown.isEnabled());
    assert.equal(await dropdown.inputValue(), smol.files[0].sha256);
    await page.getByRole('navigation', { name: 'Filter run reports by quantization' }).waitFor();
    await page.getByRole('link', { name: 'Review run report', exact: true }).click();
    await page.locator('#run-report-hardware').waitFor();
    assert.match(await page.locator('#run-report-runtime').inputValue(), /llama.cpp/);
    assert.equal(await page.locator('#run-report-verdict').inputValue(), 'works');
    assert.ok((await page.evaluate(() => location.hash)).endsWith('&file=' + smol.files[0].sha256 + '#run-reports'));
    await page.getByRole('button', { name: 'Save on this device' }).click();
    const saved = await page.evaluate((digest) => JSON.parse(localStorage.getItem('modelswarm.run.v0.' + digest)), smol.files[0].sha256);
    assert.equal(saved.files[0].sha256, smol.files[0].sha256);
    assert.equal(saved.files[0].pieces_root, smol.files[0].piecesRoot);
    assert.ok(saved.generation_tokens_per_second > 0);
    assert.doesNotMatch(JSON.stringify(saved), /Paris|capital of France/);
    console.log('Ran SmolLM2 and saved a private measurement for that file.');
  } else {
    await page.getByRole('button', { name: /Download 270.6 MB/ }).waitFor();
  }
  await page.screenshot({ path: 'build/curated-smoke.png' });
  await page.setViewportSize({ width: 375, height: 810 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.evaluate(() => {
    location.hash = '#/models';
  });
  const panel = page.getByRole('region', { name: 'Share models you already have' });
  await panel.getByRole('button', { name: 'Scan caches' }).click();
  const cached = panel.getByRole('checkbox', { name: /Ollama/ });
  await cached.waitFor();
  assert.equal(await cached.isChecked(), false);
  assert.equal(await panel.getByRole('checkbox').count(), process.env.SMOLLM_FILE ? 2 : 1);
  if (process.env.SMOLLM_FILE) assert.equal(await panel.getByRole('checkbox', { name: /ModelSwarm/ }).isChecked(), false);
  const start = panel.getByRole('button', { name: 'Start sharing' });
  assert.equal(await start.isEnabled(), false);
  await cached.check();
  assert.equal(await start.isEnabled(), true);
  assert.match(await panel.innerText(), /IP address/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await panel.screenshot({ path: 'build/sharing-smoke.png' });
  await cached.uncheck();
  const automatic = panel.getByRole('radio', { name: 'Share matching files automatically' });
  await automatic.check();
  const preserve = panel.getByRole('checkbox', { name: 'Preserve endangered models' });
  assert.equal(await preserve.isChecked(), false);
  await panel.getByLabel('Shared file limit').selectOption('1');
  await preserve.check();
  await panel.getByText(/Download up to 1 GiB/).waitFor();
  await panel.getByRole('button', { name: 'Start sharing and downloading' }).waitFor();
  await panel.getByText(/eligible models/).click();
  const sources = JSON.parse(readFileSync(join(app, 'Contents/Resources/native/swarm-sources.json')));
  assert.deepEqual(
    await panel.locator('ol li > span:first-child').allTextContents(),
    sources.scarce.map((id) => entries.find(({ files }) => files[0].sha256 === id).files[0].path),
  );
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await panel.getByText(/eligible models/).click();
  await page.setViewportSize({ width: 1260, height: 960 });
  await panel.evaluate((element) => element.scrollIntoView({ behavior: 'instant', block: 'center' }));
  await panel.screenshot({ path: 'build/preservation-smoke.png' });
  await page.setViewportSize({ width: 375, height: 810 });
  // Exercise the real automatic worker with no data and no downloads. Only
  // verified matches can start a peer session, so this stays entirely offline.
  await preserve.uncheck();
  renameSync(blobs, join(profile, 'offline-fixture'));
  renameSync(join(profile, 'models'), join(profile, 'offline-downloads'));
  await panel.getByRole('button', { name: 'Scan again' }).click();
  await panel.getByText(/No matching files found/).waitFor();
  await automatic.check();
  assert.equal(await preserve.isChecked(), false);
  await panel.getByRole('button', { name: 'Start automatic sharing' }).click();
  await panel.getByText(/Waiting for matching files/).waitFor();
  await panel.getByRole('button', { name: 'Stop sharing' }).click();
  await panel.getByText(/Sharing stopped/).waitFor();
  assert.ok(await panel.getByRole('radio', { name: 'Choose files' }).isChecked());
  console.log('Passed preservation preview, separate opt-in, automatic worker start and stop.');
  renameSync(join(profile, 'offline-downloads', weights.sha256), join(profile, 'models', weights.sha256));
  await page.evaluate(() => {
    location.hash = '#/release';
  });
  await page.getByRole('button', { name: 'Run on this Mac' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const verified = page.getByText(/^✓ [0-9,.]+ [KMGT]?B verified$/);
  await verified.waitFor();
  const duplicate = join(profile, 'duplicate');
  linkSync(join(payload, weights.path), duplicate);
  await page.getByRole('button', { name: 'Run on this Mac' }).click();
  await page.getByRole('button', { name: 'Check again' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Show in Finder' }).count(), 0);
  assert.equal(await verified.count(), 0);
  rmSync(duplicate);
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('button', { name: 'Show in Finder' }).waitFor();
  assert.deepEqual(await client.evaluate(() => [...globalThis.remoteOrigins]), []);
  assert.deepEqual(errors, []);
  console.log('Passed report handoff, file choice, narrow layout, CSP and offline renderer checks.');
} catch (error) {
  if (client) {
    const page = client.windows()[0];
    if (page) console.error(page.url(), (await page.locator('body').innerText()).slice(0, 1000));
  }
  throw error;
} finally {
  await client?.close();
  rmSync(profile, { recursive: true, force: true });
}
