// 이펙트: 공용 리버브·딜레이, 트랙 채널(톤·볼륨·좌우·센드), 보컬 체인, 마스터
export const VOCAL_PRESETS = {
  natural: { name: '자연스럽게', presence: 2, air: 1.5, comp: [-20, 3], reverb: 0.18, delay: 0 },
  pop: { name: '팝 보컬', presence: 4, air: 4, comp: [-24, 4], reverb: 0.25, delay: 0.12 },
  radio: { name: '라디오', presence: 6, air: 0, comp: [-28, 6], reverb: 0.05, delay: 0, band: true },
  dreamy: { name: '몽환적', presence: 2, air: 3, comp: [-22, 3], reverb: 0.55, delay: 0.3 },
};

const irCache = new WeakMap();
function impulse(ctx) {
  let b = irCache.get(ctx);
  if (b) return b;
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 2.6);
  b = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    const pre = Math.floor(sr * 0.012);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      lp += ((Math.random() * 2 - 1) - lp) * (0.65 - 0.5 * t);
      d[i] = i < pre ? 0 : lp * Math.pow(1 - t, 2.8);
    }
  }
  irCache.set(ctx, b);
  return b;
}

function biquad(ctx, type, freq, q = 0.7, gainDb = 0) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gainDb;
  return f;
}
function gainNode(ctx, v) {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

const dotted8 = bpm => Math.min(1.9, (60 / bpm) * 0.75);

export function buildFx(ctx, dest, bpm) {
  const revIn = ctx.createGain();
  const conv = ctx.createConvolver();
  conv.buffer = impulse(ctx);
  revIn.connect(biquad(ctx, 'highpass', 250)).connect(conv).connect(gainNode(ctx, 0.8)).connect(dest);

  const delIn = ctx.createGain();
  const d = ctx.createDelay(2);
  d.delayTime.value = dotted8(bpm);
  const lp = biquad(ctx, 'lowpass', 3500);
  const fb = gainNode(ctx, 0.32);
  delIn.connect(d);
  d.connect(lp).connect(fb).connect(d);
  const delOut = gainNode(ctx, 0.7);
  lp.connect(delOut).connect(dest);
  delOut.connect(gainNode(ctx, 0.3)).connect(revIn);

  return {
    revIn, delIn,
    setBpm(b, now) { d.delayTime.setTargetAtTime(dotted8(b), now, 0.05); },
  };
}

export const toneFreq = t => 300 * Math.pow(20000 / 300, t ?? 1);

export function trackGain(song, track) {
  if (track.mute) return 0;
  if (song.tracks.some(t => t.solo) && !track.solo) return 0;
  return track.volume * track.volume;
}

export function buildChannel(ctx, dest, fx, song, track) {
  const input = ctx.createGain();
  let last = input;
  const preset = track.type === 'vocal' ? (track.vocal?.preset || 'natural') : null;
  if (preset) {
    const p = VOCAL_PRESETS[preset] || VOCAL_PRESETS.natural;
    const chain = [
      biquad(ctx, 'highpass', p.band ? 320 : 85, 0.7),
      biquad(ctx, 'peaking', 300, 1, -2.5),
      biquad(ctx, 'peaking', 3200, 0.9, p.presence),
      p.band ? biquad(ctx, 'lowpass', 4200, 0.8) : biquad(ctx, 'highshelf', 9000, 0.7, p.air),
    ];
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = p.comp[0];
    comp.ratio.value = p.comp[1];
    comp.knee.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.12;
    chain.push(comp, gainNode(ctx, Math.pow(10, 5 / 20)));
    for (const n of chain) { last.connect(n); last = n; }
  }
  const tone = biquad(ctx, 'lowpass', toneFreq(track.tone), 0.5);
  const vol = gainNode(ctx, trackGain(song, track));
  const pan = ctx.createStereoPanner();
  pan.pan.value = track.pan || 0;
  last.connect(tone).connect(vol).connect(pan).connect(dest);
  const rev = gainNode(ctx, track.reverb || 0);
  const del = gainNode(ctx, track.delay || 0);
  pan.connect(rev).connect(fx.revIn);
  pan.connect(del).connect(fx.delIn);
  return { input, tone, vol, pan, rev, del, preset };
}

export function updateChannel(ch, song, track, now) {
  ch.vol.gain.setTargetAtTime(trackGain(song, track), now, 0.015);
  ch.pan.pan.setTargetAtTime(track.pan || 0, now, 0.015);
  ch.tone.frequency.setTargetAtTime(toneFreq(track.tone), now, 0.02);
  ch.rev.gain.setTargetAtTime(track.reverb || 0, now, 0.02);
  ch.del.gain.setTargetAtTime(track.delay || 0, now, 0.02);
}

export function buildMaster(ctx, m = {}, withMeter = false) {
  const low = biquad(ctx, 'lowshelf', 110, 0.7, m.bass || 0);
  const high = biquad(ctx, 'highshelf', 9000, 0.7, m.treble || 0);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 8;
  comp.ratio.value = 2.5;
  comp.attack.value = 0.01;
  comp.release.value = 0.2;
  const out = gainNode(ctx, 0.9);
  low.connect(high).connect(comp).connect(out).connect(ctx.destination);
  let meter = null;
  if (withMeter) {
    meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    out.connect(meter);
  }
  return { input: low, low, high, out, meter };
}

export function updateMaster(master, m, now) {
  master.low.gain.setTargetAtTime(m.bass || 0, now, 0.03);
  master.high.gain.setTargetAtTime(m.treble || 0, now, 0.03);
}
