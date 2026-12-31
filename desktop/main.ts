import { app, BrowserWindow, ipcMain, net, protocol, session, shell } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dataFolder } from './platform';
import { assetPath, documentUrl, isAppPage, validAction, webLink } from './policy';
import { Runner } from './runner';

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// A profile named on the command line keeps tests away from the user's data.
const data = app.commandLine.hasSwitch('user-data-dir') ? undefined : dataFolder(process.platform, process.env, homedir());
if (data) {
  mkdirSync(data, { recursive: true, mode: 0o700 });
  app.setPath('userData', data);
}

// Windows groups the window with its shortcut by this name.
if (process.platform === 'win32') app.setAppUserModelId('org.modelswarm.desktop');

async function openClient() {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  protocol.handle('app', async (request) => {
    const asset = assetPath(request.url);
    if (!asset || request.method !== 'GET') return new Response(null, { status: 404 });
    const file = pathToFileURL(join(app.getAppPath(), 'site', asset));
    const response = await net.fetch(file.href);
    if (asset !== 'index.html') return response;
    const headers = new Headers(response.headers);
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'; frame-src https://spamblocker.bitsocial.net; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' https: wss: ws://127.0.0.1:* ws://localhost:*",
    );
    return new Response(response.body, { headers, status: response.status });
  });
  const win = new BrowserWindow({
    width: 1190,
    height: 870,
    minWidth: 480,
    minHeight: 520,
    backgroundColor: '#0d0e0a',
    // The menu bar only repeats keyboard shortcuts. Alt still opens it.
    autoHideMenuBar: true,
    // Windows and Mac take the icon from the app itself.
    ...(process.platform === 'linux' && { icon: join(process.resourcesPath, 'icon.png') }),
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true },
  });
  const view = win.webContents;
  const allowed = (event: IpcMainEvent | IpcMainInvokeEvent) => event.sender === view && event.senderFrame === view.mainFrame && isAppPage(view.mainFrame.url);
  const runner = new Runner(
    join(process.resourcesPath, 'native'),
    // The worker refuses folders reached through a link or a short Windows name.
    join(realpathSync.native(app.getPath('userData')), 'models'),
    (state) => {
      if (!view.isDestroyed() && isAppPage(view.mainFrame.url)) view.send('models:state', state);
    },
    (file) => shell.showItemInFolder(file),
  );
  ipcMain.handle('models:available', (event, saved: unknown) => {
    if (!allowed(event)) throw new Error('Open ModelSwarm first.');
    return runner.available(saved);
  });
  ipcMain.handle('models:hardware', (event) => {
    if (!allowed(event)) throw new Error('Open ModelSwarm first.');
    return runner.hardware();
  });
  ipcMain.on('models:subscribe', (event) => {
    if (allowed(event)) runner.subscribe();
  });
  ipcMain.on('models:action', (event, value: unknown) => {
    if (allowed(event) && validAction(value)) runner.dispatch(value);
  });
  view.setWindowOpenHandler(({ url }) => {
    if (webLink(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  view.on('will-navigate', (event, url) => {
    if (isAppPage(url)) return;
    event.preventDefault();
    if (webLink(url)) void shell.openExternal(url);
  });
  let stopping = false;
  let finished = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    if (!win.isDestroyed()) win.hide();
    void runner.close().finally(() => {
      finished = true;
      app.quit();
    });
  }
  app.on('before-quit', (event) => {
    if (finished) return;
    event.preventDefault();
    shutdown();
  });
  app.on('window-all-closed', shutdown);
  view.on('render-process-gone', shutdown);
  app.on('second-instance', () => {
    if (stopping || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  await win.loadURL(documentUrl + '#/');
}

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(openClient);
} else app.quit();
