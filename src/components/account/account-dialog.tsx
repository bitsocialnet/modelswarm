import { Fragment, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { accountProblem, bringKey, logIn, postWithoutAccount, problemRetryAt, signUp, verifySignUp, type Login } from '../../lib/account-session';
import { accountState, updateAccountState } from '../../lib/account-store';
import type { AccountDialogProps } from '../../lib/accounts';
import { addressForKey } from '../../lib/discussion-client-protocol';
import { refreshAddress } from '../../lib/hub-reader';
import { savedKey } from '../../lib/identity';
import { setUpProfile } from '../../lib/profile-sync';
import { solveTurnstile } from '../../lib/turnstile';
import { CrossIcon } from '../icons/icons';
import { KeyAvatar } from '../key-avatar/key-avatar';
import { problemText } from './account-text';
import { saveKeyFile } from './save-key';
import styles from './account.module.css';

type View = 'signup' | 'login' | 'key' | 'code' | 'mfa' | 'conflict' | 'save';
const titles: Record<View, string> = {
  signup: 'Sign up',
  login: 'Log in',
  key: 'Use your own key',
  code: 'Check your email',
  mfa: 'Enter your login code',
  conflict: 'This browser has another key',
  save: 'Save your key',
};

const tail = (address: string) => <code>…{address.slice(-6)}</code>;
const currentAddress = () => {
  const key = savedKey();
  try {
    return key ? addressForKey(key) : undefined;
  } catch {
    return;
  }
};
// A sign-up that only waits for its emailed code goes on where it stopped, also after a reload.
const waitsForCode = () => {
  const { pending } = accountState();
  return pending !== undefined && pending.address === currentAddress();
};

// Sign-up, log-in and the reader's own key in one modal, because it interrupts a post that is ready to go.
export function AccountDialog({ start, waiting, onReady, onClose }: AccountDialogProps) {
  const [view, setView] = useState<View>(() => (start === 'signup' && waitsForCode() ? 'code' : start));
  const [host, setHost] = useState(() => (view === 'code' && accountState().pending?.service.host) || (accountState().host ?? import.meta.env.VITE_ACCOUNT_SERVICE));
  const [email, setEmail] = useState(() => accountState().pending?.email ?? accountState().session?.email ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [login, setLogin] = useState<Login>();
  const [address, setAddress] = useState(currentAddress);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [file, setFile] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const check = useRef<HTMLDivElement>(null);
  const [canceled] = useState(() => new AbortController());
  const service = host.trim() || import.meta.env.VITE_ACCOUNT_SERVICE;

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) element.showModal();
  }, []);
  useEffect(() => title.current?.focus(), [view]);

  const close = () => dialog.current?.close();
  function go(next: View) {
    setProblem('');
    setCode('');
    setView(next);
  }

  async function run(event: SyntheticEvent, work: () => Promise<void>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (cause) {
      if (canceled.signal.aborted) return;
      const reason = accountProblem(cause);
      if (reason === 'email_unverified' && waitsForCode()) go('code');
      else if (reason === 'mfa_required' && view === 'login') go('mfa');
      else setProblem(problemText(reason, service, problemRetryAt(cause)));
    } finally {
      setBusy(false);
    }
  }

  // The post that waits goes out now. Whatever is left in the dialog is about the key.
  async function ready() {
    if (view !== 'key') updateAccountState({ host: service === import.meta.env.VITE_ACCOUNT_SERVICE ? undefined : service });
    setPassword('');
    await refreshAddress();
    onReady();
  }
  async function signedUp() {
    await ready();
    setAddress(currentAddress());
    void setUpProfile(true);
    go('save');
  }
  async function loggedIn(accepted: Login) {
    await accepted.accept();
    setLogin(undefined);
    await ready();
    void setUpProfile(false);
    close();
  }
  async function submitLogin(mfaCode?: string) {
    const next = await logIn({ email, password, host: service, mfaCode });
    if (canceled.signal.aborted) return next.cancel();
    if (!next.replaces) return loggedIn(next);
    setLogin(next);
    go('conflict');
  }

  const serviceField = (
    <details className={styles.service}>
      <summary>Account service: {service}</summary>
      <Field label='Service address' help='Anyone can run one. It keeps your email and your locked key, so choose one you trust. An account belongs to one service.'>
        {(id) => (
          <input
            id={id}
            aria-describedby={`${id}-help`}
            value={host}
            onChange={(event) => setHost(event.target.value)}
            placeholder={import.meta.env.VITE_ACCOUNT_SERVICE}
            autoCapitalize='none'
            autoComplete='off'
            spellCheck={false}
            disabled={busy}
          />
        )}
      </Field>
    </details>
  );
  const emailField = (
    <Field label='Email'>
      {(id) => (
        <input
          id={id}
          type='email'
          name='email'
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete='username'
          autoCapitalize='none'
          spellCheck={false}
          required
          disabled={busy}
        />
      )}
    </Field>
  );
  const passwordField = (autoComplete: 'new-password' | 'current-password', help?: string) => (
    <PasswordField label='Password' value={password} onChange={setPassword} autoComplete={autoComplete} minLength={8} help={help} disabled={busy} />
  );
  const codeField = (label: string, inputMode?: 'numeric') => (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          name='code'
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode={inputMode}
          autoComplete='one-time-code'
          required
          disabled={busy}
        />
      )}
    </Field>
  );
  const submit = (label: string, working: string) => (
    <button type='submit' className='button button-primary' disabled={busy}>
      {busy ? working : label}
    </button>
  );

  const views: Record<View, () => ReactNode> = {
    signup: () => (
      <>
        <p>
          {waiting === 'post'
            ? 'Your draft stays as it is, and is published when you finish.'
            : waiting === 'vote'
              ? 'Your vote is sent when you finish.'
              : 'With an account you can post, reply and vote from any browser.'}
        </p>
        <form
          onSubmit={(event) =>
            void run(event, async () => {
              const solve = (sitekey: string) => solveTurnstile(sitekey, check.current!, canceled.signal);
              await signUp({ email, password, host: service, solve, signal: canceled.signal });
              await signedUp();
            })
          }
        >
          {emailField}
          {passwordField('new-password', 'At least 8 characters. If you forget it, nobody can reset it for you. You can save a copy of your key in the next step.')}
          <ul className={styles.facts}>
            <li>
              {address ? (
                <>Your account uses the key already in this browser, {tail(address)}, so what you posted stays yours.</>
              ) : (
                'Your browser makes the key that signs your posts.'
              )}
            </li>
            <li>You get a public profile. Your posts are copied to it, except from communities that hide who is posting.</li>
            <li>{service} keeps your email and your key, locked with your password. It never gets the password itself.</li>
          </ul>
          <div ref={check} className={styles.check} />
          {submit('Sign up', 'Signing up…')}
          {serviceField}
        </form>
        <p className={styles.other}>
          <button type='button' disabled={busy} onClick={() => go('login')}>
            I have an account
          </button>
          <button type='button' disabled={busy} onClick={() => go('key')}>
            Use my own key
          </button>
          <button
            type='button'
            disabled={busy}
            onClick={(event) =>
              void run(event, async () => {
                postWithoutAccount();
                await ready();
                close();
              })
            }
          >
            Continue without email
          </button>
        </p>
        <p className={styles.note}>Without email, your key stays in this browser and does not sync to your other devices or apps.</p>
      </>
    ),
    login: () => (
      <>
        {waiting && <p>{waiting === 'post' ? 'Your draft is published when you finish.' : 'Your vote is sent when you finish.'}</p>}
        <form onSubmit={(event) => void run(event, () => submitLogin())}>
          {emailField}
          {passwordField('current-password', 'Nobody can reset a forgotten password. If you saved your key, use that instead.')}
          {submit('Log in', 'Logging in…')}
          {serviceField}
        </form>
        <p className={styles.other}>
          <button type='button' disabled={busy} onClick={() => go('signup')}>
            Create an account
          </button>
          <button type='button' disabled={busy} onClick={() => go('key')}>
            Use my saved key
          </button>
        </p>
      </>
    ),
    code: () => (
      <>
        <p>
          {service} sent a code to <strong>{email}</strong>.
        </p>
        <form
          onSubmit={(event) =>
            void run(event, async () => {
              await verifySignUp({ password, code });
              await signedUp();
            })
          }
        >
          {codeField('Code from the email', 'numeric')}
          {passwordField('current-password')}
          {submit('Finish', 'Checking…')}
        </form>
        <p className={styles.other}>
          <button
            type='button'
            disabled={busy}
            onClick={() => {
              updateAccountState({ pending: undefined });
              go('signup');
            }}
          >
            Start again
          </button>
        </p>
      </>
    ),
    mfa: () => (
      <>
        <p>Your account at {service} asks for a second step. Use the code from your authenticator app, or a recovery code.</p>
        <form onSubmit={(event) => void run(event, () => submitLogin(code))}>
          {codeField('Login code')}
          {submit('Log in', 'Logging in…')}
        </form>
      </>
    ),
    conflict: () =>
      login?.replaces && (
        <>
          <dl className={styles.keys}>
            <div>
              <KeyAvatar value={login.address} size={40} />
              <dt>Your account’s key</dt>
              <dd>{tail(login.address)}</dd>
            </div>
            <div>
              <KeyAvatar value={login.replaces} size={40} />
              <dt>The key here now</dt>
              <dd>{tail(login.replaces)}</dd>
            </div>
          </dl>
          <p>If you go on, you post with your account’s key. The other one is kept under You, where you can save it or delete it.</p>
          <form onSubmit={(event) => void run(event, () => loggedIn(login))}>
            <div className={styles.buttons}>
              {submit('Use my account’s key', 'Switching…')}
              <button type='button' className='button button-quiet' disabled={busy} onClick={close}>
                Keep the key here
              </button>
            </div>
          </form>
        </>
      ),
    key: () => (
      <>
        <p>Post with a Bitsocial key you already have. It needs no account and stays in this browser.</p>
        <form
          onSubmit={(event) =>
            void run(event, async () => {
              bringKey(key);
              setKey('');
              await ready();
              close();
            })
          }
        >
          <PasswordField
            label='Private key'
            value={key}
            onChange={setKey}
            autoComplete='off'
            help='From your PKC key file or a key you saved here. Use it only on a site you trust.'
            disabled={busy}
          />
          {address && <p className={styles.note}>The key here now, {tail(address)}, is kept under You.</p>}
          {submit('Use this key', 'Checking…')}
        </form>
        <p className={styles.note}>If you run your own node, open a model’s discussion settings and connect to it there. Posting through it needs no account.</p>
        <p className={styles.other}>
          <button type='button' disabled={busy} onClick={() => go('signup')}>
            Create an account
          </button>
          <button type='button' disabled={busy} onClick={() => go('login')}>
            Log in
          </button>
        </p>
      </>
    ),
    save: () => (
      <>
        <p role='status'>
          You’re signed up as <strong>{email}</strong>.{waiting === 'post' && ' Your post is on its way.'}
          {waiting === 'vote' && ' Your vote is on its way.'}
        </p>
        <div className={styles.key}>
          <KeyAvatar value={address} size={48} />
          <p>Your key signs everything you post. If you forget your password, a copy of this key is the only way back in.</p>
        </div>
        {file ? (
          <p role='status'>Saved as {file}. Keep it private: anyone who has it can post as you.</p>
        ) : (
          <p className={styles.note}>The file is not encrypted. Keep it somewhere private, such as a password manager.</p>
        )}
        <div className={styles.buttons}>
          {file ? (
            <button type='button' className='button button-primary' onClick={close}>
              Done
            </button>
          ) : (
            <>
              <button
                type='button'
                className='button button-primary'
                onClick={() => {
                  const saved = savedKey();
                  if (saved) setFile(saveKeyFile(saved));
                }}
              >
                Save my key
              </button>
              <button type='button' className='button button-quiet' onClick={close}>
                Later
              </button>
            </>
          )}
        </div>
      </>
    ),
  };

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby='account-title'
      onClose={({ currentTarget }) => {
        if (currentTarget.open) return;
        canceled.abort();
        // A login nobody accepted must not stay open at the service.
        if (login) void login.cancel();
        onClose();
      }}
    >
      <div className={styles.head}>
        <h2 id='account-title' ref={title} tabIndex={-1}>
          {view === 'signup' && waiting ? `Sign up to ${waiting}` : titles[view]}
        </h2>
        <button type='button' className={styles.close} aria-label='Close' onClick={close}>
          <CrossIcon size={20} />
        </button>
      </div>
      {/* Keyed, so one step's fields and their errors never carry over to the next. */}
      <Fragment key={view}>{views[view]()}</Fragment>
      <p className={styles.problem} role='alert'>
        {problem}
      </p>
    </dialog>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: (id: string) => ReactNode }) {
  const id = `account-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {help && <p id={`${id}-help`}>{help}</p>}
    </div>
  );
}

type PasswordFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'new-password' | 'current-password' | 'off';
  minLength?: number;
  help?: string;
  disabled: boolean;
};
// A typo in a password that cannot be reset is costly, so it can be read before it is used.
function PasswordField({ label, value, onChange, autoComplete, minLength, help, disabled }: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} help={help}>
      {(id) => (
        <div className={styles.secret}>
          <input
            id={id}
            type={shown ? 'text' : 'password'}
            name={autoComplete === 'off' ? 'privateKey' : 'password'}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            autoComplete={autoComplete}
            autoCapitalize='none'
            spellCheck={false}
            minLength={minLength}
            aria-describedby={help && `${id}-help`}
            required
            disabled={disabled}
          />
          <button type='button' aria-pressed={shown} aria-label={`Show ${label.toLowerCase()}`} onClick={() => setShown(!shown)}>
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
      )}
    </Field>
  );
}
