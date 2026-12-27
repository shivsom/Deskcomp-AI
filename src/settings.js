const { call, onNews } = window.deskcom;
const $ = (id) => document.getElementById(id);

const readable = (message) => message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function fail(error) {
  $('error').textContent = readable(error.message);
  $('error').hidden = false;
  setTimeout(() => ($('error').hidden = true), 8000);
}

const run = (...args) => call(...args).then((state) => state?.settings && draw(state), fail);

function item(text, note, button) {
  const row = document.createElement('li');
  const words = document.createElement('span');
  words.textContent = text;
  row.append(words);
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    row.append(small);
  }
  if (button) {
    const forget = document.createElement('button');
    forget.textContent = 'Forget';
    forget.onclick = button;
    row.append(forget);
  }
  return row;
}

const fill = (id, rows, empty) => $(id).replaceChildren(...(rows.length ? rows : [item(empty)]));

// ---------------------------------------------------------------- pages

const pages = [...document.querySelectorAll('main > section')];
const links = [...document.querySelectorAll('nav a')];
const isOpen = (id) => !$(id).hidden;

function openPage() {
  const id = location.hash.slice(1) || localStorage.page;
  const page = pages.find((one) => one.id === id) ?? pages[0];
  localStorage.page = page.id;
  for (const one of pages) one.hidden = one !== page;
  for (const link of links) {
    if (link.hash === `#${page.id}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.querySelector('main').scrollTop = 0;
  refresh();
}

function refresh() {
  if (isOpen('usage')) showUsage().catch(fail);
  if (isOpen('system')) showProcesses();
}

// ---------------------------------------------------------------- usage

const NAMES = { claude: 'Claude', openai: 'GPT', openrouter: 'OpenRouter', local: 'Local' };
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const count = (value) => (value === undefined ? 'Not reported' : short.format(value));
const dollars = (value) => (value === undefined ? 'Not reported' : value === 0 ? 'Free' : value < 0.01 ? 'Under $0.01' : `$${value.toFixed(2)}`);
let days = 1;
let dailyLimit = 0;

async function showUsage() {
  const { rows, claudeToday } = await call('usage', days);
  for (const button of document.querySelectorAll('#period button')) button.setAttribute('aria-pressed', String(Number(button.dataset.days) === days));
  const sum = (field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
  $('tokens').textContent = short.format(sum('input') + sum('output'));
  $('requests').textContent = short.format(sum('requests'));
  // GPT does not say what a request cost, so its share is missing from the sum.
  const unknown = rows.some(({ usd }) => usd === undefined);
  $('cost').textContent = !rows.length ? '$0' : unknown && !sum('usd') ? 'Not reported' : `${dollars(sum('usd'))}${unknown ? ' +' : ''}`;
  $('models').replaceChildren(...rows.map(({ provider, model, requests, input, output, usd }) => {
    const row = document.createElement('tr');
    row.append(...[`${NAMES[provider] ?? provider}: ${model}`, count(requests), count(input), count(output), dollars(usd)].map((text) => {
      const cell = document.createElement('td');
      cell.textContent = text;
      return cell;
    }));
    return row;
  }));
  if (!rows.length) {
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = 'No AI requests in this period.';
    $('models').append(document.createElement('tr'));
    $('models').lastChild.append(cell);
  }
  $('limit').hidden = !dailyLimit;
  $('limit').value = dailyLimit ? Math.min(1, claudeToday / dailyLimit) : 0;
  $('limit-text').textContent = dailyLimit ? `$${claudeToday.toFixed(3)} of $${dailyLimit.toFixed(2)} used today. At the limit she uses your other models, or rests until tomorrow.` : `$${claudeToday.toFixed(3)} used today, with no limit.`;
}

for (const button of document.querySelectorAll('#period button')) {
  button.onclick = () => {
    days = Number(button.dataset.days);
    showUsage().catch(fail);
  };
}

/** Opens the model she asks first, and says which ones are set up. */
let shown;
function drawProviders({ settings }) {
  const { saved } = settings;
  const ready = { claude: saved.claudeKey || settings.claudeSignIn, openai: saved.openaiKey, openrouter: saved.openrouterKey, local: settings.localModel };
  for (const box of document.querySelectorAll('[data-provider]')) {
    const { provider } = box.dataset;
    const note = $(`${provider}-ready`);
    note.textContent = ready[provider] ? (provider === settings.provider ? 'Asked first' : 'Set up') : 'Not set up';
    note.classList.toggle('ready', Boolean(ready[provider]));
    if (shown !== settings.provider) box.open = provider === settings.provider;
  }
  shown = settings.provider;
}

function draw(state) {
  drawProviders(state);
  dailyLimit = state.settings.dailyLimit;
  if (isOpen('usage')) showUsage().catch(fail);
  for (const field of document.querySelectorAll('[data-setting]')) {
    if (field === document.activeElement && field.type !== 'checkbox') continue;
    const value = state.settings[field.dataset.setting];
    if (field.type === 'checkbox') field.checked = value;
    else field.value = value;
  }
  for (const field of document.querySelectorAll('[data-secret]')) {
    field.value = '';
    field.placeholder = state.settings.saved[field.dataset.secret] ? 'Saved. Paste a new one to replace it' : 'Not set';
  }
  $('voice-missing').hidden = !state.missing;
  $('missing').textContent = `${state.missing} MB`;
  $('enrolled').textContent = state.enrolled ? 'She knows your voice. Other people can chat with her, but cannot make her do things.' : 'She does not know your voice yet, so anyone she hears can ask her for things.';
  $('named').textContent = state.names ? 'She has learned how you say her name.' : 'If she misses her name, teach her how you say it.';
  $('teach-name').disabled = Boolean(state.missing);
  $('forget-name').hidden = !state.names;
  $('leave').hidden = !state.settings.onCall;
  $('uninstall').hidden = !state.installed;
  $('enrol').disabled = Boolean(state.missing);
  $('forget-voice').hidden = !state.enrolled;
  $('google-connect').textContent = state.google ? 'Disconnect Google' : 'Connect Google';
  $('google-connect').onclick = () => run('google', !state.google);
  fill('skills', state.skills.map(({ example, pattern, uses }) => item(example, `used ${uses}×`, () => run('forget-skill', pattern))), 'Nothing yet. Ask her to do something new and she will learn it.');
  fill('facts', state.facts.map((fact) => item(fact, '', () => run('forget-fact', fact))), 'Nothing yet.');
  fill('log', state.log.map(({ at, summary, detail, outcome }) => item(`${summary}${detail ? `: ${detail.slice(0, 160)}` : ''}`, `${new Date(at).toLocaleString()} · ${outcome}`)), 'Nothing yet.');
}

for (const field of document.querySelectorAll('[data-setting]')) {
  field.onchange = () => {
    const number = field.type === 'range' || field.type === 'number';
    run('save', { [field.dataset.setting]: field.type === 'checkbox' ? field.checked : number ? Number(field.value) : field.value.trim() });
  };
}
for (const field of document.querySelectorAll('[data-secret]')) {
  field.onchange = () => field.value && run('save', { [field.dataset.secret]: field.value });
}

$('teach-name').onclick = async () => {
  if (await call('teach-name').catch(() => false)) $('named').textContent = 'Say her name four times, pausing after each one.';
  else fail(new Error('Her voice is not running yet. Try again in a moment.'));
};
$('forget-name').onclick = () => run('forget-name');
$('uninstall').onclick = () => call('uninstall').catch(fail);
$('quit').onclick = () => call('quit').catch(fail);

$('install').onclick = () => {
  $('install').disabled = true;
  $('progress').hidden = false;
  call('install-voice').catch(fail);
};
$('enrol').onclick = async () => {
  if (await call('enrol').catch(() => false)) $('enrolled').textContent = 'Say three different sentences, pausing after each one.';
  else fail(new Error('Her voice is not running yet. Try again in a moment.'));
};
$('forget-voice').onclick = () => run('forget-voice');

async function showLocal() {
  const found = await call('local-models').catch(() => []);
  $('local-models').replaceChildren(...found.flatMap(({ models }) => models).map((name) => new Option(name)));
  $('local-found').textContent = found.length ? `Found ${found.map(({ url, models }) => `${models.length} ${models.length === 1 ? 'model' : 'models'} at ${url}`).join(', ')}.` : 'No local AI is running right now. Start Ollama or LM Studio, then open this page again.';
}

async function showProcesses() {
  const list = await call('processes').catch(() => []);
  fill('processes', list.map(({ job, mb, cpu, pid }) => item(job, `${mb} MB · ${cpu}% · PID ${pid}`)), 'Nothing.');
}
showLocal();
window.addEventListener('hashchange', openPage);
openPage();
setInterval(refresh, 3000);

onNews((news) => {
  if (news.type === 'models') {
    if (news.error) {
      $('install').disabled = false;
      $('progress-text').textContent = news.error;
      return;
    }
    $('progress').value = news.percent;
    $('progress-text').textContent = `${news.step} ${news.percent}%`;
    if (news.percent === 100) run('state');
  } else if (news.type === 'enrolling') $('enrolled').textContent = `Heard ${news.count} of 3. Go on.`;
  else if (news.type === 'naming') $('named').textContent = `Heard ${news.count} of 4. Again.`;
  else if (news.type === 'enrolled' || news.type === 'named') run('state');
  else if (news.type === 'resting' && news.reason === 'timeout') run('state');
});

run('state');
