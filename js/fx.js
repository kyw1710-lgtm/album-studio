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
      d[i] = i < pre ? 0 : lp * Math.pow(1 - t, 2.8) * Math.min(1, (i - pre) / (sr * 0.03));
    }
    // 초기 반사음: 벽에서 처음 튕겨 오는 소리 몇 개 (좌우가 다르게) → 실제 방 같은 공간감
    for (let k = 0; k < 14; k++) {
      const at = Math.floor(sr * (0.008 + Math.random() * 0.07));
      d[at] += (Math.random() < 0.5 ? -1 : 1) * (0.5 - k * 0.025);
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

// 채널은 항상 스테레오로 고정한다. 자동으로 두면 모노 소리(킥)가 울리는 동안 스테레오 소리(클랩)가
// 겹칠 때마다 크기가 3dB씩 튀어 "틱" 소리가 난다. 모노 소리의 원래 크기는 trim으로 맞춘다.
const STEREO_INST = new Set(['piano', 'lead', 'pad', 'strings', 'supersaw', 'choir', 'airlead', 'hyperlead', 'brass']);
export function channelTrim(track) {
  if (track.type === 'drum') return track.kit === 'kpop' ? 0.8 : Math.SQRT1_2;
  return track.type === 'inst' && STEREO_INST.has(track.instrument) ? 1 : Math.SQRT1_2;
}
export function stereoInput(ctx, gainValue) {
  const g = gainNode(ctx, gainValue);
  g.channelCount = 2;
  g.channelCountMode = 'explicit';
  return g;
}

export function buildChannel(ctx, dest, fx, song, track) {
  const input = stereoInput(ctx, channelTrim(track));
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
  // 펌핑(사이드체인): 킥이 칠 때마다 잠깐 소리를 눌렀다가 다시 올린다 (EDM·K팝의 "출렁임")
  const duck = gainNode(ctx, 1);
  input.duck = duck;
  last.connect(duck).connect(tone).connect(vol).connect(pan).connect(dest);
  const rev = gainNode(ctx, track.reverb || 0);
  const del = gainNode(ctx, track.delay || 0);
  pan.connect(rev).connect(fx.revIn);
  pan.connect(del).connect(fx.delIn);
  return { input, tone, vol, pan, rev, del, preset };
}

export function updateChannel(ch, song, track, now) {
  ch.input.gain.setTargetAtTime(channelTrim(track), now, 0.015);
  ch.vol.gain.setTargetAtTime(trackGain(song, track), now, 0.015);
  ch.pan.pan.setTargetAtTime(track.pan || 0, now, 0.015);
  ch.tone.frequency.setTargetAtTime(toneFreq(track.tone), now, 0.02);
  ch.rev.gain.setTargetAtTime(track.reverb || 0, now, 0.02);
  ch.del.gain.setTargetAtTime(track.delay || 0, now, 0.02);
}

function compressor(ctx, thr, ratio, knee, attack, release) {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = thr;
  c.ratio.value = ratio;
  c.knee.value = knee;
  c.attack.value = attack;
  c.release.value = release;
  return c;
}

const curves = new Map();
function satCurve(drive) {
  let c = curves.get(drive);
  if (!c) {
    c = new Float32Array(2048);
    for (let i = 0; i < c.length; i++) {
      const x = (i / (c.length - 1)) * 2 - 1;
      c[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    curves.set(drive, c);
  }
  return c;
}
// 마지막 안전장치: 0.7까지는 그대로 두고, 그 위는 둥글게 눌러 0.97을 넘지 않게 한다.
// WaveShaper는 입력이 1을 넘으면 딱 잘라 버리므로, 4배 줄여 넣고 곡선에서 되돌린다.
const CLIP_RANGE = 4;
let clipCurve = null;
function softClip(ctx) {
  if (!clipCurve) {
    clipCurve = new Float32Array(8193);
    for (let i = 0; i < clipCurve.length; i++) {
      const y = ((i / (clipCurve.length - 1)) * 2 - 1) * CLIP_RANGE, a = Math.abs(y);
      clipCurve[i] = a < 0.7 ? y : Math.sign(y) * (0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27));
    }
  }
  const s = ctx.createWaveShaper();
  s.curve = clipCurve;
  s.oversample = '2x';
  return s;
}
function shaper(ctx, drive) {
  const s = ctx.createWaveShaper();
  s.curve = satCurve(drive);
  s.oversample = '2x';
  return s;
}

// 마스터: EQ → 글루 컴프 → (저음 배음 보강 병렬) → 리미터 → 부드러운 클리퍼
// 저음 배음 보강: 폰 스피커는 100Hz 아래가 거의 안 나와서, 베이스의 배음을 만들어 "들리는 저음"을 더한다
export function buildMaster(ctx, m = {}, withMeter = false) {
  const low = biquad(ctx, 'lowshelf', 110, 0.7, m.bass || 0);
  const high = biquad(ctx, 'highshelf', 9000, 0.7, m.treble || 0);
  const pre = gainNode(ctx, 1.1);
  const glue = compressor(ctx, -18, 2.5, 8, 0.015, 0.2);
  const sum = ctx.createGain();
  low.connect(high).connect(pre).connect(glue).connect(sum);

  const exIn = biquad(ctx, 'lowpass', 150, 0.7);
  const exAmt = gainNode(ctx, enhanceGain(m));
  pre.connect(exIn).connect(shaper(ctx, 5)).connect(biquad(ctx, 'highpass', 180, 0.7))
    .connect(biquad(ctx, 'lowpass', 1800, 0.7)).connect(exAmt).connect(sum);

  const limiter = compressor(ctx, -3, 20, 0, 0.001, 0.08);
  const out = gainNode(ctx, 0.93);
  sum.connect(limiter).connect(gainNode(ctx, 1.35 / CLIP_RANGE)).connect(softClip(ctx)).connect(out).connect(ctx.destination);
  let meter = null;
  if (withMeter) {
    meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    out.connect(meter);
  }
  return { input: low, low, high, exAmt, out, meter };
}

const enhanceGain = m => (m.enhance === false ? 0 : 0.32);

export function updateMaster(master, m, now) {
  master.low.gain.setTargetAtTime(m.bass || 0, now, 0.03);
  master.high.gain.setTargetAtTime(m.treble || 0, now, 0.03);
  master.exAmt.gain.setTargetAtTime(enhanceGain(m), now, 0.03);
}
