const { safeStorage } = require('electron');

const DEFAULTS = {
  name: '',
  provider: 'claude',
  claudeChat: 'claude-sonnet-5-6',
  claudeStrong: 'claude-opus-5-6',
  claudeSignIn: false,
  openaiModel: 'gpt-5.4-mini',
  localUrl: 'http://127.0.0.1:11434/v1',
  localModel: '',
  openrouterModel: 'openrouter/free',
  dailyLimit: 1,
  mic: true,
  voice: 'natural',
  sensitivity: 0.6,
  speed: 1,
  motion: 1,
  scale: 1,
  avatarFile: '',
  fpsKeys: 'alt+r',
  autoGaming: true,
  startWithWindows: false,
  wakeWithWindows: true,
  idlePoses: true,
  edgeHide: true,
  batteryHide: 10,
  onCall: false,
  leaveAfter: 10,
  perch: true,
  dance: true,
};

const SECRETS = ['claudeKey', 'openaiKey', 'openrouterKey', 'googleId', 'googleSecret', 'googleRefresh'];

/** Plain settings in one file; keys and sign-ins encrypted by Windows in another. */
class Settings {
  constructor(store) {
    this.store = store;
    this.values = { ...DEFAULTS, ...store.read('settings.json', {}) };
    this.locked = store.read('secrets.json', {});
    this.open = {};
  }

  get(name) {
    if (!(name in this.open) && this.locked[name]) {
      try {
        this.open[name] = safeStorage.decryptString(Buffer.from(this.locked[name], 'base64'));
      } catch {
        this.open[name] = '';
      }
    }
    return this.open[name] ?? '';
  }

  set(name, value) {
    if (!SECRETS.includes(name)) return;
    this.open[name] = value;
    if (!value) delete this.locked[name];
    else if (safeStorage.isEncryptionAvailable()) this.locked[name] = safeStorage.encryptString(value).toString('base64');
    this.store.write('secrets.json', this.locked);
  }

  update(changes) {
    for (const [name, value] of Object.entries(changes)) {
      if (name in DEFAULTS && typeof value === typeof DEFAULTS[name]) this.values[name] = value;
      else if (SECRETS.includes(name) && typeof value === 'string') this.set(name, value.trim());
    }
    this.store.write('settings.json', this.values);
  }

  /** For the app itself. */
  all() {
    return { ...this.values, claudeKey: this.get('claudeKey'), openaiKey: this.get('openaiKey'), openrouterKey: this.get('openrouterKey') };
  }

  /** For the settings window: says which keys exist, never what they are. */
  visible() {
    return { ...this.values, saved: Object.fromEntries(SECRETS.map((name) => [name, Boolean(this.locked[name] || this.open[name])])) };
  }
}

module.exports = { Settings };
