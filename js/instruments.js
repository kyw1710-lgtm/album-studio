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
  s.loop = true; // 2초보다 긴 라이저·심벌도 중간에 끊기지 않게
  s.start(t, Math.random() * 2); // 칠 때마다 다른 부분 → 기계처럼 똑같은 소리 반복 방지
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

// ───────────── 미리 계산한 소리 (현실적인 피아노·기타 줄) ─────────────
// 음 높이마다 한 번만 만들어 두고 다시 쓴다 (AudioBuffer는 어느 컨텍스트에서나 재생 가능)
const bufCache = new Map();
function cached(ctx, key, make) {
  const k = `${key}@${ctx.sampleRate}`;
  let b = bufCache.get(k);
  if (!b) { b = make(ctx.sampleRate); bufCache.set(k, b); }
  return b;
}
const fKey = f => Math.round(f * 10) / 10;

// 피아노: 약간 어긋난 배음(실제 현의 특성) + 높은 배음일수록 빨리 사라짐 + 두 줄의 맥놀이(좌/우) + 해머 소리
function pianoBuffer(ctx, f) {
  return cached(ctx, 'piano:' + fKey(f), sr => {
    const midi = 69 + 12 * Math.log2(f / 440);
    const dur = Math.max(3.2, Math.min(5.5, 5 - (midi - 48) * 0.04));
    const len = Math.floor(sr * dur);
    const buf = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: sr });
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    const B = 0.00018 * Math.pow(Math.max(f, 30) / 130, 0.6);
    const tau0 = Math.max(0.35, Math.min(3.2, 2.6 * Math.pow(261.6 / f, 0.45)));
    const maxF = Math.min(sr * 0.45, 13000);
    for (let n = 1; n <= 18; n++) {
      const fn = n * f * Math.sqrt(1 + B * n * n);
      if (fn > maxF) break;
      let amp = Math.pow(n, -1.15) * (0.35 + Math.abs(Math.sin(Math.PI * n * 0.13)));
      if (fn > 4000) amp *= 4000 / fn;
      const tau = tau0 / (1 + 0.45 * (n - 1));
      const k1 = Math.exp(-1 / (tau * sr)), k2 = Math.exp(-1 / (tau * 4.5 * sr));
      for (const [ch, det] of [[L, 1 - 0.00045 * (n <= 8 ? 1 : 0.4)], [R, 1 + 0.00045 * (n <= 8 ? 1 : 0.4)]]) {
        // 사인파를 회전 곱셈으로 만든다 (Math.sin을 매 샘플 부르지 않아 빠름)
        const w = 2 * Math.PI * fn * det / sr;
        const c = Math.cos(w), s = Math.sin(w);
        let x = 0, y = 1, e1 = amp * 0.72, e2 = amp * 0.28;
        for (let i = 0; i < len; i++) {
          ch[i] += x * (e1 + e2);
          const nx = x * c + y * s; y = y * c - x * s; x = nx;
          e1 *= k1; e2 *= k2;
          if (e1 + e2 < 1e-5) break;
        }
      }
    }
    // 해머가 현을 때리는 짧은 소리
    let lp = 0;
    const hl = Math.floor(sr * 0.012), hk = Math.min(0.9, (f * 6) / sr * 6);
    for (let i = 0; i < hl; i++) {
      lp += ((Math.random() * 2 - 1) - lp) * hk;
      const e = 0.12 * (1 - i / hl);
      L[i] += lp * e; R[i] += lp * e;
    }
    let pk = 0;
    for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
    const norm = 0.9 / (pk || 1);
    for (let i = 0; i < len; i++) { L[i] *= norm; R[i] *= norm; }
    fadeTail([L, R], len, 0.35);
    return buf;
  });
}

// 기타: 카플러스-스트롱 (튕긴 현을 실제처럼 흉내 내는 방식)
function stringBuffer(ctx, f, bright = 0.5) {
  return cached(ctx, `str:${fKey(f)}:${bright}`, sr => {
    const len = Math.floor(sr * 3.4);
    const buf = new AudioBuffer({ numberOfChannels: 1, length: len, sampleRate: sr });
    const d = buf.getChannelData(0);
    const N = sr / f;
    const n0 = Math.floor(N), frac = N - n0;
    const loss = Math.pow(0.001, 1 / (f * Math.max(1.2, Math.min(4, 3.2 * Math.pow(110 / f, 0.35)))));
    // 들뜬 상태: 부드럽게 다듬은 잡음 + 튕긴 위치(1/5 지점) 효과
    const exc = new Float32Array(n0 + 2);
    let lp = 0;
    for (let i = 0; i < exc.length; i++) { lp += ((Math.random() * 2 - 1) - lp) * (0.25 + bright * 0.6); exc[i] = lp; }
    const pick = Math.max(1, Math.floor(n0 * 0.2));
    for (let i = exc.length - 1; i >= pick; i--) exc[i] -= exc[i - pick] * 0.9;
    let prev = 0;
    for (let i = 0; i < len; i++) {
      let v = i < exc.length ? exc[i] : 0;
      const j = i - n0;
      if (j >= 1) {
        const a = d[j] * (1 - frac) + d[j - 1] * frac; // 소수점 지연
        const sm = 0.5 * (a + prev); // 높은 소리가 먼저 사라지게
        prev = a;
        v += sm * loss;
      }
      d[i] = v;
    }
    let pk = 0;
    for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(d[i]));
    const norm = 0.9 / (pk || 1);
    for (let i = 0; i < len; i++) d[i] *= norm;
    fadeTail([d], len, 0.35);
    return buf;
  });
}

// 미리 만든 소리의 끝부분을 부드럽게 0으로 → 긴 음을 눌러도 "틱" 하고 끊기지 않음
function fadeTail(chs, len, frac) {
  const n = Math.floor(len * frac), from = len - n;
  for (const ch of chs) for (let i = from; i < len; i++) ch[i] *= 0.5 + 0.5 * Math.cos(Math.PI * (i - from) / n);
}

function playBuffer(ctx, buf, t, stopAt) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.start(t);
  s.stop(Math.min(stopAt, t + buf.duration));
  return s;
}

// 재생 전에 곡에 쓰인 음을 미리 만들어 둔다 → 재생 중에 끊기지 않음
export function prewarm(ctx, song) {
  for (const tr of song.tracks || []) {
    if (tr.type !== 'inst' || !['piano', 'guitar'].includes(tr.instrument)) continue;
    const ps = new Set();
    for (const sec of song.sections) for (const n of sec.data[tr.id] || []) ps.add(n.p);
    for (const p of ps) {
      const f = 440 * Math.pow(2, (p - 69) / 12);
      if (tr.instrument === 'piano') pianoBuffer(ctx, f); else stringBuffer(ctx, f, 0.5);
    }
  }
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
  { id: 'riser', name: '라이저' },
  { id: 'impact', name: '임팩트' },
];

// 전환 효과: 라이저는 한 마디(또는 음 길이) 동안 차오르는 소리, 임팩트는 코러스 첫 박의 "쿵"
function riser(ctx, out, t, v, dur) {
  const len = Math.max(0.5, dur || 2);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v * 0.12, t + len * 0.97);
  g.gain.linearRampToValueAtTime(0.0001, t + len);
  const bp = filter(ctx, 'bandpass', 400, 2.5);
  bp.frequency.setValueAtTime(400, t);
  bp.frequency.exponentialRampToValueAtTime(5000, t + len);
  noise(ctx, t, len + 0.05).connect(bp).connect(g).connect(out);
  // 위로 올라가는 음 (톱니파 두 개)
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(0.0001, t);
  tg.gain.exponentialRampToValueAtTime(v * 0.07, t + len * 0.97);
  tg.gain.linearRampToValueAtTime(0.0001, t + len);
  for (const det of [-12, 12]) {
    const o = osc(ctx, 'sawtooth', 110, t, t + len + 0.05, det);
    o.frequency.exponentialRampToValueAtTime(880, t + len);
    o.connect(panner(ctx, det / 20)).connect(tg);
  }
  tg.connect(filter(ctx, 'lowpass', 5000)).connect(out);
}

function impact(ctx, out, t, v) {
  const g = perc(ctx, t, v * 0.9, 1.4, 0.002);
  const o = osc(ctx, 'sine', 90, t, t + 1.6);
  o.frequency.exponentialRampToValueAtTime(32, t + 0.6);
  const sh = ctx.createWaveShaper();
  sh.curve = driveCurve();
  o.connect(gain(ctx, 1.5)).connect(sh).connect(g).connect(out);
  const ng = perc(ctx, t, v * 0.15, 0.6, 0.002);
  noise(ctx, t, 0.7).connect(filter(ctx, 'lowpass', 1800)).connect(ng).connect(out);
}

export function chokeOpenHat(out, t) {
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
    // 스네어 줄(잡음) + 북통 울림 두 개(180·330Hz) → 두께와 "딱" 소리를 함께
    const ng = perc(ctx, t, v * 0.6, 0.2);
    noise(ctx, t, 0.25).connect(filter(ctx, 'highpass', 1100)).connect(filter(ctx, 'peaking', 5000, 1)).connect(ng).connect(out);
    const sg = perc(ctx, t, v * 0.35, 0.04, 0.001);
    noise(ctx, t, 0.06).connect(filter(ctx, 'bandpass', 2200, 1.2)).connect(sg).connect(out);
    for (const [f0, f1, a, d] of [[200, 160, 0.55, 0.11], [340, 300, 0.25, 0.06]]) {
      const tg = perc(ctx, t, v * a, d);
      const o = osc(ctx, 'triangle', f0, t, t + d + 0.05);
      o.frequency.exponentialRampToValueAtTime(f1, t + d * 0.7);
      o.connect(tg).connect(out);
    }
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
    // 잡음 + 금속성 배음을 섞어 "칙" 소리에 반짝임을 더한다
    const g = perc(ctx, t, v * 0.3, 0.045, 0.001);
    noise(ctx, t, 0.08).connect(filter(ctx, 'highpass', 7500)).connect(g).connect(out);
    const mg = perc(ctx, t, v * 0.16, 0.035, 0.001);
    metal(ctx, t, 0.06).connect(filter(ctx, 'highpass', 8000)).connect(mg).connect(out);
  },
  ohh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.28, 0.38, 0.002);
    noise(ctx, t, 0.45).connect(filter(ctx, 'highpass', 7000)).connect(g).connect(out);
    metal(ctx, t, 0.4).connect(filter(ctx, 'highpass', 7500)).connect(gain(ctx, 0.5)).connect(g);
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
    const g = perc(ctx, t, v * 0.26, 1.6, 0.003);
    noise(ctx, t, 1.7).connect(filter(ctx, 'highpass', 4500)).connect(g).connect(out);
    const mg = perc(ctx, t, v * 0.18, 1.1, 0.002);
    metal(ctx, t, 1.2).connect(filter(ctx, 'highpass', 5500)).connect(mg).connect(out);
  },
  riser, impact,
};

// 808 하이햇·심벌용 금속성 소리 (사각파 6개)
function metal(ctx, t, len) {
  const buf = cached(ctx, 'metal', sr => {
    const n = Math.floor(sr * 1.6);
    const b = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: sr });
    const d = b.getChannelData(0);
    // 사각파를 배음으로 쌓아 만든다 (그냥 각지게 만들면 거친 디지털 잡음이 섞인다)
    for (const f of [205.3, 304.4, 369.6, 522.7, 540, 800]) {
      for (let k = 1; k * f * 1.5 < Math.min(sr * 0.45, 19000); k += 2) {
        const w = 2 * Math.PI * k * f * 1.5 / sr, c = 2 * Math.cos(w), a = 1 / (Math.PI * k);
        let y1 = -Math.sin(w), y0 = 0;
        for (let i = 0; i < n; i++) { d[i] += y0 * a; const y = c * y0 - y1; y1 = y0; y0 = y; }
      }
    }
    return b;
  });
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.start(t);
  s.stop(t + Math.min(len, buf.duration));
  return s;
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

// 요즘 K팝 드럼: 서브가 긴 단단한 킥, 클랩을 겹친 스네어, 좌우로 넓은 클랩, 림 자리에 핑거 스냅
const DRUMS_KPOP = {
  kick(ctx, out, t, v) {
    const g = perc(ctx, t, v * 1.2, 0.55, 0.002);
    const o = osc(ctx, 'sine', 160, t, t + 0.65);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.07);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.5);
    const sh = ctx.createWaveShaper();
    sh.curve = driveCurve();
    o.connect(gain(ctx, 1.6)).connect(sh).connect(g).connect(out);
    const cg = perc(ctx, t, v * 0.45, 0.008, 0.0005);
    noise(ctx, t, 0.02).connect(filter(ctx, 'highpass', 3000)).connect(cg).connect(out);
  },
  snare(ctx, out, t, v) {
    const ng = perc(ctx, t, v * 0.42, 0.17);
    noise(ctx, t, 0.22).connect(filter(ctx, 'bandpass', 4200, 0.7)).connect(ng).connect(out);
    const tg = perc(ctx, t, v * 0.5, 0.09);
    const o = osc(ctx, 'triangle', 230, t, t + 0.14);
    o.frequency.exponentialRampToValueAtTime(175, t + 0.07);
    o.connect(tg).connect(out);
    DRUMS_KPOP.clap(ctx, out, t, v * 0.45);
    // 짧은 방 울림
    const rg = perc(ctx, t + 0.01, v * 0.12, 0.35, 0.01);
    noise(ctx, t, 0.45).connect(filter(ctx, 'lowpass', 5000)).connect(filter(ctx, 'highpass', 900)).connect(rg).connect(out);
  },
  clap(ctx, out, t, v) {
    // 좌우 따로 조금씩 어긋난 박수 → 넓게 퍼짐
    for (const [pan, off] of [[-0.45, 0], [0.45, 0.006]]) {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      for (let k = 0; k < 3; k++) {
        const tt = t + off + k * 0.01;
        g.gain.setValueAtTime(v * 0.5, tt);
        g.gain.exponentialRampToValueAtTime(v * 0.06, tt + 0.009);
      }
      g.gain.setValueAtTime(v * 0.45, t + off + 0.031);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.3);
      noise(ctx, t, 0.35).connect(filter(ctx, 'bandpass', 1500, 0.8)).connect(g).connect(panner(ctx, pan)).connect(out);
    }
  },
  chh(ctx, out, t, v) {
    chokeOpenHat(out, t);
    const g = perc(ctx, t, v * 0.3, 0.03, 0.0008);
    noise(ctx, t, 0.05).connect(filter(ctx, 'highpass', 9000)).connect(g).connect(out);
    metal(ctx, t, 0.05).connect(filter(ctx, 'highpass', 8500)).connect(gain(ctx, 0.5)).connect(g);
  },
  rim(ctx, out, t, v) {
    // 핑거 스냅
    const g = perc(ctx, t, v * 0.85, 0.07, 0.0008);
    noise(ctx, t, 0.09).connect(filter(ctx, 'bandpass', 2300, 2.2)).connect(g).connect(out);
    const cg = perc(ctx, t, v * 0.25, 0.01, 0.0005);
    noise(ctx, t, 0.02).connect(filter(ctx, 'highpass', 6000)).connect(cg).connect(out);
  },
};

export const DRUM_KITS = {
  basic: { name: '기본 일렉', desc: '깔끔한 전자 드럼', set: DRUMS },
  808: { name: '808', desc: '힙합·트랩의 묵직한 킥', set: { ...DRUMS, ...DRUMS_808 } },
  acoustic: { name: '어쿠스틱', desc: '밴드·발라드용 자연스러운 소리', set: { ...DRUMS, ...DRUMS_ACOUSTIC } },
  kpop: { name: 'K팝', desc: '단단한 킥, 넓은 클랩, 핑거 스냅', set: { ...DRUMS, ...DRUMS_808, ...DRUMS_KPOP, crash: DRUMS.crash, ohh: DRUMS.ohh } },
};

export function playDrum(ctx, out, id, t, v = 0.9, kit = 'basic', dur = 2) {
  const fn = (DRUM_KITS[kit] || DRUM_KITS.basic).set[id];
  if (fn) fn(ctx, out, t, v, dur);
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
      // 실제 현의 배음을 계산해 만든 소리 + 세게 칠수록 밝게, 건반을 떼면 댐퍼가 멈춤
      const end = t + Math.max(dur, 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(v * 0.42, t);
      g.gain.setTargetAtTime(0, end, 0.09);
      const lp = filter(ctx, 'lowpass', Math.min(f * (2.5 + v * 9), 16000), 0.4);
      playBuffer(ctx, pianoBuffer(ctx, f), t, end + 0.6).connect(lp).connect(g).connect(out);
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
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.19, a: 0.01, d: 0.2, s: 0.8, r: 0.15 });
      const lp = filter(ctx, 'lowpass', 4500, 1.5);
      lp.frequency.setValueAtTime(4500, t);
      lp.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
      // 긴 음에는 사람이 부르듯 늦게 시작하는 비브라토
      const lfo = osc(ctx, 'sine', 5.5, t, stopAt);
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t);
      depth.gain.setValueAtTime(0, t + 0.25);
      depth.gain.linearRampToValueAtTime(14, t + 0.6);
      lfo.connect(depth);
      for (const [det, pan] of [[-9, -0.4], [0, 0], [9, 0.4]]) {
        const o = osc(ctx, 'sawtooth', f, t, stopAt, det);
        depth.connect(o.detune);
        o.connect(panner(ctx, pan)).connect(lp);
      }
      osc(ctx, 'square', f / 2, t, stopAt).connect(gain(ctx, 0.25)).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  pad: {
    name: '패드', desc: '배경을 채우는 넓은 화음', center: 60,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.15, a: 0.35, d: 0.5, s: 0.85, r: 0.9 });
      const lp = filter(ctx, 'lowpass', 1800, 1.2);
      // 필터가 천천히 열리고 숨 쉬듯 움직인다
      lp.frequency.setValueAtTime(700, t);
      lp.frequency.linearRampToValueAtTime(1900, t + Math.min(1.2, dur));
      const lfo = osc(ctx, 'sine', 0.25, t, stopAt);
      lfo.connect(gain(ctx, 450)).connect(lp.frequency);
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
      // 튕긴 현 모델 + 통 울림(200Hz 부근) + 피크 소리
      const end = t + Math.max(dur, 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(v * 0.5, t);
      g.gain.setTargetAtTime(0, end, 0.06);
      const body = filter(ctx, 'peaking', 220, 1.2);
      body.gain.value = 5;
      const top = filter(ctx, 'lowpass', Math.min(f * (4 + v * 8), 12000), 0.5);
      playBuffer(ctx, stringBuffer(ctx, f, 0.5), t, end + 0.4).connect(body).connect(top).connect(g).connect(out);
      const pg = perc(ctx, t, v * 0.08, 0.015, 0.001);
      noise(ctx, t, 0.03).connect(filter(ctx, 'bandpass', Math.min(f * 6, 8000), 2)).connect(pg).connect(out);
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

// ───────────── 요즘 K팝 사운드 ─────────────
// 모음(아·오·에) 소리의 공명 주파수 → 보컬 찹이 사람 목소리처럼 들리게
const VOWELS = [[800, 1150, 2900], [450, 800, 2830], [400, 1700, 2600], [650, 1080, 2650]];
Object.assign(INSTRUMENTS, {
  supersaw: {
    name: '슈퍼소우', desc: '넓고 화려한 K팝·EDM 신스', center: 60,
    play(ctx, out, t, f, dur, v) {
      // 톱니파 7개를 조금씩 어긋나게 좌우로 펼친다
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.1, a: 0.012, d: 0.3, s: 0.8, r: 0.25 });
      const hp = filter(ctx, 'highpass', 160, 0.7);
      const lp = filter(ctx, 'lowpass', 7500, 0.6);
      [[-24, -0.85], [-11, -0.45], [0, 0], [11, 0.45], [24, 0.85]].forEach(([det, pan], i) => {
        osc(ctx, 'sawtooth', f, t + i * 0.0007, stopAt, det).connect(panner(ctx, pan)).connect(hp);
      });
      osc(ctx, 'sawtooth', f / 2, t, stopAt).connect(gain(ctx, 0.35)).connect(hp);
      hp.connect(lp).connect(g).connect(out);
    },
  },
  vox: {
    name: '전자 보컬 찹', desc: '잘라 붙인 목소리를 흉내 낸 신스 훅', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, Math.min(dur, 0.5), { peak: v * 0.3, a: 0.004, d: 0.14, s: 0.55, r: 0.05 });
      const formants = VOWELS[Math.round(f * 7) % VOWELS.length];
      const src = osc(ctx, 'sawtooth', f * 0.96, t, stopAt);
      src.frequency.exponentialRampToValueAtTime(f, t + 0.035); // 사람이 음을 찍어 올리듯 살짝 아래에서 시작
      const sum = gain(ctx, 1);
      formants.forEach((ff, i) => src.connect(filter(ctx, 'bandpass', ff, 7 + i * 3)).connect(gain(ctx, [3.2, 2.2, 1.2][i])).connect(sum));
      // 숨소리
      noise(ctx, t, 0.06).connect(filter(ctx, 'bandpass', 3000, 1)).connect(perc(ctx, t, v * 0.05, 0.04, 0.002)).connect(out);
      sum.connect(filter(ctx, 'highpass', 250, 0.7)).connect(g).connect(out);
    },
  },
});

// ───────────── 멜로디 소리 ─────────────
// 늦게 시작하는 비브라토 (사람이 부르거나 부는 악기처럼)
function vibrato(ctx, t, stopAt, rate, cents, delay, targets) {
  const lfo = osc(ctx, 'sine', rate, t, stopAt);
  const d = ctx.createGain();
  d.gain.setValueAtTime(0, t);
  d.gain.setValueAtTime(0, t + delay);
  d.gain.linearRampToValueAtTime(cents, t + delay + 0.35);
  lfo.connect(d);
  for (const o of targets) d.connect(o.detune);
}
// 톱니파를 모음 공명에 통과시켜 "아 → 오"로 움직이는 목소리를 만든다
function voice(ctx, t, f, dur, stopAt, dest, det = 0) {
  const src = osc(ctx, 'sawtooth', f, t, stopAt, det);
  src.frequency.setValueAtTime(f * 0.955, t);
  src.frequency.exponentialRampToValueAtTime(f, t + 0.06);
  const a = VOWELS[Math.round(f * 3) % 4], b = VOWELS[(Math.round(f * 3) + 1) % 4];
  a.forEach((ff, i) => {
    const bp = filter(ctx, 'bandpass', ff * 1.1, 5 + i * 2);
    bp.frequency.setValueAtTime(ff * 1.1, t);
    bp.frequency.linearRampToValueAtTime((ff + (b[i] - ff) * 0.6) * 1.1, t + Math.max(0.15, dur * 0.8));
    src.connect(bp).connect(gain(ctx, [2.6, 2, 1.3][i])).connect(dest);
  });
  // 기본음을 받쳐 얇아지지 않게
  const body = osc(ctx, 'triangle', f, t, stopAt, det);
  body.frequency.setValueAtTime(f * 0.955, t);
  body.frequency.exponentialRampToValueAtTime(f, t + 0.06);
  body.connect(gain(ctx, 0.45)).connect(dest);
  return [src, body];
}
Object.assign(INSTRUMENTS, {
  voxlead: {
    name: '전자 목소리 리드', desc: '"아~ 오~" 사람 목소리를 흉내 낸 신스 (진짜 목소리 아님)', center: 67,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.27, a: 0.025, d: 0.2, s: 0.82, r: 0.14 });
      vibrato(ctx, t, stopAt, 5.6, 22, 0.28, voice(ctx, t, f, dur, stopAt, g));
      noise(ctx, t, Math.min(dur, 0.12)).connect(filter(ctx, 'bandpass', 4500, 0.8)).connect(perc(ctx, t, v * 0.05, 0.09, 0.01)).connect(out);
      g.connect(out);
    },
  },
  choir: {
    name: '전자 합창', desc: '합창을 흉내 낸 넓은 신스 화음', center: 64,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.12, a: 0.06, d: 0.3, s: 0.88, r: 0.3 });
      for (const [det, pan] of [[-12, -0.7], [3, 0], [13, 0.7]]) {
        const p = panner(ctx, pan);
        p.connect(g);
        vibrato(ctx, t, stopAt, 5 + det * 0.03, 12, 0.3, voice(ctx, t, f, dur, stopAt, p, det));
      }
      g.connect(out);
    },
  },
  airlead: {
    name: '에어 리드', desc: '숨결이 섞인 부드럽고 몽환적인 리드', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.24, a: 0.03, d: 0.3, s: 0.8, r: 0.3 });
      const lp = filter(ctx, 'lowpass', Math.min(f * 6, 9000), 0.6);
      const os = [[-7, -0.5], [7, 0.5]].map(([det, pan]) => { const o = osc(ctx, 'triangle', f, t, stopAt, det); o.connect(panner(ctx, pan)).connect(lp); return o; });
      const s = osc(ctx, 'sawtooth', f, t, stopAt);
      s.connect(gain(ctx, 0.22)).connect(lp);
      vibrato(ctx, t, stopAt, 5, 10, 0.35, [...os, s]);
      noise(ctx, t, dur + 0.2).connect(filter(ctx, 'bandpass', Math.min(f * 4, 9000), 1.5)).connect(gain(ctx, 0.12)).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  hyperlead: {
    name: '하이퍼 리드', desc: '밝고 날카로운 Y2K·하이퍼팝 리드', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.13, a: 0.003, d: 0.15, s: 0.75, r: 0.08 });
      const lp = filter(ctx, 'lowpass', 9000, 2);
      lp.frequency.setValueAtTime(9000, t);
      lp.frequency.exponentialRampToValueAtTime(4200, t + 0.2);
      for (const [type, det, pan] of [['square', -12, -0.5], ['sawtooth', 0, 0], ['square', 12, 0.5]]) {
        const o = osc(ctx, type, f, t, stopAt, det);
        // 음을 아래에서 빠르게 끌어올려 톡 쏘는 느낌
        o.frequency.setValueAtTime(f * 0.84, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
        o.connect(panner(ctx, pan)).connect(lp);
      }
      lp.connect(g).connect(out);
    },
  },
  glass: {
    name: '글래스 키', desc: '유리처럼 맑은 디지털 건반', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.27, a: 0.002, d: 0.9, s: 0.12, r: 0.5 });
      for (const [ratio, idx, amp, dec] of [[2, 1.6, 1, 0.5], [7, 0.9, 0.35, 0.12]]) {
        const car = osc(ctx, 'sine', f, t, stopAt), mod = osc(ctx, 'sine', f * ratio, t, stopAt), mg = ctx.createGain();
        mg.gain.setValueAtTime(f * idx, t);
        mg.gain.exponentialRampToValueAtTime(f * 0.03, t + dec);
        mod.connect(mg).connect(car.frequency);
        car.connect(gain(ctx, amp)).connect(g);
      }
      g.connect(out);
    },
  },
  flute: {
    name: '플루트', desc: '트랩·걸크러시에 어울리는 피리 소리', center: 74,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.3, a: 0.04, d: 0.15, s: 0.85, r: 0.12 });
      const os = [[1, 1], [2, 0.32], [3, 0.12], [4, 0.04]].map(([m, a]) => { const o = osc(ctx, 'sine', f * m, t, stopAt); o.connect(gain(ctx, a)).connect(g); return o; });
      vibrato(ctx, t, stopAt, 5.2, 16, 0.2, os);
      noise(ctx, t, dur + 0.1).connect(filter(ctx, 'bandpass', Math.min(f * 2, 8000), 2)).connect(gain(ctx, 0.12)).connect(g);
      noise(ctx, t, 0.06).connect(filter(ctx, 'bandpass', 3500, 1)).connect(perc(ctx, t, v * 0.07, 0.05, 0.004)).connect(out);
      g.connect(out);
    },
  },
  brass: {
    name: '브라스', desc: '빵빵 찌르는 신스 브라스', center: 65,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.17, a: 0.015, d: 0.2, s: 0.75, r: 0.12 });
      const lp = filter(ctx, 'lowpass', 900, 1.5);
      lp.frequency.setValueAtTime(Math.max(500, f), t);
      lp.frequency.exponentialRampToValueAtTime(Math.min(f * 9, 9000), t + 0.05);
      lp.frequency.exponentialRampToValueAtTime(Math.min(f * 4.5, 6000), t + 0.35);
      for (const [det, pan] of [[-10, -0.5], [0, 0], [10, 0.5]]) osc(ctx, 'sawtooth', f, t, stopAt, det).connect(panner(ctx, pan)).connect(lp);
      lp.connect(g).connect(out);
    },
  },
  mallet: {
    name: '말렛', desc: '마림바처럼 또르르 구르는 나무 소리', center: 72,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.42, a: 0.002, d: 0.45, s: 0, r: 0.2 });
      osc(ctx, 'sine', f, t, stopAt).connect(g);
      osc(ctx, 'sine', f * 4, t, stopAt).connect(perc(ctx, t, 0.35, 0.09, 0.001)).connect(g);
      osc(ctx, 'sine', f * 10, t, stopAt).connect(perc(ctx, t, 0.12, 0.03, 0.001)).connect(g);
      g.connect(out);
    },
  },
  reese: {
    name: '리스 베이스', desc: '드럼앤베이스의 꿈틀대는 저음', center: 38,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.3, a: 0.01, d: 0.2, s: 0.9, r: 0.08 });
      const lp = filter(ctx, 'lowpass', 700, 1.5);
      lp.frequency.setValueAtTime(420, t);
      lp.frequency.linearRampToValueAtTime(900, t + Math.max(0.2, dur * 0.6));
      for (const det of [-14, 14]) osc(ctx, 'sawtooth', f, t, stopAt, det).connect(gain(ctx, 0.6)).connect(lp);
      osc(ctx, 'sine', f, t, stopAt).connect(gain(ctx, 0.9)).connect(g); // 저음은 흔들리지 않게 따로
      lp.connect(g).connect(out);
    },
  },
  logdrum: {
    name: '로그 드럼 베이스', desc: '아프로·아마피아노의 둥글게 튕기는 저음', center: 40,
    play(ctx, out, t, f, dur, v) {
      const { g, stopAt } = adsr(ctx, t, dur, { peak: v * 0.55, a: 0.003, d: 0.35, s: 0.3, r: 0.1 });
      const o = osc(ctx, 'sine', f * 2.2, t, stopAt);
      o.frequency.setValueAtTime(f * 2.2, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
      const sh = ctx.createWaveShaper();
      sh.curve = driveCurve();
      o.connect(sh).connect(g);
      osc(ctx, 'triangle', f * 2, t, stopAt).connect(perc(ctx, t, 0.4, 0.12, 0.002)).connect(g);
      g.connect(out);
    },
  },
});

export const INSTRUMENT_ORDER = ['voxlead', 'hyperlead', 'airlead', 'lead', 'flute', 'brass', 'pluck', 'glass', 'mallet', 'bell', 'vox', 'choir', 'piano', 'epiano', 'guitar', 'organ', 'pad', 'strings', 'supersaw', 'bass', 'sub808', 'synthbass', 'reese', 'logdrum'];
export const BASS_INSTRUMENTS = new Set(['bass', 'sub808', 'synthbass', 'reese', 'logdrum']);
