// Microphone in, her voice out. Both ends talk directly to the voice process.

export class Sound {
  constructor({ onQuiet }) {
    this.onQuiet = onQuiet;
    this.playing = new Set();
    this.epoch = 0;
    this.micLevel = 0;
    this.micPeak = 0;
    this.micNoise = 1;
  }

  connect(port) {
    this.port?.close();
    this.port = port;
    port.onmessage = ({ data }) => {
      if (data.type === 'hush') this.hush(data.epoch);
      else if (data.epoch !== this.epoch) return;
      else if (data.type === 'sound') this.play(data);
      else if (data.type === 'last') {
        this.lastSent = true;
        this.checkQuiet();
      }
    };
  }

  speaker() {
    if (!this.out) {
      this.out = new AudioContext();
      this.meter = this.out.createAnalyser();
      this.meter.fftSize = 512;
      this.meter.connect(this.out.destination);
      this.wave = new Float32Array(512);
    }
    this.out.resume();
    return this.out;
  }

  play({ samples, sampleRate }) {
    const out = this.speaker();
    const buffer = out.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = out.createBufferSource();
    source.buffer = buffer;
    source.connect(this.meter);
    this.next = Math.max(this.next ?? 0, out.currentTime + 0.03);
    source.start(this.next);
    this.next += buffer.duration + 0.12;
    this.lastSent = false;
    this.playing.add(source);
    source.onended = () => {
      this.playing.delete(source);
      this.checkQuiet();
    };
  }

  checkQuiet() {
    if (!this.lastSent || this.playing.size) return;
    this.lastSent = false;
    this.onQuiet();
  }

  hush(epoch) {
    this.epoch = epoch;
    this.lastSent = false;
    this.next = 0;
    for (const source of this.playing) {
      source.onended = null;
      source.stop();
    }
    this.playing.clear();
  }

  /** How open her mouth should be, 0 to 1. */
  loudness() {
    if (!this.playing.size) return 0;
    this.meter.getFloatTimeDomainData(this.wave);
    const power = Math.sqrt(this.wave.reduce((sum, value) => sum + value * value, 0) / this.wave.length);
    return Math.min(1, Math.max(0, power * 7 - 0.04));
  }

  /** How loud the microphone is right now, 0 to 1, whatever its volume setting. */
  heard() {
    // Ears count loudness in steps of ten, so a normal voice after a shout still shows.
    return this.micLevel > this.micNoise ? Math.log(this.micLevel / this.micNoise) / Math.log(this.micPeak / this.micNoise) : 0;
  }

  chime() {
    const out = this.speaker();
    const tone = out.createOscillator();
    const gain = out.createGain();
    tone.frequency.setValueAtTime(660, out.currentTime);
    tone.frequency.setValueAtTime(880, out.currentTime + 0.08);
    gain.gain.setValueAtTime(0.06, out.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, out.currentTime + 0.22);
    tone.connect(gain).connect(out.destination);
    tone.start();
    tone.stop(out.currentTime + 0.25);
  }

  async microphone(on) {
    if (on === Boolean(this.mic)) return;
    if (!on) {
      this.mic.stream.getTracks().forEach((track) => track.stop());
      await this.mic.context.close();
      this.mic = null;
      this.micLevel = 0;
      return;
    }
    // Echo cancelling keeps her from hearing herself through the speakers.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    const context = new AudioContext({ sampleRate: 16000 });
    await context.audioWorklet.addModule('mic-worklet.js');
    const node = new AudioWorkletNode(context, 'mic', { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => {
      this.port?.postMessage(data);
      this.micLevel = Math.sqrt(data.reduce((sum, sample) => sum + sample * sample, 0) / data.length);
      // The room's own noise is the bottom of the scale, and the loudest recent sound the top.
      this.micNoise = Math.min(this.micLevel, this.micNoise * 1.02 + 1e-5);
      this.micPeak = Math.max(this.micLevel, this.micPeak * 0.99, this.micNoise * 5, 0.003);
    };
    context.createMediaStreamSource(stream).connect(node);
    this.mic = { stream, context };
  }
}

export async function takePhoto() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 960 } });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    // The first frames are often black while the camera adjusts.
    await new Promise((resolve) => setTimeout(resolve, 700));
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
