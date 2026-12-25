// Gmail and Google Calendar with the user's own OAuth client. Sign-in happens
// in the normal browser; the reply comes back to a one-time local address.

const crypto = require('node:crypto');
const http = require('node:http');

const SCOPES = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send'];

const base64url = (value) => Buffer.from(value).toString('base64url');

class Google {
  /** @param {{credentials: () => {id, secret}, secrets: {get, set}, openUrl, fetch?}} deps */
  constructor({ credentials, secrets, openUrl, fetch: fetcher = fetch }) {
    Object.assign(this, { credentials, secrets, openUrl, fetch: fetcher });
  }

  connected() {
    return Boolean(this.secrets.get('googleRefresh'));
  }

  disconnect() {
    this.secrets.set('googleRefresh', '');
    this.access = null;
  }

  async connect() {
    const { id, secret } = this.credentials();
    if (!id || !secret) throw new Error('Add your Google client ID and secret first.');
    const verifier = base64url(crypto.randomBytes(48));
    const state = base64url(crypto.randomBytes(24));
    const server = http.createServer();
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const redirect = `http://127.0.0.1:${server.address().port}`;
    try {
      const code = new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error('The Google sign-in timed out.')), 5 * 60_000).unref();
        server.on('request', (request, response) => {
          const query = new URL(request.url, redirect).searchParams;
          if (!query.has('state')) return response.writeHead(404).end();
          const good = query.get('state') === state && query.get('code');
          response.writeHead(good ? 200 : 400, { 'content-type': 'text/plain' }).end(good ? 'Connected. You can close this tab.' : 'Sign-in failed. Try again from the app.');
          if (good) resolve(query.get('code'));
          else reject(new Error('Google sign-in was refused.'));
        });
      });
      await this.openUrl(
        `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
          client_id: id, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '), state, access_type: 'offline', prompt: 'consent',
          code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        })}`,
      );
      const token = await this.token({ grant_type: 'authorization_code', code: await code, redirect_uri: redirect, code_verifier: verifier });
      this.secrets.set('googleRefresh', token.refresh_token);
    } finally {
      server.close();
    }
  }

  async token(fields) {
    const { id, secret } = this.credentials();
    const response = await this.fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: id, client_secret: secret, ...fields }) });
    const token = await response.json();
    if (!response.ok) throw new Error(`Google sign-in failed: ${token.error_description ?? token.error}`);
    this.access = { value: token.access_token, until: Date.now() + (token.expires_in - 60) * 1000 };
    return token;
  }

  async call(url, options = {}) {
    if (!this.access || this.access.until < Date.now()) await this.token({ grant_type: 'refresh_token', refresh_token: this.secrets.get('googleRefresh') });
    const response = await this.fetch(url, { ...options, headers: { authorization: `Bearer ${this.access.value}`, 'content-type': 'application/json' } });
    const body = await response.json();
    if (!response.ok) throw new Error(`Google said: ${body.error?.message ?? response.status}`);
    return body;
  }

  async events(from, days) {
    const start = new Date(`${from}T00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + days);
    const query = new URLSearchParams({ timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50' });
    const { items = [] } = await this.call(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${query}`);
    return items.map((item) => `${item.start.dateTime ?? item.start.date} to ${item.end.dateTime ?? item.end.date}: ${item.summary ?? '(no title)'}`).join('\n') || 'Nothing scheduled.';
  }

  async createEvent({ title, start, minutes, guests = [] }) {
    const begin = new Date(start);
    if (Number.isNaN(+begin)) throw new Error('The start time is not clear.');
    const event = {
      summary: title,
      start: { dateTime: begin.toISOString() },
      end: { dateTime: new Date(+begin + minutes * 60_000).toISOString() },
      ...(guests.length ? { attendees: guests.map((email) => ({ email })) } : {}),
    };
    await this.call(`https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=${guests.length ? 'all' : 'none'}`, { method: 'POST', body: JSON.stringify(event) });
    return `Added "${title}" to the calendar.`;
  }

  async searchMail(query) {
    const root = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';
    const { messages = [] } = await this.call(`${root}?${new URLSearchParams({ q: query, maxResults: '8' })}`);
    const full = await Promise.all(messages.map(({ id }) => this.call(`${root}/${id}?format=full`)));
    return (
      full
        .map((mail) => {
          const header = (name) => mail.payload.headers.find((item) => item.name.toLowerCase() === name)?.value ?? '';
          return `From: ${header('from')}\nDate: ${header('date')}\nSubject: ${header('subject')}\n${(plainBody(mail.payload) || mail.snippet).slice(0, 1500)}`;
        })
        .join('\n---\n') || 'No matching mail.'
    );
  }

  async sendMail({ to, subject, body }) {
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(to)) throw new Error('That is not one clear email address.');
    const raw = [`To: ${to}`, `Subject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(body).toString('base64')].join('\r\n');
    await this.call('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { method: 'POST', body: JSON.stringify({ raw: base64url(raw) }) });
    return `Sent to ${to}.`;
  }
}

function plainBody(part) {
  if (part.mimeType === 'text/plain' && part.body?.data) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  for (const child of part.parts ?? []) {
    const found = plainBody(child);
    if (found) return found;
  }
  return '';
}

module.exports = { Google, SCOPES };
