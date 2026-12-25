// Windows-only actions: key presses, volume, opening apps, fullscreen check.
// Calls user32 directly, so nothing has to be started for a key press.

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const POWERSHELL = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const KEY_UP = 2;
const EXTENDED = 1;
const EXTENDED_KEYS = new Set([0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2c, 0x2d, 0x2e, 0x5b, 0xad, 0xae, 0xaf, 0xb0, 0xb1, 0xb2, 0xb3]);
const UNICODE = 4;

let api;
function windows() {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const shell32 = koffi.load('shell32.dll');
  const dwm = koffi.load('dwmapi.dll');
  koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
  api = {
    top: user32.func('intptr_t __stdcall GetTopWindow(intptr_t parent)'),
    next: user32.func('intptr_t __stdcall GetWindow(intptr_t window, uint32_t which)'),
    shown: user32.func('int32_t __stdcall IsWindowVisible(intptr_t window)'),
    iconic: user32.func('int32_t __stdcall IsIconic(intptr_t window)'),
    zoomed: user32.func('int32_t __stdcall IsZoomed(intptr_t window)'),
    titleLength: user32.func('int32_t __stdcall GetWindowTextLengthW(intptr_t window)'),
    style: user32.func('int32_t __stdcall GetWindowLongW(intptr_t window, int32_t index)'),
    owner: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t window, _Out_ uint32_t *process)'),
    bounds: dwm.func('DwmGetWindowAttribute', 'int32_t', ['intptr_t', 'uint32_t', koffi.out(koffi.pointer('RECT')), 'uint32_t']),
    cloaked: dwm.func('DwmGetWindowAttribute', 'int32_t', ['intptr_t', 'uint32_t', koffi.out(koffi.pointer('uint32_t')), 'uint32_t']),
    key: user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)'),
    scan: user32.func('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t type)'),
    state: shell32.func('int32_t __stdcall SHQueryUserNotificationState(_Out_ int32_t *state)'),
  };
  return api;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function pressKeys(codes, hold = 40) {
  const { key, scan } = windows();
  const send = (code, flags) => key(code, scan(code, 0) & 0xff, flags | (EXTENDED_KEYS.has(code) ? EXTENDED : 0), 0);
  const down = [];
  try {
    for (const code of codes) {
      send(code, 0);
      down.push(code);
    }
    // Games read the keyboard once a frame, so a zero-length press is missed.
    if (hold) await pause(hold);
  } finally {
    for (const code of down.reverse()) send(code, KEY_UP);
  }
}

async function setVolume(percent) {
  // One press is two percent, so go to zero and climb back.
  for (let i = 0; i < 50; i++) await pressKeys([0xae], 0);
  for (let i = 0; i < Math.round(percent / 2); i++) await pressKeys([0xaf], 0);
}

/** True while a full-screen game or presentation is in front. */
function gameInFront() {
  const state = [0];
  windows().state(state);
  return state[0] === 3;
}

const VISIBLE_FRAME = 9;
const CLOAKED = 14;
const TOOL_WINDOW = 0x80;
const ON_TOP = 0x8;

/** Where a window is drawn, in screen pixels and without its invisible border. */
function windowState(id) {
  const { bounds, shown, iconic, zoomed, cloaked } = windows();
  if (!shown(id)) return null;
  const hidden = [0];
  cloaked(id, CLOAKED, hidden, 4);
  const box = {};
  if (hidden[0] || bounds(id, VISIBLE_FRAME, box, 16)) return null;
  return { id, rect: { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top }, minimized: Boolean(iconic(id)), maximized: Boolean(zoomed(id)) };
}

/** The ordinary windows of other programs, front to back. */
function listWindows() {
  const { top, next, shown, titleLength, style, owner } = windows();
  const found = [];
  for (let id = top(0), i = 0; id && i < 600; id = next(id, 2), i++) {
    if (!shown(id) || !titleLength(id) || style(id, -20) & TOOL_WINDOW) continue;
    const process_ = [0];
    owner(id, process_);
    if (process_[0] === process.pid) continue;
    const state = windowState(id);
    if (state && state.rect.width > 0) found.push({ ...state, popup: Boolean(style(id, -20) & ON_TOP) });
  }
  return found;
}

const powershell = (command, timeout) =>
  run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`], { windowsHide: true, timeout, maxBuffer: 4e6 });

async function runCommand(command) {
  try {
    const { stdout, stderr } = await powershell(command, 60_000);
    return `${stdout}${stderr ? `\n${stderr}` : ''}`.trim();
  } catch (error) {
    if (error.killed) throw new Error('The command took longer than a minute, so it was stopped.');
    throw new Error((error.stderr || error.message).trim().slice(0, 1500));
  }
}

let apps;
async function listApps() {
  if (!apps) {
    const { stdout } = await powershell('Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress', 20_000);
    apps = [JSON.parse(stdout)].flat();
    setTimeout(() => (apps = null), 10 * 60_000).unref();
  }
  return apps;
}

/** Picks the closest Start menu entry: exact, then starts with, then contains. */
function findApp(list, name) {
  const flat = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const want = flat(name);
  const usable = list.filter((app) => !/uninstall|readme|release notes|help$/i.test(app.Name));
  const by = (test) => usable.filter((app) => test(flat(app.Name))).sort((a, b) => a.Name.length - b.Name.length)[0];
  return want && (by((n) => n === want) ?? by((n) => n.startsWith(want)) ?? by((n) => want.length > 2 && n.includes(want)));
}

async function openApp(name) {
  const app = findApp(await listApps(), name);
  if (!app) throw new Error(`I cannot find an app called ${name}.`);
  // explorer.exe always reports failure, even when the app opens.
  await run('explorer.exe', [`shell:AppsFolder\\${app.AppID}`]).catch(() => {});
  return app.Name;
}

async function typeText(text) {
  windows();
  const koffi = require('koffi');
  api.INPUT ??= koffi.struct('KEYINPUT', { type: 'uint32_t', pad: 'uint32_t', vk: 'uint16_t', scan: 'uint16_t', flags: 'uint32_t', time: 'uint32_t', pad2: 'uint32_t', extra: 'uintptr_t', rest: koffi.array('uint8_t', 8) });
  api.send ??= koffi.load('user32.dll').func('uint32_t __stdcall SendInput(uint32_t count, KEYINPUT *inputs, int size)');
  const base = { type: 1, pad: 0, vk: 0, time: 0, pad2: 0, extra: 0, rest: new Array(8).fill(0) };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      await pressKeys([0x0d], 5);
      continue;
    }
    const scan = text.charCodeAt(i);
    api.send(2, [{ ...base, scan, flags: UNICODE }, { ...base, scan, flags: UNICODE | KEY_UP }], koffi.sizeof(api.INPUT));
    if (i % 20 === 19) await pause(5);
  }
}

module.exports = { pressKeys, setVolume, gameInFront, runCommand, openApp, typeText, findApp, listWindows, windowState };
