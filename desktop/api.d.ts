export type RunMetrics = {
  hardware: string;
  runtime: string;
  context_tokens: number;
  peak_memory_gib: number;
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
  sharing?: CacheSharing;
  id: string;
  phase: 'unavailable' | 'checking' | 'idle' | 'downloading' | 'pausing' | 'paused' | 'ready' | 'running';
  completed: number;
  total: number;
  seed: 'off' | 'starting' | 'on' | 'stopping';
  uploaded: number;
  error?: string;
  result?: { run: number; answer: string; metrics: RunMetrics };
};

export type DesktopAction =
  | { action: 'select' | 'download' | 'reveal'; id: string }
  | { action: 'run'; id: string; prompt: string; peers: boolean }
  | { action: 'pause' }
  | { action: 'scan-cache' | 'stop-cache' }
  | ({ action: 'share-cache' } & CacheSelection)
  | { action: 'seed'; enabled: boolean };

export type ModelSwarmDesktop = {
  send: (action: DesktopAction) => void;
  subscribe: (callback: (state: DesktopState) => void) => () => void;
};
