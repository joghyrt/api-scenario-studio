import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, screen, session } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions, WebFrameMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import process from 'node:process';
import { ownBackends, startBackend } from './backend.js';
import type { Shutdown, WorkspaceAction } from './backend.js';
import { isTheme, readState, saveState } from './state.js';
import { text } from './text.js';

const scheme = 'studio-desktop';
const home = scheme + '://app/';
const resources = process.resourcesPath;
const backend = join(resources, 'backend');
const runtime = join(resources, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
const assets = new Map<string, readonly [string, string]>([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/assets/studio.js', ['assets/studio.js', 'text/javascript; charset=utf-8']],
  ['/assets/studio.css', ['assets/studio.css', 'text/css; charset=utf-8']],
  ['/third-party-licenses.txt', ['third-party-licenses.txt', 'text/plain; charset=utf-8']],
] as const);

protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.enableSandbox();
app.commandLine.appendSwitch('disable-background-networking');
app.setName(text.title);

function isWithin(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
}

type Departure = 'clean' | 'draft' | 'saving' | 'uncertain';

async function desktop() {
  await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
  const profile = await realpath(app.getPath('userData'));
  const executable = dirname(process.execPath);
  const installed = await realpath(process.platform === 'darwin' ? dirname(dirname(executable)) : executable);
  const stateFile = join(profile, 'desktop-v1.json');
  const state = readState(stateFile);
  const partition = session.fromPartition('studio-desktop');
  const backends = ownBackends(startBackend);
  let active: ReturnType<typeof startBackend> | undefined;
  let origin: string | undefined;
  let busy = false;
  let switching = false;
  let quitting = false;
  let quitAfterSwitch = false;
  let ending = false;
  let finished = false;
  let editorRequest: { frame: WebFrameMain; id: string; resolve(state: Departure): void } | undefined;

  function isHome(url: URL) {
    return url.protocol === scheme + ':' && url.host === 'app' && url.username === '' && url.password === '';
  }

  partition.protocol.handle(scheme, async (request) => {
    const url = new URL(request.url);
    const match = assets.get(url.pathname);
    if (request.method !== 'GET' || !isHome(url) || url.search !== '' || match === undefined) {
      return new Response(null, { status: 404 });
    }
    const [file, type] = match;
    return new Response(await readFile(join(backend, 'dist', 'studio', file), 'utf8'), {
      headers: {
        'content-type': type,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      },
    });
  });
  partition.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  partition.setPermissionCheckHandler(() => false);
  partition.setDevicePermissionHandler(() => false);
  partition.on('will-download', (event) => event.preventDefault());
  partition.webRequest.onBeforeRequest(({ url }, callback) => {
    const target = new URL(url);
    callback({ cancel: !isHome(target) && (origin === undefined || target.origin !== origin || target.protocol !== 'http:') });
  });

  const bounds = state.bounds;
  const visible = bounds !== undefined && screen.getAllDisplays().some(({ workArea }) =>
    bounds.x >= workArea.x && bounds.y >= workArea.y &&
    bounds.x + 120 <= workArea.x + workArea.width && bounds.y + 48 <= workArea.y + workArea.height);
  const window = new BrowserWindow({
    title: text.title, width: 1180, height: 800, minWidth: 600, minHeight: 420,
    ...(visible ? bounds : {}), show: false, icon: join(resources, 'icon.png'),
    webPreferences: {
      session: partition, preload: join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
      devTools: false, navigateOnDragDrop: false, spellcheck: false,
    },
  });
  window.once('ready-to-show', () => {
    if (state.maximized) window.maximize();
    window.show();
  });
  window.webContents.on('will-frame-navigate', (event) => event.preventDefault());
  window.webContents.on('will-redirect', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.on('will-prevent-unload', (event) => {
    if (switching || ending) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  function trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const frame = event.senderFrame;
    if (ending || frame === null || event.sender !== window.webContents || frame !== window.webContents.mainFrame) return false;
    if (!URL.canParse(frame.url)) return false;
    const target = new URL(frame.url);
    return target.pathname === '/' && target.search === '' &&
      (origin === undefined ? isHome(target) : target.origin === origin && target.protocol === 'http:');
  }

  function save() {
    try { saveState(stateFile, state); }
    catch { dialog.showErrorBox(text.title, text.settingsError); }
  }

  function reportShutdown(result: Shutdown) {
    if (result === 'unresolved' || result === 'failed') {
      dialog.showErrorBox(text.title, result === 'unresolved' ? text.backendUnresolved : text.backendShutdownFailed);
    }
  }

  async function holdDeparture(): Promise<(() => void) | undefined> {
    if (active === undefined) return () => {};
    const frame = window.webContents.mainFrame;
    const id = randomUUID();
    const release = () => {
      try { if (!frame.detached) frame.send('desktop:release-departure', id); }
      catch { /* The departing frame has already been disposed of. */ }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let departure: Departure | undefined;
    try {
      departure = await new Promise<Departure | undefined>((resolve) => {
        editorRequest = { frame, id, resolve };
        timer = setTimeout(() => resolve(undefined), 3_000);
        frame.send('desktop:hold-departure', id);
      });
    } catch {
      release();
      throw new Error(text.departureUnavailable);
    } finally {
      clearTimeout(timer);
      editorRequest = undefined;
    }
    if (departure === 'clean') return release;
    if (departure === undefined || departure === 'saving') {
      release();
      dialog.showMessageBoxSync(window, {
        type: 'info', title: text.title, message: departure === 'saving' ? text.saveInProgress : text.departureUnavailable,
        buttons: [text.stay], defaultId: 0, cancelId: 0,
      });
      return undefined;
    }
    const uncertain = departure === 'uncertain';
    const discard = dialog.showMessageBoxSync(window, {
      type: 'warning', message: uncertain ? text.saveUncertainTitle : text.switchTitle,
      detail: uncertain ? text.saveUncertainDetail : text.switchDetail,
      buttons: [text.stay, text.discard], defaultId: 0, cancelId: 0,
    }) === 1;
    if (discard) return release;
    release();
    return undefined;
  }

  async function load(url: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        window.loadURL(url),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error(text.backendError));
            if (!window.isDestroyed()) window.webContents.stop();
          }, 10_000);
        }),
      ]);
    } finally { clearTimeout(timer); }
  }

  function menu() {
    const select = (action: WorkspaceAction, path?: string) => {
      selectWorkspace(action, path).catch(() => { dialog.showErrorBox(text.workspaceError, text.backendError); });
    };
    const template: MenuItemConstructorOptions[] = [
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { label: text.workspace, submenu: [
        { label: text.open, accelerator: 'CmdOrCtrl+O', click: () => select('open') },
        { label: text.create, accelerator: 'CmdOrCtrl+N', click: () => select('create') },
        { label: text.recent, enabled: state.recent.length > 0, submenu: state.recent.map(({ path, name }) => ({
          label: name.replaceAll('&', '&&'), toolTip: path, click: () => select('open', path),
        })) },
        { type: 'separator' },
        { label: text.checkout, click: () => select('checkout') },
        { label: text.replay, click: () => select('replay') },
        { type: 'separator' },
        { label: text.settings, accelerator: 'CmdOrCtrl+,', click: () => { window.webContents.send('desktop:settings'); } },
        ...(process.platform === 'darwin' ? [] : [{ role: 'quit' as const }]),
      ] },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  async function choose(action: WorkspaceAction): Promise<string | undefined> {
    if (action === 'open') {
      const selected = await dialog.showOpenDialog(window, { title: text.openFolder, properties: ['openDirectory'] });
      return selected.canceled ? undefined : selected.filePaths[0];
    }
    const name = action === 'create' ? text.untitled : action === 'checkout' ? text.checkoutFolder : text.replayFolder;
    const selected = await dialog.showSaveDialog(window, {
      title: text.saveFolder, defaultPath: join(app.getPath('documents'), name),
    });
    return selected.canceled ? undefined : selected.filePath;
  }

  async function selectWorkspace(action: WorkspaceAction, recent?: string) {
    if (busy || quitting || ending) return;
    busy = true;
    let started: ReturnType<typeof startBackend> | undefined;
    let release: (() => void) | undefined;
    try {
      const selection = recent ?? await choose(action);
      if (selection === undefined || quitting || ending) return;
      let path: string;
      try {
        path = action === 'open' ? await realpath(selection)
          : join(await realpath(dirname(selection)), basename(selection));
      } catch {
        throw new Error(action === 'open' ? text.openFolder : text.prepareError);
      }
      if (isWithin(profile, path) || isWithin(installed, path) || isWithin(resources, path)) {
        throw new Error(text.privateFolder);
      }
      if (quitting || ending) return;
      const candidate = backends.start(runtime, backend, action, path);
      started = candidate;
      const ready = await candidate.ready;
      if (quitting || ending) return;
      switching = true;
      release = await holdDeparture();
      if (release === undefined) return;
      if (candidate.hasExited()) throw new Error(text.backendError);
      const retiring = active;
      const retiringOrigin = origin;
      active = candidate;
      origin = ready.origin;
      try {
        await load(ready.launchUrl);
      } catch {
        // Keep the original document if navigation failed before replacing it.
        if (retiring !== undefined && URL.canParse(window.webContents.getURL()) &&
            new URL(window.webContents.getURL()).origin === retiringOrigin) {
          active = retiring;
          origin = retiringOrigin;
        } else {
          origin = undefined;
          active = undefined;
          await load(home);
        }
        throw new Error(text.backendError);
      } finally {
        if (retiring !== undefined && active !== retiring) stopRetiring(retiring);
      }
      candidate.exited.then(() => {
        // Keep the document and its draft available after a backend failure.
        if (!ending && active === candidate) dialog.showErrorBox(text.title, text.backendExited);
      }).catch(() => {});
      window.setTitle(ready.name === undefined ? text.title : ready.name + ' — ' + text.title);
      if (ready.name !== undefined) {
        state.recent = [{ path, name: ready.name }, ...state.recent.filter((entry) => entry.path !== path)].slice(0, 8);
        save();
        menu();
      }
    } catch (error) {
      if (!ending) dialog.showErrorBox(text.workspaceError, error instanceof Error ? error.message : text.backendError);
    } finally {
      release?.();
      switching = false;
      busy = false;
      if (started !== undefined && active !== started) stopRetiring(started);
      if (quitAfterSwitch) {
        quitAfterSwitch = false;
        app.quit();
      }
    }
  }

  function stopRetiring(child: ReturnType<typeof startBackend>) {
    child.stop().then((result) => { if (!ending) reportShutdown(result); })
      .catch(() => { if (!ending) dialog.showErrorBox(text.title, text.backendUnresolved); });
  }

  ipcMain.on('desktop:workspace', (event, action: unknown) => {
    if (trusted(event) && (action === 'open' || action === 'create' || action === 'checkout' || action === 'replay')) {
      selectWorkspace(action).catch(() => { dialog.showErrorBox(text.workspaceError, text.backendError); });
    }
  });
  ipcMain.handle('desktop:theme', (event) => trusted(event) ? state.theme : null);
  ipcMain.on('desktop:theme', (event, theme: unknown) => {
    if (trusted(event) && isTheme(theme)) { state.theme = theme; save(); }
  });
  ipcMain.on('desktop:departure-state', (event, id: unknown, value: unknown) => {
    if (editorRequest !== undefined && trusted(event) && editorRequest.frame === event.senderFrame &&
        editorRequest.id === id && (value === 'clean' || value === 'draft' || value === 'saving' || value === 'uncertain')) {
      editorRequest.resolve(value);
    }
  });

  window.on('close', (event) => {
    if (finished) return;
    event.preventDefault();
    app.quit();
  });
  app.on('before-quit', (event) => {
    if (finished) return;
    event.preventDefault();
    if (ending || quitting) return;
    if (switching) {
      quitAfterSwitch = true;
      return;
    }
    quitting = true;
    void (async () => {
      const release = await holdDeparture();
      if (release === undefined) return;
      ending = true;
      state.bounds = window.getNormalBounds();
      state.maximized = window.isMaximized();
      save();
      const results = await backends.stopAll();
      if (results.includes('unresolved') || results.includes('failed')) {
        process.stderr.write((results.includes('unresolved') ? text.backendUnresolved : text.backendShutdownFailed) + '\n');
        app.exit(1);
        return;
      }
      finished = true;
      app.quit();
    })().finally(() => { quitting = false; }).catch(() => {
      if (ending) app.exit(1);
      else dialog.showErrorBox(text.title, text.departureUnavailable);
    });
  });
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  menu();
  await load(home);
}

if (app.commandLine.hasSwitch('no-sandbox')) {
  process.stderr.write(text.sandboxRequired + '\n');
  app.exit(1);
} else if (app.requestSingleInstanceLock()) {
  app.whenReady().then(desktop).catch(() => {
    dialog.showErrorBox(text.title, text.startupError);
    app.exit(1);
  });
} else {
  app.quit();
}
