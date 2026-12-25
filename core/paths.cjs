const path = require('node:path');

const PLACES = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos', 'home'];

// Credentials and browser profiles. She has no reason to open these at all.
const FORBIDDEN = [
  /(^|[\\/])\.(ssh|aws|gnupg|azure|kube|docker)([\\/]|$)/i,
  /(^|[\\/])\.env(\.|$)/i,
  /(^|[\\/])(id_rsa|id_ed25519|credentials|login data|cookies)(\.|$)/i,
  /[\\/]appdata[\\/](local|roaming|locallow)[\\/]/i,
  /[\\/]\.config[\\/]/i,
  /\.(pem|kdbx|pfx|p12)$/i,
];

// Places where a new file runs by itself or changes how programs start.
const SYSTEM = [/^[a-z]:[\\/](windows|program files|programdata)/i, /^\/(etc|usr|bin|sbin|boot|lib)/, /start menu[\\/]programs[\\/]startup/i];

/** Turns "desktop/notes.txt" or a full path into a checked absolute path. */
function resolvePath(input, places) {
  const raw = String(input ?? '').trim().replace(/^["']|["']$/g, '');
  if (!raw || raw.includes('\0')) throw new Error('No path was given.');
  if (/^\\\\|^\/\//.test(raw)) throw new Error('Network paths are not allowed.');
  const [first, ...rest] = raw.replace(/^~(?=[\\/]|$)/, 'home').split(/[\\/]+/);
  const known = places[first.toLowerCase()];
  let full;
  if (known) full = path.resolve(known, ...rest);
  else if (path.isAbsolute(raw)) full = path.resolve(raw);
  else full = path.resolve(places.desktop, raw);
  if (FORBIDDEN.some((rule) => rule.test(full))) throw new Error('That location holds passwords or app secrets, so it is off limits.');
  if (/:/.test(full.slice(2))) throw new Error('That file name is not valid.');
  return { full, insideHome: isInside(full, places.home), system: SYSTEM.some((rule) => rule.test(full)) };
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

module.exports = { resolvePath, isInside, PLACES };
