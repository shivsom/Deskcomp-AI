const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../core/store.cjs');
const { Gate } = require('../core/gate.cjs');
const { createTools } = require('../core/tools.cjs');
const { Skills } = require('../core/skills.cjs');
const { Reminders, Memory } = require('../core/reminders.cjs');
const { MandarinPractice } = require('../core/mandarin.cjs');
const { Usage } = require('../core/usage.cjs');
const { Agent } = require('../core/agent.cjs');

const homes = [];
process.once('exit', () => homes.forEach((home) => fs.rmSync(home, { recursive: true, force: true })));

/** A whole assistant on a throwaway home folder, with a scripted model. */
function world({ replies = [], approve = () => true, settings = {}, google } = {}) {
  // The Windows temp folder is inside AppData, which she is not allowed to touch.
  const base = process.platform === 'win32' ? os.homedir() : os.tmpdir();
  const home = fs.realpathSync(fs.mkdtempSync(path.join(base, 'deskcom-test-')));
  homes.push(home);
  const places = { home };
  for (const name of ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos']) {
    places[name] = path.join(home, name);
    fs.mkdirSync(places[name]);
  }
  const did = [];
  const host = new Proxy({}, {
    get: (_, name) => async (...args) => {
      did.push([name, ...args]);
      if (name === 'trash') fs.renameSync(args[0], path.join(home, `trashed-${path.basename(args[0])}`));
      if (name === 'runCommand') return 'output';
      if (name === 'screenshot' || name === 'camera') return { type: 'image/jpeg', data: 'AAAA' };
      return args[0];
    },
  });
  const store = new Store(path.join(home, 'data'));
  const config = { fpsKeys: 'alt+r', dailyLimit: 0, name: 'Alex', ...settings };
  const asked = [];
  const gate = new Gate({
    log: (entry) => store.log(entry),
    confirm: async (request) => {
      asked.push(request);
      return approve(request);
    },
  });
  const memory = new Memory(store);
  const skills = new Skills(store);
  const mandarin = new MandarinPractice(store);
  const tools = createTools({ host, places, google, reminders: new Reminders(store), memory, settings: () => config });
  const events = [];
  const sent = [];
  const provider = {
    name: 'claude',
    send: async (request) => {
      sent.push(structuredClone({ messages: request.messages, system: request.system, tools: request.tools }));
      const next = replies.shift();
      if (next instanceof Error) throw next;
      const { text = '', calls = [], ...rest } = next;
      for (const piece of text.match(/[\s\S]{1,5}/g) ?? []) request.onText(piece);
      const list = calls.map(([name, input], i) => ({ id: `t${sent.length}_${i}`, name, input }));
      return { content: [{ type: 'text', text }, ...list.map((call) => ({ type: 'tool_use', ...call }))], calls: list, stop: list.length ? 'tool_use' : 'end_turn', readOutside: false, used: { input: 100, cached: 0, output: 10, usd: 0.01 }, ...rest };
    },
  };
  const usage = new Usage(store);
  const agent = new Agent({
    persona: 'You are Cai Lin.', settings: () => config, tools, gate, skills, memory, mandarin, store, usage,
    onEvent: (event) => events.push(event),
    routes: () => [{ name: 'claude', model: 'test', make: () => provider }],
  });
  const spoken = () => events.filter((event) => event.type === 'sentence').map((event) => event.text);
  return { home, places, did, store, gate, asked, tools, skills, memory, mandarin, usage, agent, events, sent, spoken, config };
}

module.exports = { world };
