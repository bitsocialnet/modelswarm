import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { RunSettings } from '../../../desktop/api';
import { isDesktop, isMacApp } from '../../lib/desktop';
import type { Memory } from '../../lib/model-fit';

type Kind = Memory['kind'];
type Device = { kind: Kind; capacities: Partial<Record<Kind, string>>; chip?: string; error?: boolean; noCard?: boolean };
const DeviceContext = createContext<[Device, Dispatch<SetStateAction<Device>>] | null>(null);

// Keep the user's budget when moving between comparison, file and report pages.
// A fresh tab starts empty. No hardware information goes in a link or storage.
export function MemoryProvider({ children }: { children: ReactNode }) {
  const state = useState<Device>(() => ({ kind: isMacApp() ? 'unified' : 'gpu', capacities: {} }));
  return <DeviceContext value={state}>{children}</DeviceContext>;
}

export function useDeviceMemory(layers?: RunSettings['gpuLayers']) {
  const device = useContext(DeviceContext);
  if (!device) throw new Error('Memory controls need a MemoryProvider');
  const [{ kind: preferred, capacities, chip, error, noCard }, setDevice] = device;
  // A CPU-only replay cannot spend VRAM. Restore that pool's own capacity.
  // Without a graphics card, automatic layers also run on the processor.
  const onProcessor = layers === 0 || (noCard && layers === 'auto');
  const kind = preferred === 'unified' || layers === undefined ? preferred : onProcessor ? 'cpu' : 'gpu';
  const capacity = capacities[kind] ?? '';
  const gib = Number(capacity);
  const memory: Memory | undefined = gib >= 1 && gib <= 4096 && Number.isInteger(gib) ? { kind, gib } : undefined;
  const notice = error ? 'Couldn’t detect your hardware. Enter memory manually.' : capacity && !memory ? 'Enter 1–4,096 whole GiB.' : '';
  const select = (value: Kind) => setDevice({ kind: value, capacities });
  const enter = (value: string) => setDevice({ kind, capacities: { ...capacities, [kind]: value }, noCard });
  async function detect() {
    try {
      const hw = await window.modelSwarmDesktop!.hardware();
      // Settings that keep a run off the graphics card need the computer's memory instead.
      const capacities = { cpu: String(hw.ram), [hw.kind]: String(hw.gib) };
      setDevice((previous) => ({ kind: hw.kind, capacities: { ...previous.capacities, ...capacities }, chip: hw.chip, noCard: hw.kind === 'cpu' }));
    } catch {
      setDevice((previous) => ({ ...previous, error: true }));
    }
  }
  // A graphics card's name does not belong beside the computer's memory.
  return { kind, capacity, memory, chip: kind === preferred ? chip : undefined, notice, select, enter, detect };
}

type Fields = { device: ReturnType<typeof useDeviceMemory>; onSelect?: (kind: Kind) => void; children?: ReactNode };

export function MemoryControls({ device, onSelect, children }: Fields) {
  return (
    <>
      <label>
        Memory
        <select
          value={device.kind}
          onChange={(e) => {
            const next = e.target.value as Kind;
            device.select(next);
            onSelect?.(next);
          }}
        >
          <option value='unified'>Unified memory</option>
          <option value='gpu'>GPU memory</option>
          <option value='cpu'>CPU memory</option>
        </select>
      </label>
      <label>
        Total GiB
        <input
          type='number'
          min={1}
          max={4096}
          step={1}
          inputMode='numeric'
          placeholder='e.g. 16'
          value={device.capacity}
          onChange={(e) => device.enter(e.target.value)}
        />
      </label>
      {children}
      {isDesktop() && (
        <button type='button' className='button button-small' onClick={() => void device.detect()}>
          Detect my hardware
        </button>
      )}
    </>
  );
}
