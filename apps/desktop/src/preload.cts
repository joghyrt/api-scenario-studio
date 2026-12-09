// Electron's sandboxed preload loader exposes only its CommonJS electron module.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Sandboxed preloads cannot use the ESM loader.
import electron = require('electron');

const { contextBridge, ipcRenderer } = electron;

type Theme = 'system' | 'light' | 'dark';
type Action = 'open' | 'create' | 'checkout' | 'replay';
type Departure = 'clean' | 'draft' | 'saving' | 'uncertain';

async function theme(): Promise<unknown> {
  const value: unknown = await ipcRenderer.invoke('desktop:theme');
  return value;
}

contextBridge.exposeInMainWorld('studioDesktop', {
  workspace: (action: Action): void => { ipcRenderer.send('desktop:workspace', action); },
  theme,
  setTheme: (theme: Theme): void => { ipcRenderer.send('desktop:theme', theme); },
  onDeparture: (status: () => Departure): (() => void) => {
    let held: { id: string; elements: HTMLElement[] } | undefined;
    function unlock() {
      for (const element of held?.elements ?? []) element.inert = false;
      held = undefined;
    }
    const hold = (_event: unknown, id: string) => {
      if (held !== undefined) return;
      // Modal dialogs escape inherited inertness, so freeze open dialogs too.
      const elements = [document.documentElement, ...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]
        .filter((element) => !element.inert);
      for (const element of elements) element.inert = true;
      held = { id, elements };
      ipcRenderer.send('desktop:departure-state', id, status());
    };
    const release = (_event: unknown, id: string) => { if (held?.id === id) unlock(); };
    ipcRenderer.on('desktop:hold-departure', hold);
    ipcRenderer.on('desktop:release-departure', release);
    return () => {
      ipcRenderer.removeListener('desktop:hold-departure', hold);
      ipcRenderer.removeListener('desktop:release-departure', release);
      unlock();
    };
  },
  onSettings: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on('desktop:settings', listener);
    return () => { ipcRenderer.removeListener('desktop:settings', listener); };
  },
});
