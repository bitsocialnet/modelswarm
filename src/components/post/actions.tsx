import { useState } from 'react';
import type { FeedItem } from '../../lib/hub-feed';
import { refreshAddress } from '../../lib/hub-reader';
import { UpvoteIcon } from '../icons/icons';

// Upvotes order nothing: run reports stay fastest first. A hub that does not take votes gets no button.
export function Upvote({ item, open }: { item: Pick<FeedItem, 'id' | 'hub' | 'upvotes'>; open: boolean }) {
  const [voted, setVoted] = useState(false);
  const [status, setStatus] = useState('');
  const total = item.upvotes + (voted ? 1 : 0);
  if (!open)
    return total > 0 ? (
      <span>
        {total} {total === 1 ? 'upvote' : 'upvotes'}
      </span>
    ) : null;
  async function vote() {
    const next = !voted;
    setStatus('Sending…');
    try {
      const { sendVote } = await import('../../lib/hub-client');
      await sendVote(item.hub, item.id, next ? 1 : 0, new AbortController().signal);
      setVoted(next);
      setStatus('');
      void refreshAddress();
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'The vote was not sent.');
    }
  }
  return (
    <>
      <button type='button' aria-pressed={voted} disabled={status === 'Sending…'} onClick={() => void vote()}>
        <UpvoteIcon size={14} />
        {total > 0 ? total : 'Upvote'}
        {total > 0 && <span className='visually-hidden'> {total === 1 ? 'upvote' : 'upvotes'}</span>}
      </button>
      <span role='status'>{status}</span>
    </>
  );
}
