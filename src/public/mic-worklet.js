// Turns microphone sound into 16 kHz chunks of 100 ms.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(1600);
    this.filled = 0;
  }

  process([[samples]]) {
    if (!samples) return true;
    for (const sample of samples) {
      this.chunk[this.filled++] = sample;
      if (this.filled === this.chunk.length) {
        this.port.postMessage(this.chunk);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
