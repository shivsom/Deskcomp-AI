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
const { Settings } = require('./settings.cjs');
const { missingModels } = require('./models.cjs');
const windows = require('./windows.cjs');

const DIST = path.join(__dirname, '../dist');
const CUSTOM = '/custom-avatar';
const SIZE = { width: 400, height: 640 };
const FOLLOW_UP_MS = 6000;
const APPROVAL_MS = 60_000;

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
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
let reminders;
let voice = null;
let gaming = { on: false, auto: false };
// Off the screen until he calls her. Only the microphone keeps working.
let away = false;
let lastContact = Date.now();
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
  const allowed = (permission, origin) => permission === 'media' && String(origin).startsWith('app://ui');
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(allowed(permission, contents.getURL())));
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
  overlay.once('ready-to-show', () => overlay.showInactive());
}

function openSettings() {
  if (settingsWindow) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({ width: 720, height: 780, title: 'Cai Lin settings', backgroundColor: '#15101d', autoHideMenuBar: true, webPreferences: preferences() });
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
  toOverlay({ type: 'away', on: true });
  overlay.hide();
  if ((!voice || !settings.values.mic) && process.platform === 'win32') tray?.displayBalloon({ iconType: 'info', title: 'Cai Lin is hidden', content: 'She cannot hear you right now. Press Ctrl+Alt+C or click her icon to bring her back.' });
}

function comeBack() {
  lastContact = Date.now();
  if (!away) return;
  away = false;
  placeOnScreen();
  toOverlay({ type: 'away', on: false });
  if (!gaming.on) overlay.showInactive();
}

/** Back to where she last stood, or the corner if that place is gone. */
function placeOnScreen() {
  const { width, height } = windowSize();
  overlay.setBounds({ width, height, ...homeSpot(width, height) });
}

function watchPower() {
  setInterval(() => {
    const { batteryHide } = settings.values;
    if (!batteryHide || away || gaming.on || !exchange.done || approval || !powerMonitor.isOnBatteryPower()) return;
    if (Date.now() - lastContact > batteryHide * 60_000) goAway();
  }, 20_000);
  let greeted = 0;
  const welcome = () => {
    // Waking and unlocking come one after the other.
    if (!settings.values.wakeWithWindows || gaming.on || Date.now() - greeted < 60_000) return;
    greeted = Date.now();
    comeBack();
    toOverlay({ type: 'cue', face: 'happy', move: 'wave' });
  };
  powerMonitor.on('resume', welcome);
  powerMonitor.on('unlock-screen', welcome);
}

// ---------------------------------------------------------------- modes

function setGaming(on, auto = false) {
  if (gaming.on === on) return;
  gaming = { on, auto };
  toVoice({ type: 'config', config: { gaming: on } });
  toOverlay({ type: 'gaming', on });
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

function applySettings(changes) {
  settings.update(changes);
  const { values } = settings;
  toVoice({ type: 'config', config: { voice: values.voice, speed: values.speed, sensitivity: values.sensitivity } });
  toOverlay({ type: 'settings', ...look() });
  // Run from source, Windows has to be told where the project is as well.
  if ('startWithWindows' in changes) app.setLoginItemSettings({ openAtLogin: values.startWithWindows, ...(app.isPackaged ? {} : { path: process.execPath, args: [`"${app.getAppPath()}"`] }) });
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
  child.postMessage({ type: 'start', dir: modelDir(), config: { voice: values.voice, speed: values.speed, sensitivity: values.sensitivity, gaming: gaming.on, threads, voiceprint: store.read('voiceprint.json', null) } }, [port1]);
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
  if (message.type === 'wake') {
    stopExchange();
    // While she is away, a sound that was only like her name must not bring her back.
    if (away) return;
    if (gaming.on) toOverlay({ type: 'chime' });
  } else if (message.type === 'called') {
    if (!away) return;
    comeBack();
    toOverlay({ type: 'voice', state: 'wake' });
    toOverlay({ type: 'cue', face: 'happy', move: 'greet' });
  } else if (message.type === 'heard') {
    toOverlay({ type: 'you', text: message.text });
    exchangeWith({ text: message.text, voice: true, speaker: message.speaker, tone: message.tone });
  } else if (message.type === 'enrolled') store.write('voiceprint.json', message.voiceprint);
  else if (message.type === 'error') store.log({ tool: 'voice', summary: 'Error', outcome: message.message });
  if (!away && ['wake', 'listening', 'resting', 'ready', 'heard'].includes(message.type)) toOverlay({ type: 'voice', state: message.type });
  if (['enrolling', 'enrolled', 'resting'].includes(message.type)) toSettings(message.type === 'enrolled' ? { type: 'enrolled' } : message);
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

function exchangeWith(input) {
  stopExchange();
  lastContact = Date.now();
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

function settingsState() {
  return {
    settings: settings.visible(),
    missing: missingModels(modelDir()).reduce((sum, { mb }) => sum + mb, 0),
    google: google.connected(),
    enrolled: Boolean(store.read('voiceprint.json', null)),
    skills: skills.learned.map(({ example, pattern, uses }) => ({ example, pattern, uses })),
    facts: memory.facts,
    log: store.recentLog(60),
    spent: agent.spentToday(),
  };
}

function connectPages() {
  let drag = null;
  handle('ready', 'overlay', () => {
    voice?.kill();
    voice = null;
    startVoice();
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
  handle('drag', 'overlay', (on) => {
    clearInterval(drag);
    if (!on) {
      const screens = screen.getAllDisplays().map(({ bounds }) => bounds);
      if (settings.values.edgeHide && offScreen(overlay.getBounds(), screen.getCursorScreenPoint(), screens)) goAway();
      else store.write('window.json', overlay.getBounds());
      return;
    }
    lastContact = Date.now();
    const start = screen.getCursorScreenPoint();
    const bounds = overlay.getBounds();
    drag = setInterval(() => {
      const now = screen.getCursorScreenPoint();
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
  agent = new Agent({ persona, settings: () => settings.all(), tools, gate, skills, memory, mandarin: new MandarinPractice(store), store, onEvent: onAgent });

  serveFiles();
  connectPages();
  createOverlay();
  createTray();
  watchForGames();
  watchPower();
  globalShortcut.register('Control+Alt+C', showChat);
  globalShortcut.register('Control+Alt+G', () => setGaming(!gaming.on));
  setInterval(() => {
    for (const { what } of reminders.due()) announce(`Darling, it is time. ${what}`);
  }, 15_000);
});

app.on('second-instance', showChat);
app.on('window-all-closed', () => {});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  voice?.kill();
  installing?.kill();
});
