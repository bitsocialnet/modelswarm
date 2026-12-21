import type { RunMetrics, RunVerdict } from '../../desktop/api.d.ts';

export type RunProfile = RunMetrics['profile'];
export type RunReportFile = { path: string; sha256: string; pieces_root: string; quantization: string };
export type RunReportInput = {
  hardware: string;
  runtime: string;
  verdict: RunVerdict | 'slow';
  context_tokens?: number;
  prompt_tokens_per_second?: number;
  generation_tokens_per_second?: number;
  peak_memory_gib?: number;
  note?: string;
  profile?: RunProfile;
};

const schema = 'modelswarm.run-report.v0';
const profiledSchema = 'modelswarm.run-report.v1';
const profileFields = new Set([
  'effective_context',
  'offloaded_layers',
  'threads',
  'backend',
  'sample_match',
  'workload',
  'gpu_layers',
  'cache_type',
  'max_tokens',
  'temperature',
  'reasoning',
  'prompt_tokens',
  'generation_steps',
]);
const metrics = ['context_tokens', 'prompt_tokens_per_second', 'generation_tokens_per_second', 'peak_memory_gib'] as const;
const fields = new Set(['schema', 'files', 'quantization', 'hardware', 'runtime', 'verdict', 'note', ...metrics]);
const verdicts = new Set<unknown>(['works', 'slow', 'out-of-memory', 'crashes']);
const failures = new Set<unknown>(['context-limit', 'timed-out', 'no-output', 'runtime-error']);
const digest = /^[a-f0-9]{64}$/;
const byteLength = (text: string) => new TextEncoder().encode(text).length;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

function requiredText(value: unknown, label: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit || /[\uD800-\uDFFF]/u.test(value)) {
    throw new Error(`Enter ${label} (1–${limit} characters).`);
  }
  return value.trim();
}

// This revision covers the reproducible desktop presets. Unknown settings, arbitrary prompts
// and partially valid profiles must never be turned into runnable links.
function readProfile(value: unknown, verdict: RunReportInput['verdict'], context?: number): RunProfile {
  const bounded = (v: unknown, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
  if (
    !isObject(value) ||
    !context ||
    context < 512 ||
    context > 131072 ||
    Object.keys(value).some((name) => !profileFields.has(name)) ||
    (value.gpu_layers !== 'auto' && !bounded(value.gpu_layers, 256)) ||
    (value.cache_type !== 'f16' && value.cache_type !== 'q8_0' && value.cache_type !== 'q4_0') ||
    (value.workload !== undefined && value.workload !== 'planet-v1' && value.workload !== 'inventory-v1') ||
    (value.sample_match !== undefined && (typeof value.sample_match !== 'boolean' || !value.workload || (verdict !== 'works' && verdict !== 'slow'))) ||
    (value.backend !== undefined && (typeof value.backend !== 'string' || !['Metal', 'CPU', 'CUDA', 'Vulkan', 'ROCm', 'SYCL'].includes(value.backend))) ||
    (value.effective_context !== undefined && (!bounded(value.effective_context, 1048576) || !value.effective_context)) ||
    (value.threads !== undefined && (!bounded(value.threads, 65536) || !value.threads)) ||
    (value.offloaded_layers !== undefined && (!bounded(value.offloaded_layers, 65536) || value.backend === 'CPU')) ||
    value.temperature !== 0 ||
    value.max_tokens !== 128 ||
    value.reasoning !== 'off' ||
    (value.prompt_tokens !== undefined && !bounded(value.prompt_tokens, verdict === 'context-limit' ? 131072 : context)) ||
    (value.generation_steps !== undefined && !bounded(value.generation_steps, value.max_tokens))
  ) {
    throw new Error('Invalid run settings. Check the context length or remove the settings.');
  }
  return {
    gpu_layers: value.gpu_layers as RunProfile['gpu_layers'],
    cache_type: value.cache_type,
    max_tokens: value.max_tokens,
    temperature: value.temperature,
    reasoning: value.reasoning,
    ...(value.backend !== undefined ? { backend: value.backend as RunProfile['backend'] } : {}),
    ...(value.threads !== undefined ? { threads: value.threads as number } : {}),
    ...(value.effective_context !== undefined ? { effective_context: value.effective_context as number } : {}),
    ...(value.offloaded_layers !== undefined ? { offloaded_layers: value.offloaded_layers as number } : {}),
    ...(value.sample_match !== undefined ? { sample_match: value.sample_match } : {}),
    ...(value.workload !== undefined ? { workload: value.workload } : {}),
    ...(value.prompt_tokens !== undefined ? { prompt_tokens: value.prompt_tokens as number } : {}),
    ...(value.generation_steps !== undefined ? { generation_steps: value.generation_steps as number } : {}),
  };
}

export function describeProfile(profile: RunProfile) {
  const workload = profile.workload === 'planet-v1' ? 'Planet sample' : profile.workload === 'inventory-v1' ? 'Inventory sample' : 'Custom prompt omitted';
  return [
    workload,
    profile.sample_match !== undefined && (profile.sample_match ? 'expected words present' : 'expected words missing'),
    profile.prompt_tokens !== undefined && profile.prompt_tokens + ' prompt tokens',
    profile.generation_steps !== undefined && profile.generation_steps + ' decode steps',
    profile.backend,
    profile.threads && profile.threads + ' threads',
    profile.effective_context !== undefined && profile.effective_context + ' allocated tokens',
    'GPU layers ' + profile.gpu_layers,
    profile.offloaded_layers !== undefined && profile.offloaded_layers + ' layers offloaded',
    profile.cache_type.toUpperCase() + ' cache',
    'temperature ' + profile.temperature,
    'up to ' + profile.max_tokens + ' new tokens',
    'reasoning off',
  ]
    .filter(Boolean)
    .join(' · ');
}

function readMeasurements(value: Record<string, unknown>): RunReportInput {
  const hardware = requiredText(value.hardware, 'your hardware', 200);
  const runtime = requiredText(value.runtime, 'the runtime and version', 200);
  if (!verdicts.has(value.verdict) && !failures.has(value.verdict)) throw new Error('Select a run verdict.');
  const report: RunReportInput = { hardware, runtime, verdict: value.verdict as RunReportInput['verdict'] };
  for (const key of metrics) {
    const measurement = value[key];
    if (measurement === undefined) continue;
    if (typeof measurement !== 'number' || !Number.isFinite(measurement) || measurement < 0) {
      throw new Error('Measurements must be finite, nonnegative numbers.');
    }
    if (key === 'context_tokens' && (!Number.isSafeInteger(measurement) || measurement < 1)) {
      throw new Error('Context length must be a positive whole number of tokens.');
    }
    report[key] = measurement;
  }
  if (value.profile !== undefined) report.profile = readProfile(value.profile, report.verdict, report.context_tokens);
  if (value.note !== undefined && value.note !== '') report.note = requiredText(value.note, 'a note', 500);
  return report;
}

export function encodeRunReport(input: RunReportInput, file: RunReportFile): string {
  if (!digest.test(file.sha256) || !digest.test(file.pieces_root)) throw new Error('The release is missing its file hashes.');
  const path = requiredText(file.path, 'a file path', 512);
  const quantization = requiredText(file.quantization, 'the quantization', 64);
  const text = JSON.stringify({
    schema: input.profile !== undefined || failures.has(input.verdict) ? profiledSchema : schema,
    files: [{ path, pieces_root: file.pieces_root, sha256: file.sha256 }],
    quantization,
    ...readMeasurements(input),
  });
  if (byteLength(text) > 4096) throw new Error('The signed reply can hold 4,096 UTF-8 bytes. Shorten the report.');
  return text;
}

// A normal comment or an unrecognised report stays readable as the author's original text.
// Both digests identify the weights even if another mirror gives the same file a different name.
export function parseRunReport(text: string) {
  if (typeof text !== 'string' || text.length > 4096 || !text.trimStart().startsWith('{') || byteLength(text) > 4096) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (
      !isObject(value) ||
      value.schema !== (value.profile !== undefined || failures.has(value.verdict) ? profiledSchema : schema) ||
      Object.keys(value).some((key) => !fields.has(key) && key !== 'profile') ||
      value.quantization !== requiredText(value.quantization, 'the quantization', 64) ||
      !Array.isArray(value.files) ||
      value.files.length !== 1
    )
      return null;
    const file: unknown = value.files[0];
    if (
      !isObject(file) ||
      Object.keys(file).length !== 3 ||
      typeof file.sha256 !== 'string' ||
      typeof file.pieces_root !== 'string' ||
      !digest.test(file.sha256) ||
      !digest.test(file.pieces_root)
    )
      return null;
    const path = requiredText(file.path, 'a file path', 512);
    return { file: { path, sha256: file.sha256, pieces_root: file.pieces_root, quantization: value.quantization }, report: readMeasurements(value) };
  } catch {
    return null;
  }
}

export function readRunReport(text: string, expected: RunReportFile): RunReportInput | null {
  const run = parseRunReport(text);
  if (!run || typeof expected.quantization !== 'string') return null;
  const { sha256, pieces_root, quantization } = run.file;
  return sha256 === expected.sha256 && pieces_root === expected.pieces_root && quantization === expected.quantization.trim() ? run.report : null;
}

export function reportStorageKey(sha256: string) {
  return 'modelswarm.run.v0.' + sha256;
}

// Local runners send measurements only after the user asks to review them. Treat an event as untrusted input and
// check its file identity before prefilling anything. The review step never signs or publishes a report.
export function readLocalRun(detail: unknown, expected: RunReportFile): RunReportInput | null {
  if (!isObject(detail) || !isObject(detail.report) || !isObject(detail.file)) return null;
  try {
    const { sha256, pieces_root, quantization } = detail.file;
    if (sha256 !== expected.sha256 || pieces_root !== expected.pieces_root || quantization !== expected.quantization) return null;
    requiredText(detail.file.path, 'a file path', 512);
    return readRunReport(encodeRunReport(readMeasurements(detail.report), expected), expected);
  } catch {
    return null;
  }
}

export type WeightIdentity = Pick<RunReportFile, 'sha256' | 'pieces_root' | 'quantization'>;

export function reportFileFor(file: { path: string; sha256: string; piecesRoot: string; quantization: string }): RunReportFile {
  return { path: file.path, sha256: file.sha256, pieces_root: file.piecesRoot, quantization: file.quantization };
}

// Only the exporter can establish which release a file belongs to. Ignore cached threads for different bytes.
export function threadsForFile<T extends { file: RunReportFile; community: string; postCid: string }>(
  snapshot: { version: number; entries: T[] },
  expected: WeightIdentity,
) {
  if (snapshot.version !== 1) throw new Error('Unsupported run report index.');
  const threads = new Map<string, T>();
  for (const entry of snapshot.entries) {
    const { sha256, pieces_root, quantization } = entry.file;
    if (sha256 === expected.sha256 && pieces_root === expected.pieces_root && quantization === expected.quantization)
      threads.set(`${entry.community}:${entry.postCid}`, entry);
  }
  return Array.from(threads.values());
}

export function matchesRunReport(report: RunReportInput, query: string, maxPeakGiB: string) {
  if (maxPeakGiB && (report.peak_memory_gib === undefined || report.peak_memory_gib > Number(maxPeakGiB))) return false;
  const machine = `${report.hardware} ${report.runtime}`.toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => machine.includes(word));
}

export const verdictLabels: Record<RunReportInput['verdict'], string> = {
  works: 'Works',
  slow: 'Slow',
  'out-of-memory': 'Out of memory',
  crashes: 'Crashes',
  'context-limit': 'Prompt too long',
  'timed-out': 'Timed out',
  'no-output': 'No output',
  'runtime-error': 'Runtime error',
};
