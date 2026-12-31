import { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { optionsFromArgs } from './lib/options.mjs';
import { initializeData, defaultDataDir, clearGameData, dataSummary } from './lib/data.mjs';
import { prepareFullCleanup, takeCleanupFailure } from './lib/full-cleanup.mjs';
import { GameRuntime } from './lib/runtime.mjs';
import { runSmoke } from './lib/smoke.mjs';
import { sanitizeSmokeFailure } from './lib/smoke-failure.mjs';
import { credentials } from './lib/lan/credentials.mjs';
import { lanAddresses } from './lib/lan/network.mjs';
import { execute } from './lib/lan/process.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(1);
const launcherUrl = new URL('./launcher/index.html', import.meta.url).href;
let options, dataDir, window, runtime, quitting = false, clearing = false, startupStage = 'options';
try { await initialize(); } catch { await startupFailed(); }
async function initialize() {
  options = optionsFromArgs(args);
  dataDir = options.dataDir ?? defaultDataDir();
  startupStage = 'data-directory';
  await initializeData(dataDir);
  const profileDir = path.join(dataDir, 'desktop-profile');
  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  app.setPath('userData', profileDir);
  app.setPath('sessionData', profileDir);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  startupStage = 'application';
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (!runtime || runtime.status === 'stopped' || quitting) return;
    event.preventDefault(); quitting = true;
    runtime.stop().finally(() => app.quit());
  });
  app.whenReady().then(start).catch(startupFailed);
}
async function startupFailed() {
  try {
    if (options?.smoke || args.includes('--smoke-test')) {
      if (options?.report) await fs.writeFile(options.report, JSON.stringify({ ok: false, error: 'Desktop startup failed', stage: startupStage })).catch(() => {});
      process.stderr.write('Desktop startup failed. Check the application data directory and launch options.\n');
    } else {
      const detail = startupStage === 'data-directory' ? 'Проверьте доступ к папке данных. Она должна быть создана этим приложением или быть новой пустой папкой. Существующие файлы сохранены.' : 'Проверьте параметры запуска и доступ к личной папке данных. Переустановка приложения сохраняет ваши вопросы и медиа.';
      // Do not wait for ready after an early refusal: that would create the
      // default Chromium profile before a private data directory is accepted.
      // Electron reports pre-ready errors to stderr on Linux, natively elsewhere.
      if (app.isReady()) await dialog.showMessageBox({ type: 'error', title: 'Своя игра', message: 'Не удалось открыть приложение.', detail });
      else dialog.showErrorBox('Своя игра — ошибка запуска', `Не удалось открыть приложение.\n\n${detail}`);
    }
  } finally { app.exit(1); }
}
async function state() {
  return { ...runtime.snapshot(), version: app.getVersion(), dataDir, networks: options.localhost ? [] : lanAddresses(), summary: await dataSummary(dataDir) };
}
function sendState() {
  if (window && !window.isDestroyed()) state().then(value => { if (!window.isDestroyed()) window.webContents.send('launcher:state', value); }).catch(() => {});
}
function trustedSender(event) {
  return window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === launcherUrl;
}
async function start() {
  await initializeData(dataDir);
  const resources = app.isPackaged ? process.resourcesPath : path.join(directory, '.runtime');
  const loadCredentials = async directory => {
    try { return await credentials(directory, undefined, { run: async (file, args) => {
      if (process.platform !== 'win32') throw Object.assign(new Error('Unexpected credential subprocess'), { code: 'DESKTOP_CREDENTIAL_HELPER_INVALID' });
      const system = process.env.SystemRoot ?? 'C:\\Windows';
      if (!path.isAbsolute(system) || !['whoami.exe', 'powershell.exe'].includes(file)) throw Object.assign(new Error('Invalid system credential helper'), { code: 'DESKTOP_CREDENTIAL_HELPER_INVALID' });
      const result = await execute(path.join(system, 'System32', file === 'powershell.exe' ? 'WindowsPowerShell/v1.0/powershell.exe' : file), args);
      if (result.code !== 0) throw Object.assign(new Error('Credential system command failed'), { code: file === 'whoami.exe' ? 'DESKTOP_IDENTITY_COMMAND_FAILED' : 'DESKTOP_ACL_COMMAND_FAILED' });
      return result;
    } }); }
    catch (error) {
      const codes = new Map([
        ['Не удалось определить владельца файла кода.', 'DESKTOP_IDENTITY_PARSE_FAILED'],
        ['Не удалось закрыть доступ к файлу кода ведущего.', 'DESKTOP_ACL_COMMAND_FAILED'],
        ['Каталог данных должен быть обычной приватной папкой.', 'DESKTOP_CREDENTIAL_DIRECTORY_INVALID'],
        ['Каталог данных принадлежит другому пользователю.', 'DESKTOP_CREDENTIAL_DIRECTORY_INVALID'],
        ['Небезопасный файл кода ведущего.', 'DESKTOP_CREDENTIAL_FILE_INVALID'],
        ['Файл кода повреждён; сохраните в нём один код длиной не менее 12 символов.', 'DESKTOP_CREDENTIAL_FILE_INVALID'],
      ]);
      if (!error?.code && codes.has(error?.message)) error.code = codes.get(error.message);
      throw error;
    }
  };
  runtime = new GameRuntime({ executable: process.execPath, bootstrap: path.join(app.isPackaged ? resources : directory, 'bootstrap.mjs'), resources, dataDir, loadCredentials, build: app.getVersion() });
  runtime.on('change', sendState);
  if (options.smoke) {
    let report;
    try { report = await runSmoke({ runtime, options, resources, appPath: app.getAppPath(), packaged: app.isPackaged }); }
    catch (error) {
      report = sanitizeSmokeFailure({ error: 'Packaged runtime smoke failed', stage: error?.desktopStartupStage ?? runtime.smokeStage ?? 'startup', code: error?.code });
    }
    finally { await runtime.stop(); }
    await fs.writeFile(options.report, JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1); return;
  }
  if (await takeCleanupFailure(dataDir)) await dialog.showMessageBox({ type: 'error', title: 'Своя игра', message: 'Полное удаление данных не завершилось.', detail: 'Некоторые файлы могли быть заняты или недоступны. Закройте другие программы, использующие папку данных, затем повторите «Удалить все данные приложения и выйти». Посторонние файлы приложение не удаляет.' });
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 660, height: 640, minWidth: 450, minHeight: 540, title: 'Своя игра — запуск',
    icon: path.join(directory, 'assets', 'icon.png'), backgroundColor: '#c0c0c0',
    webPreferences: { preload: path.join(directory, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== launcherUrl) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !details.url.startsWith(new URL('./launcher/', import.meta.url).href) });
  });
  ipcMain.handle('launcher:action', async (event, action, payload) => {
    if (!trustedSender(event)) throw new Error('Недоступная команда.');
    try { return await perform(action, payload); }
    catch (error) { return { error: error.message === 'Игра уже запускается или работает.' ? error.message : 'Действие не выполнено. Проверьте состояние игры и повторите попытку.' }; }
  });
  await window.loadURL(launcherUrl);
}
async function perform(action, payload) {
  if (action === 'state') return state();
  if (action === 'start') {
    if (clearing) throw new Error('Удаление ещё выполняется.');
    const networks = options.localhost ? [] : lanAddresses();
    const network = payload?.address ? networks.find(item => item.address === payload.address) : null;
    if (payload?.address && !network) throw new Error('Сеть недоступна.');
    await runtime.start({ network, preferredPort: options.port }); return state();
  }
  if (action === 'stop') {
    const answer = await dialog.showMessageBox(window, { type: 'question', buttons: ['Продолжить игру', 'Остановить'], defaultId: 0, cancelId: 0, message: 'Остановить игру?', detail: 'Текущая комната и счёт закроются. Сохранённые наборы и медиа останутся.' });
    if (answer.response === 1) await runtime.stop(); return state();
  }
  if (action === 'data') { await shell.openPath(dataDir); return state(); }
  if (action === 'notices') { await shell.openPath(path.join(app.isPackaged ? process.resourcesPath : path.join(directory, '.runtime'), 'notices')); return state(); }
  if (action === 'remove-all-data') {
    if (runtime.status !== 'stopped' || clearing || payload?.confirmation !== 'УДАЛИТЬ ВСЁ') throw new Error('Остановите игру и подтвердите удаление всех данных.');
    clearing = true;
    try {
      const answer = await dialog.showMessageBox(window, { type: 'warning', buttons: ['Сохранить данные', 'Удалить все данные и выйти'], defaultId: 0, cancelId: 0, message: 'Удалить все данные приложения и закрыть его?', detail: 'После закрытия будут удалены ваши наборы, медиа, код ведущего и служебный профиль с кешем. Это действие нельзя отменить. Сначала сохраните нужные наборы в ZIP. Посторонние файлы останутся. Если очистка не завершится, следующий запуск сообщит об ошибке и позволит повторить её.' });
      if (answer.response !== 1) return state();
      const helper = await prepareFullCleanup(dataDir);
      await helper.commit();
      app.quit(); return { closing: true };
    } finally { clearing = false; }
  }
  if (action === 'clear-data') {
    if (runtime.status !== 'stopped' || clearing || payload?.confirmation !== 'УДАЛИТЬ') throw new Error('Остановите игру и подтвердите удаление.');
    clearing = true;
    try {
      const answer = await dialog.showMessageBox(window, { type: 'warning', buttons: ['Сохранить данные', 'Удалить мои вопросы и медиа'], defaultId: 0, cancelId: 0, message: 'Удалить ваши наборы, загруженные медиа и код ведущего?', detail: `${dataDir}\n\nЭто действие нельзя отменить. Приложение и системные программы останутся. Перед удалением можно сохранить наборы в ZIP.` });
      if (answer.response === 1) await clearGameData(dataDir, { stopped: runtime.status === 'stopped', confirmed: 'УДАЛИТЬ' });
    } finally { clearing = false; }
    return state();
  }
  if (runtime.status !== 'running') throw new Error('Сначала запустите игру.');
  if (action === 'open-host') await shell.openExternal(`${runtime.snapshot().localOrigin}/`);
  else if (action === 'open-tv') {
    await dialog.showMessageBox(window, { type: 'info', buttons: ['Понятно'], message: 'Табло открывается из панели ведущего.', detail: 'Нажмите «Открыть ведущего», запустите набор и скопируйте ссылку «Табло» на телевизор. Общая ссылка здесь открывает главную страницу; код ведущего телевизору не нужен.' });
  } else if (action === 'copy-lan') clipboard.writeText(runtime.snapshot().lanOrigin ?? runtime.snapshot().localOrigin);
  else if (action === 'copy-code') {
    const code = runtime.passcode;
    clipboard.writeText(code);
    setTimeout(() => { if (clipboard.readText() === code) clipboard.clear(); }, 60000).unref();
  } else if (action === 'show-code') await dialog.showMessageBox(window, { type: 'info', buttons: ['Закрыть'], message: 'Код ведущего — только для вас', detail: runtime.passcode });
  else throw new Error('Недоступная команда.');
  return state();
}