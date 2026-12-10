// 마이크 녹음 + 지연(싱크) 측정
export class Recorder {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.onLevel = null;
    this.pending = null;
    this.moduleLoaded = false;
  }

  get isOpen() { return !!this.stream; }

  async open(ctx, { phoneNs = false } = {}) {
    if (this.stream && this.ctx === ctx && this.phoneNs === phoneNs) return;
    this.close();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저에서는 마이크를 쓸 수 없어요 (https 주소가 필요해요)');
    this.ctx = ctx;
    this.phoneNs = phoneNs;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: phoneNs, autoGainControl: false, channelCount: 1 },
    });
    if (!this.moduleLoaded) {
      await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
      this.moduleLoaded = true;
    }
    this.source = ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(ctx, 'capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node).connect(this.sink).connect(ctx.destination);
    this.node.port.onmessage = e => {
      if (e.data.type === 'level') this.onLevel?.(e.data.peak);
      else if (e.data.type === 'data' && this.pending) { this.pending(e.data); this.pending = null; }
    };
  }

  // 마이크 자체의 지연 (브라우저가 알려주면)
  get inputLatency() {
    const s = this.stream?.getAudioTracks()[0]?.getSettings?.();
    return (s && typeof s.latency === 'number') ? s.latency : 0.01;
  }

  start() { this.node.port.postMessage({ cmd: 'start' }); }

  stop() {
    return new Promise(res => {
      this.pending = d => {
        const total = d.blocks.reduce((a, b) => a + b.length, 0);
        const data = new Float32Array(total);
        let o = 0;
        for (const b of d.blocks) { data.set(b, o); o += b.length; }
        res({ data, startFrame: d.startFrame ?? 0, sr: this.ctx.sampleRate });
      };
      this.node.port.postMessage({ cmd: 'stop' });
    });
  }

  close() {
    try { this.source?.disconnect(); this.node?.disconnect(); this.sink?.disconnect(); } catch { /* 무시 */ }
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.node = null;
  }
}

// 스피커에서 클릭을 내고 마이크로 다시 받아서, 소리가 돌아오는 시간을 잰다
export async function measureLatency(engine, recorder) {
  const ctx = engine.ctx;
  const t0 = ctx.currentTime + 0.4;
  const clicks = [0, 0.5, 1.0, 1.5, 2.0, 2.5].map(d => t0 + d);
  recorder.start();
  for (const t of clicks) engine.clickAt(t);
  await new Promise(r => setTimeout(r, (clicks[clicks.length - 1] - ctx.currentTime + 0.7) * 1000));
  const { data, startFrame, sr } = await recorder.stop();
  const startT = startFrame / sr;
  const noiseEnd = Math.max(0, Math.floor((t0 - startT - 0.05) * sr));
  let floor = 0;
  for (let i = 0; i < noiseEnd; i++) floor = Math.max(floor, Math.abs(data[i]));
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const thr = Math.max(floor * 3, peak * 0.3, 0.01);
  const lags = [];
  for (const t of clicks) {
    const a = Math.floor((t - startT) * sr);
    const b = Math.min(data.length, a + Math.floor(sr * 0.45));
    for (let i = Math.max(0, a); i < b; i++) {
      if (Math.abs(data[i]) >= thr) { lags.push((i / sr + startT) - t); break; }
    }
  }
  const ok = lags.filter(l => l > 0.002 && l < 0.45).sort((x, y) => x - y);
  if (ok.length < 3) throw new Error('클릭 소리를 잘 못 들었어요. 이어폰을 빼고 스피커 소리를 키운 뒤 조용한 곳에서 다시 해 주세요.');
  return Math.round(ok[ok.length >> 1] * 1000);
}
