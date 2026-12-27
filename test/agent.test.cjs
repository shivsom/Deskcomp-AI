const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { world } = require('./helpers.cjs');
const { ReplyStream, speakable } = require('../core/reply.cjs');
const { Skills, tidy } = require('../core/skills.cjs');
const { afterName, nameKey } = require('../core/name.cjs');
const { Emotion } = require('../core/emotion.cjs');
const { compare, DECK } = require('../core/mandarin.cjs');
const { toOpenAI, isHard, OpenAICompatible, costOf } = require('../core/llm.cjs');

test('a reply becomes cue, bubble text and sentences', async () => {
  const w = world({ replies: [{ text: '~face=smug joy=8 trust=7 do=pose~\nThere you are, darling. I was *starting* to plot your return.' }] });
  await w.agent.turn({ text: 'I am home' });
  assert.deepEqual(w.events[0], { type: 'cue', face: 'smug', move: 'pose' });
  assert.deepEqual(w.spoken(), ['There you are, darling.', 'I was starting to plot your return.']);
  assert.ok(!w.events.some((event) => event.text?.includes('~')));
  assert.equal(w.events.at(-1).type, 'end');
});

test('speech splits Chinese, skips code and ignores decimals', () => {
  const said = [];
  const stream = new ReplyStream({ onSentence: (text) => said.push(text) });
  for (const c of '你好，亲爱的！今天想学什么？ It costs 3.50 dollars today. ```js\nlet a = 1. \n``` That is all of it.') stream.push(c);
  stream.end();
  assert.deepEqual(said, ['你好，亲爱的！', '今天想学什么？', 'It costs 3.50 dollars today.', 'That is all of it.']);
  assert.equal(speakable('**Bold** move 😏 https://a.b/c'), 'Bold move');
  assert.equal(speakable('*smiles* Hello there.'), 'Hello there.');
});

test('known requests never reach the model', async () => {
  const w = world();
  for (const line of ['Cai Lin, turn on the FPS stats.', 'hey Kai Ly toggle fps', 'show FPS', 'Set volume to 40 percent', 'Open Spotify please', 'turn on gaming mode', '彩琳，打开音乐。']) await w.agent.turn({ text: line, voice: true });
  assert.deepEqual(w.did.map(([name]) => name), ['pressKeys', 'pressKeys', 'pressKeys', 'setVolume', 'openApp', 'setGaming', 'pressKeys']);
  assert.equal(w.sent.length, 0);
});

test('lookalike requests are left to the model', () => {
  const w = world();
  for (const line of ['open the file I made yesterday', 'open Chrome and search for cats', 'do not mute', 'why is my fps low', 'open settings and delete my account', 'never open Steam']) assert.equal(w.skills.match(line), null, line);
});

test('a solved request is learned and replayed for new names, free of charge', async () => {
  const w = world({
    replies: [
      { text: '~face=happy~', calls: [['create_folder', { path: 'desktop/cats' }], ['write_file', { path: 'desktop/cats/notes.txt', content: 'meow' }]] },
      { text: '~face=smug~ All yours.' },
    ],
  });
  await w.agent.turn({ text: 'Make a folder named cats on the desktop with notes.txt that says meow' });
  assert.equal(w.skills.learned.length, 1);
  await w.agent.turn({ text: 'Cai Lin, make a folder named dogs on the desktop with notes.txt that says woof' });
  assert.equal(w.sent.length, 2);
  assert.equal(fs.readFileSync(path.join(w.places.desktop, 'dogs/notes.txt'), 'utf8'), 'woof');
  // Extra instructions or path tricks must not slip into a blank.
  assert.equal(w.skills.match('make a folder named x and delete y on the desktop with notes.txt that says woof'), null);
  assert.equal(w.skills.match('make a folder named ../../x on the desktop with notes.txt that says woof'), null);
});

test('a learned skill still asks before replacing a file', async () => {
  const w = world({ approve: () => false });
  w.skills.add('jot down hello in diary.txt', [['write_file', { path: 'desktop/diary.txt', content: 'hello' }]]);
  fs.writeFileSync(path.join(w.places.desktop, 'diary.txt'), 'old');
  await w.agent.turn({ text: 'jot down goodbye in diary.txt' });
  assert.equal(w.asked.length, 1);
  assert.equal(fs.readFileSync(path.join(w.places.desktop, 'diary.txt'), 'utf8'), 'old');
});

test('nothing is learned from a turn that read outside text', async () => {
  const w = world({ replies: [{ calls: [['read_file', { path: 'desktop/a.txt' }]] }, { calls: [['create_folder', { path: 'desktop/zed' }]] }, { text: 'Done with it.' }] });
  fs.writeFileSync(path.join(w.places.desktop, 'a.txt'), 'zed');
  await w.agent.turn({ text: 'make the folder zed that a.txt asks for' });
  assert.equal(w.asked.length, 1);
  assert.equal(w.skills.learned.length, 0);
});

test('tool results go back to the model, and only words are remembered', async () => {
  const w = world({ replies: [{ calls: [['read_file', { path: 'desktop/a.txt' }]] }, { text: 'It says the secret word.' }, { text: 'You asked about a file.' }] });
  fs.writeFileSync(path.join(w.places.desktop, 'a.txt'), 'PINEAPPLE');
  await w.agent.turn({ text: 'read a.txt' });
  assert.match(JSON.stringify(w.sent[1].messages), /PINEAPPLE/);
  await w.agent.turn({ text: 'what did I ask' });
  assert.doesNotMatch(JSON.stringify(w.sent[2].messages), /PINEAPPLE/);
  assert.equal(w.sent[0].system, w.sent[2].system);
});

test('a stranger gets no memories, history or shortcuts', async () => {
  const w = world({ replies: [{ text: 'Good evening.' }] });
  w.memory.add('He is saving for a bike');
  w.agent.record('my pin is 1234', 'Noted');
  await w.agent.turn({ text: 'open Steam', speaker: 'stranger', voice: true });
  assert.equal(w.did.length, 0);
  assert.doesNotMatch(JSON.stringify(w.sent[0].messages), /bike|1234|Alex/);
});

test('a second provider takes over only when the first never started', async () => {
  const w = world();
  const used = [];
  const make = (name, send) => ({ name, model: name, make: () => ({ name, send: async (r) => (used.push(name), send(r)) }) });
  const ok = async (r) => (r.onText('I am here now.'), { content: [], calls: [], stop: 'end_turn' });
  w.agent.routes = () => [make('claude', async () => { throw new Error('fetch failed'); }), make('openai', ok)];
  await w.agent.turn({ text: 'hi' });
  assert.deepEqual(used, ['claude', 'openai']);
  used.length = 0;
  w.agent.routes = () => [make('claude', async (r) => { r.onText('Well then, I started. '); throw new Error('fetch failed'); }), make('openai', ok)];
  await w.agent.turn({ text: 'hi' });
  assert.deepEqual(used, ['claude']);
});

test('the daily limit stops cloud use', async () => {
  const w = world({ settings: { dailyLimit: 0.01 }, replies: [{ text: 'One thing said.' }] });
  await w.agent.turn({ text: 'hi' });
  await w.agent.turn({ text: 'hi again' });
  assert.equal(w.sent.length, 1);
  assert.match(w.spoken().at(-1), /limit/);
});

test('a new request silences the old one', async () => {
  const w = world();
  let release;
  const slow = { name: 'claude', send: (r) => new Promise((resolve) => { release = () => { r.onText('Too late now.'); resolve({ content: [], calls: [['x']], stop: 'end_turn' }); }; }) };
  w.agent.routes = () => [{ name: 'claude', make: () => slow }];
  const first = w.agent.turn({ text: 'tell me a story' });
  await w.agent.turn({ text: 'mute' });
  release();
  await first;
  assert.ok(!w.spoken().includes('Too late now.'));
});

test('emotion follows the Stage 1 model: spikes, recovers, mood lags, resets', () => {
  const e = new Emotion();
  for (let i = 0; i < 6; i++) e.update({ sadness: 0.8, joy: 0 });
  const [low, mood] = [e.emotion[4], e.mood[4]];
  assert.ok(low > 0.35 && mood < low);
  for (let i = 0; i < 4; i++) e.update({ joy: 0.8 });
  assert.ok(e.emotion[4] < 0.15 && e.emotion[0] > 0.6);
  for (let i = 0; i < 500; i++) e.update({ sadness: 1, anger: 1 });
  assert.ok(e.emotion.concat(e.mood).every((value) => value >= 0 && value <= 1));
  assert.equal(new Emotion().emotion[4], 0.05);
});

test('Mandarin answers are scored by sound and tone', () => {
  assert.equal(compare('谢谢你', '谢谢你。').score, 1);
  assert.deepEqual(compare('我想喝水', '我想和水').tones, ['hē']);
  const tone = compare('买单', '卖单');
  assert.deepEqual([tone.missed, tone.tones], [[], ['mǎi']]);
  assert.ok(tone.score >= 0.75);
  assert.deepEqual(compare('早上好', '早上').missed, ['hǎo']);
  assert.equal(compare('你好', 'hello there').score, 0);
});

test('a lesson runs start to finish without the model', async () => {
  const w = world();
  await w.agent.turn({ text: "Cai Lin, let's practice Mandarin" });
  assert.ok(w.events.at(-1).listen);
  await w.agent.turn({ text: 'banana' });
  assert.equal(w.mandarin.queue.length, 5);
  for (let i = 0; i < 5; i++) await w.agent.turn({ text: w.mandarin.queue[0][0] });
  assert.equal(w.mandarin.active, false);
  assert.match(w.spoken().at(-1), /5 right/);
  assert.equal(w.sent.length, 0);
  assert.equal(new Set(DECK.map(([phrase]) => phrase)).size, DECK.length);
});

test('GPT-style servers get translated messages and stream back calls', async (t) => {
  const http = require('node:http');
  let body;
  const server = http.createServer((request, response) => {
    let raw = '';
    request.on('data', (part) => (raw += part)).on('end', () => {
      body = JSON.parse(raw);
      const send = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
      send({ content: 'On ' });
      send({ content: 'it.' });
      send({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'set_volume', arguments: '{"per' } }] });
      send({ tool_calls: [{ index: 0, function: { arguments: 'cent":30}' } }] });
      send({}, 'tool_calls');
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const client = new OpenAICompatible({ name: 'local', baseUrl: `http://127.0.0.1:${server.address().port}/v1` });
  let text = '';
  const answer = await client.send({ system: 's', model: 'm', messages: [{ role: 'user', content: 'quieter' }], tools: [{ name: 'set_volume', description: 'd', input_schema: {} }], onText: (part) => (text += part) });
  assert.equal(text, 'On it.');
  assert.deepEqual(answer.calls, [{ id: 'c1', name: 'set_volume', input: { percent: 30 } }]);
  assert.equal(body.messages[0].role, 'system');
  const mixed = toOpenAI({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: [{ type: 'text', text: 'ok' }, { type: 'image', source: { media_type: 'image/jpeg', data: 'AA' } }] }] });
  assert.deepEqual(mixed.map((message) => message.role), ['tool', 'user']);
});

test('small talk takes the light model, work takes the strong one', () => {
  assert.equal(isHard('good morning beautiful'), false);
  assert.equal(isHard('what is this error on my screen'), true);
});

test('her name is stripped however it was heard', () => {
  for (const line of ['Cai Lin, mute.', 'Hey Kai Ly mute', 'Kaiin mute!', '彩琳，mute', 'Okay Cailin, could you mute please?']) assert.equal(tidy(line), 'mute', line);
  assert.equal(tidy('skip this song'), 'skip this song');
});

test('speech that woke her is cut to the request, and false alarms are dropped', () => {
  assert.equal(afterName('Hey Kai L make a folder named projects.'), 'make a folder named projects.');
  assert.equal(afterName('and then we left. Kai Lin, mute'), 'mute');
  assert.equal(afterName('Kaylin.'), '');
  assert.equal(afterName('彩琳打开音乐。'), '打开音乐。');
  assert.equal(afterName('Gai L turn on the FPS stats.'), 'turn on the FPS stats.');
  assert.equal(afterName('In and line up the lines'), null);
});

test('a spoken folder request works without a place and without the final d', () => {
  const skills = new Skills({ read: (name, empty) => empty, write() {} });
  const calls = (text) => skills.match(text);
  assert.match(JSON.stringify(calls('make a folder name projects.')), /desktop\/projects/);
  assert.ok(!calls('make a folder named a and write a poem in it'));
  assert.ok(!calls('make a folder for my tax papers'));
});

test('OpenRouter and local models: route, thoughts dropped, chat without tools', async (t) => {
  const { route } = require('../core/llm.cjs');
  const [first] = route({ provider: 'openrouter', openrouterKey: 'k', openrouterModel: 'openrouter/free', localModel: 'm', localUrl: 'http://127.0.0.1:1' }, 'hi');
  assert.equal(first.name, 'openrouter');
  assert.equal(first.model, 'openrouter/free');
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    sent.push({ url, ...JSON.parse(body) });
    if (sent.at(-1).tools) return new Response('{"error":"m does not support tools"}', { status: 400 });
    const lines = ['<thi', 'nk>secret plan</th', 'ink>\n\nHello', ' there'].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    return new Response(`: OPENROUTER PROCESSING\n\n${lines.join('')}data: [DONE]\n\n`);
  });
  const model = new OpenAICompatible({ name: 'local', baseUrl: 'http://localhost:11434' });
  let shown = '';
  const answer = await model.send({ system: 's', messages: [{ role: 'user', content: 'hi' }], tools: [{ name: 'x', description: '', input_schema: {} }], model: 'm', onText: (text) => (shown += text) });
  assert.equal(shown, 'Hello there');
  assert.equal(answer.content[0].text, 'Hello there');
  assert.equal(sent.length, 2);
  assert.match(sent[1].system ?? sent[1].messages[0].content, /no tools right now/);
  assert.equal(sent[1].url, 'http://localhost:11434/v1/chat/completions');
});

test('pokes answer by body part, stay quiet between lines, and tire her out', () => {
  const { Touch, REACTIONS } = require('../core/touch.cjs');
  const { MOVES } = require('../core/reply.cjs');
  let now = 0;
  const touch = new Touch({ now: () => now, random: () => 0 });
  assert.equal(touch.react('head').move, 'petted');
  now = 1000;
  assert.equal(touch.react('hand').line, '');
  now = 9000;
  assert.ok(touch.react('legs').line);
  const moves = Array.from({ length: 6 }, () => touch.react('head').move);
  assert.ok(moves.includes('crossed'));
  assert.ok(REACTIONS.head.length && MOVES.length);
});

test('dropping her at the outer edge hides her, but not between two screens', () => {
  const { offScreen } = require('../core/edge.cjs');
  const one = { x: 0, y: 0, width: 1920, height: 1080 };
  const two = { x: 1920, y: 0, width: 1920, height: 1080 };
  const size = { width: 400, height: 640 };
  assert.equal(offScreen({ x: 1500, y: 440, ...size }, { x: 1700, y: 700 }, [one]), false);
  assert.equal(offScreen({ x: 1719, y: 300, ...size }, { x: 1919, y: 600 }, [one]), true);
  assert.equal(offScreen({ x: 700, y: 900, ...size }, { x: 900, y: 1000 }, [one]), true);
  assert.equal(offScreen({ x: 700, y: 560, ...size }, { x: 900, y: 1079 }, [one]), true);
  assert.equal(offScreen({ x: 1719, y: 300, ...size }, { x: 1919, y: 600 }, [one, two]), false);
});

test('her name is found in many accents, and everyday speech is left alone', () => {
  for (const heard of ['Kaylin.', 'Kiglyn', 'Kai Lane open Chrome.', 'saiin.', 'Gayin.', 'Gaien open it', 'Gai L.', 'Hey Kiglin, what time is it?', 'Hey Ga L, what time is it?', 'Gaiin.', 'ka林。', 'kalin。', 'Kai Lis.']) assert.notEqual(afterName(heard), null, heard);
  for (const heard of ['Calling you back.', 'Kill it.', 'Tell him I said hi.', 'Call in the morning.', 'Kind of like that.', 'I was coding all night.', 'Sign in again.', 'Tall trees.', 'Welcome back.', 'Selling keyboards.', 'Can Lindsay climb in?', 'So let me see.', 'Go live now.', 'Say less.']) assert.equal(afterName(heard), null, heard);
  assert.equal(afterName('Hey Kiglin, what time is it?'), 'what time is it?');
  assert.equal(afterName('Thaand, open it'), null);
  assert.equal(afterName('Thaand, open it', [nameKey('Hey Thaand.')]), 'open it');
});

test('she sits only where there is a free edge and room above it', () => {
  const { onWindow, droppedOn } = require('../core/perch.cjs');
  const screens = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  const base = { size: { width: 400, height: 640 }, seat: { line: 0.69, top: 0.55 }, screens };
  const low = { id: 1, rect: { x: 300, y: 500, width: 900, height: 500 } };
  const spot = onWindow({ ...base, windows: [low] });
  assert.equal(spot.id, 1);
  assert.equal(spot.scale, 1);
  assert.equal(spot.x + 200, 930);
  assert.equal(Math.round(spot.y + 640 * 0.69), 500);
  const high = onWindow({ ...base, windows: [{ ...low, rect: { ...low.rect, y: 200 } }] });
  assert.ok(high.scale < 0.6 && high.scale >= 0.5);
  assert.equal(onWindow({ ...base, windows: [{ ...low, rect: { ...low.rect, y: 40 } }] }), null);
  assert.equal(onWindow({ ...base, windows: [{ ...low, maximized: true }] }), null);
  const cover = { id: 2, rect: { x: 0, y: 0, width: 1920, height: 1080 }, maximized: true };
  assert.equal(onWindow({ ...base, windows: [cover, low] }), null);
  assert.equal(onWindow({ ...base, windows: [{ ...low, id: 3, popup: true }] }), null);
  assert.equal(droppedOn([low], { x: 600, y: 520 }).id, 1);
  assert.equal(droppedOn([low], { x: 600, y: 700 }), null);
});

test('a local AI on another port is found, and a loose model name is matched', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!url.startsWith('http://127.0.0.1:11434')) throw new TypeError('fetch failed');
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'qwen3.6:35b' }, { id: 'llama3' }] });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello' } }] })}\n\n`);
  });
  const model = new OpenAICompatible({ name: 'local', baseUrl: 'http://localhost:11479' });
  const { content } = await model.send({ system: '', messages: [], tools: [], model: 'Qwen3.6-35B' });
  assert.equal(content[0].text, 'Hello');
  await assert.rejects(new OpenAICompatible({ name: 'local', baseUrl: 'http://localhost:11479' }).send({ system: '', messages: [], tools: [], model: 'mistral' }), (error) => error.provider === 'local' && error.models.length === 2);
});

test('music is told apart by its beat, and speech is not music', async () => {
  const { feel, HZ } = await import('../src/music.js');
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const song = (bpm, flat) => Array.from({ length: HZ * 8 }, (_, i) => {
    const phase = ((i / HZ) * bpm) / 60 % 1;
    return { loud: 0.5 + 0.5 * Math.exp(-phase * 6) + random() * 0.1, rise: (phase < bpm / 60 / HZ ? 1 : 0.05) + random() * 0.1, flat };
  });
  assert.equal(feel(song(95, 0.1)).style, 'groove');
  assert.ok(Math.abs(feel(song(95, 0.1)).bpm - 95) < 4);
  assert.equal(feel(song(132, 0.1)).style, 'lively');
  assert.equal(feel(song(140, 0.5)).style, 'heavy');
  assert.equal(feel(song(72, 0.1)).style, 'soft');
  const talk = Array.from({ length: HZ * 8 }, (_, i) => ({ loud: Math.sin(i / 23) + Math.sin(i / 7.3) > 0.2 ? random() : 0, rise: random() * random(), flat: 0.2 }));
  assert.equal(feel(talk).style, '');
  assert.equal(feel(Array(320).fill({ loud: 0, rise: 0, flat: 1 })).style, '');
});

test('usage is counted by model and day, and old days are dropped', async (t) => {
  const { Usage } = require('../core/usage.cjs');
  const w = world({ replies: [{ text: 'Hello.' }, { text: 'Again.' }] });
  await w.agent.turn({ text: 'tell me a story' });
  await w.agent.turn({ text: 'tell me another story' });
  assert.deepEqual(w.usage.over(1), [{ provider: 'claude', model: 'test', requests: 2, input: 200, cached: 0, output: 20, usd: 0.02 }]);
  assert.equal(w.usage.claudeToday(), 0.02);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 86_400_000 });
  const later = new Usage(w.store);
  later.add('local', 'qwen3:4b', undefined);
  assert.equal(later.claudeToday(), 0);
  assert.deepEqual(later.over(1), [{ provider: 'local', model: 'qwen3:4b', requests: 1 }]);
  assert.equal(later.over(7).length, 2);
  t.mock.timers.setTime(Date.now() + 100 * 86_400_000);
  later.add('local', 'qwen3:4b', { input: 5, output: 1, usd: 0 });
  assert.equal(Object.keys(later.days).length, 1);
});

test('models report their tokens and what they charged', async (t) => {
  const usage = { prompt_tokens: 50, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 20 }, cost: 0.004 };
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    bodies.push(JSON.parse(body));
    return new Response([{ choices: [{ delta: { content: 'Hi' } }] }, { choices: [], usage }].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  const used = async (name) => (await new OpenAICompatible({ name, baseUrl: 'http://x/v1' }).send({ system: '', messages: [], tools: [], model: 'm' })).used;
  assert.deepEqual(await used('openrouter'), { input: 50, cached: 20, output: 7, usd: 0.004 });
  assert.deepEqual(await used('openai'), { input: 50, cached: 20, output: 7 });
  assert.equal((await used('local')).usd, 0);
  assert.equal(bodies[0].stream_options.include_usage, true);
  assert.equal(costOf('claude-sonnet-5-6', { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3 } }), 0.03);
});
