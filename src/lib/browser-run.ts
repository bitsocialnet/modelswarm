import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { rateLimited } from './hub.ts';
import type { RunReportInput } from './run-report.ts';

export class ModelFileError extends Error {}

// Both sources pass through the same size limit and digest. Wllama gets the exact
// verified bytes, even if a file on disk is subsequently replaced.
export async function verifiedWeights(
  source: Blob | string,
  expected: { size: number; sha256: string },
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<Blob> {
  signal.throwIfAborted();
  const mismatch = 'This file does not match the signed Qwen release. Choose the Q4_K_M file or download it here.';
  if (typeof source !== 'string' && source.size !== expected.size) throw new ModelFileError(mismatch);
  const request = { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' } as const;
  const response = typeof source === 'string' ? await fetch(source, request) : new Response(source);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new ModelFileError(rateLimited(response) ?? 'Could not download Qwen. Try again or choose a local GGUF.');
  }

  const hash = sha256.create();
  // Some File streams deliver the full file at once. Yield between large blocks
  // so the UI can paint progress and handle Cancel while the digest is running.
  const blockSize = 4 * 1024 * 1024;
  let received = 0;
  let lastPercent = -1;
  const checked = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      async transform(chunk, output) {
        if (received + chunk.byteLength > expected.size) throw new ModelFileError(mismatch);
        for (let offset = 0; offset < chunk.byteLength; offset += blockSize) {
          if (offset) await new Promise<void>((resolve) => setTimeout(resolve, 0));
          signal.throwIfAborted();
          const block = chunk.subarray(offset, offset + blockSize);
          received += block.byteLength;
          hash.update(block);
          output.enqueue(block);
          const percent = Math.floor((received * 100) / expected.size);
          if (percent !== lastPercent) progress(percent);
          lastPercent = percent;
        }
      },
    }),
    { signal },
  );
  const blob = await new Response(checked).blob();
  signal.throwIfAborted();
  if (blob.size !== expected.size || bytesToHex(hash.digest()) !== expected.sha256) throw new ModelFileError(mismatch);
  return blob;
}

type Timings = { prompt_per_second: number; predicted_per_second: number };

export function browserReport(version: string, context: number, timings?: Timings): RunReportInput {
  const report: RunReportInput = {
    hardware: 'CPU (1 thread)',
    runtime: `wllama / llama.cpp ${version}`,
    context_tokens: context,
    verdict: 'works',
  };
  if (timings) {
    const { prompt_per_second: prompt, predicted_per_second: generation } = timings;
    if (Number.isFinite(prompt) && prompt > 0) report.prompt_tokens_per_second = Number(prompt.toFixed(2));
    if (Number.isFinite(generation) && generation > 0) report.generation_tokens_per_second = Number(generation.toFixed(2));
  }
  return report;
}
