import type { FormEvent } from 'react';
import type { ReleaseDiscussionSnapshot } from '../../data/catalogue';
import styles from './discussion.module.css';

export type DiscussionPhase = 'idle' | 'connecting' | 'loading' | 'identity' | 'posting' | 'reporting';
const shortKey = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`;

type ConnectionProps = {
  allowCustom: boolean;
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
  onDisconnect: () => void;
  onForgetIdentity?: () => Promise<void>;
};

export function DiscussionConnection({
  allowCustom,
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
  onDisconnect,
  onForgetIdentity,
}: ConnectionProps) {
  const busy = phase !== 'idle';
  const selected = snapshots[Number(source)];
  const canUsePeers = Boolean(selected?.publicThread);
  return (
    <details className={styles.connectionSettings}>
      <summary>Discussion settings</summary>
      <form className={styles.connection} onSubmit={(event) => void onConnect(event)} method='post' aria-label='Discussion connection'>
        {snapshots.length ? (
          <div className={styles.field}>
            <label htmlFor='discussion-source'>Community thread</label>
            <select id='discussion-source' name='source' value={source} disabled={busy || connected} onChange={(event) => onSourceChange(event.target.value)}>
              {snapshots.map((snapshot, index) => (
                <option key={`${snapshot.community}:${snapshot.postCid}`} value={index}>
                  {snapshot.preferred
                    ? 'Qwen release thread'
                    : !snapshot.releaseCid
                      ? 'Shared thread for runs'
                      : `${shortKey(snapshot.community)} / ${shortKey(snapshot.postCid)}`}
                </option>
              ))}
              {allowCustom && <option value='custom'>Another community crosspost</option>}
            </select>
          </div>
        ) : null}
        {source === 'custom' ? (
          <>
            <div className={styles.field}>
              <label htmlFor='discussion-community'>Community address (required)</label>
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
              <label htmlFor='discussion-post'>Community crosspost CID (required)</label>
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
        {selected ? (
          <dl className={styles.identifiers}>
            {!allowCustom && selected.releaseCid && (
              <>
                <div>
                  <dt>Release signer</dt>
                  <dd>
                    <code>{selected.publisher}</code>
                  </dd>
                </div>
                <div>
                  <dt>Release CID</dt>
                  <dd>
                    <code>{selected.releaseCid}</code>
                  </dd>
                </div>
              </>
            )}
            <div>
              <dt>Community address</dt>
              <dd>
                <code>{selected.community}</code>
              </dd>
            </div>
            <div>
              <dt>{selected.releaseCid ? 'Community crosspost CID' : 'Community post CID'}</dt>
              <dd>
                <code>{selected.postCid}</code>
              </dd>
            </div>
          </dl>
        ) : (
          <p id='discussion-anchor-help'>Choose a community post that shares this signed release. ModelSwarm checks the connection before showing replies.</p>
        )}
        <div className={styles.field}>
          <label htmlFor='discussion-rpc'>Your node’s WebSocket RPC URL {canUsePeers ? '(optional)' : '(required)'}</label>
          <input
            id='discussion-rpc'
            name='rpc'
            type='url'
            inputMode='url'
            value={endpoint}
            onChange={(event) => onEndpointChange(event.target.value)}
            required={!canUsePeers}
            disabled={busy || connected}
            autoComplete='off'
            autoCapitalize='none'
            spellCheck={false}
            placeholder='wss://your-node.example/…'
            aria-describedby='discussion-rpc-help'
          />
          <p id='discussion-rpc-help'>
            {canUsePeers && 'Public peers can see your IP address. If they’re unreachable, a gateway can load signed replies. '}
            Use a node you trust. Credentials stay in this tab until you disconnect.
          </p>
        </div>
        <div className={styles.actions}>
          {!connected ? (
            <button className='button' type='submit' disabled={busy}>
              {phase === 'connecting' ? 'Connecting…' : 'Connect and read'}
            </button>
          ) : null}
          {connected || busy ? (
            <button className='button' type='button' onClick={onDisconnect}>
              {busy ? 'Cancel and disconnect' : 'Disconnect'}
            </button>
          ) : null}
        </div>
        {onForgetIdentity && (
          <button className='button' type='button' onClick={() => void onForgetIdentity()} disabled={busy}>
            Forget signing key
          </button>
        )}
      </form>
    </details>
  );
}
