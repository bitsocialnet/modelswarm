import { _electron as electron } from 'playwright-core';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { executable, mac, native, windows } from './app.mjs';

const fixture = process.env.QWEN_FILE;
if (!fixture) throw new Error('Set QWEN_FILE to an already downloaded Qwen Q4_K_M GGUF.');
const { weights } = JSON.parse(readFileSync('../src/data/demo-release.json'));
const { entries } = JSON.parse(readFileSync('../src/data/openface.json'));
const smol = entries.find((entry) => entry.name === 'unsloth/SmolLM2-360M-Instruct-GGUF');
const profile = realpathSync.native(mkdtempSync(join(tmpdir(), 'modelswarm-smoke-')));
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
    executablePath: executable,
    args: [`--user-data-dir=${profile}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>'],
    timeout: 20_000,
  });
  assert.equal(await client.evaluate(({ app }) => app.getPath('userData')), profile);
  assert.equal(await client.evaluate(() => process.env.HOME), profile);
  // Exercise the real IPC mapping without opening a file window.
  await client.evaluate(({ shell }) => {
    const record = (path) => {
      globalThis.revealedModel = path;
    };
    shell.showItemInFolder = record;
    if (shell.showItemInFolder !== record) throw new Error('Unable to intercept the file window in the test');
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
  // With live posts off, nothing may connect before a click. discussion.mjs covers live posts.
  await page.evaluate(() => localStorage.setItem('modelswarm.social.v1', JSON.stringify({ live: false })));
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Open-weight models, and the people running them' }).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#/');
  assert.deepEqual(await client.evaluate(() => [...globalThis.remoteOrigins]), []);
  const local = page.getByRole('region', { name: 'On this computer' });
  await local.getByRole('link', { name: new RegExp(weights.path) }).waitFor();
  if (process.env.SMOLLM_FILE) await local.getByText(smol.files[0].path).waitFor();
  await page.screenshot({ path: 'build/home-smoke.png' });
  await page.getByRole('button', { name: 'Detect my hardware' }).click();
  const capacity = page.getByRole('spinbutton', { name: 'Total GiB' });
  await page.waitForFunction(() => Number(document.querySelector('main input[type=number]')?.value) > 0);
  assert.equal(await page.evaluate(() => location.hash), '#/runs?view=fit');
  const detected = Number(await capacity.inputValue());
  assert.ok(detected > 0);
  await page.locator('main tbody tr').first().waitFor();
  await page.getByRole('banner').getByRole('link', { name: 'ModelSwarm home' }).click();
  await page.getByRole('link', { name: 'Find models for this computer' }).waitFor();
  await page.getByRole('link', { name: 'Run Qwen' }).first().waitFor();
  await local.getByRole('link', { name: new RegExp(weights.path) }).click();
  await page.locator('#run-reports').waitFor();
  await page.waitForFunction(() => Number(document.querySelector('#setup input[type=number]')?.value) > 0);
  assert.equal(Number(await capacity.inputValue()), detected);
  const kind = await page.getByRole('combobox', { name: 'Memory', exact: true }).inputValue();
  assert.ok(mac ? kind === 'unified' : ['gpu', 'cpu'].includes(kind), kind);
  await page.getByRole('button', { name: 'Run on this computer' }).click();
  const answer = await page.getByRole('link', { name: 'Review run report before sharing' }).locator('..').innerText();
  // This small model answers wrongly on some processors. Then the app has to say so, and the report too.
  const [said, outcome] = answer.split(/Answer (contains|is missing) the expected text “Jupiter”/);
  const right = /Jupiter/i.test(said);
  if (mac) assert.ok(right, answer);
  assert.equal(outcome, right ? 'contains' : 'is missing', answer);
  assert.match(answer, /tokens\/s/);
  if (!windows) assert.match(answer, /GiB peak memory/);
  assert.equal(await page.getByRole('checkbox', { name: /Seed Qwen/ }).isChecked(), false);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  await page.getByRole('button', { name: 'Show in folder' }).click();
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
  assert.equal(report.report.profile.workload, 'planet-v1');
  assert.equal(report.report.profile.sample_match, right);
  assert.ok(report.report.profile.prompt_tokens > 0);
  assert.equal(report.report.profile.temperature, 0);
  assert.ok(!JSON.stringify(report).includes('Jupiter'));
  assert.equal(await page.locator('#run-report-hardware').inputValue(), report.report.hardware);
  assert.equal(await page.locator('#run-report-runtime').inputValue(), report.report.runtime);
  assert.equal(await page.locator('#run-report-verdict').inputValue(), 'works');
  assert.equal(await page.evaluate(() => location.hash), '#/release#run-reports');
  await page.locator('#desktop-prompt').fill('This is a different question.');
  assert.equal(await page.getByRole('link', { name: 'Review run report before sharing' }).count(), 0);
  // Browse a different model while the first worker finishes. Only an
  // explicit return may display the old answer alongside another prompt.
  await page.locator('#desktop-prompt').fill('Which is the largest planet?');
  await page.getByRole('button', { name: 'Run on this computer' }).click();
  await page.evaluate((row) => {
    location.hash = '#/model?m=' + encodeURIComponent(row.name) + '&hash=' + row.infohash;
  }, smol);
  const viewResult = page.getByRole('link', { name: 'View result' });
  await viewResult.waitFor();
  await page.locator('#desktop-prompt:enabled').waitFor();
  assert.equal(await page.getByRole('link', { name: /^Review run report/ }).count(), 0);
  assert.ok(!(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage, history.state, location.href]).includes('Which is the largest planet?'))));
  await viewResult.click();
  await page.getByText('Last run · Custom prompt').waitFor();
  assert.match(await page.locator('#last-run').innerText(), right ? /Jupiter/i : /planet/i);
  await page.getByRole('link', { name: 'Review run report before sharing' }).waitFor();
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  assert.equal(await viewResult.count(), 0);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Run on this computer' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Review run report before sharing' }).count(), 0);
  await page.locator('#setup').getByRole('combobox', { name: 'Context limit' }).selectOption('512');
  await page.getByLabel('Test prompt', { exact: true }).selectOption('inventory-v1');
  await page.getByRole('button', { name: 'Run on this computer' }).click();
  await page.getByText(/The prompt is too long/).waitFor();
  await page.getByRole('link', { name: 'Review run report before sharing' }).click();
  assert.equal(await page.locator('#run-report-verdict').inputValue(), 'context-limit');
  assert.equal(await page.locator('#run-report-context').inputValue(), '512');
  assert.equal(await page.locator('#run-report-generation-speed').inputValue(), '');
  await page.getByRole('button', { name: 'Save on this device' }).click();
  await page
    .getByRole('cell', { name: /Prompt too long/ })
    .first()
    .waitFor();
  await page.getByRole('link', { name: 'Compare saved runs' }).click();
  const mine = page.getByRole('table', { name: 'Your run reports' });
  await mine.getByText('Prompt too long', { exact: true }).waitFor();
  assert.equal(await mine.locator('tbody tr').count(), 1);
  await mine.getByRole('link', { name: /^Use settings/ }).click();
  await page.locator('#setup').getByRole('combobox', { name: 'Context limit' }).waitFor();
  assert.equal(await page.locator('#setup').getByRole('combobox', { name: 'Context limit' }).inputValue(), '512');
  assert.equal(await page.getByLabel('Test prompt', { exact: true }).inputValue(), 'inventory-v1');
  console.log('Reopened the saved context failure with the exact settings and no invented speed.');
  const open = async (entry) =>
    page.evaluate((row) => {
      location.hash = '#/model?m=' + encodeURIComponent(row.name) + '&hash=' + row.infohash;
    }, entry);
  const multiple = entries.find((entry) => entry.files.length > 1 && entry.name !== smol.name);
  await open(multiple);
  const dropdown = page.getByRole('combobox', { name: /Choose a file/ });
  await dropdown.selectOption({ index: 1 });
  await page.getByText(multiple.files[1].path, { exact: true }).first().waitFor();
  await page.getByRole('button', { name: /^Download & run · [0-9]/ }).waitFor();
  assert.equal(await page.locator('#desktop-prompt').count(), 1);
  await open(smol);
  if (process.env.SMOLLM_FILE) {
    await page.locator('#desktop-prompt').fill('What is the capital of France? Give the city only.');
    // Older speed-only observations have no replayable settings.
    const sampleFilter = page.getByRole('combobox', { name: 'Test prompt filter' });
    await sampleFilter.selectOption('planet-v1');
    const firstDetails = page.getByRole('button', { name: /^Show details for/ }).first();
    await firstDetails.click();
    const preset = page.getByRole('link', { name: 'Use these settings' }).first();
    await preset.waitFor();
    // Capture the actual generating state even on a Mac that answers before Playwright polls.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('#desktop-prompt:disabled')) return;
        window.fileLocked =
          document.querySelector('#weight')?.disabled &&
          !document.querySelector('nav[aria-label="Filter run reports by quantization"] a') &&
          !document.querySelector('#run-reports a[href$="#setup"]');
        observer.disconnect();
      });
      observer.observe(document.getElementById('main'), { attributes: true, attributeFilter: ['disabled'], childList: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Run on this computer' }).click();
    await page.getByText('Paris', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.fileLocked), true);
    await preset.waitFor();
    await sampleFilter.selectOption('');
    assert.ok(await dropdown.isEnabled());
    assert.equal(await dropdown.inputValue(), smol.files[0].path);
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
    assert.equal(saved.schema, 'modelswarm.run-report.v1');
    assert.equal(saved.profile.workload, undefined);
    assert.equal(saved.profile.sample_match, undefined);
    assert.ok(saved.profile.generation_steps > 0);
    assert.doesNotMatch(JSON.stringify(saved), /Paris|capital of France/);
    console.log('Ran SmolLM2 and saved a private measurement for that file.');
  } else {
    await page.getByRole('button', { name: /Download & run · 270.6 MB/ }).waitFor();
  }
  await page.screenshot({ path: 'build/curated-smoke.png' });
  await page.setViewportSize({ width: 375, height: 810 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.evaluate(() => {
    location.hash = '#/models';
  });
  const panel = page.getByRole('region', { name: 'Share models you already have' });
  if (mac) {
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
    const sources = JSON.parse(readFileSync(join(native, 'swarm-sources.json')));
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
    // Repeat a cold open using only a model that belongs to a separate runtime.
    renameSync(join(profile, 'offline-fixture'), blobs);
    if (process.env.RELEASE_BUNDLE) {
      await page.evaluate(() => {
        location.hash = '#/hub';
      });
      await page.getByLabel('Open signed release').setInputFiles(resolve(process.env.RELEASE_BUNDLE));
      await page.getByText(/Signature and manifest match/).waitFor();
      await page.getByRole('link', { name: weights.path, exact: true }).click();
      await page.locator('#run-reports').waitFor();
    } else {
      await page.evaluate(() => {
        location.hash = '#/release';
      });
    }
    const reuse = page.getByRole('checkbox', { name: /Check local ModelSwarm/ });
    await reuse.waitFor();
    assert.equal(await reuse.isChecked(), false);
    await reuse.check();
    const optIn = page.getByRole('checkbox', { name: /Use BitTorrent/ });
    if (await optIn.count()) assert.equal(await optIn.isChecked(), false);
    await page.getByRole('button', { name: /^Download & run/ }).click();
    if (process.env.RELEASE_BUNDLE) {
      await page.getByRole('banner').getByRole('link', { name: 'ModelSwarm home' }).click();
      await page.getByRole('link', { name: 'View result' }).click();
      await page.getByText(/Signed by the publisher/).waitFor();
    }
    await page.getByText(/Ollama cache · File verified/).waitFor();
    await page.getByText(/Answer contains the expected text/).waitFor();
    const original = statSync(join(blobs, 'sha256-' + weights.sha256));
    const reused = statSync(join(payload, weights.path));
    assert.equal(reused.size, original.size);
    assert.notEqual(reused.ino, original.ino);
    assert.equal(reused.nlink, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (process.env.RELEASE_BUNDLE) {
      await page.getByRole('link', { name: 'Review run report', exact: true }).click();
      await page.locator('#run-report-hardware').waitFor();
      assert.match(await page.evaluate(() => location.hash), /[?&]release=Qm/);
      assert.equal(await page.locator('#run-report-verdict').inputValue(), 'works');
      console.log('Verified a signed publisher release, reused the cache and reviewed the report offline.');
    }
    console.log('Reused a verified private file from a separate Ollama cache.');
  } else {
    // Sharing another app's files needs copy-on-write clones, so far only on a Mac.
    await page.getByRole('heading', { name: 'Models', exact: true }).first().waitFor();
    assert.equal(await panel.count(), 0);
  }
  await page.evaluate(() => {
    location.hash = '#/release';
  });
  await page.getByRole('button', { name: 'Run on this computer' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const verified = page.getByText(/^✓ [0-9,.]+ [KMGT]?B verified$/);
  await verified.waitFor();
  const duplicate = join(profile, 'duplicate');
  linkSync(join(payload, weights.path), duplicate);
  await page.getByRole('button', { name: 'Run on this computer' }).click();
  await page.getByRole('button', { name: 'Check again' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Show in folder' }).count(), 0);
  assert.equal(await verified.count(), 0);
  rmSync(duplicate);
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('button', { name: 'Show in folder' }).waitFor();
  assert.deepEqual(await client.evaluate(() => [...globalThis.remoteOrigins]), []);
  assert.deepEqual(errors, []);
  console.log('Passed report handoff, file choice, narrow layout, CSP and offline renderer checks.');
  // Quit during an answer. Windows gives the worker no chance to delete the prompt itself.
  const prompt = join(profile, 'models', 'prompt');
  assert.equal(existsSync(prompt), false);
  await page.locator('#desktop-prompt').fill('Count from 1 to 500.');
  await page.getByRole('button', { name: 'Run on this computer' }).click();
  for (const deadline = Date.now() + 15_000; !existsSync(prompt); await new Promise((done) => setTimeout(done, 5)))
    assert.ok(Date.now() < deadline, 'the run did not start');
  await client.close();
  client = undefined;
  assert.equal(existsSync(prompt), false);
  console.log('Quit during an answer and left no prompt behind.');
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
