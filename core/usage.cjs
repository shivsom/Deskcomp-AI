// Counts what each AI model used, by day.

const KEEP_DAYS = 90;
const FIELDS = ['requests', 'input', 'cached', 'output', 'usd'];

const dayOf = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function daysAgo(count) {
  const date = new Date();
  date.setDate(date.getDate() - count);
  return dayOf(date);
}

class Usage {
  constructor(store) {
    this.store = store;
    this.days = store.read('usage.json', {});
  }

  /** @param {object} used {input, cached, output, usd}. Whatever the model did not report is left out. */
  add(provider, model, used = {}) {
    const today = (this.days[dayOf(new Date())] ??= {});
    const row = (today[`${provider} ${model}`] ??= {});
    for (const field of FIELDS) if (field in used) row[field] = (row[field] ?? 0) + used[field];
    row.requests = (row.requests ?? 0) + 1;
    const oldest = daysAgo(KEEP_DAYS);
    for (const day of Object.keys(this.days)) if (day < oldest) delete this.days[day];
    this.store.write('usage.json', this.days);
  }

  /** One row for each model over the last days, today included, busiest first. */
  over(days) {
    const from = daysAgo(days - 1);
    const rows = {};
    for (const [day, models] of Object.entries(this.days)) {
      if (day < from) continue;
      for (const [name, used] of Object.entries(models)) {
        const [provider, ...model] = name.split(' ');
        const row = (rows[name] ??= { provider, model: model.join(' ') });
        for (const field of FIELDS) if (field in used) row[field] = (row[field] ?? 0) + used[field];
      }
    }
    return Object.values(rows).sort((a, b) => (b.input ?? 0) + (b.output ?? 0) - (a.input ?? 0) - (a.output ?? 0));
  }

  claudeToday() {
    return this.over(1).reduce((sum, { provider, usd = 0 }) => sum + (provider === 'claude' ? usd : 0), 0);
  }
}

module.exports = { Usage };
