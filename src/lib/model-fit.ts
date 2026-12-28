import probes from '../../cli/src/modelswarm/delivery.json' with { type: 'json' };
import type { RunSettings } from '../../desktop/api.d.ts';
import { type HubFile, mtpName } from './hub.ts';

export const contexts = [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072];
export const defaults: RunSettings = { context: 2048, gpuLayers: 'auto', cacheType: 'f16' };
export type Memory = { kind: 'unified' | 'gpu' | 'cpu'; gib: number };
// Hub repository ids accept aliases with different casing. Paths remain case-sensitive.
function probeUrl(url: string) {
  return url.replace(/^https:\/\/huggingface\.co\/[^/]+(?:\/[^/]+)?(?=\/resolve\/[a-f0-9]{40}\/)/, (prefix) => prefix.toLowerCase());
}
const byUrl = new Map(probes.map((p) => [probeUrl(p.url), p]));
export function deliveryFor(file: HubFile) {
  const probe = byUrl.get(probeUrl(file.https));
  return probe?.sha256 === file.sha256 && probe.bytes === file.bytes ? probe : undefined;
}

// llama.cpp b13171 pads to 256 cells. For one sequence its default
// micro-batch adds up to 512 cells to the local attention window.
const cells = (count: number) => Math.ceil(count / 256) * 256;

export function estimate(file: HubFile, settings: RunSettings) {
  const probe = deliveryFor(file);
  const gib = 2 ** 30;
  // F16 is 2 bytes/value. Quantized blocks store a half-precision scale per 32 values.
  const ratio = { f16: 1, q8_0: 34 / 64, q4_0: 18 / 64 }[settings.cacheType];
  const weights = file.bytes / gib;
  const globalBytes = (probe?.kvBytesPerToken ?? 131072) * cells(settings.context);
  const localBytes = (probe?.windowBytesPerToken ?? 0) * cells(Math.min(settings.context, (probe?.windowTokens ?? 0) + 512));
  const kv = ((globalBytes + localBytes) * ratio) / gib;
  // Recurrent states stay F32 even with quantized keys and values.
  const recurrent = (probe?.recurrentBytes ?? 0) / gib;
  const required = weights + kv + recurrent + Math.max(0.5, weights * 0.1);
  return { required, kv, recurrent, rough: !probe?.kvBytesPerToken, maxContext: probe?.maxContext };
}

export function memoryBudget(memory: Memory) {
  // macOS keeps part of unified memory from the GPU: about a third up to 36 GiB
  // and a quarter above. The CLI asks Metal for the exact limit instead.
  if (memory.kind === 'unified') return memory.gib * (memory.gib <= 36 ? 2 / 3 : 3 / 4);
  // Leave headroom for the OS on shared memory and for allocations outside llama.cpp.
  return Math.max(0, memory.gib - (memory.kind === 'gpu' ? Math.max(0.5, memory.gib * 0.05) : Math.max(2, memory.gib * 0.2)));
}

export function recommend(files: HubFile[], memory: Memory, settings: RunSettings) {
  const budget = memoryBudget(memory);
  const fit = (f: HubFile, context: number) => {
    const { required, maxContext } = estimate(f, { ...settings, context });
    return required <= budget && (!maxContext || context <= maxContext);
  };
  // Match cli/src/modelswarm/fit.py. A larger custom variant of the same
  // precision need not displace a common format such as Q8_0.
  const ranked = files.map((file) => {
    const variant = /(?:^|[/._-])(?:UD[-_])?(I?Q([4568])(?:_[a-z0-9]+)+)\.gguf$/i.exec(file.path.replace(/(?:[._-]mtp)?(?:-\d{5}-of-\d{5})?(?=\.gguf$)/i, ''));
    const common = !!variant && ['Q4_K_M', 'Q5_K_M', 'Q6_K', 'Q8_0'].includes(variant[1].toUpperCase());
    // An MTP head makes a file larger at the same precision. That must not beat the plain file.
    return { file, bits: Number(variant?.[2] ?? 0), common, plain: !mtpName.test(file.path) };
  });
  ranked.sort((a, b) => b.bits - a.bits || Number(b.common) - Number(a.common) || Number(b.plain) - Number(a.plain) || b.file.bytes - a.file.bytes);
  for (const context of [settings.context, ...contexts.filter((c) => c < settings.context).reverse()]) {
    const file = ranked.find((item) => fit(item.file, context))?.file;
    if (file) return { file, context, budget };
  }
  return { budget };
}

export function settingsFromLink(params: URLSearchParams): RunSettings | undefined {
  const raw = params.get('ctx');
  const context = Number(raw);
  if (String(context) !== raw || !Number.isInteger(context) || context < 512 || context > 131072) return;
  const gpu = params.get('gpu');
  const cacheType = params.get('kv');
  if (
    !['ctx', 'gpu', 'kv'].every((key) => params.getAll(key).length === 1) ||
    !gpu ||
    (gpu !== 'auto' && (!/^(0|[1-9]\d{0,2})$/.test(gpu) || Number(gpu) > 256)) ||
    (cacheType !== 'f16' && cacheType !== 'q8_0' && cacheType !== 'q4_0')
  )
    return;
  return { context, gpuLayers: gpu === 'auto' ? 'auto' : Number(gpu), cacheType };
}

// Share only a fixed set of structured options. Prompts, reports and hardware stay local.
export function sampleFromLink(params: URLSearchParams) {
  const sample = params.get('sample');
  return params.getAll('sample').length === 1 && (sample === 'inventory-v1' || sample === 'planet-v1') ? sample : undefined;
}

export function settingsPage(page: string, settings: RunSettings, sample?: 'inventory-v1' | 'planet-v1') {
  const [route, query] = page.slice(1).split('#')[0].split('?');
  const params = new URLSearchParams(query);
  if (sample) params.set('sample', sample);
  else params.delete('sample');
  params.set('ctx', String(settings.context));
  params.set('gpu', String(settings.gpuLayers));
  params.set('kv', settings.cacheType);
  return '#' + route + '?' + params.toString();
}
