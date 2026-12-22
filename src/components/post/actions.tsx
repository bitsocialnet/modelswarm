import { useState } from 'react';
import { requireAccount } from '../../lib/accounts';
import { upvotesAfter, type FeedItem } from '../../lib/hub-feed';
import { addVote, useVote } from '../../lib/hub-reader';
import { UpvoteIcon } from '../icons/icons';

// Upvotes order nothing: run reports stay fastest first. A hub that does not take votes gets no button.
export function Upvote({ item, open }: { item: Pick<FeedItem, 'id' | 'hub' | 'upvotes'>; open: boolean }) {
  const { on: voted, vote } = useVote(item.id);
  const [status, setStatus] = useState('');
  const total = upvotesAfter(item.upvotes, vote);
  if (!open)
    return total > 0 ? (
      <span>
        {total} {total === 1 ? 'upvote' : 'upvotes'}
      </span>
    ) : null;
  async function send() {
    const on = !voted;
    try {
      if (!(await requireAccount('vote'))) return;
      setStatus('Sending…');
      const { sendVote } = await import('../../lib/hub-client');
      const address = await sendVote(item.hub, item.id, on ? 1 : 0, new AbortController().signal);
      addVote(item.id, { on, before: item.upvotes, after: Math.max(0, total + (on ? 1 : -1)) }, address);
      setStatus('');
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'The vote was not sent.');
    }
  }
  return (
    <>
      <button type='button' aria-pressed={voted} disabled={status === 'Sending…'} onClick={() => void send()}>
        <UpvoteIcon size={14} />
        {total > 0 ? total : 'Upvote'}
        {total > 0 && <span className='visually-hidden'> {total === 1 ? 'upvote' : 'upvotes'}</span>}
      </button>
      <span role='status'>{status}</span>
    </>
  );
}
