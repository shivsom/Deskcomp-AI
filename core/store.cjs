// Small JSON files in the app's data folder, plus the append-only action log.

const fs = require('node:fs');
const path = require('node:path');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }

  file(name) {
    return path.join(this.dir, name);
  }

  read(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.file(name), 'utf8'));
    } catch {
      return fallback;
    }
  }

  write(name, value) {
    const target = this.file(name);
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(value, null, 1));
    fs.renameSync(`${target}.tmp`, target);
  }

  log(entry) {
    fs.appendFileSync(this.file('actions.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  }

  recentLog(count = 100) {
    try {
      return fs.readFileSync(this.file('actions.jsonl'), 'utf8').trim().split('\n').slice(-count).map((line) => JSON.parse(line)).reverse();
    } catch {
      return [];
    }
  }
}

module.exports = { Store };
