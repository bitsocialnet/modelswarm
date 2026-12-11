import type { FormEvent } from 'react';
import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import styles from './discussion.module.css';

export type DiscussionPhase = 'idle' | 'connecting' | 'loading' | 'identity' | 'posting' | 'reporting';
const shortKey = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`;

type ConnectionProps = {
  snapshots: ReleaseDiscussionSnapshot[];
  source: string;
  community: string;
  postCid: string;
  endpoint: string;
  connected: boolean;
  phase: DiscussionPhase;
  onSourceChange: (value: string) => void;
  onCommunityChange: (value: string) => void;
  onPostCidChange: (value: string) => void;
  onEndpointChange: (value: string) => void;
  onConnect: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onDisconnect: () => void;
  onForgetIdentity: () => Promise<void>;
};

export function DiscussionConnection({
  snapshots,
  source,
  community,
  postCid,
  endpoint,
  connected,
  phase,
  onSourceChange,
  onCommunityChange,
  onPostCidChange,
  onEndpointChange,
  onConnect,
  onRefresh,
  onDisconnect,
  onForgetIdentity,
}: ConnectionProps) {
  const busy = phase !== 'idle';
  return (
    <details className={styles.connectionSettings}>
      <summary>{connected ? 'RPC connection · connected' : 'Connect to a hub'}</summary>
      <form className={styles.connection} onSubmit={(event) => void onConnect(event)} method='post' aria-label='Discussion connection'>
        {snapshots.length ? (
          <div className={styles.field}>
            <label htmlFor='discussion-source'>Hub thread</label>
            <select id='discussion-source' name='source' value={source} disabled={busy || connected} onChange={(event) => onSourceChange(event.target.value)}>
              {snapshots.map((snapshot, index) => (
                <option key={`${snapshot.community}:${snapshot.postCid}`} value={index}>
                  {snapshot.preferred ? 'Qwen release thread' : `${shortKey(snapshot.community)} / ${shortKey(snapshot.postCid)}`}
                </option>
              ))}
              <option value='custom'>Another hub crosspost</option>
            </select>
          </div>
        ) : null}
        {source === 'custom' ? (
          <>
            <div className={styles.field}>
              <label htmlFor='discussion-community'>Hub address (required)</label>
              <input
                id='discussion-community'
                name='community'
                value={community}
                onChange={(event) => onCommunityChange(event.target.value)}
                required
                disabled={busy || connected}
                autoComplete='off'
                autoCapitalize='none'
                spellCheck={false}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor='discussion-post'>Hub crosspost CID (required)</label>
              <input
                id='discussion-post'
                name='postCid'
                value={postCid}
                onChange={(event) => onPostCidChange(event.target.value)}
                required
                disabled={busy || connected}
                autoComplete='off'
                autoCapitalize='none'
                spellCheck={false}
                aria-describedby='discussion-anchor-help'
              />
            </div>
          </>
        ) : null}
        <p id='discussion-anchor-help'>The crosspost must point to this publisher’s signed release. The browser checks that association before showing live replies.</p>
        <div className={styles.field}>
          <label htmlFor='discussion-rpc'>Your WebSocket RPC URL (required)</label>
          <input
            id='discussion-rpc'
            name='rpc'
            type='url'
            inputMode='url'
            value={endpoint}
            onChange={(event) => onEndpointChange(event.target.value)}
            required
            disabled={busy || connected}
            autoComplete='off'
            autoCapitalize='none'
            spellCheck={false}
            placeholder='wss://your-node.example/…'
            aria-describedby='discussion-rpc-help'
          />
          <p id='discussion-rpc-help'>
            Use a node you trust. RPC credentials stay in this tab and are cleared on disconnect. They are never added to the page URL or browser storage.
          </p>
        </div>
        <div className={styles.actions}>
          {!connected ? (
            <button className='button' type='submit' disabled={busy}>
              {phase === 'connecting' ? 'Connecting…' : 'Connect and read'}
            </button>
          ) : (
            <button className='button' type='button' onClick={() => void onRefresh()} disabled={busy}>
              {phase === 'loading' ? 'Refreshing…' : 'Refresh replies'}
            </button>
          )}
          {connected || busy ? (
            <button className='button' type='button' onClick={onDisconnect}>
              {busy ? 'Cancel and disconnect' : 'Disconnect'}
            </button>
          ) : null}
        </div>
        <button className='button' type='button' onClick={() => void onForgetIdentity()} disabled={busy}>
          Forget saved local identity
        </button>
      </form>
    </details>
  );
}
