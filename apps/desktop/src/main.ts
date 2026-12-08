import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, screen, session } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { mkdir, realpath, readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import process from 'node:process';
import { startBackend } from './backend.js';
import type { WorkspaceAction } from './backend.js';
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

function launchBackend(action: WorkspaceAction, path: string): ReturnType<typeof startBackend> {
  try { return startBackend(runtime, backend, action, path); }
  catch { throw new Error(text.backendError); }
}

async function desktop() {
  await mkdir(app.getPath('userData'), { recursive: true, mode: 0o700 });
  const profile = await realpath(app.getPath('userData'));
  const executable = dirname(process.execPath);
  const installed = await realpath(process.platform === 'darwin' ? dirname(dirname(executable)) : executable);
  const stateFile = join(profile, 'desktop-v1.json');
  const state = readState(stateFile);
  const partition = session.fromPartition('studio-desktop');
  let active: ReturnType<typeof startBackend> | undefined;
  let pending: ReturnType<typeof startBackend> | undefined;
  let origin: string | undefined;
  let dirty = false;
  let busy = false;
  let ending = false;
  let finished = false;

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
  window.webContents.on('will-prevent-unload', (event) => event.preventDefault());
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

  function canDiscard() {
    return !dirty || dialog.showMessageBoxSync(window, {
      type: 'warning', message: text.switchTitle, detail: text.switchDetail,
      buttons: [text.stay, text.discard], defaultId: 0, cancelId: 0,
    }) === 1;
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
    if (busy || ending) return;
    busy = true;
    try {
      const selection = recent ?? await choose(action);
      if (selection === undefined || ending || !canDiscard()) return;
      const discardConfirmed = dirty;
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
      if (ending) return;
      const started = launchBackend(action, path);
      pending = started;
      const ready = await started.ready;
      if (ending || (!discardConfirmed && !canDiscard())) {
        await started.stop();
        return;
      }
      const retiring = active;
      active = started;
      pending = undefined;
      dirty = false;
      origin = ready.origin;
      started.exited.then(async () => {
        if (ending || active !== started) return;
        active = undefined;
        origin = undefined;
        dirty = false;
        await window.loadURL(home);
        dialog.showErrorBox(text.title, text.backendExited);
      }).catch(() => { if (!ending) dialog.showErrorBox(text.title, text.startupError); });
      await retiring?.stop();
      if (ending || active !== started) return;
      try {
        await window.loadURL(ready.launchUrl);
      } catch {
        if (ending || active !== started) return;
        origin = undefined;
        active = undefined;
        await started.stop();
        await window.loadURL(home);
        throw new Error(text.backendError);
      }
      window.setTitle(ready.name === undefined ? text.title : ready.name + ' — ' + text.title);
      if (ready.name !== undefined) {
        state.recent = [{ path, name: ready.name }, ...state.recent.filter((entry) => entry.path !== path)].slice(0, 8);
        save();
        menu();
      }
    } catch (error) {
      if (!ending) dialog.showErrorBox(text.workspaceError, error instanceof Error ? error.message : text.backendError);
    } finally {
      busy = false;
      pending = undefined;
    }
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
  ipcMain.on('desktop:dirty', (event, value: unknown) => {
    if (trusted(event) && typeof value === 'boolean') dirty = value;
  });

  window.on('close', (event) => {
    if (finished) return;
    event.preventDefault();
    app.quit();
  });
  app.on('before-quit', (event) => {
    if (finished) return;
    event.preventDefault();
    if (ending || !canDiscard()) return;
    ending = true;
    state.bounds = window.getNormalBounds();
    state.maximized = window.isMaximized();
    save();
    Promise.all([pending?.stop(), active?.stop()]).then(() => {
      finished = true;
      app.quit();
    }).catch(() => { app.exit(1); });
  });
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  menu();
  await window.loadURL(home);
}

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(desktop).catch(() => {
    dialog.showErrorBox(text.title, text.startupError);
    app.exit(1);
  });
} else {
  app.quit();
}
