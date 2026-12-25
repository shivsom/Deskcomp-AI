// Finds her name in what the speech recogniser wrote. "Cai Lin" is not an
// English name, so it comes out differently for every accent: Kaylin, Gai Lin,
// Tsai Lynn, Kiglyn, 彩琳.

const EXACT = '(?:(?:cai|kai|kay|kei|ky|tsai|sai|chai|h|k)[\\s-]?(?:lin|lynn|ling|lyn|ly|li|l|lean)\\b|(?:cai|kai|kaiin|kayin|kain|kin|kiin)\\b|(?:彩|开|凯|采|蔡)(?:琳|林|鳞|麟|玲)?)';
const GREETING = /^(?:hey|hi|hay|hate|ok|okay|hello|oh|yo|嘿|嗨|喂)$/i;

// One or two words, joined: a hard first sound, a vowel, then l and an ending,
// or the l swallowed as in "Kaiin".
const LIKE = /^(?:(?:k|g|c|q|ts|s|t)h?(?:a+[iye]*|ei|ey|ie|i|y|e|u)(?:gh?|d|h)?l{1,2}(?:(?:i|ee|ea|ie|y|e)(?:nn?|m|ng|nd|ne|ns|s|land)?|a|ay|ane|and)|[kg]a+[iy]?l|(?:k|g|c|ts|s)(?:a+[iy]+[ie]*|ye|ii)n|k[dg]?lyn+|k[dg]?lin+|ka+林|ka+琳)$/i;
// Everyday words of the same shape.
const COMMON = new Set('call calls calling called kill kills killing tell tells telling sell sells selling sail sails sailing sale sales tale tales tall gale gal girl silly kelly sally tally till tile tiles tiling ceiling gain gains sign signs cell cells tail tails tailing gill guilt until cyan kiln hill sill salad galley gully sully tulip culling celine'.split(' '));

const flat = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function closeTo(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

/**
 * What was said after her name, or null when her name is not there.
 * @param {string[]} taught how the recogniser writes it when he says her name
 * @param {boolean} loose also accept what merely resembles her name
 * @param {boolean} spotted the wake model heard her name too, so a first word that starts like it is enough
 */
function afterName(text, taught = [], loose = true, spotted = false) {
  const clean = (rest) => rest.replace(/^[\s,，.。!！?？:]+/, '');
  const exact = text.slice(0, 60).match(new RegExp(`(?:^|[\\s,，.。!！?？])${EXACT}`, 'i'));
  if (exact) return clean(text.slice(exact.index + exact[0].length));
  const words = [...text.matchAll(/[\p{L}\p{N}']+/gu)];
  const from = words.length && GREETING.test(words[0][0]) ? 1 : 0;
  for (const count of [2, 1, 3]) {
    const part = words.slice(from, from + count);
    if (part.length < count) continue;
    const joined = flat(part.map(([word]) => word).join(''));
    const known = taught.some((name) => closeTo(joined, name));
    // A second word has to be a piece of the name, not the start of the request.
    const pieces = count === 1 || (count === 2 && /^(?:l\w{0,4}|i+n|n)$/i.test(part[1][0]));
    if (known || (loose && pieces && LIKE.test(joined) && !part.some(([word]) => COMMON.has(word.toLowerCase())) && !(count === 1 && COMMON.has(joined)))) {
      const last = part.at(-1);
      return clean(text.slice(last.index + last[0].length));
    }
  }
  const first = words[from];
  if (spotted && loose && first && /^(?:(?:[kcqgts]|ts|th|kd)[aeiyu]|k[ln]|[彩开凯采蔡才财猜])/i.test(first[0]) && !COMMON.has(first[0].toLowerCase())) return clean(text.slice(first.index + first[0].length));
  return null;
}

/** How a taught name is stored: without a greeting, spaces or marks. */
const nameKey = (text) => flat(text.split(/\s+/).filter((word, i) => i || !GREETING.test(flat(word))).join('')).slice(0, 24);

module.exports = { EXACT, afterName, nameKey };
