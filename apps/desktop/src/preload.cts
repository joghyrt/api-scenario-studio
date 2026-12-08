// Electron's sandboxed preload loader exposes only its CommonJS electron module.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Sandboxed preloads cannot use the ESM loader.
import electron = require('electron');

const { contextBridge, ipcRenderer } = electron;

type Theme = 'system' | 'light' | 'dark';
type Action = 'open' | 'create' | 'checkout' | 'replay';

async function theme(): Promise<unknown> {
  const value: unknown = await ipcRenderer.invoke('desktop:theme');
  return value;
}

contextBridge.exposeInMainWorld('studioDesktop', {
  workspace: (action: Action): void => { ipcRenderer.send('desktop:workspace', action); },
  theme,
  setTheme: (theme: Theme): void => { ipcRenderer.send('desktop:theme', theme); },
  dirty: (dirty: boolean): void => { ipcRenderer.send('desktop:dirty', dirty); },
  onSettings: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on('desktop:settings', listener);
    return () => { ipcRenderer.removeListener('desktop:settings', listener); };
  },
});
