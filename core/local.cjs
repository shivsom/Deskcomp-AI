// Finds the AI servers running on this computer.

const USUAL = ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:1234/v1', 'http://127.0.0.1:8080/v1'];

// People often leave off the /v1 that Ollama and LM Studio need.
const tidyUrl = (url) => url.trim().replace(/\/+$/, '').replace(/^(https?:\/\/[^/]+)$/, '$1/v1');

async function ask(url) {
  try {
    const response = await fetch(`${url}/models`, { signal: AbortSignal.timeout(1500) });
    const { data } = await response.json();
    return { url, models: data.map(({ id }) => id) };
  } catch {
    return null;
  }
}

/** Every answering server with its models, the one from settings first. */
async function findLocal(url) {
  const places = [...new Set([tidyUrl(url || USUAL[0]), ...USUAL])];
  return (await Promise.all(places.map(ask))).filter((found) => found?.models.length);
}

/** The installed model meant by a name: the same, or the only one that contains it. */
function pickModel(models, name) {
  const flat = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const alike = models.filter((id) => flat(id).includes(flat(name)));
  return models.find((id) => id === name) ?? (alike.length === 1 ? alike[0] : null);
}

module.exports = { findLocal, pickModel, tidyUrl };
