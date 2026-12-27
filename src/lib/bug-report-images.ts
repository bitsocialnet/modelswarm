// Unregistered hosts can attach a public Forge Images link instead.
const hostname = typeof location === 'undefined' ? '' : location.hostname;
const registered = hostname === 'localhost' || hostname === 'modelswarm.org' || hostname.endsWith('.modelswarm.org');
export const sitekey =
  typeof location !== 'undefined' && location.protocol === 'app:'
    ? ''
    : import.meta.env.VITE_FORGE_IMAGES_TURNSTILE_SITEKEY?.trim() || (registered ? '0x4AAAAAAHEQ4EtYB5lbvlch' : '');
export const screenshotTypes = ['image/png', 'image/jpeg', 'image/webp'];
export const validScreenshots = (files: File[]) =>
  files.length <= 4 && files.every((file) => screenshotTypes.includes(file.type) && file.size > 0 && file.size <= 10_000_000);

// Drop filenames and query strings from shared links.
export const canonicalScreenshot = (value: string) => {
  const match = /^https:\/\/forgeimg\.net\/([a-f0-9]{64})(?:\/[^/?#\r\n]+)?\.(png|jpe?g|webp)(?:[?#]\S*)?$/i.exec(value.trim());
  return match ? 'https://forgeimg.net/' + match[1].toLowerCase() + '.' + match[2].toLowerCase() : undefined;
};

type Widget = {
  render: (
    target: HTMLElement,
    options: {
      sitekey: string;
      appearance: string;
      callback: (token: string) => void;
      'error-callback': () => void;
      'expired-callback': () => void;
      'timeout-callback': () => void;
      'unsupported-callback': () => void;
    },
  ) => string;
  remove: (id: string) => void;
};
let script: Promise<Widget> | undefined;
function loadWidget() {
  const api = () => (window as Window & { turnstile?: Widget }).turnstile;
  const loaded = api();
  if (loaded) return Promise.resolve(loaded);
  return (script ??= new Promise<Widget>((resolve, reject) => {
    const el = document.createElement('script');
    el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    const fail = () => {
      clearTimeout(timer);
      el.remove();
      script = undefined;
      reject(new Error('verification'));
    };
    const timer = setTimeout(fail, 15000);
    el.onload = () => {
      clearTimeout(timer);
      const widget = api();
      if (widget) resolve(widget);
      else fail();
    };
    el.onerror = fail;
    document.head.append(el);
  }));
}
async function verify(slot: HTMLElement, signal: AbortSignal) {
  const api = await loadWidget();
  signal.throwIfAborted();
  let id: string | undefined;
  let abort: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      const fail = () => reject(new Error('verification'));
      // Cover blocked frames that never invoke a callback. Allow time for an interactive check.
      timer = setTimeout(fail, 180000);
      abort = fail;
      signal.addEventListener('abort', fail, { once: true });
      id = api.render(slot, {
        sitekey,
        appearance: 'interaction-only',
        callback: resolve,
        'error-callback': fail,
        'expired-callback': fail,
        'timeout-callback': fail,
        'unsupported-callback': fail,
      });
      if (!id) fail();
    });
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
    if (id) api.remove(id);
  }
}

// Re-encode the pixels so that EXIF data and the original filename stay private.
async function imageBody(file: File) {
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas');
    // Re-encoding can increase the byte count, especially if the browser
    // falls back to PNG. Resize from the original pixels to stay under 10 MB.
    let scale = Math.min(1, 8192 / Math.max(image.width, image.height), Math.sqrt(32_000_000 / (image.width * image.height)));
    for (;;) {
      canvas.width = Math.max(1, Math.floor(image.width * scale));
      canvas.height = Math.max(1, Math.floor(image.height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file.type, 0.94));
      if (blob && blob.size > 0 && blob.size <= 10_000_000) return blob;
      if (Math.max(canvas.width, canvas.height) <= 512) throw new Error('image size');
      scale *= 0.7;
    }
  } finally {
    image.close();
  }
}
const uploaded = new WeakMap<File, string>();
export async function uploadScreenshots(files: File[], slot: HTMLElement, signal: AbortSignal) {
  if (!validScreenshots(files)) throw new Error('image size');
  const urls: string[] = [];
  // Forge issues one token per file. Only one interactive check may occupy the slot.
  for (const file of files) {
    signal.throwIfAborted();
    const cached = uploaded.get(file);
    if (cached) {
      urls.push(cached);
      continue;
    }
    const blob = await imageBody(file);
    signal.throwIfAborted();
    const body = new FormData();
    body.append('turnstile', await verify(slot, signal));
    body.append('turnstile_sitekey', sitekey);
    body.append('file', blob, 'screenshot.' + blob.type.split('/')[1]);
    signal.throwIfAborted();
    // Verification can require user input. Only time the HTTP transfer.
    const transfer = AbortSignal.any([signal, AbortSignal.timeout(300000)]);
    const response = await fetch('https://img-api.bitsocialforge.com/api/upload', {
      method: 'POST',
      body,
      signal: transfer,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error('upload');
    const data = await response.json();
    const url = typeof data?.url === 'string' ? canonicalScreenshot(data.url) : undefined;
    if (!url || !['live', 'pending'].includes(data.status)) throw new Error('upload');
    uploaded.set(file, url);
    urls.push(url);
  }
  return urls;
}
