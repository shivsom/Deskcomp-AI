// Windows virtual-key codes, and which shortcuts are harmless enough to press
// without asking.

const KEYS = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5b,
  enter: 0x0d, esc: 0x1b, escape: 0x1b, tab: 0x09, space: 0x20, backspace: 0x08, delete: 0x2e, insert: 0x2d,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  printscreen: 0x2c, pause: 0x13, capslock: 0x14,
  volumemute: 0xad, volumedown: 0xae, volumeup: 0xaf, medianext: 0xb0, mediaprevious: 0xb1, mediastop: 0xb2, mediaplay: 0xb3,
  '`': 0xc0, '-': 0xbd, '=': 0xbb, '[': 0xdb, ']': 0xdd, ';': 0xba, "'": 0xde, ',': 0xbc, '.': 0xbe, '/': 0xbf, '\\': 0xdc,
};
for (let i = 1; i <= 24; i++) KEYS[`f${i}`] = 0x6f + i;
for (let i = 0; i <= 9; i++) KEYS[String(i)] = 0x30 + i;
for (let i = 0; i < 26; i++) KEYS[String.fromCharCode(97 + i)] = 0x41 + i;

const HARMLESS = new Set([
  'alt+r', 'alt+z', 'win+g', 'win+d', 'win+tab', 'win+shift+s', 'win+printscreen', 'ctrl+shift+o', 'printscreen', 'f11', 'f12', 'shift+tab',
]);

function parseKeys(combo) {
  const names = String(combo).toLowerCase().replace(/\s+/g, '').split('+').filter(Boolean);
  const codes = names.map((name) => KEYS[name]);
  if (!names.length || names.length > 4 || codes.some((code) => code === undefined)) throw new Error(`I do not know the shortcut "${combo}".`);
  return { names, codes, harmless: HARMLESS.has(names.join('+')) };
}

module.exports = { parseKeys, KEYS };
