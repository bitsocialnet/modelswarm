import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { DesktopRun } from './components/desktop/desktop-run';
import { FileCheck } from './components/run-setup/file-check';
import { Copy, RunSetup } from './components/run-setup/run-setup';
import { ReleaseDiscussion } from './components/discussion/discussion';
import { ArrowLeftIcon } from './components/icons/icons';
import { SignedPosts } from './components/feed/feed';
import { LiveNotice, LiveStatus } from './components/feed/live-status';
import { SectionLink } from './components/section-head/section-head';
import { Signer } from './components/person/person';
import { personFor } from './lib/people';
import { Footer } from './sections/footer';
import { bundledModels, bundledSnapshot } from './lib/bundled-hub';
import { formatBytes, openThread } from './data/catalogue';
import { formatDay } from './lib/day';
import { doc } from './data/content';
import { isDesktop, useDesktopSnapshot, useDesktopActivity } from './lib/desktop';
import { isSharedGatewayPath } from './lib/discussion-origin';
import { reportBadge, threadLink } from './lib/discussion-links';
import { runsOf } from './lib/hub-feed';
import { canReadHubs, useHubs } from './lib/hub-reader';
import { useOpenThread } from './lib/open-thread-reader';
import { hubFile, hubPage, hubQuery, inspectHub, readHubSelection, signCommand, publisherKey, type HubFile, type HubSelection, type HubSnapshot } from './lib/hub';
import { readPins, pinKey, pinPage, type ModelPin } from './lib/saved-models';
import { useSocialState } from './lib/social-store';
import type { VerifiedBundle } from './lib/verify-bundle';
import { sampleFromLink, settingsFromLink, settingsPage } from './lib/model-fit';
import modelPage from './model-page.module.css';
import styles from './hub.module.css';

function Browse({ pins, publish }: { pins: ModelPin[]; publish: boolean }) {
  const [error, setError] = useState('');
  const navigate = useNavigate();
  return (
    <>
      {publish && (
        <p>
          Open a public Hugging Face GGUF, choose the exact file and create a signing command. The CLI signs locally with your private key. No account or server required.
        </p>
      )}
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          const url = hubQuery(String(new FormData(event.currentTarget).get('model')).trim());
          if (url) void navigate(url.slice(1) + (publish ? '#publish' : ''), { state: { check: true } });
          else setError('Paste a public Hugging Face model URL or owner/model without credentials. For a subfolder, use an exact file URL.');
        }}
      >
        <label htmlFor='model-reference'>Public model URL or repository</label>
        <div>
          <input type='text' id='model-reference' name='model' placeholder='owner/model' required autoComplete='off' spellCheck={false} autoCapitalize='none' />
          <button type='submit' className='button button-primary'>
            Open
          </button>
        </div>
      </form>
      {error && <p role='alert'>{error}</p>}
      {pins.length > 0 && (
        <>
          <h2>Saved files</h2>
          <p>These links and file details are stored on this device. Weights are downloaded separately.</p>
          {pins.map((pin) => (
            <a key={pinPage(pin)} href={pinPage(pin) + (publish ? '#publish' : '')}>
              {pin.repo} · {pin.file.path}
            </a>
          ))}
        </>
      )}
    </>
  );
}

function Bundle({ selection, onOpen }: { selection: HubSelection | null; onOpen: (b?: VerifiedBundle) => void }) {
  const [status, setStatus] = useState('');
  const current = useRef<File | undefined>(undefined);
  async function open(file: File | undefined) {
    current.current = file;
    onOpen(undefined);
    setStatus('');
    if (!file) return;
    setStatus('Checking the signature and manifest on this device…');
    try {
      const { verifyBundle, MAX_BUNDLE_BYTES } = await import('./lib/verify-bundle');
      if (file.size > MAX_BUNDLE_BYTES) throw new Error('File too large');
      const signed = await verifyBundle(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
      if (current.current !== file) return;
      if (
        selection?.release &&
        (selection.release !== signed.cid ||
          signed.name !== selection.repo ||
          !signed.files.some((f) => f.revision === selection.revision && f.sha256 === selection.file && f.path === selection.path))
      ) {
        setStatus('The signature is valid, but this release does not match the link. Open the matching file or start again.');
        return;
      }
      setStatus('');
      onOpen(signed);
    } catch {
      if (current.current === file) setStatus('This release could not be verified. Check the file with the publisher.');
    }
  }
  return (
    <section className={styles.signed} aria-labelledby='bundle'>
      <h2 id='bundle'>Check a signed release</h2>
      <p>Open {selection?.release ? 'the matching' : 'a publisher’s'} .modelswarm file. The signature check runs locally.</p>
      {selection?.release && <code>Release · {selection.release}</code>}
      <input type='file' aria-label='Open signed release' accept='.modelswarm,.json' onChange={(e) => void open(e.target.files?.[0])} />
      <p role='status'>{status}</p>
      <p>
        <a href='#/hub#publish'>Sign your own release</a> or <a href={doc('cli/RELEASES.md')}>read the CLI guide</a>.
      </p>
    </section>
  );
}

function Signature({ bundle }: { bundle: VerifiedBundle }) {
  return (
    <div className={styles.details}>
      <Signer {...personFor(bundle.publisher)}>
        <span className='meta-verified'>✓ Signed this copy</span>
      </Signer>
      <h2>
        {bundle.name} · {bundle.version}
      </h2>
      <p>
        The signature and manifest match. Compare this key with the publisher’s own website, because anyone can sign a copy. Check the license and verify the weights
        separately.
      </p>
      <code>{bundle.publisher}</code>
      <p>License · {bundle.license}</p>
      {bundle.files.slice(0, 100).map((f) => {
        const page = f.revision && hubPage({ repo: bundle.name, revision: f.revision, file: f.sha256, path: f.path, release: bundle.cid });
        return (
          <div key={f.path}>
            {page ? <a href={page}>{f.path}</a> : f.path} · {formatBytes(f.bytes)}
            <code>SHA-256 · {f.sha256}</code>
          </div>
        );
      })}
      {bundle.files.length > 100 && <p>Showing 100 of {bundle.files.length} files. Use the CLI to inspect the full manifest.</p>}
    </div>
  );
}

function SignRelease({ repo, revision, file, expanded }: { repo: string; revision: string; file: HubFile; expanded: boolean }) {
  const [license, setLicense] = useState('');
  const [local, setLocal] = useState(false);
  const command = signCommand(repo, revision, file, license.trim(), local);
  const keygen = 'modelswarm keygen -o ' + publisherKey;
  return (
    <details id='publish' className={styles.publish} open={expanded}>
      <summary>Sign this release locally</summary>
      <div className={styles.details}>
        <p>
          Sign{' '}
          <strong>
            {repo}/{file.path}
          </strong>{' '}
          at revision {revision.slice(0, 10)}. Anyone with your .modelswarm file can check the signature and compare runs. Your key stays on your computer.
        </p>
        <details>
          <summary>First time signing?</summary>
          <p>
            Install the <a href={doc('cli/README.md#install-locally')}>CLI</a> and <a href={doc('cli/RELEASES.md#install-the-optional-bridge')}>signing bridge</a>. Create
            a key once. Keep it private and back it up.
          </p>
          <code>{keygen}</code>
          <Copy text={keygen}>Copy key command</Copy>
        </details>
        <label className={styles.license}>
          License for this release
          <input value={license} autoComplete='off' autoCapitalize='none' spellCheck={false} placeholder='e.g. apache-2.0' onChange={(e) => setLicense(e.target.value)} />
        </label>
        <p>
          Check the <a href={'https://huggingface.co/' + repo + '/tree/' + revision}>original terms</a> and your right to share this file.
        </p>
        <label>
          <input type='checkbox' checked={local} onChange={(e) => setLocal(e.target.checked)} /> I have {file.path} in my current folder
        </label>
        <p>
          {local
            ? 'The CLI checks the local file against Hugging Face metadata.'
            : 'The CLI checks Hugging Face and downloads ' + formatBytes(file.bytes) + ' if the file is missing from its cache.'}
        </p>
        {command ? (
          <>
            <code className={styles.command}>{command}</code>
            <Copy text={command}>Copy signing command</Copy>
            <p>
              Run it in your terminal. Signing uploads nothing. <a href='#/hub#bundle'>Open the .modelswarm file</a> to check it, then select the file to copy its
              hardware results badge. Share the bundle and publisher ID with your model card.
            </p>
          </>
        ) : (
          license && <p role='alert'>Use a short license ID starting with a letter or number. For a longer label, use the CLI.</p>
        )}
        <a href={doc('cli/RELEASES.md')}>Sign multiple files or start a community discussion</a>
      </div>
    </details>
  );
}

type Pages = ReadonlyMap<string, string>;
// Anyone can report a run of a public file by its hash, whether or not this copy of the catalogue lists it.
// `others` are the pages of the model's other files, so a link to a model shows every run of it.
function FileRuns({ sha256, page, others }: { sha256: string; page?: string; others?: Pages }) {
  const { hubs, phase } = useHubs();
  const files = [sha256, ...(others?.keys() ?? [])];
  const thread = useOpenThread(files);
  const found = runsOf(thread.found ? [...hubs, thread.found] : hubs, new Set(files));
  const runs = found.filter(({ file }) => file.sha256 === sha256);
  const more = found.filter(({ file }) => file.sha256 !== sha256);
  const checking = phase === 'checking' || thread.checking;
  return (
    <section className={styles.runs} aria-labelledby='run-reports'>
      <h2 id='run-reports'>
        <SectionLink target='run-reports'>Who ran this file</SectionLink>
      </h2>
      <LiveStatus />
      {thread.phase && (thread.phase !== 'live' || thread.partial) && (
        <p className={styles.thread}>
          <span role='status'>
            {thread.phase === 'checking'
              ? 'Looking through the shared thread for more runs…'
              : thread.phase === 'failed'
                ? 'Couldn’t reach the shared thread, so runs may be missing.'
                : thread.partial
                  ? 'Only part of the shared thread could be read, so runs may be missing.'
                  : 'The shared thread may hold more runs.'}
          </span>{' '}
          {thread.phase !== 'checking' && (
            <button type='button' className='button button-small' onClick={thread.again}>
              Check the shared thread
            </button>
          )}
        </p>
      )}
      {runs.length > 0 && <SignedPosts items={runs} first={10} label='Runs of this file' />}
      {!runs.length && !checking && (
        <p className={styles.answer}>{thread.complete ? 'Nobody has posted a run of this exact file yet.' : 'No run of this exact file has loaded so far.'}</p>
      )}
      {more.length > 0 && (
        <>
          <h3>Runs of this model’s other files</h3>
          <SignedPosts items={more} first={10} label='Runs of this model’s other files' filePage={(hash) => others?.get(hash)} />
        </>
      )}
      {page && (
        <>
          <p>
            Ran it with the terminal command above? <a href='#/share'>Open the report it saved</a> to {openThread ? 'share' : 'keep'} what you measured.
          </p>
          <p>Is this your model? Put a badge on its model card. It opens this page, where people can see the runs of this exact file.</p>
          <Copy text={reportBadge(page)}>Copy badge for a model card</Copy>
        </>
      )}
    </section>
  );
}

type Library = { resume?: ReturnType<typeof useDesktopActivity>; pins: ModelPin[]; save?: (pins: ModelPin[]) => void };

function HubResult({ snapshot, selection, bundle, library }: { snapshot: HubSnapshot; selection: HubSelection; bundle?: VerifiedBundle; library: Library }) {
  const { files, repo, revision } = snapshot;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const publish = useLocation().hash === '#publish';
  const settings = settingsFromLink(params);
  const picked = selection.path || selection.file;
  const file = picked
    ? files.find((f) => (!selection.path || selection.path === f.path) && (!selection.file || selection.file === f.sha256))
    : (files.find((f) => /^(?:UD-)?Q4_K_M$/.test(f.quantization)) ?? files[0]);
  const state = useDesktopSnapshot();
  const [checked, setChecked] = useState<{ sha256: string; bytes: number; root: string }>();
  const [discussion, setDiscussion] = useState<ReturnType<typeof threadLink>>();
  if (discussion && discussion.origin !== hubPage(selection)) setDiscussion(undefined);
  if (!file)
    return (
      <div role='status'>
        <p>
          {picked ? 'The requested file is unavailable or unsupported. No other file was selected.' : 'This repository has no complete GGUF with a published SHA-256.'}
        </p>
        <p>
          <a href={'https://huggingface.co/' + repo + '/tree/' + revision}>Inspect all {snapshot.count} files on Hugging Face</a> or{' '}
          <a href={doc('cli/README.md')}>use the CLI for other formats</a>.
        </p>
        {picked && files.length > 0 && !bundle && <a href={hubPage({ repo, revision }) + (publish ? '#publish' : '')}>Browse all GGUFs</a>}
      </div>
    );
  const page = hubPage({ repo, revision, file: file.sha256, path: file.path, release: bundle?.cid, thread: selection.thread });
  // Only outgoing links follow the selected discussion. Changing the route here
  // would disconnect a live session and discard the reader's drafts.
  const sharePage = discussion?.origin === page ? discussion.page : page;
  const known = bundledSnapshot({ repo, revision, path: file.path, file: file.sha256 })?.files.find(
    (f) => f.path === file.path && f.sha256 === file.sha256 && f.bytes === file.bytes,
  );
  const cataloguePage = known?.curated ? known.page : undefined;
  const signedRoot = bundle?.files.find((f) => f.path === file.path && f.sha256 === file.sha256)?.piecesRoot;
  const workerRoot = (state.id === file.sha256 ? state.piecesRoot : undefined) ?? (library.resume?.page === page ? library.resume.finished?.piecesRoot : undefined);
  const expected = signedRoot ?? known?.piecesRoot;
  const local = checked?.sha256 === file.sha256 && checked.bytes === file.bytes ? checked.root : undefined;
  const root = expected ?? workerRoot ?? local;
  if ((bundle && !signedRoot) || (workerRoot && workerRoot !== root) || (known && known.piecesRoot !== root))
    return <p role='alert'>The release and this file have different pieces roots. Check the publisher’s original manifest.</p>;
  const kept = library.pins.some((pin) => pinPage(pin) === page);
  const others: Pages = new Map(
    files.filter((f) => !f.parts && f.sha256 !== file.sha256).map((f) => [f.sha256, hubPage({ repo, revision, file: f.sha256, path: f.path }) + '#run-reports']),
  );
  const reportFile = { sha256: file.sha256, pieces_root: root ?? '', path: file.path, quantization: file.quantization };
  return (
    <>
      <div className={styles.lookup}>
        <p>
          {files.length} {files.length === 1 ? 'GGUF' : 'GGUFs'} · Revision <a href={'https://huggingface.co/' + repo + '/tree/' + revision}>{revision.slice(0, 10)}</a>
          {!bundle && (snapshot.bundled ? ' · Bundled snapshot from ' : ' · Listed ') + formatDay(snapshot.observedAt)}
        </p>
        {cataloguePage && (
          <a href={settings ? settingsPage(cataloguePage, settings, sampleFromLink(params)) : cataloguePage}>View catalogue reports and torrent sources for this file</a>
        )}
        <RunSetup
          repo={repo}
          revision={revision}
          files={files}
          file={file}
          page={sharePage}
          actions={
            !bundle &&
            !file.parts &&
            library.save && (
              <button
                type='button'
                className='button button-small'
                onClick={() =>
                  library.save?.(
                    kept ? library.pins.filter((pin) => pinPage(pin) !== page) : [{ repo, revision, file, observedAt: snapshot.observedAt }, ...library.pins],
                  )
                }
              >
                {kept ? 'Remove saved link' : 'Save file link for offline use'}
              </button>
            )
          }
          choose={(next, config, sample) =>
            void navigate(
              settingsPage(hubPage({ repo, revision, path: next.path, file: next.sha256, release: bundle?.cid, thread: selection.thread }), config, sample).slice(1) +
                (publish ? '#publish' : '#setup'),
            )
          }
        >
          {(config, onSample) =>
            isDesktop() && !file.parts ? (
              <DesktopRun
                key={page}
                onSample={onSample}
                page={page}
                selected={{ ...file, piecesRoot: root ?? '' }}
                settings={config}
                hub={{ snapshot, bundle }}
                target={{ repo, revision, path: file.path, bytes: file.bytes }}
              />
            ) : (
              <div className={styles.download}>
                {file.parts ? (
                  <>
                    <p>
                      This model comes in {file.parts.length} parts, {formatBytes(file.bytes)} together. Keep them in one folder and open the first. The terminal command
                      below downloads and checks all of them.
                    </p>
                    <ul className={styles.parts}>
                      {file.parts.map((part) => (
                        <li key={part.path}>
                          <a href={part.https}>{part.path.split('/').at(-1)}</a> · {formatBytes(part.bytes)}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <a className='button button-primary' href={file.https}>
                      Download {formatBytes(file.bytes)}
                    </a>
                    <p>{file.path}</p>
                  </>
                )}
              </div>
            )
          }
        </RunSetup>
        {isDesktop() && !file.parts && !bundle && !known && !kept && <p>Save this link to reopen the download from “On this computer” after you quit.</p>}
        {!isDesktop() && !file.parts && (
          <FileCheck
            key={page}
            file={file}
            expected={expected}
            onMatch={(value) => setChecked(value ? { sha256: file.sha256, bytes: file.bytes, root: value } : undefined)}
          />
        )}
        <details>
          <summary>Check file identity</summary>
          {(file.parts ?? [file]).map((part) => (
            <code key={part.path}>
              SHA-256 · {part.sha256}
              {file.parts && ' · ' + part.path.split('/').at(-1)}
            </code>
          ))}
          {root && <code>Pieces root · {root}</code>}
          <p>
            {bundle ? 'The publisher signed this file digest.' : 'Hugging Face supplied the digest.'} Check the source and license before running or sharing. Direct
            browser downloads need your own verification.
          </p>
        </details>
        {!bundle && publish && !repo.includes('/') && (
          <p id='publish' role='alert'>
            Signing requires an owner and model name. <a href='#/hub#publish'>Choose another repository</a>.
          </p>
        )}
        {file.parts && <p>Signed releases and public run reports cover single-file models for now, because each one names a single file hash.</p>}
        {!bundle && !file.parts && repo.includes('/') && <SignRelease key={'publish/' + page} repo={repo} revision={revision} file={file} expanded={publish} />}
      </div>
      {!root && !file.parts && <FileRuns sha256={file.sha256} page={hubPage({ repo, revision, file: file.sha256, path: file.path })} others={others} />}
      {root && (
        <div className={styles.reports}>
          {bundle ? (
            <ReleaseDiscussion
              page={page}
              reportPage={sharePage}
              publisher={bundle.publisher}
              releaseCid={bundle.cid}
              thread={selection.thread}
              onThreadChange={(target) => setDiscussion(threadLink(selection, target))}
              reportFile={reportFile}
            />
          ) : (
            <ReleaseDiscussion page={page} reportPage={cataloguePage ?? null} reportFile={reportFile} others={others} />
          )}
        </div>
      )}
    </>
  );
}

function Lookup({ selection, library }: { selection: HubSelection; library: Library }) {
  const [checked, setChecked] = useState<{ snapshot: HubSnapshot; ref: string }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const { repo, revision } = selection;
  const [params] = useSearchParams();
  const shared = settingsFromLink(params);
  const available = revision === 'main' && !selection.file && !selection.path ? bundledModels.find((m) => m.repo.toLowerCase() === repo.toLowerCase()) : undefined;
  const location = useLocation();
  const publish = location.hash === '#publish';
  const offline = available && hubPage(available);
  const saved = library.pins.find((pin) => pinPage(pin) === hubPage(selection));
  const snapshot =
    checked && (revision === checked.ref || revision === checked.snapshot.revision)
      ? checked.snapshot
      : (library.resume?.hub?.snapshot ??
        bundledSnapshot(selection) ??
        (saved ? { repo, revision, files: [saved.file], observedAt: saved.observedAt, count: 1 } : undefined));
  // Runs name a file by its hash, so a link to a model shows them only once its file
  // list is here. A reader who searched for this repository asked for the list. For a
  // link opened from elsewhere, the switch for live posts decides, and without it the
  // button does. The header search can ask again while this page is open.
  const { live } = useSocialState();
  const searched = (location.state as { check?: boolean } | null)?.check === true;
  const onOpen = live && canReadHubs;
  const automatic = searched || onOpen;
  const start = useEffectEvent(() => {
    if (snapshot || pending.current) return;
    const controller = new AbortController();
    void lookup(controller);
    return controller;
  });
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [revision],
  );
  useEffect(() => {
    if (searched) start();
  }, [location.key, searched]);
  // Turning live posts off ends a lookup that they started, and turning them on starts one. A lookup the reader asked for goes on.
  useEffect(() => {
    if (searched || !onOpen) return;
    const started = start();
    return () => {
      if (!started || pending.current !== started) return;
      pending.current = null;
      started.abort();
      setLoading(false);
    };
  }, [location.key, searched, onOpen]);
  async function lookup(controller = new AbortController()) {
    if (pending.current) return;
    pending.current = controller;
    setLoading(true);
    setError('');
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const result = await inspectHub(selection, controller.signal);
      setChecked({ snapshot: result, ref: revision });
    } catch (e) {
      if (pending.current !== controller) return;
      setError(e instanceof Error && e.name === 'Error' ? e.message : 'Couldn’t reach the public listing. Check your connection, then try again.');
    } finally {
      window.clearTimeout(timer);
      // A newer check may have replaced this one. It ends the loading state itself.
      if (pending.current === controller) pending.current = null;
      if (!pending.current) setLoading(false);
    }
  }
  return (
    <>
      {!snapshot ? (
        <>
          <p>Revision · {selection.revision}</p>
          {selection.path && <code>{selection.path}</code>}
          {selection.file && <code>SHA-256 · {selection.file}</code>}
          {error && <p role='alert'>{error}</p>}
          {automatic && !error ? (
            <p role='status'>Loading the file list from Hugging Face…</p>
          ) : (
            <>
              <button type='button' disabled={loading} className='button button-primary' onClick={() => void lookup()}>
                {loading ? 'Checking…' : 'Load files from Hugging Face'}
              </button>
              <p>Shows the sizes, what fits your machine and the command to run it. No weights are downloaded yet.</p>
            </>
          )}
          {selection.file ? <FileRuns sha256={selection.file} /> : <LiveNotice />}
          {offline && available && (
            <a href={publish ? offline + '#publish' : shared ? settingsPage(offline, shared, sampleFromLink(params)) + '#setup' : offline}>
              Browse {available.count} bundled files offline at revision {available.revision.slice(0, 10)}
            </a>
          )}
        </>
      ) : (
        <>
          {snapshot.bundled && (
            <button type='button' className='button button-small' disabled={loading} onClick={() => void lookup()}>
              {loading ? 'Checking…' : 'Check full listing on Hugging Face'}
            </button>
          )}
          {error && <p role='alert'>{error}</p>}
          <HubResult snapshot={snapshot} selection={selection} library={library} />
        </>
      )}
    </>
  );
}

function Signed({ selection, bundle, library }: { selection: HubSelection; bundle: VerifiedBundle; library: Library }) {
  const { revision, repo } = selection;
  const files = bundle.files.filter((f) => f.revision === revision).map((f) => hubFile(repo, revision, f.path, f.sha256, f.bytes));
  if (bundle.name !== repo || bundle.cid !== selection.release) return <p role='alert'>Reopen the matching signed release to continue.</p>;
  return (
    <>
      <details>
        <summary>
          ✓ Signed by the publisher · {bundle.version} · {bundle.license}
        </summary>
        <Signature bundle={bundle} />
      </details>
      <p>Keep the .modelswarm file with the badge so readers can verify the publisher locally.</p>
      {selection.thread && <p>The link supplied a community and post. Review them below. Connecting will check that the thread belongs to this release.</p>}
      <HubResult selection={selection} bundle={bundle} library={library} snapshot={{ repo, revision, files, observedAt: '', count: bundle.files.length }} />
    </>
  );
}

export default function Hub() {
  const [params] = useSearchParams();
  const selection = readHubSelection(params);
  const publish = useLocation().hash === '#publish';
  const [opened, setBundle] = useState<VerifiedBundle>();
  const activity = useDesktopActivity();
  // Reuse the listing only for the exact pinned revision and release the
  // user already opened in this window. A moving branch needs a new check.
  const resume =
    selection &&
    activity?.hub &&
    selection.repo === activity.hub.snapshot.repo &&
    selection.revision === activity.hub.snapshot.revision &&
    selection.release === activity.hub.bundle?.cid
      ? activity
      : undefined;
  const bundle = resume?.hub?.bundle ?? opened;
  const remember = !isSharedGatewayPath(window.location.pathname);
  const [pins, setPins] = useState(() => {
    if (remember)
      try {
        return readPins(localStorage.getItem(pinKey));
      } catch {
        return [];
      }
    return [];
  });
  const [message, setMessage] = useState('');
  function save(next: ModelPin[]) {
    if (next.length > 64) {
      setMessage('Remove an older saved link before adding another.');
      return;
    }
    try {
      localStorage.setItem(pinKey, JSON.stringify(next));
      setPins(next);
      setMessage('Saved links are local. Model files are unchanged.');
    } catch {
      setMessage('Couldn’t update saved links. Check local storage.');
    }
  }
  const library = { resume, pins, save: remember ? save : undefined };
  const matching = selection?.release && bundle?.cid === selection.release;
  return (
    <>
      <main id='main' className={'wrap ' + styles.main}>
        <a className={modelPage.back} href={selection || publish ? '#/hub' : '#/models'}>
          <ArrowLeftIcon size={14} />
          {selection || publish ? 'Open a model' : 'Models'}
        </a>
        <h1 id={!selection && publish ? 'publish' : undefined}>{selection?.repo || (publish ? 'Sign a release' : 'Open a model')}</h1>
        {!selection ? (
          <Browse pins={pins} publish={publish} />
        ) : selection.release ? (
          matching && bundle && <Signed selection={selection} bundle={bundle} library={library} />
        ) : (
          <Lookup key={selection.repo.toLowerCase()} selection={selection} library={library} />
        )}
        {message && <p role='status'>{message}</p>}
        {(!selection || (selection.release && !matching)) && <Bundle selection={selection} onOpen={setBundle} />}
        {!selection && bundle && <Signature bundle={bundle} />}
      </main>
      <Footer />
    </>
  );
}
