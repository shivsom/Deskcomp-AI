// Reads a public web page as plain text. Used with GPT and local models;
// Claude has its own web tools.

const dns = require('node:dns/promises');
const net = require('node:net');

const MAX_BYTES = 1_500_000;

function isPrivateAddress(address) {
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return !/^[23]/.test(lower);
  }
  const [a, b] = address.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
}

async function assertPublic(url) {
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only web addresses can be opened.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addresses.some(({ address }) => isPrivateAddress(address))) throw new Error('That address is on your own network.');
}

function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n')
    .trim();
}

async function readPage(address, { signal } = {}) {
  let url = new URL(address);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(url);
    const response = await fetch(url, { redirect: 'manual', signal: signal ?? AbortSignal.timeout(15000), headers: { accept: 'text/html,text/plain' } });
    const next = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url);
      continue;
    }
    if (!response.ok) throw new Error(`The page answered ${response.status}.`);
    if (!/text|json|xml/.test(response.headers.get('content-type') ?? '')) throw new Error('That is not a text page.');
    const parts = [];
    let size = 0;
    for await (const part of response.body) {
      parts.push(part);
      if ((size += part.length) > MAX_BYTES) break;
    }
    return htmlToText(Buffer.concat(parts).toString('utf8')).slice(0, 12000);
  }
  throw new Error('Too many redirects.');
}

module.exports = { readPage, htmlToText, isPrivateAddress };
