// 모든 소리는 Web Audio로 직접 합성한다 (샘플 파일 없이 오프라인 동작)

const noiseCache = new WeakMap();
function noiseBuffer(ctx) {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, b);
  }
  return b;
}

function noise(ctx, t, len) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuffer(ctx);
  s.start(t);
  s.stop(t + len);
  return s;
}

function osc(ctx, type, freq, t, stopAt, detune = 0) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (detune) o.detune.setValueAtTime(detune, t);
  o.start(t);
  o.stop(stopAt);
  return o;
}

function filter(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function panner(ctx, v) {
  const p = ctx.createStereoPanner();
  p.pan.value = v;
  return p;
}

function gain(ctx, v) {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

// 타악기용: 빠르게 올라갔다가 지수적으로 감소
function perc(ctx, t, peak, decay, attack = 0.002) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  return g;
}

// 선율 악기용 ADSR
function adsr(ctx, t, dur, { peak, a, d, s, r }) {
  const g = ctx.createGain();
  const end = t + Math.max(dur, a + 0.01);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.setTargetAtTime(peak * s, t + a, Math.max(d / 3, 0.001));
  g.gain.setTargetAtTime(0, end, Math.max(r / 3, 0.001));
  return { g, stopAt: end + r * 2 + 0.05 };
}

let driveCurveCache = null;
function driveCurve() {
  if (!driveCurveCache) {
    const n = 1024;
    driveCurveCache = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      driveCurveCache[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
    }
  }
  return driveCurveCache;
}

// ───────────── 드럼 ─────────────
export const DRUM_ROWS = [
  { id: 'kick', name: '킥' },
  { id: 'snare', name: '스네어' },
  { id: 'clap', name: '클랩' },
  { id: 'chh', name: '하이햇' },
  { id: 'ohh', name: '오픈햇' },
  { id: 'tom', name: '탐' },
  { id: 'rim', name: '림' },
  { id: 'crash', name: '크래시' },
];

function chokeOpenHat(out, t) {
  const g = out._ohh;
  if (!g) return;
  try {
    if (g.gain.cancelAndHoldAtTime) g.gain.cancelAndHoldAtTime(t);
    else g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0.0001, t, 0.008);
  } catch { /* 이미 끝난 소리 */ }
  out._ohh = null;
}

const DRUMS = {
  kick(ctx, out, t, v) {
    const g = perc(ctx, t, v * 1.15, 0.45, 0.003);
    const o = osc(ctx, 'sine', 170, t, t + 0.55);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.11);
    const sh = ctx.createWaveShaper();
    sh.curve = driveCurve();
    o.connect(gain(ctx, 1.4)).connect(sh).connect(g).connect(out);
    const cg = perc(ctx, t, v * 0.35, 0.012, 0.001);
    noise(ctx, t, 0.03).connect(filter(ctx, 'bandpass', 3500, 0.8)).connect(cg).connect(out);
  },
  snare(ctx, out, t, v) {
    const ng = perc(ctx, t, v * 0.65, 0.2);
    noise(ctx, t, 0.25).connect(filter(ctx, 'highpass', 1100)).connect(ng).connect(out);
    const tg = perc(ctx, t, v * 0.6, 0.1);
    const o = osc(ctx, 'triangle', 200, t, t + 0.15);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    o.connect(tg).connect(out);
  },
  clap(ctx, out, t, v) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    for (let k = 0; k < 3; k++) {
      const tt = t + k * 0.011;
      g.gain.setValueAtTime(v * 0.6, tt);
      g.gain.exponentialRampToValueAtTime(v * 0.08, tt + 0.01);
    }
    g.gain.setValueAtTime(v * 0.55, t + 0.034);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    noise(ctx, t, 0.3).connect(filter(ctx, 'bandpass', 1300, 0.9)).connect(g).connect(out);
  },
  chh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.32, 0.045, 0.001);
    noise(ctx, t, 0.08).connect(filter(ctx, 'highpass', 7500)).connect(g).connect(out);
  },
  ohh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.3, 0.38, 0.002);
    noise(ctx, t, 0.45).connect(filter(ctx, 'highpass', 7000)).connect(g).connect(out);
    out._ohh = g;
  },
  tom(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.75, 0.35, 0.003);
    const o = osc(ctx, 'sine', 210, t, t + 0.4);
    o.frequency.exponentialRampToValueAtTime(105, t + 0.25);
    o.connect(g).connect(out);
  },
  rim(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.4, 0.035, 0.001);
    osc(ctx, 'square', 820, t, t + 0.06).connect(filter(ctx, 'bandpass', 1800, 2)).connect(g).connect(out);
  },
  crash(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.28, 1.5, 0.003);
    noise(ctx, t, 1.6).connect(filter(ctx, 'highpass', 4500)).connect(g).connect(out);
  },
};

// 808 하이햇·심벌용 금속성 소리 (사각파 6개)
function metal(ctx, t, len) {
  const sum = ctx.createGain();
  sum.gain.value = 0.25;
  for (const f of [205.3, 304.4, 369.6, 522.7, 540, 800]) osc(ctx, 'square', f * 1.5, t, t + len).connect(sum);
  return sum;
}

const DRUMS_808 = {
  kick(ctx, out, t, v) {
    const g = perc(ctx, t, v * 1.05, 0.9, 0.003);
    const o = osc(ctx, 'sine', 125, t, t + 1.0);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.09);
    const sh = ctx.createWaveShaper();
    sh.curve = driveCurve();
    o.connect(sh).connect(g).connect(out);
  },
  snare(ctx, out, t, v) {
    const ng = perc(ctx, t, v * 0.5, 0.13);
    noise(ctx, t, 0.2).connect(filter(ctx, 'highpass', 2000)).connect(ng).connect(out);
    const tg = perc(ctx, t, v * 0.4, 0.07);
    osc(ctx, 'triangle', 240, t, t + 0.1).connect(tg).connect(out);
  },
  chh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.5, 0.05, 0.001);
    metal(ctx, t, 0.08).connect(filter(ctx, 'bandpass', 10000, 1)).connect(filter(ctx, 'highpass', 7000)).connect(g).connect(out);
  },
  ohh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.45, 0.32, 0.002);
    metal(ctx, t, 0.4).connect(filter(ctx, 'bandpass', 10000, 1)).connect(filter(ctx, 'highpass', 7000)).connect(g).connect(out);
    out._ohh = g;
  },
  tom(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.8, 0.5, 0.003);
    const o = osc(ctx, 'sine', 170, t, t + 0.55);
    o.frequency.exponentialRampToValueAtTime(85, t + 0.3);
    o.connect(g).connect(out);
  },
  crash(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.35, 1.2, 0.003);
    metal(ctx, t, 1.3).connect(filter(ctx, 'highpass', 5000)).connect(g).connect(out);
    const ng = perc(ctx, t, v * 0.12, 1.0, 0.003);
    noise(ctx, t, 1.1).connect(filter(ctx, 'highpass', 6000)).connect(ng).connect(out);
  },
};

const DRUMS_ACOUSTIC = {
  kick(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.95, 0.32, 0.002);
    const o = osc(ctx, 'sine', 110, t, t + 0.4);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.07);
    o.connect(g).connect(out);
    const bg = perc(ctx, t, v * 0.35, 0.02, 0.001);
    noise(ctx, t, 0.04).connect(filter(ctx, 'lowpass', 3500)).connect(bg).connect(out);
  },
  snare(ctx, out, t, v) {
    const ng = perc(ctx, t, v * 0.6, 0.26);
    noise(ctx, t, 0.32).connect(filter(ctx, 'bandpass', 3200, 0.6)).connect(ng).connect(out);
    const tg = perc(ctx, t, v * 0.5, 0.11);
    const o = osc(ctx, 'triangle', 185, t, t + 0.15);
    o.frequency.exponentialRampToValueAtTime(165, t + 0.1);
    o.connect(tg).connect(out);
  },
  chh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.28, 0.06, 0.001);
    noise(ctx, t, 0.09).connect(filter(ctx, 'bandpass', 9000, 0.9)).connect(g).connect(out);
  },
  ohh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.26, 0.45, 0.002);
    noise(ctx, t, 0.5).connect(filter(ctx, 'bandpass', 8500, 0.7)).connect(g).connect(out);
    out._ohh = g;
  },
  tom(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.75, 0.45, 0.003);
    const o = osc(ctx, 'sine', 150, t, t + 0.5);
    o.frequency.exponentialRampToValueAtTime(118, t + 0.3);
    o.connect(g).connect(out);
  },
  crash(ctx, out, t, v) {
    const g = perc(ctx, t, v * 0.3, 2.0, 0.003);
    noise(ctx, t, 2.1).connect(filter(ctx, 'highpass', 3000)).connect(filter(ctx, 'peaking', 6500, 1)).connect(g).connect(out);
  },
};

export const DRUM_KITS = {
  basic: { name: '기본 일렉', desc: '깔끔한 전자 드럼', set: DRUMS },
  808: { name: '808', desc: '힙합·트랩의 묵직한 킥', set: { ...DRUMS, ...DRUMS_808 } },
  acoustic: { name: '어쿠스틱', desc: '밴드·발라드용 자연스러운 소리', set: { ...DRUMS, ...DRUMS_ACOUSTIC } },
};

export function playDrum(ctx, out, id, t, v = 0.9, kit = 'basic') {
  const fn = (DRUM_KITS[kit] || DRUM_KITS.basic).set[id];
  if (fn) fn(ctx, out, t, v);
}

// ───────────── 선율 악기 ─────────────
export const INSTRUMENTS = {
  bass: {
    name: '베이스', desc: '두툼한 저음', center: 40,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.5, a: 0.005, d: 0.2, s: 0.7, r: 0.08 });
      const lp = filter(ctx, 'lowpass', 1600, 5);
      lp.frequency.setValueAtTime(1600, t);
      lp.frequency.exponentialRampToValueAtTime(380, t + 0.25);
      osc(ctx, 'sawtooth', f, t, stopAt).connect(lp).connect(g);
      // 사인파를 살짝 일그러뜨려 배음을 만든다 → 작은 스피커에서도 들림
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve();
      osc(ctx, 'sine', f, t, stopAt).connect(gain(ctx, 0.9)).connect(sh).connect(gain(ctx, 0.75)).connect(g);
      g.connect(out);
    },
  },
  sub808: {
    name: '808 베이스', desc: '힙합·트랩용 묵직한 저음', center: 36,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.6, a: 0.004, d: 0.8, s: 0.55, r: 0.15 });
      const o = osc(ctx, 'sine', f * 1.6, t, stopAt);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve();
      o.connect(sh).connect(g).connect(out);
    },
  },
  piano: {
    name: '피아노', desc: '코드와 멜로디 모두', center: 60,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.36, a: 0.003, d: 1.3, s: 0.08, r: 0.25 });
      const lp = filter(ctx, 'lowpass', Math.min(f * 8, 9000), 0.5);
      lp.frequency.setValueAtTime(Math.min(f * 8, 9000), t);
      lp.frequency.exponentialRampToValueAtTime(Math.min(f * 3, 5000), t + 0.6);
      // 살짝 어긋난 두 줄을 좌우로 → 풍성한 합창 느낌
      osc(ctx, 'triangle', f, t, stopAt, -5).connect(panner(ctx, -0.35)).connect(lp);
      osc(ctx, 'triangle', f, t, stopAt, 5).connect(panner(ctx, 0.35)).connect(gain(ctx, 0.8)).connect(lp);
      osc(ctx, 'sine', f * 2, t, stopAt).connect(gain(ctx, 0.25)).connect(lp);
      osc(ctx, 'sawtooth', f, t, stopAt, 4).connect(gain(ctx, 0.08)).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  epiano: {
    name: '일렉 피아노', desc: '부드럽고 몽글한 건반', center: 60,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.38, a: 0.003, d: 1.6, s: 0.15, r: 0.3 });
      const car = osc(ctx, 'sine', f, t, stopAt);
      const mod = osc(ctx, 'sine', f, t, stopAt);
      const mg = ctx.createGain();
      mg.gain.setValueAtTime(f * 2.2, t);
      mg.gain.exponentialRampToValueAtTime(f * 0.2, t + 0.9);
      mod.connect(mg).connect(car.frequency);
      car.connect(g).connect(out);
    },
  },
  lead: {
    name: '리드', desc: '귀에 꽂히는 주 멜로디', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.2, a: 0.01, d: 0.2, s: 0.8, r: 0.15 });
      const lp = filter(ctx, 'lowpass', 3200, 2);
      osc(ctx, 'sawtooth', f, t, stopAt, -8).connect(lp);
      osc(ctx, 'sawtooth', f, t, stopAt, 8).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  pad: {
    name: '패드', desc: '배경을 채우는 넓은 화음', center: 60,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.15, a: 0.35, d: 0.5, s: 0.85, r: 0.9 });
      const lp = filter(ctx, 'lowpass', 1800, 0.8);
      // 좌우로 퍼진 3개 목소리 → 넓은 소리
      for (const [det, pan] of [[-14, -0.7], [0, 0], [14, 0.7]]) {
        osc(ctx, 'sawtooth', f, t, stopAt, det).connect(panner(ctx, pan)).connect(lp);
      }
      osc(ctx, 'triangle', f * 2, t, stopAt).connect(gain(ctx, 0.3)).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  pluck: {
    name: '플럭', desc: '통통 튀는 짧은 소리', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.3, a: 0.002, d: 0.35, s: 0, r: 0.15 });
      const lp = filter(ctx, 'lowpass', 6000, 4);
      lp.frequency.setValueAtTime(6000, t);
      lp.frequency.exponentialRampToValueAtTime(400, t + 0.25);
      osc(ctx, 'square', f, t, stopAt).connect(lp);
      osc(ctx, 'sawtooth', f, t, stopAt, 6).connect(lp);
      lp.connect(g).connect(out);
    },
  },
};

Object.assign(INSTRUMENTS, {
  synthbass: {
    name: '신스 베이스', desc: '댄스·일렉트로닉 베이스', center: 40,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.3, a: 0.003, d: 0.25, s: 0.5, r: 0.06 });
      const lp = filter(ctx, 'lowpass', 2500, 8);
      lp.frequency.setValueAtTime(2500, t);
      lp.frequency.exponentialRampToValueAtTime(450, t + 0.15);
      osc(ctx, 'square', f, t, stopAt).connect(lp);
      osc(ctx, 'sawtooth', f, t, stopAt, 10).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  guitar: {
    name: '기타', desc: '어쿠스틱 기타 느낌', center: 55,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.24, a: 0.002, d: 1.2, s: 0.08, r: 0.2 });
      const lp = filter(ctx, 'lowpass', 3200, 1.5);
      lp.frequency.setValueAtTime(3200, t);
      lp.frequency.exponentialRampToValueAtTime(800, t + 0.35);
      osc(ctx, 'sawtooth', f, t, stopAt).connect(lp);
      osc(ctx, 'triangle', f * 2, t, stopAt, 3).connect(gain(ctx, 0.3)).connect(lp);
      lp.connect(g).connect(out);
      const pg = perc(ctx, t, v * 0.12, 0.02, 0.001);
      noise(ctx, t, 0.04).connect(filter(ctx, 'bandpass', Math.min(f * 6, 8000), 2)).connect(pg).connect(out);
    },
  },
  strings: {
    name: '스트링', desc: '바이올린 합주처럼 부드럽게', center: 60,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.13, a: 0.22, d: 0.3, s: 0.9, r: 0.5 });
      const lp = filter(ctx, 'lowpass', 2600, 0.7);
      const lfo = osc(ctx, 'sine', 5.2, t, stopAt);
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t);
      depth.gain.linearRampToValueAtTime(9, t + 0.4);
      lfo.connect(depth);
      for (const [det, pan] of [[-7, -0.6], [0, 0], [7, 0.6]]) {
        const o = osc(ctx, 'sawtooth', f, t, stopAt, det);
        depth.connect(o.detune);
        o.connect(panner(ctx, pan)).connect(lp);
      }
      lp.connect(g).connect(out);
    },
  },
  organ: {
    name: '오르간', desc: '교회·가스펠 오르간', center: 60,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.14, a: 0.01, d: 0.1, s: 1, r: 0.08 });
      [[1, 1], [2, 0.5], [3, 0.25], [4, 0.2]].forEach(([m, a]) => osc(ctx, 'sine', f * m, t, stopAt).connect(gain(ctx, a)).connect(g));
      g.connect(out);
    },
  },
  bell: {
    name: '벨', desc: '반짝이는 종소리', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.25, a: 0.002, d: 2.0, s: 0, r: 1.0 });
      const car = osc(ctx, 'sine', f, t, stopAt);
      const mod = osc(ctx, 'sine', f * 3.5, t, stopAt);
      const mg = ctx.createGain();
      mg.gain.setValueAtTime(f * 3, t);
      mg.gain.exponentialRampToValueAtTime(f * 0.1, t + 1.5);
      mod.connect(mg).connect(car.frequency);
      car.connect(g).connect(out);
    },
  },
});

export const INSTRUMENT_ORDER = ['bass', 'sub808', 'synthbass', 'piano', 'epiano', 'guitar', 'organ', 'pad', 'strings', 'lead', 'pluck', 'bell'];
export const BASS_INSTRUMENTS = new Set(['bass', 'sub808', 'synthbass']);
