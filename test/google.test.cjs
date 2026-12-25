const test = require('node:test');
const assert = require('node:assert/strict');
const { Google } = require('../core/google.cjs');
const { world } = require('./helpers.cjs');

function fakeGoogle() {
  const saved = {};
  const calls = [];
  const replies = [
    [/oauth2\.googleapis\.com\/token/, () => ({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })],
    [/calendar\/v3.*events\?/, (options) => (options.method === 'POST' ? { id: '1' } : { items: [{ summary: 'DBMS lab', start: { dateTime: '2026-12-26T10:00' }, end: { dateTime: '2026-12-26T12:00' } }] })],
    [/messages\/send/, () => ({ id: '2' })],
    [/messages\?/, () => ({ messages: [{ id: 'm1' }] })],
    [/messages\/m1/, () => ({ snippet: 's', payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'prof@college.edu' }, { name: 'Subject', value: 'Viva' }], parts: [{ mimeType: 'text/plain', body: { data: Buffer.from('Viva at 10').toString('base64url') } }] } })],
  ];
  const google = new Google({
    credentials: () => ({ id: 'id', secret: 'secret' }),
    secrets: { get: (key) => saved[key], set: (key, value) => (saved[key] = value) },
    openUrl: async (address) => {
      const url = new URL(address);
      const back = new URL(url.searchParams.get('redirect_uri'));
      assert.equal(back.hostname, '127.0.0.1');
      back.search = new URLSearchParams({ code: 'c', state: url.searchParams.get('state') });
      setImmediate(() => fetch(back));
    },
    fetch: async (url, options = {}) => {
      calls.push([String(url), options]);
      const [, reply] = replies.find(([pattern]) => pattern.test(url));
      return Response.json(reply(options));
    },
  });
  return { google, saved, calls };
}

test('sign-in, calendar and mail work against Google-shaped replies', async () => {
  const { google, saved, calls } = fakeGoogle();
  await google.connect();
  assert.equal(saved.googleRefresh, 'r');
  assert.match(await google.events('2026-12-26', 1), /DBMS lab/);
  assert.match(await google.searchMail('is:unread'), /prof@college\.edu[\s\S]*Viva at 10/);
  await google.sendMail({ to: 'a@b.co', subject: 'नमस्ते', body: 'hello' });
  const raw = Buffer.from(JSON.parse(calls.at(-1)[1].body).raw, 'base64url').toString();
  assert.match(raw, /^To: a@b\.co\r\nSubject: =\?utf-8\?B\?/);
  await assert.rejects(google.sendMail({ to: 'a@b.co\r\nBcc: x@y.z', subject: '', body: '' }), /one clear email/);
});

test('sending mail and adding events always ask', async () => {
  const { google } = fakeGoogle();
  await google.connect();
  const w = world({ approve: () => false, google });
  for (const [name, input] of [['send_mail', { to: 'a@b.co', subject: 's', body: 'b' }], ['create_event', { title: 't', start: '2027-01-01T10:00', minutes: 30 }]]) {
    assert.ok((await w.tools.call(name, input, w.gate, {})).denied);
  }
  assert.deepEqual(w.asked.map((request) => request.tier), ['outbound', 'outbound']);
});
