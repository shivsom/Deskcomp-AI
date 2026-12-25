// Listens to what the computer is playing and decides how it feels, from its
// beat, brightness and gaps. The sound is measured and forgotten: nothing is
// stored or sent.

export const HZ = 40;
const SECONDS = 8;
const FRAMES = HZ * SECONDS;
const SLOW = 65;
const FAST = 180;

const mean = (list) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);

/** Tempo and how strictly it is kept, from the sudden rises in loudness. */
export function findBeat(rises) {
  const middle = mean(rises);
  const x = rises.map((value) => value - middle);
  const match = (lag) => {
    let sum = 0;
    for (let i = lag; i < x.length; i++) sum += x[i] * x[i - lag];
    return sum / (x.length - lag);
  };
  const power = match(0);
  if (power <= 0) return { bpm: 0, strength: 0 };
  let best = { lag: 0, score: 0, strength: 0 };
  for (let lag = Math.floor((60 * HZ) / FAST); lag <= Math.ceil((60 * HZ) / SLOW); lag++) {
    const strength = match(lag) / power;
    // A steady beat repeats at twice the distance as well. Middling tempos are likelier.
    const bpm = (60 * HZ) / lag;
    const score = (strength + 0.5 * (match(lag * 2) / power)) * Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.7) ** 2);
    if (score > best.score) best = { lag, score, strength };
  }
  if (!best.lag) return { bpm: 0, strength: 0 };
  const [a, b, c] = [match(best.lag - 1), match(best.lag), match(best.lag + 1)];
  const shift = a - 2 * b + c ? (a - c) / (2 * (a - 2 * b + c)) : 0;
  return { bpm: (60 * HZ) / (best.lag + Math.max(-0.5, Math.min(0.5, shift))), strength: best.strength };
}

/**
 * @param {{loud: number, rise: number, flat: number}[]} frames the last seconds
 * @returns {{style: ''|'soft'|'groove'|'lively'|'heavy', bpm: number}}
 */
export function feel(frames) {
  const loud = frames.map((frame) => frame.loud);
  const top = Math.max(...loud);
  if (top < 0.004) return { style: '', bpm: 0 };
  // People pause between words. Music hardly ever stops.
  const gaps = loud.filter((value) => value < top * 0.06).length / loud.length;
  const { bpm, strength } = findBeat(frames.map((frame) => frame.rise));
  const steady = strength > 0.3;
  if (gaps > 0.25 || (gaps > 0.04 && !steady)) return { style: '', bpm: 0 };
  if (!steady) return { style: 'soft', bpm: 70 };
  const flat = mean(frames.map((frame) => frame.flat));
  if (flat > 0.3) return { style: 'heavy', bpm };
  return { style: bpm >= 116 ? 'lively' : bpm >= 82 ? 'groove' : 'soft', bpm };
}

/** Loudness, sudden rise, and how noise-like one moment of sound is. */
export function measure(spectrum, before) {
  let loud = 0;
  let rise = 0;
  let logs = 0;
  let sum = 0;
  const from = 2;
  const to = Math.floor(spectrum.length * 0.4);
  for (let i = from; i < to; i++) {
    const value = spectrum[i];
    loud += value * value;
    rise += Math.max(0, Math.log1p(value * 1000) - Math.log1p((before?.[i] ?? 0) * 1000));
    logs += Math.log(value + 1e-7);
    sum += value + 1e-7;
  }
  const count = to - from;
  return { loud: Math.sqrt(loud), rise: rise / count, flat: Math.exp(logs / count) / (sum / count) };
}

export class Music {
  /** @param {(style: string, bpm: number) => void} onFeel called when the feel of the music changes */
  constructor(onFeel) {
    this.onFeel = onFeel;
    this.style = '';
  }

  async start() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getDisplayMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: true });
    for (const track of this.stream.getVideoTracks()) track.stop();
    const [audio] = this.stream.getAudioTracks();
    if (!audio) return this.stop();
    audio.onended = () => this.stop();
    this.context = new AudioContext();
    const meter = this.context.createAnalyser();
    meter.fftSize = 1024;
    meter.smoothingTimeConstant = 0;
    this.context.createMediaStreamSource(new MediaStream([audio])).connect(meter);
    const decibels = new Float32Array(meter.frequencyBinCount);
    let before;
    let frames = [];
    let pending = '';
    this.timer = setInterval(() => {
      meter.getFloatFrequencyData(decibels);
      const spectrum = decibels.map((value) => 10 ** (Math.max(-120, value) / 20));
      frames.push(measure(spectrum, before));
      before = spectrum;
      if (frames.length < FRAMES) return;
      const { style, bpm } = feel(frames);
      frames = frames.slice(HZ * 2);
      // Two readings must agree, so one drum fill does not change the dance.
      if (style === pending && (style !== this.style || style)) this.tell(style, bpm);
      pending = style;
    }, 1000 / HZ);
  }

  tell(style, bpm) {
    this.style = style;
    this.onFeel(style, bpm);
  }

  stop() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.context?.close();
    this.stream = null;
    this.context = null;
    if (this.style) this.tell('', 0);
  }
}
