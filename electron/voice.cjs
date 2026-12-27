// The voice process: wake word, speech recognition, speaker check and speech.
// It runs apart from the window so heavy work never makes her stutter. The
// large models load when first needed and are dropped after a quiet spell.

const fs = require('node:fs');
const path = require('node:path');
const sherpa = require('sherpa-onnx-node');
const { afterName, nameKey } = require('../core/name.cjs');

const RATE = 16000;
const VAD_WINDOW = 512;
const IDLE_UNLOAD_MS = 2 * 60_000;
const SAME_VOICE = 0.45;
// The name is recognised a moment after it was said, by which time the request
// has begun. Seconds of earlier sound handed on so its start is not lost.
const LOOK_BACK = 1.8;
// Enough of an utterance to hold a greeting and her name.
const OPENING = 2;
const LOUD = 0.4;
const MOST_GAIN = 12;
const NAME_TRIES = 4;

// How the name comes out of different mouths, in the wake model's phonemes.
const WAKE = ['K AY1 L IH1 N', 'K AY1 L IY1 N', 'K EY1 L IH1 N', 'K AY1 L IH2 N', 'K AY1 L IH0 N', 'T S AY1 L IH1 N', 'S AY1 L IH1 N', 'c ǎi l ín', 'c ài l ín', 'k ǎi l ín', 'c ǎi l íng', 'g āi l ín', 'k āi l ín'];

// Xiaoyi, a Mandarin voice that also speaks English, so she always sounds like herself.
const KOKORO_VOICE = 48;

const TONES = { HAPPY: 'happy', SAD: 'sad', ANGRY: 'annoyed', FEARFUL: 'worried', SURPRISED: 'surprised' };

class Voice {
  /** @param {{dir, config, post, play}} options post sends events to the app, play sends sound to the window. */
  constructor({ dir, config, post, play }) {
    Object.assign(this, { dir, config, post, play });
    this.state = 'idle';
    this.queue = [];
    this.epoch = 0;
    this.pending = new Float32Array(0);
    this.recent = new Float32Array(0);
    this.level = 0.1;
    this.loadWake();
    // Splits everything she overhears into utterances, to check how each one opens.
    this.ears = new sherpa.Vad(
      { sileroVad: { model: this.at('vad.onnx'), threshold: 0.45, minSpeechDuration: 0.15, minSilenceDuration: 0.35, maxSpeechDuration: 20, windowSize: VAD_WINDOW }, sampleRate: RATE, numThreads: 1, provider: 'cpu' },
      5,
    );
    this.overheard = new Float32Array(0);
    this.opening = null;
    this.vad = new sherpa.Vad(
      { sileroVad: { model: this.at('vad.onnx'), threshold: 0.5, minSpeechDuration: 0.2, minSilenceDuration: 0.7, maxSpeechDuration: 20, windowSize: VAD_WINDOW }, sampleRate: RATE, numThreads: 1, provider: 'cpu' },
      30,
    );
  }

  at(...parts) {
    return path.join(this.dir, ...parts);
  }

  loadWake() {
    const part = (name, end) => this.at('kws', `${name}-epoch-13-avg-2-chunk-16-left-64${end}`);
    const threshold = (0.35 - 0.3 * this.config.sensitivity).toFixed(2);
    const boost = (1 + 2.5 * this.config.sensitivity).toFixed(1);
    const file = this.at('kws', 'keywords.txt');
    fs.writeFileSync(file, WAKE.map((sounds) => `${sounds} :${boost} #${threshold} @CAI_LIN\n`).join(''));
    this.kws = new sherpa.KeywordSpotter({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: { transducer: { encoder: part('encoder', '.int8.onnx'), decoder: part('decoder', '.onnx'), joiner: part('joiner', '.int8.onnx') }, tokens: this.at('kws', 'tokens.txt'), numThreads: 1, provider: 'cpu' },
      keywordsFile: file,
    });
    this.wakeStream = this.kws.createStream();
  }

  /** Keeps a large model in memory while it is in use. */
  need(name, make) {
    this[name] ??= make();
    clearTimeout(this[`${name}Timer`]);
    this[`${name}Timer`] = setTimeout(() => {
      this[name] = null;
      global.gc?.();
    }, IDLE_UNLOAD_MS);
    return this[name];
  }

  /** Stays in memory, because every utterance may be a call. */
  asr() {
    this.asrModel ??= new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: { senseVoice: { model: this.at('asr', 'model.int8.onnx'), language: 'auto', useInverseTextNormalization: 1 }, tokens: this.at('asr', 'tokens.txt'), numThreads: 2, provider: 'cpu' },
    });
    return this.asrModel;
  }

  /** The natural voice normally; the feather-light one while gaming. */
  tts() {
    const light = this.config.gaming || this.config.voice === 'light';
    if (light) {
      return {
        voice: 0,
        engine: this.need('lightTts', () => new sherpa.OfflineTts({
          model: { matcha: { acousticModel: this.at('matcha', 'model-steps-3.onnx'), vocoder: this.at('vocos.onnx'), lexicon: this.at('matcha', 'lexicon.txt'), tokens: this.at('matcha', 'tokens.txt'), dataDir: this.at('matcha', 'espeak-ng-data') }, numThreads: 1, provider: 'cpu' },
          maxNumSentences: 1,
        })),
      };
    }
    return {
      voice: KOKORO_VOICE,
      engine: this.need('naturalTts', () => new sherpa.OfflineTts({
        model: {
          kokoro: { model: this.at('kokoro', 'model.onnx'), voices: this.at('kokoro', 'voices.bin'), tokens: this.at('kokoro', 'tokens.txt'), dataDir: this.at('kokoro', 'espeak-ng-data'), dictDir: this.at('kokoro', 'dict'), lexicon: `${this.at('kokoro', 'lexicon-us-en.txt')},${this.at('kokoro', 'lexicon-zh.txt')}` },
          numThreads: this.config.threads, provider: 'cpu',
        },
        maxNumSentences: 1,
      })),
    };
  }

  /** @param {Float32Array} samples 16 kHz mono from the microphone */
  hear(samples) {
    this.take(this.amplify(samples));
  }

  /** Lifts a quiet microphone. The level follows loud sound at once and fades over seconds. */
  amplify(samples) {
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    this.level = Math.max(peak, this.level * 0.985, LOUD / MOST_GAIN);
    const gain = Math.max(1, LOUD / this.level);
    return gain === 1 ? samples : samples.map((sample) => sample * gain);
  }

  take(samples) {
    if (this.state === 'idle') {
      this.recent = join(this.recent, samples).slice(-RATE * LOOK_BACK);
      this.wakeStream.acceptWaveform({ sampleRate: RATE, samples });
      while (this.kws.isReady(this.wakeStream)) {
        this.kws.decode(this.wakeStream);
        if (this.kws.getResult(this.wakeStream).keyword) {
          const sound = this.recent;
          this.wake(sound, this.isName(sound, true));
          return;
        }
      }
      this.checkOpening(samples);
      return;
    }
    this.pending = join(this.pending, samples);
    let at = 0;
    for (; at + VAD_WINDOW <= this.pending.length; at += VAD_WINDOW) this.vad.acceptWaveform(this.pending.slice(at, at + VAD_WINDOW));
    this.pending = this.pending.slice(at);
    const hearing = this.vad.isDetected();
    if (hearing) this.deadline = Infinity;
    if (hearing !== this.hearing) this.post({ type: 'hearing', on: (this.hearing = hearing) });
    if (!this.vad.isEmpty()) {
      const { samples: speech } = this.vad.front(false);
      this.vad.reset();
      this.understand(speech);
    } else if (Date.now() > this.deadline) this.rest('timeout');
  }

  /**
   * The wake model is quick but misses many accents. As a second chance, the
   * first words of each utterance go through the full recogniser.
   */
  checkOpening(samples) {
    this.overheard = join(this.overheard, samples);
    let at = 0;
    for (; at + VAD_WINDOW <= this.overheard.length; at += VAD_WINDOW) this.ears.acceptWaveform(this.overheard.slice(at, at + VAD_WINDOW));
    this.overheard = this.overheard.slice(at);
    const talking = this.ears.isDetected();
    let ended = false;
    while (!this.ears.isEmpty()) {
      this.ears.pop();
      ended = true;
    }
    if (talking && !this.opening) this.opening = { sound: this.recent.slice(-RATE * 0.6), checked: false };
    else if (this.opening && !this.opening.checked) this.opening.sound = join(this.opening.sound, samples);
    if (!this.opening) return;
    const { sound, checked } = this.opening;
    if (!checked && (ended || !talking || sound.length >= RATE * OPENING)) {
      this.opening.checked = true;
      this.opening.sound = null;
      if (this.isName(sound)) return this.wake(sound, true);
    }
    if (!talking) this.opening = null;
  }

  isName(sound, spotted) {
    const { names, sensitivity } = this.config;
    return afterName(this.write(sound).text, names, sensitivity >= 0.3, spotted) !== null;
  }

  /** Starts listening. Until her name is confirmed, she stays hidden if she was. */
  wake(sound, confirmed) {
    this.wakeStream = this.kws.createStream();
    this.hush();
    this.post({ type: 'wake' });
    if (confirmed) this.post({ type: 'called' });
    this.listen(6000);
    this.woken = true;
    this.known = confirmed;
    this.take(sound);
  }

  write(samples) {
    const recognizer = this.asr();
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples });
    recognizer.decode(stream);
    return recognizer.getResult(stream);
  }

  listen(patience) {
    this.state = 'listening';
    this.woken = false;
    this.known = false;
    this.hearing = false;
    this.opening = null;
    this.ears.reset();
    this.vad.reset();
    this.pending = new Float32Array(0);
    this.deadline = Date.now() + patience;
    this.asr();
    this.post({ type: 'listening' });
  }

  rest(reason) {
    this.state = 'idle';
    this.enrolling = null;
    this.naming = null;
    this.post({ type: 'resting', reason });
  }

  understand(samples) {
    if (this.enrolling) return this.enrol(samples);
    const { text, emotion = '' } = this.write(samples);
    if (this.naming) return this.learnName(text);
    const { names, sensitivity } = this.config;
    let request = this.woken ? afterName(text, names, sensitivity >= 0.3, true) : text;
    // The whole sentence can read differently from its first words, which did hold her name.
    if (request === null && this.known) request = text;
    if (request === null) return this.rest('false alarm');
    if (this.woken && !this.known) this.post({ type: 'called' });
    if (!/[\p{L}\p{N}]/u.test(request)) {
      // A cough, or just her name: keep waiting for the request.
      this.woken = false;
      this.deadline = Date.now() + 5000;
      return;
    }
    this.state = 'idle';
    this.post({ type: 'heard', text: request.trim(), tone: TONES[emotion.replace(/[^A-Z]/g, '')], speaker: this.whoIs(samples) });
  }

  print(samples) {
    const extractor = this.need('speakerModel', () => new sherpa.SpeakerEmbeddingExtractor({ model: this.at('speaker.onnx'), numThreads: 1, provider: 'cpu' }));
    const stream = extractor.createStream();
    stream.acceptWaveform({ sampleRate: RATE, samples });
    return Array.from(extractor.compute(stream, false));
  }

  /** With no saved voice, or too little sound to judge, everyone is the owner. */
  whoIs(samples) {
    const { voiceprint } = this.config;
    if (!voiceprint?.length || samples.length < RATE * 0.8) return 'owner';
    return cosine(voiceprint, this.print(samples)) >= SAME_VOICE ? 'owner' : 'stranger';
  }

  startEnrol() {
    this.hush();
    this.listen(15000);
    this.enrolling = [];
  }

  enrol(samples) {
    this.enrolling.push(this.print(samples));
    this.deadline = Date.now() + 15000;
    const count = this.enrolling.length;
    if (count < 3) return this.post({ type: 'enrolling', count });
    const voiceprint = this.enrolling[0].map((_, i) => this.enrolling.reduce((sum, print) => sum + print[i], 0) / count);
    this.enrolling = null;
    this.config.voiceprint = voiceprint;
    this.state = 'idle';
    this.post({ type: 'enrolled', voiceprint });
  }

  /** He says her name a few times, and she remembers how it is written down. */
  startNaming() {
    this.hush();
    this.listen(15000);
    this.naming = [];
  }

  learnName(text) {
    this.deadline = Date.now() + 15000;
    const key = nameKey(text);
    // Longer than a name means he said something else.
    if (key.length < 2 || key.length > 12) return;
    this.naming.push(key);
    const count = this.naming.length;
    if (count < NAME_TRIES) return this.post({ type: 'naming', count });
    const names = [...new Set([...(this.config.names ?? []), ...this.naming])].slice(-12);
    this.config.names = names;
    this.naming = null;
    this.state = 'idle';
    this.post({ type: 'named', names });
  }

  say(text, slow) {
    this.queue.push({ text, slow });
    if (!this.speaking) this.speakNext();
  }

  async speakNext() {
    this.speaking = true;
    const { epoch } = this;
    while (this.queue.length && epoch === this.epoch) {
      const { text, slow } = this.queue.shift();
      try {
        const { engine, voice } = this.tts();
        const sound = await engine.generateAsync({ text, sid: voice, speed: (slow ? 0.7 : 1) * this.config.speed, enableExternalBuffer: false });
        if (epoch === this.epoch && sound.samples.length) this.play({ type: 'sound', epoch, samples: sound.samples, sampleRate: sound.sampleRate });
      } catch (error) {
        this.post({ type: 'error', message: error.message });
      }
    }
    if (epoch !== this.epoch && this.queue.length) return this.speakNext();
    this.speaking = false;
    if (epoch === this.epoch) this.play({ type: 'last', epoch });
  }

  /** Stops talking at once, including anything still being prepared. */
  hush() {
    this.epoch += 1;
    this.queue = [];
    this.play({ type: 'hush', epoch: this.epoch });
  }
}

function join(a, b) {
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

function cosine(a, b) {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return dot / Math.sqrt(aa * bb);
}

function serve(port) {
  let voice;
  let window;
  const post = (message) => port.postMessage(message);
  port.on('message', ({ data, ports }) => {
    try {
      if (data.type === 'start') {
        [window] = ports;
        voice = new Voice({ dir: data.dir, config: data.config, post, play: (message) => window.postMessage(message) });
        window.on('message', ({ data: samples }) => {
          try {
            voice.hear(samples);
          } catch (error) {
            post({ type: 'error', message: error.message });
          }
        });
        window.start();
        post({ type: 'ready' });
      } else if (data.type === 'say') voice.say(data.text, data.slow);
      else if (data.type === 'hush') voice.hush();
      else if (data.type === 'listen') voice.listen(data.patience);
      else if (data.type === 'rest') voice.rest('asked');
      else if (data.type === 'enrol') voice.startEnrol();
      else if (data.type === 'name') voice.startNaming();
      else if (data.type === 'config') {
        const wake = data.config.sensitivity !== undefined && data.config.sensitivity !== voice.config.sensitivity;
        Object.assign(voice.config, data.config);
        if (wake) voice.loadWake();
      }
    } catch (error) {
      post({ type: 'error', message: error.message });
    }
  });
}

if (process.parentPort) serve(process.parentPort);

module.exports = { Voice };
