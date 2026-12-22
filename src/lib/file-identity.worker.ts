import { fileIdentity } from './file-identity';

globalThis.onmessage = async (event: MessageEvent<File>) => {
  try {
    const identity = await fileIdentity(event.data, (percent) => globalThis.postMessage({ percent }));
    globalThis.postMessage(identity);
  } catch {
    globalThis.postMessage({ error: true });
  }
};
