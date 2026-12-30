// Public, read-only check. A fresh profile has no account or keys. Live posts start off here, so the test can
// tell the bundled copy from the network.
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const app = resolve(process.env.MODELSWARM_APP ?? 'build/ModelSwarm-darwin-arm64/ModelSwarm.app');
const profile = realpathSync(mkdtempSync(join(tmpdir(), 'modelswarm-discussion-')));
let client;
try {
  client = await electron.launch({
    executablePath: join(app, 'Contents/MacOS/ModelSwarm'),
    args: [`--user-data-dir=${profile}`],
    timeout: 20_000,
  });
  assert.equal(await client.evaluate(({ app }) => app.getPath('userData')), profile);
  const page = await client.firstWindow({ timeout: 15_000 });
  const blocked = new Set();
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) {
      const host = message.text().match(/(?:https|wss):\/\/[^\s/"']+/)?.[0];
      blocked.add(host ?? 'non-network resource');
    }
  });
  await page.evaluate(() => {
    localStorage.setItem('modelswarm.social.v1', JSON.stringify({ live: false }));
    location.hash = '#/release';
    location.reload();
  });
  const area = page.getByRole('region', { name: 'Conversation' });
  const check = area.getByRole('button', { name: 'Check live replies', exact: true });
  await check.waitFor();
  assert.ok(await area.getByRole('button', { name: 'Share your run', exact: true }).isVisible());
  assert.deepEqual(
    await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((entry) => /^(https?|wss?):/.test(entry.name))
        .map((entry) => new URL(entry.name).origin),
    ),
    [],
  );
  await check.click();
  await area
    .getByText(/Each reply is signed by its author|Live replies are unavailable/)
    .first()
    .waitFor({ timeout: 45_000 });
  const status = (await area.innerText()).split('\n').filter((text) => text.startsWith('Each reply is signed by its author') || text.includes('Live replies are unavailable'));
  console.log({ status, blocked: [...blocked] });
  assert.ok(
    status.some((text) => text.startsWith('Each reply is signed by its author')),
    'Only the snapshot was available',
  );
  if (status.some((text) => text.startsWith('Each reply is signed by its author. Hardware'))) {
    assert.ok(await area.getByRole('button', { name: 'Refresh' }).isVisible());
    assert.ok(await area.getByRole('button', { name: 'Write a reply', exact: true }).isVisible());
  }
} finally {
  await client?.close();
  rmSync(profile, { recursive: true, force: true });
}
