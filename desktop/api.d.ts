export type RunSettings = { context: number; gpuLayers: 'auto' | number; cacheType: 'f16' | 'q8_0' | 'q4_0' };
export type HubTarget = { repo: string; revision: string; path: string; bytes: number };
export type Sample = 'planet-v2' | 'planet-v1' | 'inventory-v1';
export type RunVerdict = 'works' | 'crashes' | 'out-of-memory' | 'context-limit' | 'timed-out' | 'no-output' | 'runtime-error';
export type RunMetrics = {
  hardware: string;
  runtime: string;
  context_tokens: number;
  profile: {
    backend?: 'CPU' | 'CUDA' | 'Metal' | 'Vulkan' | 'ROCm' | 'SYCL';
    threads?: number;
    offloaded_layers?: number;
    effective_context?: number;
    sample_match?: boolean;
    workload?: Sample;
    gpu_layers: number | 'auto';
    cache_type: RunSettings['cacheType'];
    prompt_tokens?: number;
    generation_steps?: number;
    max_tokens: number;
    temperature: number;
    reasoning: 'off';
  };
  peak_memory_gib?: number;
  prompt_tokens_per_second?: number;
  generation_tokens_per_second?: number;
};

export type CacheMatch = { id: string; name: string; bytes: number; source: string; license: string; seeders?: number | null; observedAt?: string };
export type CacheSelection = { ids: string[]; uploadMiB: number; storageGiB: number; auto?: boolean; preserve?: boolean };
export type CacheActivity = {
  active: CacheMatch[];
  swarms: number;
  fetching?: string;
  failed: number;
  downloaded: number;
  scanning: boolean;
  checking: boolean;
};
export type CacheSharing = {
  phase: 'scanning' | 'ready' | 'checking' | 'on' | 'stopping' | 'failed';
  blocked?: boolean;
  activity?: CacheActivity;
  matches: CacheMatch[];
  selection?: CacheSelection;
  uploaded: number;
  error?: string;
};

export type DesktopState = {
  attempt: number;
  target?: HubTarget;
  sharing?: CacheSharing;
  id: string;
  phase: 'unavailable' | 'checking' | 'idle' | 'downloading' | 'pausing' | 'paused' | 'ready' | 'running';
  completed: number;
  total: number;
  seed: 'off' | 'starting' | 'on' | 'stopping';
  uploaded: number;
  error?: string;
  piecesRoot?: string;
  unit?: 'bytes' | 'pieces';
  source?: string;
  result?: { run: number; answer: string; metrics: RunMetrics; verdict?: RunVerdict };
};

export type DesktopAction =
  | { action: 'select'; id: string; target?: HubTarget }
  | { action: 'download' | 'reveal'; id: string }
  | { action: 'run'; id: string; prompt: string; peers: boolean; settings?: RunSettings; reuse?: boolean; download?: boolean; expectedRoot?: string }
  | { action: 'pause' }
  | { action: 'scan-cache' | 'stop-cache' }
  | ({ action: 'share-cache' } & CacheSelection)
  | { action: 'seed'; enabled: boolean };

// gib is the memory that limits a normal run, ram what a run on the processor alone can use.
export type Hardware = { kind: 'unified' | 'gpu' | 'cpu'; chip: string; gib: number; ram: number };

export type ModelSwarmDesktop = {
  available: (saved: string[]) => Promise<Record<string, number>>;
  hardware: () => Promise<Hardware>;
  platform: string;
  send: (action: DesktopAction) => void;
  subscribe: (callback: (state: DesktopState) => void) => () => void;
};
