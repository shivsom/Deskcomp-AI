const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, Menu, MessageChannelMain, nativeImage, net, powerMonitor, protocol, screen, session, shell, Tray, utilityProcess } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { Store } = require('../core/store.cjs');
const { Gate } = require('../core/gate.cjs');
const { createTools } = require('../core/tools.cjs');
const { Skills } = require('../core/skills.cjs');
const { Reminders, Memory } = require('../core/reminders.cjs');
const { MandarinPractice } = require('../core/mandarin.cjs');
const { Google } = require('../core/google.cjs');
const { Agent } = require('../core/agent.cjs');
const { Touch } = require('../core/touch.cjs');
const { offScreen } = require('../core/edge.cjs');
const { onWindow, droppedOn } = require('../core/perch.cjs');
const { findLocal } = require('../core/local.cjs');
const { Usage } = require('../core/usage.cjs');
const { Settings } = require('./settings.cjs');
const { missingModels } = require('./models.cjs');
const windows = require('./windows.cjs');

const DIST = path.join(__dirname, '../dist');
const CUSTOM = '/custom-avatar';
const SIZE = { width: 400, height: 640 };
const FOLLOW_UP_MS = 6000;
const APPROVAL_MS = 60_000;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
// The installer's id, so that Windows files her startup entry and notifications under it.
app.setAppUserModelId('com.shivsom.cailin');
if (!app.requestSingleInstanceLock()) app.quit();

let overlay;
let settingsWindow;
let tray;
let store;
let settings;
let agent;
let tools;
let google;
let skills;
let memory;
let usage;
let quitting = false;
let reminders;
let voice = null;
let gaming = { on: false, auto: false };
// Off the screen until he calls her. Only the microphone keeps working.
let away = false;
let lastContact = Date.now();
let earsOpen = false;
let dragging = false;
let musicStyle = '';
// Where she sits: {id} for a window, {} for the taskbar, null while standing.
let perched = null;
let seats = null;
const touch = new Touch();
let approval = null;
let photo = null;
let exchange = { voice: false, done: true, quiet: true, listen: false };

const toOverlay = (message) => overlay?.webContents.send('stage', message);
const toSettings = (message) => settingsWindow?.webContents.send('news', message);
const toVoice = (message) => voice?.postMessage(message);
const modelDir = () => path.join(app.getPath('userData'), 'models');

// ---------------------------------------------------------------- windows

function serveFiles() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    // Same address as the page, because the browser blocks model files from any other.
    if (url.pathname === CUSTOM && settings.values.avatarFile) return net.fetch(pathToFileURL(settings.values.avatarFile).href);
    const file = path.join(DIST, decodeURIComponent(url.pathname));
    if (!file.startsWith(DIST + path.sep)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  // The microphone and camera are for our own pages only; nothing else is allowed.
  const allowed = (permission, origin) => ['media', 'display-capture'].includes(permission) && String(origin).startsWith('app://ui');
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(allowed(permission, contents.getURL())));
  // To dance she needs the computer's own sound. The picture she is handed is only herself.
  session.defaultSession.setDisplayMediaRequestHandler((request, answer) => {
    if (process.platform === 'win32' && request.frame === overlay?.webContents.mainFrame) answer({ video: request.frame, audio: 'loopback' });
    else answer({});
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => allowed(permission, origin));
}

const preferences = () => ({ preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false });

function lockDown(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
}

/** Always worked out afresh: a size read back from a scaled screen is rounded up a little each time. */
const windowSize = () => ({ width: Math.round(SIZE.width * settings.values.scale), height: Math.round(SIZE.height * settings.values.scale) });

function homeSpot(width, height) {
  const spot = store.read('window.json', null);
  const screens = screen.getAllDisplays().map(({ bounds }) => bounds);
  if (spot && !offScreen({ ...spot, width, height }, { x: spot.x + width / 2, y: spot.y + height / 2 }, screens)) return { x: spot.x, y: spot.y };
  const { workArea } = screen.getPrimaryDisplay();
  return { x: workArea.x + workArea.width - width - 16, y: workArea.y + workArea.height - height };
}

function createOverlay() {
  const { width, height } = windowSize();
  overlay = new BrowserWindow({
    width, height,
    ...homeSpot(width, height),
    transparent: true, frame: false, resizable: false, maximizable: false, fullscreenable: false, hasShadow: false, skipTaskbar: true, alwaysOnTop: true, show: false,
    webPreferences: preferences(),
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true });
  lockDown(overlay);
  overlay.loadURL('app://ui/index.html');
  // Alt+F4 sends her away. Really closed, her window would be gone until a restart.
  overlay.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    goAway();
  });
  overlay.on('session-end', () => (quitting = true));
  overlay.on('closed', () => (overlay = null));
  overlay.once('ready-to-show', () => !away && overlay.showInactive());
}

function openSettings() {
  if (settingsWindow) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({ width: 900, height: 700, minWidth: 560, minHeight: 420, title: 'Cai Lin settings', backgroundColor: '#15101d', autoHideMenuBar: true, webPreferences: preferences() });
  lockDown(settingsWindow);
  settingsWindow.loadURL('app://ui/settings.html');
  settingsWindow.on('closed', () => (settingsWindow = null));
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Cai Lin');
  tray.on('click', () => showChat());
  refreshTray();
}

function refreshTray() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: 'Talk to Cai Lin', accelerator: 'Ctrl+Alt+C', click: showChat },
    { label: 'Gaming mode', type: 'checkbox', checked: gaming.on, click: (item) => setGaming(item.checked) },
    { label: 'Microphone', type: 'checkbox', checked: settings.values.mic, click: (item) => applySettings({ mic: item.checked }) },
    { type: 'separator' },
    { label: 'Settings', click: openSettings },
    { label: 'Close Cai Lin completely', click: () => app.quit() },
  ]));
}

function showChat() {
  if (!overlay) return;
  comeBack();
  overlay.show();
  overlay.focus();
  toOverlay({ type: 'chat' });
}

// ---------------------------------------------------------------- hiding

/** She leaves the screen and stops drawing. Her name, the tray or the hotkey brings her back. */
function goAway() {
  if (away || !overlay) return;
  away = true;
  stopExchange();
  toVoice({ type: 'rest' });
  leaveSeat();
  toOverlay({ type: 'away', on: true });
  hearMusic();
  overlay.hide();
  if ((!voice || !settings.values.mic) && process.platform === 'win32') tray?.displayBalloon({ iconType: 'info', title: 'Cai Lin is hidden', content: 'She cannot hear you right now. Press Ctrl+Alt+C or click her icon to bring her back.' });
}

function comeBack() {
  lastContact = Date.now();
  if (!away) return;
  away = false;
  placeOnScreen();
  toOverlay({ type: 'away', on: false });
  hearMusic();
  if (!gaming.on) overlay.showInactive();
}

/** Back to where she last stood, or the corner if that place is gone. */
function placeOnScreen() {
  const { width, height } = windowSize();
  overlay.setBounds({ width, height, ...homeSpot(width, height) });
}

const busy = () => !exchange.done || !exchange.quiet || Boolean(approval) || earsOpen || dragging;

/** Once a second: leave when the work is done, hide on battery, or sit down when it is quiet. */
function watchQuiet() {
  setInterval(() => {
    if (away || gaming.on) return;
    if (busy()) {
      lastContact = Date.now();
      return;
    }
    const { onCall, leaveAfter, batteryHide, perch } = settings.values;
    const quiet = (Date.now() - lastContact) / 1000;
    if (onCall && quiet >= leaveAfter) goAway();
    else if (batteryHide && quiet > batteryHide * 60 && powerMonitor.isOnBatteryPower()) goAway();
    else if (perch && !perched && !musicStyle && quiet > SIT_AFTER) sitDown();
  }, 1000);
}

function watchPower() {
  let greeted = 0;
  const welcome = () => {
    // Waking and unlocking come one after the other.
    if (!settings.values.wakeWithWindows || settings.values.onCall || gaming.on || Date.now() - greeted < 60_000) return;
    greeted = Date.now();
    comeBack();
    toOverlay({ type: 'cue', face: 'happy', move: 'wave' });
  };
  powerMonitor.on('resume', welcome);
  powerMonitor.on('unlock-screen', welcome);
}

// ---------------------------------------------------------------- sitting

const SIT_AFTER = 45;
const fullScreens = () => screen.getAllDisplays().map(({ bounds }) => bounds);

function otherWindows() {
  if (process.platform !== 'win32') return [];
  return windows.listWindows().map((state) => ({ ...state, rect: screen.screenToDipRect(null, state.rect) }));
}

/** @param {{x?: number, id?: number}} at a place on a window's edge. Without one she picks the window in front. */
function sitDown(at = {}, taskbarOnly = false) {
  if (!seats || !overlay) return false;
  const size = windowSize();
  const spot = taskbarOnly ? null : onWindow({ windows: otherWindows(), size, seat: seats.sit, screens: fullScreens(), at });
  if (spot) {
    perched = { id: spot.id, seatX: spot.seatX, scale: spot.scale };
    overlay.setBounds({ x: spot.x, y: spot.y, width: Math.round(size.width * spot.scale), height: Math.round(size.height * spot.scale) });
    toOverlay({ type: 'sit', seat: 'sit' });
    followWindow();
    return true;
  }
  if (at.id !== undefined) return false;
  const now = overlay.getBounds();
  const { workArea } = screen.getDisplayMatching(now);
  const x = Math.min(workArea.x + workArea.width - size.width, Math.max(workArea.x, now.x));
  perched = { scale: 1 };
  overlay.setBounds({ ...size, x, y: Math.round(workArea.y + workArea.height - size.height * seats.kneel.line) });
  toOverlay({ type: 'sit', seat: 'kneel' });
  return true;
}

function leaveSeat() {
  if (!perched) return false;
  perched = null;
  toOverlay({ type: 'sit', seat: null });
  return true;
}

function standUp() {
  if (leaveSeat()) placeOnScreen();
}

/** Rides along while the window moves, and finds another seat when it is gone or covered. */
let riding;
function followWindow() {
  clearInterval(riding);
  let ticks = 0;
  let last = '';
  riding = setInterval(() => {
    if (!perched?.id) return clearInterval(riding);
    if (dragging) return;
    const { id, seatX } = perched;
    const state = windows.windowState(id);
    const place = JSON.stringify(state);
    if (place === last && ++ticks % 15) return;
    last = place;
    const rect = state && screen.screenToDipRect(null, state.rect);
    const size = windowSize();
    const spot = rect && onWindow({ windows: otherWindows(), size, seat: seats.sit, screens: fullScreens(), at: { id, x: rect.x + seatX } });
    if (!spot) return void sitDown({}, Boolean(state?.minimized));
    perched.scale = spot.scale;
    overlay.setBounds({ x: spot.x, y: spot.y, width: Math.round(size.width * spot.scale), height: Math.round(size.height * spot.scale) });
  }, 40);
}

// ---------------------------------------------------------------- music

/** Hears what the computer plays, only while she can be seen dancing to it. */
function hearMusic() {
  if (process.platform !== 'win32' || !overlay) return;
  const on = settings.values.dance && !away && !gaming.on;
  // Pages may only ask for the computer's sound right after a click, which this stands in for.
  overlay.webContents.executeJavaScript(`hearMusic(${on})`, true).catch((error) => store.log({ tool: 'music', summary: 'Error', outcome: error.message }));
}

// ---------------------------------------------------------------- modes

function setGaming(on, auto = false) {
  if (gaming.on === on) return;
  gaming = { on, auto };
  toVoice({ type: 'config', config: { gaming: on } });
  toOverlay({ type: 'gaming', on });
  hearMusic();
  if (on) overlay?.hide();
  else if (!away) overlay?.showInactive();
  refreshTray();
}

function watchForGames() {
  if (process.platform !== 'win32') return;
  let seen = 0;
  setInterval(() => {
    if (!settings.values.autoGaming) return;
    try {
      const playing = windows.gameInFront();
      seen = playing ? Math.max(1, seen + 1) : Math.min(-1, seen - 1);
      // Two checks in a row, so a quick alt-tab does not flip it.
      if (seen >= 2 && !gaming.on) setGaming(true, true);
      if (seen <= -2 && gaming.on && gaming.auto) setGaming(false);
    } catch (error) {
      store.log({ tool: 'gaming check', summary: 'Error', outcome: error.message });
      settings.values.autoGaming = false;
    }
  }, 4000);
}

const AT_LOGIN = '--at-login';
function startWithWindows() {
  // Run from source, Windows has to be told where the project is as well.
  const args = app.isPackaged ? [AT_LOGIN] : [`"${app.getAppPath()}"`, AT_LOGIN];
  app.setLoginItemSettings({ openAtLogin: settings.values.startWithWindows, path: process.execPath, args });
}

function applySettings(changes) {
  settings.update(changes);
  const { values } = settings;
  toVoice({ type: 'config', config: { voice: values.voice, speed: values.speed, sensitivity: values.sensitivity } });
  toOverlay({ type: 'settings', ...look() });
  if ('startWithWindows' in changes) startWithWindows();
  if ('dance' in changes) hearMusic();
  if ('perch' in changes || 'scale' in changes) standUp();
  if ('scale' in changes && overlay) {
    const { x, y, width, height } = overlay.getBounds();
    const next = windowSize();
    overlay.setBounds({ ...next, x: x + width - next.width, y: y + height - next.height });
  }
  refreshTray();
}

const look = () => {
  const { mic, motion, avatarFile, idlePoses } = settings.values;
  return { mic, motion, idlePoses, avatar: avatarFile ? `app://ui${CUSTOM}?${encodeURIComponent(avatarFile)}` : 'avatar/cai-lin.vrm' };
};

// ---------------------------------------------------------------- voice

function startVoice() {
  if (voice || !overlay || missingModels(modelDir()).length) return;
  const { values } = settings;
  const child = utilityProcess.fork(path.join(__dirname, 'voice.cjs'), [], { serviceName: 'Cai Lin voice', execArgv: ['--expose-gc'] });
  const { port1, port2 } = new MessageChannelMain();
  const threads = Math.max(2, Math.min(4, Math.floor(require('node:os').cpus().length / 2)));
  child.postMessage({ type: 'start', dir: modelDir(), config: { voice: values.voice, speed: values.speed, sensitivity: values.sensitivity, gaming: gaming.on, threads, voiceprint: store.read('voiceprint.json', null), names: store.read('name.json', []) } }, [port1]);
  overlay.webContents.postMessage('voice-port', null, [port2]);
  child.on('message', onVoice);
  child.on('exit', () => {
    if (voice !== child) return;
    voice = null;
    toOverlay({ type: 'voice', state: 'off' });
    // Something crashed: try once more after a moment.
    setTimeout(startVoice, 5000);
  });
  voice = child;
}

function onVoice(message) {
  if (['wake', 'listening'].includes(message.type)) earsOpen = true;
  else if (['resting', 'heard', 'ready', 'enrolled', 'named'].includes(message.type)) earsOpen = false;
  if (message.type === 'wake') {
    stopExchange();
    // While she is away, a sound that was only like her name must not bring her back.
    if (away) return;
    if (gaming.on) toOverlay({ type: 'chime' });
  } else if (message.type === 'called') {
    comeBack();
    if (perched?.scale < READABLE) standUp();
    toOverlay({ type: 'voice', state: 'called' });
    toOverlay({ type: 'chime' });
  } else if (message.type === 'heard') {
    toOverlay({ type: 'you', text: message.text });
    exchangeWith({ text: message.text, voice: true, speaker: message.speaker, tone: message.tone });
  } else if (message.type === 'enrolled') store.write('voiceprint.json', message.voiceprint);
  else if (message.type === 'named') store.write('name.json', message.names);
  else if (message.type === 'error') store.log({ tool: 'voice', summary: 'Error', outcome: message.message });
  if (!away && ['wake', 'listening', 'hearing', 'resting', 'ready', 'heard', 'enrolled', 'named'].includes(message.type)) toOverlay({ type: 'voice', state: message.type, on: message.on, reason: message.reason });
  if (['enrolling', 'enrolled', 'naming', 'named', 'resting'].includes(message.type)) toSettings(message.type === 'enrolled' ? { type: 'enrolled' } : message);
}

let installing = null;
function installVoice() {
  if (installing) return;
  installing = utilityProcess.fork(path.join(__dirname, 'models.cjs'), [], { serviceName: 'Cai Lin voice download' });
  installing.postMessage({ dir: modelDir() });
  installing.on('message', (progress) => toSettings({ type: 'models', ...progress }));
  installing.on('exit', () => {
    installing = null;
    startVoice();
  });
}

// ---------------------------------------------------------------- talking

function stopExchange() {
  agent.stop();
  answerApproval(approval?.id, false);
  toVoice({ type: 'hush' });
}

// Sitting on a high window makes her small, and words in a small bubble are hard to read.
const READABLE = 0.8;
function exchangeWith(input) {
  stopExchange();
  lastContact = Date.now();
  if (perched?.scale < READABLE) standUp();
  exchange = { voice: Boolean(input.voice), done: false, quiet: true, listen: false };
  toOverlay({ type: 'thinking' });
  agent.turn(input);
}

function onAgent(event) {
  if (event.type === 'sentence') {
    if (!voice) return;
    exchange.quiet = false;
    toVoice({ type: 'say', text: event.text, slow: event.slow });
  } else if (event.type === 'end') {
    exchange.done = true;
    exchange.listen = event.listen;
    toOverlay({ type: 'end' });
    followUp();
  } else toOverlay(event);
}

/** Once she has finished speaking, he can answer without saying her name again. */
function followUp() {
  if (away || !exchange.done || !exchange.quiet || !settings.values.mic) return;
  if (exchange.voice || exchange.listen) toVoice({ type: 'listen', patience: exchange.listen ? 12_000 : FOLLOW_UP_MS });
}

function announce(text) {
  comeBack();
  if (!gaming.on) overlay?.showInactive();
  toOverlay({ type: 'cue', face: 'happy', move: 'greet' });
  toOverlay({ type: 'thinking' });
  toOverlay({ type: 'text', text });
  toOverlay({ type: 'end' });
  toVoice({ type: 'say', text });
}

// ---------------------------------------------------------------- approval

let approvals = 0;
function askApproval(request) {
  return new Promise((resolve) => {
    answerApproval(approval?.id, false);
    const id = ++approvals;
    const timer = setTimeout(() => answerApproval(id, false), APPROVAL_MS);
    approval = { id, timer, resolve };
    overlay.showInactive();
    toOverlay({ type: 'approve', id, tier: request.tier, summary: request.summary, detail: request.detail ?? '', tainted: request.tainted });
    toVoice({ type: 'say', text: 'I need your yes for this one.' });
  });
}

function answerApproval(id, yes) {
  if (!approval || approval.id !== id) return;
  const { timer, resolve } = approval;
  approval = null;
  clearTimeout(timer);
  toOverlay({ type: 'approved' });
  if (gaming.on) overlay?.hide();
  resolve(yes === true);
}

// ---------------------------------------------------------------- the computer

const onlyWindows = (action) => async (...args) => {
  if (process.platform !== 'win32') throw new Error('That only works on Windows.');
  return action(...args);
};

const host = {
  openApp: onlyWindows(windows.openApp),
  pressKeys: onlyWindows(windows.pressKeys),
  typeText: onlyWindows(windows.typeText),
  setVolume: onlyWindows(windows.setVolume),
  runCommand: onlyWindows(windows.runCommand),
  setGaming,
  sit: (on) => {
    if (on === 'stand') {
      standUp();
      return 'Standing.';
    }
    comeBack();
    if (!sitDown({}, on === 'taskbar')) return 'There is nowhere to sit right now.';
    return perched.id ? 'Sitting on the window.' : 'Sitting on the taskbar.';
  },
  trash: (file) => shell.trashItem(file),
  openUrl: (url) => shell.openExternal(url),
  openPath: async (file) => {
    const problem = await shell.openPath(file);
    if (problem) throw new Error(problem);
  },
  screenshot: async () => {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const ratio = Math.min(1, 1568 / Math.max(display.size.width, display.size.height));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(display.size.width * ratio), height: Math.round(display.size.height * ratio) } });
    const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) throw new Error('Windows did not let me see the screen.');
    return { type: 'image/jpeg', data: source.thumbnail.toJPEG(80).toString('base64') };
  },
  camera: () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The camera did not answer.')), 12_000);
      photo = (data) => {
        clearTimeout(timer);
        photo = null;
        if (typeof data === 'string' && data) resolve({ type: 'image/jpeg', data });
        else reject(new Error('The camera is not available.'));
      };
      toOverlay({ type: 'photo' });
    }),
};

// ---------------------------------------------------------------- messages from our windows

/** Only our own two pages may call in, each on its own channels. */
function handle(channel, from, action) {
  ipcMain.handle(channel, (event, ...args) => {
    const owner = from === 'overlay' ? overlay : settingsWindow;
    if (!owner || event.senderFrame !== owner.webContents.mainFrame) throw new Error('Not allowed');
    return action(...args);
  });
}

const uninstaller = () => path.join(path.dirname(process.execPath), 'Uninstall Cai Lin.exe');

const JOBS = { Browser: 'Control: windows, tasks and AI requests', GPU: 'Graphics: draws her on the graphics card', 'Network Service': 'Network: talks to the AI and Google', 'Audio Service': 'Sound: microphone and speakers', 'Video Capture': 'Camera: only for photos you ask for', 'Cai Lin voice': 'Voice: hears you and speaks', 'Cai Lin voice download': 'Download: fetches her voice' };

/** What each of the app's processes is for, largest first. */
function processes() {
  const pages = { [overlay?.webContents.getOSProcessId()]: 'Body: her movement, physics and poses', [settingsWindow?.webContents.getOSProcessId()]: 'This settings page' };
  return app.getAppMetrics().map(({ pid, type, name, memory, cpu }) => ({
    pid,
    job: pages[pid] ?? JOBS[name] ?? JOBS[type] ?? name ?? type,
    mb: Math.round((memory.privateBytes ?? memory.workingSetSize) / 1024),
    cpu: Math.round((cpu.percentCPUUsage ?? 0) * 10) / 10,
  })).sort((a, b) => b.mb - a.mb);
}

function settingsState() {
  return {
    settings: settings.visible(),
    missing: missingModels(modelDir()).reduce((sum, { mb }) => sum + mb, 0),
    google: google.connected(),
    enrolled: Boolean(store.read('voiceprint.json', null)),
    skills: skills.learned.map(({ example, pattern, uses }) => ({ example, pattern, uses })),
    facts: memory.facts,
    names: store.read('name.json', []).length,
    installed: app.isPackaged && fs.existsSync(uninstaller()),
    log: store.recentLog(60),
  };
}

function connectPages() {
  let drag = null;
  handle('ready', 'overlay', () => {
    voice?.kill();
    voice = null;
    startVoice();
    if (away) toOverlay({ type: 'away', on: true });
    if (!settings.get('claudeKey') && !settings.get('openaiKey') && !settings.get('openrouterKey') && !settings.values.localModel && !settings.values.claudeSignIn) openSettings();
    return look();
  });
  handle('say', 'overlay', (text) => exchangeWith({ text: String(text).slice(0, 8000) }));
  handle('stop', 'overlay', () => {
    stopExchange();
    toVoice({ type: 'rest' });
  });
  handle('talk', 'overlay', () => {
    stopExchange();
    toVoice({ type: 'listen', patience: FOLLOW_UP_MS });
    return Boolean(voice);
  });
  handle('quiet', 'overlay', () => {
    exchange.quiet = true;
    followUp();
  });
  handle('approve', 'overlay', (id, yes) => answerApproval(id, yes));
  handle('photo', 'overlay', (data) => photo?.(data));
  handle('settings', 'overlay', openSettings);
  handle('solid', 'overlay', (solid) => overlay.setIgnoreMouseEvents(!solid, { forward: true }));
  handle('seats', 'overlay', (lines) => {
    seats = lines;
    hearMusic();
  });
  handle('music', 'overlay', (style) => {
    musicStyle = String(style);
    // Dancing is better on her feet.
    if (style && perched) standUp();
  });
  let moved = false;
  handle('drag', 'overlay', (on) => {
    clearInterval(drag);
    dragging = Boolean(on);
    if (!on) {
      if (!moved) return;
      const now = overlay.getBounds();
      if (settings.values.edgeHide && offScreen(now, screen.getCursorScreenPoint(), fullScreens())) return goAway();
      const x = now.x + now.width / 2;
      const target = [0.47, 0.97].map((part) => droppedOn(otherWindows(), { x, y: now.y + now.height * part })).find(Boolean);
      if (!target || !sitDown({ id: target.id, x })) store.write('window.json', now);
      return;
    }
    moved = false;
    lastContact = Date.now();
    const start = screen.getCursorScreenPoint();
    let bounds = overlay.getBounds();
    drag = setInterval(() => {
      const now = screen.getCursorScreenPoint();
      if (!moved && Math.hypot(now.x - start.x, now.y - start.y) < 6) return;
      if (!moved && leaveSeat()) {
        // Picked up from her seat, she hangs from the mouse at full size.
        const { width, height } = windowSize();
        bounds = { x: Math.round(start.x - width / 2), y: Math.round(start.y - height * 0.3) };
      }
      moved = true;
      overlay.setBounds({ ...windowSize(), x: bounds.x + now.x - start.x, y: bounds.y + now.y - start.y });
    }, 16);
  });

  handle('touch', 'overlay', (zone) => {
    lastContact = Date.now();
    const { line, ...reaction } = touch.react(String(zone));
    // She does not talk over herself, or over a question on the screen.
    if (!line || !exchange.done || !exchange.quiet || approval) return reaction;
    if (voice) {
      exchange = { voice: false, done: true, quiet: false, listen: false };
      toVoice({ type: 'say', text: line });
    }
    return { ...reaction, line };
  });

  handle('quit', 'settings', () => app.quit());
  handle('uninstall', 'settings', async () => {
    const problem = await shell.openPath(uninstaller());
    if (problem) throw new Error(problem);
    app.quit();
  });
  handle('processes', 'settings', processes);
  handle('usage', 'settings', (days) => ({ rows: usage.over(days), claudeToday: usage.claudeToday() }));
  handle('local-models', 'settings', () => findLocal(settings.values.localUrl));
  handle('teach-name', 'settings', () => {
    toVoice({ type: 'name' });
    return Boolean(voice);
  });
  handle('forget-name', 'settings', () => {
    store.write('name.json', []);
    toVoice({ type: 'config', config: { names: [] } });
    return settingsState();
  });
  handle('state', 'settings', settingsState);
  handle('save', 'settings', (changes) => {
    applySettings(changes);
    return settingsState();
  });
  handle('install-voice', 'settings', installVoice);
  handle('enrol', 'settings', () => {
    toVoice({ type: 'enrol' });
    return Boolean(voice);
  });
  handle('forget-voice', 'settings', () => {
    store.write('voiceprint.json', null);
    toVoice({ type: 'config', config: { voiceprint: null } });
    return settingsState();
  });
  handle('google', 'settings', async (on) => {
    if (on) await google.connect();
    else google.disconnect();
    buildTools();
    return settingsState();
  });
  handle('forget-skill', 'settings', (pattern) => {
    skills.forget(pattern);
    return settingsState();
  });
  handle('forget-fact', 'settings', (fact) => {
    memory.forget(fact);
    return settingsState();
  });
}

function buildTools() {
  const places = Object.fromEntries(['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'].map((name) => [name, app.getPath(name)]));
  tools = createTools({ host, places, google, reminders, memory, settings: () => settings.all() });
  if (agent) agent.tools = tools;
}

// ---------------------------------------------------------------- start

app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'data'));
  settings = new Settings(store);
  skills = new Skills(store);
  memory = new Memory(store);
  reminders = new Reminders(store);
  google = new Google({ credentials: () => ({ id: settings.get('googleId'), secret: settings.get('googleSecret') }), secrets: settings, openUrl: (url) => shell.openExternal(url) });
  buildTools();
  // A persona.md in the data folder replaces the built-in character.
  const own = store.file('persona.md');
  const persona = fs.readFileSync(fs.existsSync(own) ? own : path.join(__dirname, '../persona/cai-lin.md'), 'utf8');
  const gate = new Gate({ confirm: askApproval, log: (entry) => store.log(entry) });
  usage = new Usage(store);
  agent = new Agent({ persona, settings: () => settings.all(), tools, gate, skills, memory, mandarin: new MandarinPractice(store), store, usage, onEvent: onAgent });

  // Started by Windows, she waits to be called. Opened by hand, she shows herself.
  away = settings.values.onCall && process.argv.includes(AT_LOGIN);
  if (settings.values.startWithWindows) startWithWindows();
  serveFiles();
  connectPages();
  createOverlay();
  createTray();
  watchForGames();
  watchPower();
  watchQuiet();
  setInterval(() => tray.setToolTip(`Cai Lin: ${gaming.on ? 'gaming mode' : away ? 'waiting for her name' : 'here'}, ${processes().reduce((sum, { mb }) => sum + mb, 0)} MB`), 10_000);
  globalShortcut.register('Control+Alt+C', showChat);
  globalShortcut.register('Control+Alt+G', () => setGaming(!gaming.on));
  setInterval(() => {
    for (const { what } of reminders.due()) announce(`Darling, it is time. ${what}`);
  }, 15_000);
});

app.on('second-instance', showChat);
app.on('window-all-closed', () => {});
app.on('before-quit', () => (quitting = true));
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  voice?.kill();
  installing?.kill();
});
