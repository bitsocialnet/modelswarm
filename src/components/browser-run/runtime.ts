import { Wllama, type ResultTimings } from '@wllama/wllama';
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url';
import compatibilityUrl from '@wllama/wllama-compat/wasm/wllama.wasm?url';
import { browserReport } from '../../lib/browser-run';

export async function loadQwen(weights: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const model = new Wllama({ default: wasmUrl }, { suppressNativeLog: true });
  // Safari needs a different WASM build. Both versions stay on this host.
  model.setCompat({ wasm: compatibilityUrl });
  const unload = () => void model.exit().catch(() => {});
  signal.addEventListener('abort', unload, { once: true });
  try {
    await model.loadModel([weights], { n_threads: 1, n_gpu_layers: 0, rpc_workers: 0, n_ctx: 1024 });
    signal.throwIfAborted();
  } catch (error) {
    // An abort during file inspection can precede creation of the worker.
    signal.removeEventListener('abort', unload);
    unload();
    throw error;
  }

  return async (prompt: string, onText: (answer: string) => void) => {
    signal.throwIfAborted();
    let answer = '';
    let timings: ResultTimings | undefined;
    await model.createChatCompletion({
      messages: [{ role: 'user', content: prompt }],
      stream: true,
      abortSignal: signal,
      temperature: 0,
      max_tokens: 64,
      onData(chunk) {
        if (signal.aborted) return;
        const text = chunk.choices[0]?.delta.content;
        if (text) {
          answer += text;
          onText(answer);
        }
        if (chunk.timings) timings = chunk.timings;
      },
    });
    signal.throwIfAborted();
    if (!answer.trim()) throw new Error('No answer');
    return browserReport(Wllama.getLibllamaVersion(), model.getLoadedContextInfo().n_ctx, timings);
  };
}
