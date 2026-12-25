// Downloads the speech models once, checks them, and unpacks them. They come
// from the sherpa-onnx project's own release page.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const bunzip = require('unbzip2-stream');
const tar = require('tar-stream');

const ROOT = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/';

const MODELS = [
  { id: 'kws', url: 'kws-models/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20.tar.bz2', mb: 33, sha256: '68447f4fbc67e70eee3a93961f36e81e98f47aef73ce7e7ca00885c6cd3616a6', keep: /int8\.onnx$|decoder.*\.onnx$|tokens\.txt$/ },
  { id: 'vad.onnx', url: 'asr-models/silero_vad.onnx', mb: 1, sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' },
  { id: 'asr', url: 'asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2', mb: 163, sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e', keep: /model\.int8\.onnx$|tokens\.txt$/ },
  { id: 'matcha', url: 'tts-models/matcha-icefall-zh-en.tar.bz2', mb: 73, sha256: '271b804af570400d3bcdcb53bf6e53cc9f75180ee763b9f13eb5eaf2b0d086ef' },
  { id: 'vocos.onnx', url: 'vocoder-models/vocos-16khz-univ.onnx', mb: 54, sha256: 'b599142a1fb8ff03de3e84ac35ff537c619e56f4267a6fe894851a42844acf9e' },
  { id: 'kokoro', url: 'tts-models/kokoro-multi-lang-v1_0.tar.bz2', mb: 350, sha256: '60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4' },
  { id: 'speaker.onnx', url: 'speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx', mb: 28, sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b' },
];

const isReady = (dir, id) => fs.existsSync(path.join(dir, id, 'ready')) || (id.endsWith('.onnx') && fs.existsSync(path.join(dir, id)));

const missingModels = (dir) => MODELS.filter(({ id }) => !isReady(dir, id));

async function download(model, dir, onBytes) {
  const file = path.join(dir, `${model.id}.part`);
  const response = await fetch(ROOT + model.url);
  if (!response.ok) throw new Error(`Download failed (${response.status}) for ${model.id}`);
  const hash = crypto.createHash('sha256');
  const meter = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      onBytes(chunk.length);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(file));
  if (hash.digest('hex') !== model.sha256) {
    fs.rmSync(file);
    throw new Error(`The download of ${model.id} was damaged. Try again.`);
  }
  return file;
}

async function unpack(file, target, keep) {
  fs.rmSync(target, { recursive: true, force: true });
  const extract = tar.extract();
  const reading = pipeline(fs.createReadStream(file), bunzip(), extract);
  // Handled below through `await reading`; this only avoids an early warning.
  reading.catch(() => {});
  for await (const entry of extract) {
    // Every archive has one top folder, which is dropped.
    const parts = entry.header.name.split('/').filter((part) => part && part !== '.').slice(1);
    const wanted = entry.header.type === 'file' && parts.length && !parts.includes('..') && !parts.includes('test_wavs') && (!keep || keep.test(entry.header.name));
    if (!wanted) {
      entry.resume();
      continue;
    }
    const out = path.join(target, ...parts);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await pipeline(entry, fs.createWriteStream(out));
  }
  await reading;
  fs.writeFileSync(path.join(target, 'ready'), '');
}

/** @param {(progress: {percent: number, step: string}) => void} onProgress */
async function fetchModels(dir, onProgress) {
  fs.mkdirSync(dir, { recursive: true });
  const todo = missingModels(dir);
  const total = todo.reduce((sum, { mb }) => sum + mb, 0) * 1e6;
  let bytes = 0;
  for (const model of todo) {
    const report = (step) => onProgress({ percent: Math.min(99, Math.round((bytes / total) * 100)), step });
    const file = await download(model, dir, (count) => {
      bytes += count;
      report('Downloading');
    });
    const target = path.join(dir, model.id);
    if (model.url.endsWith('.onnx')) fs.renameSync(file, target);
    else {
      report('Unpacking');
      await unpack(file, target, model.keep);
      fs.rmSync(file);
    }
  }
  onProgress({ percent: 100, step: 'Ready' });
}

// Unpacking keeps a processor core busy for a couple of minutes, so the app
// runs this file as its own process.
if (process.parentPort) {
  process.parentPort.once('message', ({ data }) => {
    const post = (message) => process.parentPort.postMessage(message);
    fetchModels(data.dir, post).then(() => process.exit(0), (error) => {
      post({ error: error.message });
      setTimeout(() => process.exit(1), 100);
    });
  });
}

module.exports = { MODELS, missingModels, fetchModels, isReady };
