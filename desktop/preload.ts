import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopState, ModelSwarmDesktop } from './api';

const desktop: ModelSwarmDesktop = {
  available: (saved) => ipcRenderer.invoke('models:available', saved),
  hardware: () => ipcRenderer.invoke('models:hardware'),
  localCaches: process.platform === 'darwin',
  send(action) {
    ipcRenderer.send('models:action', action);
  },
  subscribe(callback) {
    // Strip the IPC event. It contains privileged Electron objects.
    const receive = (_: unknown, state: DesktopState) => callback(state);
    ipcRenderer.on('models:state', receive);
    ipcRenderer.send('models:subscribe');
    return () => {
      ipcRenderer.off('models:state', receive);
    };
  },
};
contextBridge.exposeInMainWorld('modelSwarmDesktop', desktop);
