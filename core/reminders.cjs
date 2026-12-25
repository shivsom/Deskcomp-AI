class Reminders {
  constructor(store) {
    this.store = store;
    this.data = store.read('reminders.json', { reminders: [], tasks: [] });
  }

  save() {
    this.store.write('reminders.json', this.data);
  }

  add(what, when) {
    this.data.reminders.push({ what, at: Date.parse(when) });
    this.save();
  }

  /** Removes and returns everything that is due. */
  due(now = Date.now()) {
    const due = this.data.reminders.filter((item) => item.at <= now);
    if (due.length) {
      this.data.reminders = this.data.reminders.filter((item) => item.at > now);
      this.save();
    }
    return due;
  }

  tasks(action, task) {
    const open = this.data.tasks;
    if (action === 'add') {
      if (!task) throw new Error('Which task?');
      open.push(task);
      this.save();
      return `Added. ${open.length} open.`;
    }
    if (action === 'done') {
      const index = open.findIndex((item) => task && item.toLowerCase().includes(task.toLowerCase()));
      if (index === -1) throw new Error('That task is not on the list.');
      const [finished] = open.splice(index, 1);
      this.save();
      return `Finished: ${finished}. ${open.length} left.`;
    }
    return open.map((item, i) => `${i + 1}. ${item}`).join('\n') || 'Nothing on the list.';
  }
}

class Memory {
  constructor(store) {
    this.store = store;
    this.facts = store.read('memory.json', []);
  }

  add(fact) {
    if (this.facts.includes(fact)) return;
    this.facts = [...this.facts, fact].slice(-60);
    this.store.write('memory.json', this.facts);
  }

  forget(fact) {
    this.facts = this.facts.filter((item) => item !== fact);
    this.store.write('memory.json', this.facts);
  }
}

module.exports = { Reminders, Memory };
