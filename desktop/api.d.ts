export type RunMetrics = {
  hardware: string;
  runtime: string;
  context_tokens: number;
  peak_memory_gib: number;
  prompt_tokens_per_second?: number;
  generation_tokens_per_second?: number;
};

export type DesktopState = {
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
  | { action: 'seed'; enabled: boolean };

export type ModelSwarmDesktop = {
  send: (action: DesktopAction) => void;
  subscribe: (callback: (state: DesktopState) => void) => () => void;
};
