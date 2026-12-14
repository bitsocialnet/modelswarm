// Exercise the compiled upstream CLI engine. No relay, HTTP fallback, tracker or DHT.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';

const [dist, mode, dir, torrentPath, target, ...selected] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(join(dist, file)).href);
if (mode === 'pack') {
  const { matchTorrent } = await load('seed.js');
  const { infoHashesOf } = await load('engine/torrent-file.js');
  const event = JSON.parse(await readFile(target, 'utf8'));
  const { match, tried } = await matchTorrent(dir, event);
  assert.equal(match?.matchedBy, 'rebuild', JSON.stringify(tried));
  assert.deepEqual(infoHashesOf(match.torrent), { v1: event.infoHashHex, v2: event.infoHashV2 });
  await writeFile(torrentPath, match.torrent, { flag: 'wx' });
} else {
  const { createWebTorrentEngine } = await load('engine/webtorrent.js');
  const torrent = await readFile(torrentPath);
  // WebTorrent passes torrentPort to net.Server.listen. Bind only the local TCP socket.
  const engine = createWebTorrentEngine({
    dht: false, lsd: false, trackers: false, utp: false, nat: false, webSeeds: false,
    torrentPort: { host: '127.0.0.1', port: 0 },
  });
  try {
    const client = engine.client;
    if (!client.listening) await once(client, 'listening');
    assert.equal(client.address().address, '127.0.0.1');
    assert.deepEqual(engine.transports, ['tcp']);
    if (mode === 'pull') {
      assert.match(target, /^127\.0\.0\.1:\d+$/);
      client.once('torrent', (handle) => handle.addPeer(target));
      const result = await engine.fetch({ torrent, dir, selectFiles: selected.length ? selected : undefined, stallTimeoutMs: 20000 });
      assert.ok(result.complete && result.stats.downloaded > 0, JSON.stringify([result.stats, result.error, result.reason]));
      console.log(JSON.stringify(result.stats));
    } else {
      assert.equal(mode, 'seed');
      const session = await engine.seed({ torrent, dir });
      assert.ok(session.complete);
      console.log(JSON.stringify({ event: 'seeding', peer: '127.0.0.1:' + client.address().port }));
      process.stdin.resume();
      await once(process.stdin, 'end');
      assert.ok(session.stats().uploaded > 0);
      await session.stop();
    }
  } finally {
    await engine.destroy();
  }
}
