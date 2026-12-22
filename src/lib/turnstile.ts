// Cloudflare's sign-up check, for account services that ask for it. The script loads only when someone signs up.
const script = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const loadLimit = 15_000;
const answerLimit = 30_000;
/** Once Cloudflare asks the person to do something, they get longer. */
const personLimit = 120_000;

type Turnstile = { render(container: HTMLElement, options: Record<string, unknown>): string | null | undefined; remove(widget: string): void };
const loaded = () => (window as Window & { turnstile?: Turnstile }).turnstile;
let loading: Promise<Turnstile> | undefined;

function load(): Promise<Turnstile> {
  const ready = loaded();
  if (ready) return Promise.resolve(ready);
  return (loading ??= new Promise<Turnstile>((resolve, reject) => {
    const element = document.createElement('script');
    const timer = setTimeout(() => settle(), loadLimit);
    function settle() {
      clearTimeout(timer);
      const api = loaded();
      if (api) return resolve(api);
      element.remove();
      loading = undefined;
      reject(new Error('The sign-up check did not load.'));
    }
    element.addEventListener('load', settle);
    element.addEventListener('error', settle);
    element.src = script;
    document.head.append(element);
  }));
}

/** Returns a single-use answer. `container` stays empty unless Cloudflare wants to show a question. */
export async function solveTurnstile(sitekey: string, container: HTMLElement, signal: AbortSignal): Promise<string> {
  let widget: string | null | undefined;
  let turnstile: Turnstile | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  try {
    const api = (turnstile = await load());
    signal.throwIfAborted();
    return await new Promise<string>((resolve, reject) => {
      const fail = () => reject(new Error('The sign-up check did not pass.'));
      const failed = () => (fail(), true);
      const within = (limit: number) => {
        clearTimeout(timer);
        timer = setTimeout(fail, limit);
      };
      stop = fail;
      signal.addEventListener('abort', fail, { once: true });
      within(answerLimit);
      widget = api.render(container, {
        sitekey,
        action: 'signup',
        appearance: 'interaction-only',
        theme: 'dark',
        retry: 'never',
        'refresh-expired': 'never',
        'response-field': false,
        callback: (token: string) => (token ? resolve(token) : fail()),
        'error-callback': failed,
        'expired-callback': fail,
        'timeout-callback': fail,
        'unsupported-callback': fail,
        'before-interactive-callback': () => within(personLimit),
      });
      if (!widget) fail();
    });
  } catch (error) {
    throw signal.aborted ? error : Object.assign(new Error('The sign-up check did not pass.'), { code: 'antispam_failed' });
  } finally {
    clearTimeout(timer);
    if (stop) signal.removeEventListener('abort', stop);
    if (widget) turnstile?.remove(widget);
    container.replaceChildren();
  }
}
