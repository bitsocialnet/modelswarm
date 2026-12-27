import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProfilePost } from '../../src/lib/discussion-client-protocol.ts';
import { feedItems, type HubSnapshot } from '../../src/lib/hub-feed.ts';
import { ownPosts, withProfile } from '../../src/lib/profile-feed.ts';

const me = '12D3KooWKeyOfThePersonWhoPosts';
const other = '12D3KooWKeyOfSomebodyElse';
const release = { cid: 'release', publisher: me, name: 'me/model', version: 'v1', timestamp: 100 };
const hub: HubSnapshot = {
  address: 'hub',
  rules: [],
  votes: true,
  posts: true,
  complete: true,
  skipped: [],
  threads: [
    {
      cid: 'listing',
      hub: 'hub',
      author: me,
      timestamp: 110,
      upvotes: 1,
      release,
      replies: [
        { cid: 'mine', author: me, text: 'Works here', timestamp: 120, upvotes: 2 },
        { cid: 'theirs', author: other, text: 'Not here', timestamp: 130, upvotes: 0 },
      ],
    },
    { cid: 'question', hub: 'hub', author: me, timestamp: 140, title: 'Which file?', upvotes: 0, replies: [] },
  ],
};

test('only plain posts by this key are copied, never a listed release or somebody else’s post', () => {
  assert.deepEqual(ownPosts([hub], me), [
    { cid: 'mine', hub: 'hub' },
    { cid: 'question', hub: 'hub' },
  ]);
  assert.deepEqual(ownPosts([hub], '12D3KooWNobody'), []);
});

test('a profile adds what the hubs do not show, once and by date', () => {
  const shown = feedItems([hub]).filter(({ author }) => author === me);
  const posts: ProfilePost[] = [
    { cid: 'mine', hub: 'hub', author: me, timestamp: 120, text: 'Works here', thread: 'listing' },
    { cid: 'release', hub: me, author: me, timestamp: 100, release },
    { cid: 'older', hub: 'hub', author: me, timestamp: 90, text: 'An older reply', thread: 'listing' },
    { cid: 'elsewhere', hub: 'far', author: me, timestamp: 125, text: 'A reply in another hub', thread: 'root' },
    { cid: 'note', hub: me, author: me, timestamp: 150, title: 'Posted on my profile' },
  ];
  const items = withProfile(shown, posts, [hub]);
  assert.deepEqual(
    items.map(({ id, unconfirmed }) => [id, unconfirmed ?? false]),
    [
      ['note', false],
      ['question', false],
      ['elsewhere', true],
      ['mine', false],
      ['listing', false],
      ['older', true],
    ],
  );
  const [, , elsewhere, , , older] = items;
  assert.equal(older.thread, hub.threads[0], 'A thread that is on the page is linked, with its title and replies');
  assert.deepEqual([elsewhere.thread.cid, elsewhere.thread.title], ['root', undefined]);
});
