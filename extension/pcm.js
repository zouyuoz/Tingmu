class PCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(512);
    this.i = 0;
  }
  process(inputs) {
    const mono = inputs[0][0];
    if (!mono) return true;
    for (let j = 0; j < mono.length; j++) {
      this.buf[this.i++] = Math.max(-32768, Math.min(32767, Math.round(mono[j]*32768)));
      if (this.i === 512) {
        this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
        this.buf = new Int16Array(512);
        this.i = 0;
      }
    }
    // Outputs remain silent. Only the original-rate monitor feeds the speakers.
    return true;
  }
}
registerProcessor('pcm', PCM);
