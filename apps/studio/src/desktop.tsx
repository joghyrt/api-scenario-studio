import { useEffect, useRef, useState } from 'react';
import { text } from './text.js';

export type ThemePreference = 'system' | 'light' | 'dark';
type WorkspaceAction = 'open' | 'create' | 'checkout' | 'replay';
export type DesktopDeparture = 'clean' | 'draft' | 'saving' | 'uncertain';

interface DesktopBridge {
  workspace(action: WorkspaceAction): void;
  theme(): Promise<unknown>;
  setTheme(theme: ThemePreference): void;
  onDeparture(status: () => DesktopDeparture): () => void;
  onSettings(callback: () => void): () => void;
}

declare global {
  interface Window { studioDesktop?: DesktopBridge }
}

export const desktop = window.studioDesktop;

export function useDesktopSettings() {
  const [theme, setTheme] = useState<ThemePreference>('system');
  const settings = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (desktop === undefined) return;
    desktop.theme().then((value) => {
      if (value === 'light' || value === 'dark' || value === 'system') setTheme(value);
    }).catch(() => undefined);
    return desktop.onSettings(() => { settings.current?.showModal(); });
  }, []);
  function choose(theme: ThemePreference) {
    setTheme(theme);
    desktop?.setTheme(theme);
  }
  return { theme, choose, settings };
}

export function DesktopLauncher() {
  return <section className="workspace-view">
    <header className="page-heading"><h1>{text.desktop.choose}</h1></header>
    <div className="panel panel-body edit-actions">
      <button className="button" type="button" onClick={() => desktop?.workspace('open')}>{text.desktop.open}</button>
      <button className="button" type="button" onClick={() => desktop?.workspace('create')}>{text.desktop.create}</button>
      <button className="button" type="button" onClick={() => desktop?.workspace('checkout')}>{text.desktop.checkout}</button>
      <button className="button" type="button" onClick={() => desktop?.workspace('replay')}>{text.desktop.replay}</button>
    </div>
    <div className="desktop-launcher-notices"><DesktopLicenses /></div>
  </section>;
}

export function DesktopLicenses() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [licenses, setLicenses] = useState('');
  function open() {
    dialog.current?.showModal();
    fetch('/third-party-licenses.txt', { credentials: 'omit', redirect: 'error' }).then((response) => {
      if (!response.ok) throw new Error();
      return response.text();
    }).then(setLicenses).catch(() => setLicenses(text.desktop.licensesError));
  }
  return <>
    <button className="button quiet" type="button" onClick={open}>{text.licenses}</button>
    <dialog ref={dialog} className="edit-dialog" aria-label={text.licenses}>
      <h2>{text.licenses}</h2><pre className="desktop-licenses">{licenses}</pre>
      <button className="button" type="button" onClick={() => dialog.current?.close()}>{text.desktop.done}</button>
    </dialog>
  </>;
}
