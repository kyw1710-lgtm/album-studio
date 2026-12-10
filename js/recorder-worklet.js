// 마이크 소리를 샘플 단위로 정확하게 받아 두는 오디오 워클릿
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rec = false;
    this.blocks = [];
    this.cur = null;
    this.pos = 0;
    this.startFrame = null;
    this.peak = 0;
    this.n = 0;
    this.port.onmessage = e => {
      if (e.data.cmd === 'start') {
        this.rec = true;
        this.blocks = [];
        this.cur = new Float32Array(sampleRate);
        this.pos = 0;
        this.startFrame = null;
      } else if (e.data.cmd === 'stop') {
        this.rec = false;
        if (this.cur && this.pos) this.blocks.push(this.cur.slice(0, this.pos));
        const blocks = this.blocks;
        this.blocks = [];
        this.cur = null;
        this.port.postMessage({ type: 'data', startFrame: this.startFrame, blocks }, blocks.map(b => b.buffer));
      }
    };
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      if (this.rec) {
        if (this.startFrame === null) this.startFrame = currentFrame;
        let i = 0;
        while (i < ch.length) {
          const take = Math.min(ch.length - i, this.cur.length - this.pos);
          this.cur.set(ch.subarray(i, i + take), this.pos);
          this.pos += take;
          i += take;
          if (this.pos === this.cur.length) {
            this.blocks.push(this.cur);
            this.cur = new Float32Array(sampleRate);
            this.pos = 0;
          }
        }
      }
      for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > this.peak) this.peak = a; }
      if (++this.n % 6 === 0) {
        this.port.postMessage({ type: 'level', peak: this.peak });
        this.peak = 0;
      }
    }
    return true;
  }
}

registerProcessor('capture', Capture);
