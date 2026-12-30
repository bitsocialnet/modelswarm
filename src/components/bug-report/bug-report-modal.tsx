import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getDetails, inbox, makeReport } from '../../lib/bug-report';
import { publishReport, spamOrigin, type Check, type Receipt } from '../../lib/bug-report-publish';
import { canonicalScreenshot, screenshotTypes, sitekey, uploadScreenshots, validScreenshots } from '../../lib/bug-report-images';
import { connectReporter } from '../../lib/report-client';
import styles from './bug-report.module.css';
const labels = {
  submit: 'submit',
  optional: 'optional',
  cancel: 'Cancel',
  remove: 'Remove',
  upload_failed: 'Upload failed',
  close: 'close',
  open_challenge: 'Open challenge',
  bug_description: 'What happened?',
  bug_public: 'Reports are public on Bitsocial and may be copied to GitHub. Leave out personal details, passwords and private keys.',
  bug_attach: 'Attach screenshots',
  bug_attachments: 'Up to 4 PNG, JPEG or WebP images, 10 MB each. Sending uploads them publicly to Forge, even if the report fails.',
  bug_details: 'Details sent with this report',
  bug_send: 'Send',
  bug_sending: 'Sending… Closing won’t retract a report already sent.',
  bug_sent: 'Report published',
  bug_pending: 'Report received. Waiting for moderator approval.',
  bug_connection: 'Couldn’t connect to Bitsocial. Please try again.',
  bug_unconfirmed: 'Delivery unconfirmed. Check the reports board before sending again.',
  bug_invalid: 'Check the message for private keys, passwords or unsupported characters.',
  bug_privacy: 'SpamBlocker stores your report and IP address and shares your IP for abuse checks. Signing in links your account to the report.',
  bug_declined: 'The community declined this report. Check your message and try again.',
  report_a_bug: 'Report a bug',
} as const;
const t = (key: keyof typeof labels) => labels[key];

const reportsUrl = 'https://seedit.app/#/s/' + inbox;

type Challenge = { check: Check; answer: (value: string) => void };
type State = { kind: 'edit'; error?: string } | { kind: 'sending' } | { kind: 'check'; challenge: Challenge } | { kind: 'done'; receipt: Receipt };

const CommunityCheck = ({ check, answer }: Challenge) => {
  const [consent, setConsent] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (check.kind !== 'spam' || !consent) return;
    const receive = (event: MessageEvent) => {
      if (event.origin !== spamOrigin || !event.source || event.source !== frame.current?.contentWindow) return;
      const data = event.data;
      if (data?.type !== 'challengeAnswer' || data.sessionId !== check.session) return;
      if (Array.isArray(data.challengeAnswers) && data.challengeAnswers.length === 1 && data.challengeAnswers[0] === '') answer('');
    };
    frame.current?.focus();
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [answer, check, consent]);

  if (check.kind === 'text')
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          answer(String(new FormData(event.currentTarget).get('answer')));
        }}
      >
        <label>
          {check.question} <input name='answer' autoComplete='off' required maxLength={4096} />
        </label>{' '}
        <button className='button button-small button-primary' type='submit'>
          {t('submit')}
        </button>
      </form>
    );
  if (!consent)
    return (
      <>
        <p>{t('bug_privacy')}</p>
        <button type='button' onClick={() => setConsent(true)}>
          {t('open_challenge')}
        </button>
      </>
    );
  // Only the pinned, cross-origin SpamBlocker endpoint is allowed here.
  // Its own origin is required for origin-checked challenge messages.
  return (
    <iframe ref={frame} title='Bitsocial SpamBlocker' src={check.url} sandbox='allow-scripts allow-same-origin allow-forms allow-popups' referrerPolicy='no-referrer' />
  );
};

// Only unfinished reports live in memory. Preview URLs and challenge data
// belong to a single open dialog and are discarded on every close.
type Draft = { message: string; files: File[]; link: string; needsReview?: boolean };
const empty = (): Draft => ({ message: '', files: [], link: '' });
let saved = empty();
const Preview = ({ file, remove }: { file: File; remove: () => void }) => {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div>
      <img ref={image} alt={file.name} />
      <button className='button button-small' type='button' aria-label={t('remove') + ' ' + file.name} onClick={remove}>
        {t('remove')}
      </button>
    </div>
  );
};

function Attachments({ draft, update, error }: { draft: Draft; update: (patch: Partial<Draft>) => void; error: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [showLink, setShowLink] = useState(Boolean(draft.link));
  const files = draft.files;
  if (!sitekey)
    return (
      <>
        <div className={styles.attach}>
          <button className='button button-small' type='button' aria-expanded={showLink} onClick={() => setShowLink(true)}>
            {t('bug_attach')}
          </button>
          <span>{t('optional')}</span>
        </div>
        {showLink && (
          <div className={styles.attach}>
            <a href='https://images.bitsocialforge.com/' target='_blank' rel='noopener noreferrer'>
              Forge Images ↗
            </a>
            <button
              className='button button-small'
              type='button'
              onClick={() => {
                update({ link: '' });
                setShowLink(false);
              }}
            >
              {t('remove')}
            </button>
            <input
              type='url'
              aria-label='Forge Images URL'
              autoComplete='off'
              value={draft.link}
              placeholder='https://forgeimg.net/…'
              maxLength={1024}
              onChange={(event) => update({ link: event.target.value })}
            />
          </div>
        )}
      </>
    );
  return (
    <>
      <input
        ref={input}
        hidden
        type='file'
        multiple
        accept={screenshotTypes.join(',')}
        onChange={(event) => {
          const added = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          const next = [...files, ...added];
          if (!validScreenshots(next)) return error();
          update({ files: next });
        }}
      />
      <div className={styles.attach}>
        <button className='button button-small' type='button' disabled={files.length >= 4} onClick={() => input.current?.click()}>
          {t('bug_attach')}
        </button>
        <span>{t('optional')}</span>
      </div>
      {files.length > 0 && (
        <>
          <div className={styles.images}>
            {files.map((file, i) => (
              <Preview key={file.name + ':' + i} file={file} remove={() => update({ files: files.filter((_, index) => index !== i) })} />
            ))}
          </div>
          <p>{t('bug_attachments')}</p>
        </>
      )}
    </>
  );
}

type Attempt = { draft: Draft; details: ReturnType<typeof getDetails>; slot: HTMLElement; controller: AbortController };
async function submit({ draft, details, slot, controller }: Attempt, show: (state: State) => void) {
  const { signal } = controller;
  let failure: 'bug_connection' | 'upload_failed' | 'bug_unconfirmed' = 'bug_connection';
  show({ kind: 'sending' });
  // Give each network phase its own deadline. Reading consent and
  // answering the community challenge should not consume that time.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startDeadline = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort();
      show({ kind: 'edit', error: t(failure) });
    }, 210000);
  };
  // Closing cannot retract a publication already sent. Warn on reopen,
  // but not if we stopped before publishing or while still answering.
  const rememberDelivery = () => {
    if (failure === 'bug_unconfirmed') {
      saved = { ...draft, needsReview: true };
    }
  };
  const onAbort = () => {
    clearTimeout(timer);
    rememberDelivery();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    startDeadline();
    const client = await connectReporter(signal);
    try {
      signal.throwIfAborted();
      clearTimeout(timer);
      failure = 'upload_failed';
      const links = await uploadScreenshots(draft.files, slot, signal);
      signal.throwIfAborted();
      const link = canonicalScreenshot(draft.link);
      if (link) links.push(link);
      const report = makeReport(draft.message, details, links);
      if (!report) throw new Error('upload');
      failure = 'bug_connection';
      startDeadline();
      const receipt = await publishReport(
        client.pkc,
        report,
        signal,
        (check, answer) => {
          if (signal.aborted) return;
          clearTimeout(timer);
          show({
            kind: 'check',
            challenge: {
              check,
              answer(value) {
                if (signal.aborted) return;
                startDeadline();
                show({ kind: 'sending' });
                answer(value);
              },
            },
          });
        },
        (waiting) => {
          failure = waiting ? 'bug_unconfirmed' : 'bug_connection';
        },
      );
      if (!signal.aborted) {
        saved = empty();
        show({ kind: 'done', receipt });
      }
    } finally {
      // A cleanup error cannot undo a verified receipt.
      void Promise.resolve()
        .then(() => client.release())
        .catch(() => {});
    }
  } catch (e) {
    if (!signal.aborted) show({ kind: 'edit', error: t(e instanceof Error && e.message === 'declined' ? 'bug_declined' : failure) });
  } finally {
    signal.removeEventListener('abort', onAbort);
    clearTimeout(timer);
    controller.abort();
  }
}

function Report({ dismiss }: { dismiss: () => void }) {
  const [draft, setDraft] = useState(saved);
  const [useReportsHub, setUseReportsHub] = useState(false);
  const [details] = useState(getDetails);
  const [state, show] = useState<State>({ kind: 'edit' });
  const active = useRef<AbortController | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => () => active.current?.abort(), []);
  const close = () => {
    active.current?.abort();
    dismiss();
  };
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const update = (patch: Partial<Draft>) => {
    saved = { ...draft, ...patch };
    setDraft(saved);
    if (state.kind === 'edit' && state.error) show({ kind: 'edit' });
  };
  const send = () => {
    if (!useReportsHub || draft.needsReview || (active.current && !active.current.signal.aborted)) return;
    if (!makeReport(draft.message, details)) return show({ kind: 'edit', error: t('bug_invalid') });
    if (draft.link.trim() && !canonicalScreenshot(draft.link)) return show({ kind: 'edit', error: 'Forge Images · https://forgeimg.net/…' });
    if (!slot.current) return;
    active.current = new AbortController();
    void submit({ draft, details, slot: slot.current, controller: active.current }, (next) => {
      if (next.kind === 'edit' && next.error === t('bug_unconfirmed')) {
        update({ needsReview: true });
        show({ kind: 'edit' });
      } else show(next);
    });
  };
  return (
    <dialog
      ref={dialog}
      aria-labelledby='bug-title'
      className={styles.report}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2 id='bug-title'>{t('report_a_bug')}</h2>
        <button className={styles.close} type='button' aria-label={t('close')} onClick={close}>
          ×
        </button>
      </header>
      <div ref={slot} className={styles.widget} />
      {state.kind === 'edit' ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <textarea
            rows={5}
            maxLength={3000}
            required
            aria-label={t('bug_description')}
            placeholder={t('bug_description')}
            value={draft.message}
            onChange={(e) => update({ message: e.target.value })}
          />
          <p>{t('bug_public')}</p>
          <Attachments draft={draft} update={update} error={() => show({ kind: 'edit', error: t('bug_attachments') })} />
          <details>
            <summary>{t('bug_details')}</summary>
            <dl dir='ltr'>
              {Object.entries(details).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </details>
          {state.error && <p role='alert'>{state.error}</p>}
          {draft.needsReview && (
            <div role='alert'>
              {t('bug_unconfirmed')}{' '}
              <a href={reportsUrl} target='_blank' rel='noopener noreferrer'>
                Seedit ↗
              </a>
              <div>
                <button className='button button-small' type='button' onClick={() => update({ needsReview: false })}>
                  I checked and my report is missing
                </button>
              </div>
            </div>
          )}
          <label className={styles.destination}>
            <input type='checkbox' required checked={useReportsHub} onChange={(event) => setUseReportsHub(event.target.checked)} />
            <span>Add the Bug Reports community for this report only. Public Bitsocial routers will see the lookup.</span>
          </label>
          <footer>
            <span>
              For discussion, visit{' '}
              <a target='_blank' rel='noopener noreferrer' href='https://github.com/bitsocialnet/modelswarm/issues'>
                GitHub
              </a>
              .
            </span>
            <div className={styles.actions}>
              <button className='button button-small' type='button' onClick={close}>
                {t('cancel')}
              </button>
              <button className='button button-small button-primary' type='submit' disabled={!draft.message.trim() || !useReportsHub || draft.needsReview}>
                {t('bug_send')}
              </button>
            </div>
          </footer>
        </form>
      ) : (
        <div className={styles.progress}>
          {state.kind === 'sending' && <p role='status'>{t('bug_sending')}</p>}
          {state.kind === 'check' && <CommunityCheck {...state.challenge} />}
          {state.kind === 'done' && (
            <p role='status'>
              {state.receipt.status === 'pending' ? (
                t('bug_pending')
              ) : (
                <a href={reportsUrl + '/comments/' + encodeURIComponent(state.receipt.cid)} target='_blank' rel='noopener noreferrer'>
                  {t('bug_sent')}
                </a>
              )}
            </p>
          )}
          <div className={styles.actions}>
            <button className='button button-small' type='button' onClick={close}>
              {t(state.kind === 'done' ? 'close' : 'cancel')}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

let visible = false;
export function openDialog() {
  if (visible) return;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  visible = true;
  root.render(
    <Report
      dismiss={() => {
        root.unmount();
        container.remove();
        visible = false;
      }}
    />,
  );
}
