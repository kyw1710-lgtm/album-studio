// 신호 처리: FFT, 필터, 잡음 제거(스펙트럴 게이트 + 치찰음 완화), 음정 검출(YIN),
// 음정 보정(PSOLA), 음량 측정(LUFS, ITU-R BS.1770), 리미터, 트루 피크
// 모두 순수 함수라서 워커에서도, 테스트에서도 그대로 쓸 수 있다.

// ───────── FFT ─────────
const fftCache = new Map();
function tables(n) {
  let t = fftCache.get(n);
  if (!t) {
    const bits = Math.round(Math.log2(n));
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      rev[i] = r;
    }
    const cos = new Float64Array(n / 2);
    const sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
    t = { rev, cos, sin };
    fftCache.set(n, t);
  }
  return t;
}

export function fft(re, im, inverse = false) {
  const n = re.length;
  const { rev, cos, sin } = tables(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cos[k];
        const wi = inverse ? sin[k] : -sin[k];
        const a = i + j;
        const b = a + half;
        const tr = wr * re[b] - wi * im[b];
        const ti = wr * im[b] + wi * re[b];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

export function hann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

// ───────── 바이쿼드 필터 ─────────
export function biquadCoefs(type, f0, sr, q = 0.7071, gainDb = 0) {
  const w0 = (2 * Math.PI * f0) / sr;
  const c = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') {
    b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
  } else if (type === 'highpass') {
    b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
  } else if (type === 'highshelf') {
    const A = Math.pow(10, gainDb / 40);
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * c + s);
    b1 = -2 * A * ((A - 1) + (A + 1) * c);
    b2 = A * ((A + 1) + (A - 1) * c - s);
    a0 = (A + 1) - (A - 1) * c + s;
    a1 = 2 * ((A - 1) - (A + 1) * c);
    a2 = (A + 1) - (A - 1) * c - s;
  } else {
    throw new Error('unknown filter ' + type);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function biquadRun(x, k, out = new Float32Array(x.length)) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = k.b0 * x0 + k.b1 * x1 + k.b2 * x2 - k.a1 * y1 - k.a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    out[i] = y0;
  }
  return out;
}

export const highpass = (x, sr, f = 80) => biquadRun(x, biquadCoefs('highpass', f, sr, 0.7071));

// ───────── 잡음 제거 ─────────
// noiseEnd: 녹음 앞부분(카운트인)에서 노래가 없는 구간의 끝 (샘플). 없으면 가장 조용한 부분을 잡음으로 본다.
export function denoise(x, sr, { amount = 0.6, noiseEnd = 0, deess = 0.5 } = {}) {
  const N = sr > 32000 ? 2048 : 1024;
  const H = N / 4;
  const bins = N / 2 + 1;
  const win = hann(N);
  const len = x.length;
  const pad = N;
  const total = len + 2 * pad;
  const frames = Math.floor((total - N) / H) + 1;
  const get = i => { const j = i - pad; return j >= 0 && j < len ? x[j] : 0; };
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  // 1) 잡음 지문 만들기
  let picked = [];
  if (noiseEnd > N * 3) {
    for (let f = 0; f < frames; f++) {
      const s = f * H - pad;
      if (s >= 0 && s + N <= noiseEnd) picked.push(f);
    }
  }
  if (picked.length >= 4) {
    // 카운트인 구간에는 메트로놈 소리가 섞일 수 있으니 조용한 쪽 60%만 쓴다
    const en = picked.map(f => {
      let e = 0;
      for (let i = 0; i < N; i += 4) { const v = get(f * H + i); e += v * v; }
      return [e, f];
    }).sort((a, b) => a[0] - b[0]);
    picked = en.slice(0, Math.max(4, Math.ceil(en.length * 0.6))).map(p => p[1]);
  }
  if (picked.length < 4) {
    const en = [];
    for (let f = 0; f < frames; f++) {
      let e = 0;
      const o = f * H;
      for (let i = 0; i < N; i += 4) { const v = get(o + i); e += v * v; }
      if (e > 0) en.push([e, f]);
    }
    en.sort((a, b) => a[0] - b[0]);
    picked = en.slice(0, Math.max(5, Math.floor(en.length * 0.08))).map(p => p[1]);
  }
  const noise = new Float64Array(bins);
  for (const f of picked) {
    const o = f * H;
    for (let i = 0; i < N; i++) { re[i] = get(o + i) * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < bins; k++) noise[k] += Math.hypot(re[k], im[k]);
  }
  for (let k = 0; k < bins; k++) noise[k] /= Math.max(1, picked.length);

  // 2) 프레임마다 잡음보다 크게 튀어나온 성분만 남긴다
  const alpha = 1.2 + amount * 2.3;
  const floor = Math.pow(10, -(6 + amount * 22) / 20);
  const binHz = sr / N;
  const hiBin = Math.round(4500 / binHz);
  const midLo = Math.round(800 / binHz);
  const midHi = Math.round(4000 / binHz);
  const prev = new Float64Array(bins).fill(1);
  const g = new Float64Array(bins);
  const gs = new Float64Array(bins);
  const out = new Float32Array(total);
  for (let f = 0; f < frames; f++) {
    const o = f * H;
    for (let i = 0; i < N; i++) { re[i] = get(o + i) * win[i]; im[i] = 0; }
    fft(re, im);
    let eHi = 0, eMid = 0;
    for (let k = 0; k < bins; k++) {
      const m = Math.hypot(re[k], im[k]);
      let v = 1 - (alpha * noise[k]) / (m + 1e-9);
      if (v < floor) v = floor;
      // 시간 방향으로 부드럽게 (뮤지컬 노이즈 방지)
      v = v > prev[k] ? prev[k] + (v - prev[k]) * 0.7 : prev[k] + (v - prev[k]) * 0.35;
      g[k] = v;
      prev[k] = v;
      if (k >= hiBin) eHi += m * m;
      else if (k >= midLo && k <= midHi) eMid += m * m;
    }
    for (let k = 0; k < bins; k++) gs[k] = (g[Math.max(0, k - 1)] + 2 * g[k] + g[Math.min(bins - 1, k + 1)]) / 4;
    // 치찰음(ㅅ, ㅊ 소리)이 유난히 세면 고음역을 살짝 줄인다
    if (deess > 0 && eMid > 0) {
      const ratio = eHi / (eMid * 0.6);
      if (ratio > 1) {
        const att = Math.max(0.3, 1 / (1 + deess * (ratio - 1)));
        for (let k = hiBin; k < bins; k++) gs[k] *= att;
      }
    }
    for (let k = 0; k < bins; k++) {
      re[k] *= gs[k]; im[k] *= gs[k];
      if (k > 0 && k < N / 2) { re[N - k] *= gs[k]; im[N - k] *= gs[k]; }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) out[o + i] += re[i] * win[i];
  }
  const res = new Float32Array(len);
  for (let i = 0; i < len; i++) res[i] = out[i + pad] / 1.5;
  return res;
}

// ───────── 음정 검출 (YIN) ─────────
export function detectPitch(x, sr, { fmin = 70, fmax = 900, hopSec = 0.008 } = {}) {
  const D = Math.max(1, Math.floor(sr / 11025));
  let y = x;
  if (D > 1) {
    const c = biquadCoefs('lowpass', (0.42 * sr) / D, sr, 0.7071);
    const t = biquadRun(biquadRun(x, c), c);
    y = new Float32Array(Math.floor(t.length / D));
    for (let i = 0; i < y.length; i++) y[i] = t[i * D];
  }
  const dsr = sr / D;
  const W = Math.round(dsr * 0.03);
  const tauMax = Math.min(Math.ceil(dsr / fmin), W);
  const tauMin = Math.max(2, Math.floor(dsr / fmax));
  const hop = Math.max(1, Math.round(dsr * hopSec));
  const nF = Math.max(0, Math.floor((y.length - W - tauMax) / hop) + 1);
  const f0 = new Float32Array(nF);
  const d = new Float64Array(tauMax + 1);
  let gsum = 0;
  for (let i = 0; i < y.length; i++) gsum += y[i] * y[i];
  const silence = Math.max(Math.sqrt(gsum / Math.max(1, y.length)) * 0.15, 3e-4);
  for (let f = 0; f < nF; f++) {
    const p = f * hop;
    let e = 0;
    for (let j = 0; j < W; j++) e += y[p + j] * y[p + j];
    if (Math.sqrt(e / W) < silence) continue;
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      for (let j = 0; j < W; j++) { const df = y[p + j] - y[p + j + tau]; s += df * df; }
      d[tau] = s;
    }
    let run = 0;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; d[tau] = run > 0 ? (d[tau] * tau) / run : 1; }
    let tau = -1;
    for (let t = tauMin; t <= tauMax; t++) {
      if (d[t] < 0.15) {
        while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) continue;
    let bt = tau;
    if (tau > 1 && tau < tauMax) {
      const a = d[tau - 1], b = d[tau], c = d[tau + 1];
      const den = a - 2 * b + c;
      if (den !== 0) bt = tau + (0.5 * (a - c)) / den;
    }
    f0[f] = dsr / bt;
  }
  // 튀는 값(옥타브 오류) 정리: 3칸 중앙값
  const m = new Float32Array(nF);
  for (let i = 0; i < nF; i++) {
    const a = f0[Math.max(0, i - 1)], b = f0[i], c = f0[Math.min(nF - 1, i + 1)];
    m[i] = b === 0 ? 0 : Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)) || b;
  }
  return { f0: m, hop: hop * D, off: Math.round((W * D) / 2) };
}

// ───────── 음정 보정 곡선 ─────────
function nearestScale(m, key, steps) {
  const base = Math.round(m);
  let best = base;
  let bd = Infinity;
  for (let c = base - 2; c <= base + 2; c++) {
    if (!steps.includes((((c - key) % 12) + 12) % 12)) continue;
    const dd = Math.abs(c - m);
    if (dd < bd) { bd = dd; best = c; }
  }
  return best;
}

// strength 0~1: 얼마나 정확한 음으로 끌어올지, speed 0~1: 0이면 즉시(로봇), 1이면 천천히(자연스럽게)
export function tuneCurve(f0, hopSec, { key = 0, steps = [0, 2, 4, 5, 7, 9, 11], strength = 0.8, speed = 0.35 } = {}) {
  const n = f0.length;
  const ratio = new Float32Array(n).fill(1);
  const corrected = new Float32Array(n);
  const tau = speed * 0.25;
  const a = tau <= 0.001 ? 1 : 1 - Math.exp(-hopSec / tau);
  let cs = 0;
  let target = null;
  for (let i = 0; i < n; i++) {
    const f = f0[i];
    if (!f) { cs += (0 - cs) * a; target = null; continue; }
    const m = 69 + 12 * Math.log2(f / 440);
    if (target == null || Math.abs(m - target) > 0.65) target = nearestScale(m, key, steps);
    const c = (target - m) * strength;
    cs += (c - cs) * a;
    ratio[i] = Math.pow(2, cs / 12);
    corrected[i] = f * ratio[i];
  }
  return { ratio, corrected };
}

// ───────── 음정 바꾸기 (TD-PSOLA) ─────────
// 목소리의 한 주기씩 조각을 잘라 간격을 좁히거나 넓혀 다시 붙인다. 목소리 음색(포먼트)이 유지된다.
export function psola(x, sr, f0, hop, off, ratio) {
  const n = x.length;
  const nf = f0.length;
  const frameAt = t => Math.min(nf - 1, Math.max(0, Math.round((t - off) / hop)));
  const uvT = Math.round(sr * 0.01);
  const marks = [];
  let t = 0;
  let last = -Infinity;
  while (t < n) {
    const f = nf ? f0[frameAt(t)] : 0;
    if (f > 0) {
      const T = sr / f;
      const r = Math.floor(T / 3);
      let best = t;
      let bv = -Infinity;
      for (let j = Math.max(0, t - r); j <= Math.min(n - 1, t + r); j++) if (x[j] > bv) { bv = x[j]; best = j; }
      if (best < last + T * 0.5) best = Math.round(last + T * 0.5);
      marks.push({ t: best, T, v: true });
      last = best;
      t = best + Math.round(T);
    } else {
      marks.push({ t, T: uvT, v: false });
      last = t;
      t += uvT;
    }
  }
  const out = new Float32Array(n);
  const norm = new Float32Array(n);
  let ts = marks.length ? marks[0].t : n;
  let j = 0;
  while (ts < n) {
    while (j + 1 < marks.length && Math.abs(marks[j + 1].t - ts) <= Math.abs(marks[j].t - ts)) j++;
    const m = marks[j];
    const r = m.v ? ratio[frameAt(ts)] || 1 : 1;
    const L = Math.max(2, Math.round(m.T));
    for (let i = -L; i < L; i++) {
      const si = m.t + i;
      const di = ts + i;
      if (si < 0 || si >= n || di < 0 || di >= n) continue;
      const w = 0.5 - 0.5 * Math.cos((Math.PI * (i + L)) / L);
      out[di] += x[si] * w;
      norm[di] += w;
    }
    ts += Math.max(1, Math.round(m.T / r));
  }
  for (let i = 0; i < n; i++) out[i] /= Math.max(norm[i], 0.35);
  return out;
}

// 목소리 크기를 일정하게: 노래하는 부분의 평균 크기를 -20dBFS로, 최대는 -1dBFS 아래로
export function normalizeVocal(x, sr) {
  const B = Math.round(sr * 0.05);
  const blocks = [];
  for (let p = 0; p + B <= x.length; p += B) {
    let s = 0;
    for (let i = 0; i < B; i++) s += x[p + i] * x[p + i];
    blocks.push(s / B);
  }
  if (!blocks.length) return x;
  const loud = Math.max(...blocks);
  const active = blocks.filter(b => b > loud * 0.01);
  const rms = Math.sqrt(active.reduce((a, b) => a + b, 0) / Math.max(1, active.length));
  let peak = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; }
  if (!rms || !peak) return x;
  const g = Math.min(Math.pow(10, -20 / 20) / rms, 0.89 / peak, 30);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] * g;
  return y;
}

// ───────── 음량 측정 (LUFS) ─────────
// BS.1770 K-가중치 필터 (아무 샘플레이트에서나 쓸 수 있는 형태)
function kWeight(x, sr) {
  let K = Math.tan((Math.PI * 1681.974450955533) / sr);
  let Q = 0.7071752369554196;
  const Vh = Math.pow(10, 3.999843853973347 / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0, b1: (2 * (K * K - Vh)) / a0, b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0,
  };
  K = Math.tan((Math.PI * 38.13547087602444) / sr);
  Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const hp = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return biquadRun(biquadRun(x, shelf), hp);
}

export function lufs(channels, sr) {
  const len = channels[0].length;
  const B = Math.round(sr * 0.4);
  const S = Math.round(sr * 0.1);
  if (len < B) return -70;
  const cums = channels.map(ch => {
    const k = kWeight(ch, sr);
    const c = new Float64Array(len + 1);
    for (let i = 0; i < len; i++) c[i + 1] = c[i] + k[i] * k[i];
    return c;
  });
  const blocks = [];
  for (let p = 0; p + B <= len; p += S) {
    let z = 0;
    for (const c of cums) z += (c[p + B] - c[p]) / B;
    blocks.push(z);
  }
  const L = z => -0.691 + 10 * Math.log10(z || 1e-12);
  const abs = blocks.filter(z => L(z) > -70);
  if (!abs.length) return -70;
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const rel = L(mean(abs)) - 10;
  const fin = abs.filter(z => L(z) > rel);
  return L(mean(fin.length ? fin : abs));
}

// ───────── 리미터 ─────────
// 4배 보간 필터 (샘플 사이의 진짜 피크 추정용)
const TAPS = 8;
const PHASES = [0.25, 0.5, 0.75].map(ph => {
  const w = [];
  for (let j = -TAPS + 1; j <= TAPS; j++) {
    const x = j - ph;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const win = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS + 1));
    w.push(sinc * win);
  }
  return w;
});

// 샘플마다 양옆 사이로 솟는 피크까지 포함한 크기
export function peakEnvelope(channels) {
  const n = channels[0].length;
  const env = new Float32Array(n);
  let top = 0;
  for (const ch of channels) for (let i = 0; i < n; i++) { const a = Math.abs(ch[i]); if (a > env[i]) env[i] = a; if (a > top) top = a; }
  const floor = top * 0.25; // 작은 소리는 리미터에 걸리지 않으니 건너뛴다
  for (const ch of channels) {
    for (let i = TAPS; i < n - TAPS - 1; i++) {
      if (Math.abs(ch[i]) < floor && Math.abs(ch[i + 1]) < floor) continue;
      for (const w of PHASES) {
        let v = 0;
        for (let k = 0; k < w.length; k++) v += ch[i + k - TAPS + 1] * w[k];
        v = Math.abs(v);
        if (v > env[i]) env[i] = v;
        if (v > env[i + 1]) env[i + 1] = v;
      }
    }
  }
  return env;
}

// 5ms 앞을 내다보고 소리가 천장을 넘기 전에 미리 줄인다
// env: peakEnvelope 결과(샘플 사이로 솟는 피크 포함), g: 그 뒤에 올린 배율
export function limiter(channels, sr, ceilingDb = -1.3, env = peakEnvelope(channels), g = 1) {
  const c = Math.pow(10, ceilingDb / 20);
  const n = channels[0].length;
  const la = Math.max(1, Math.round(sr * 0.005));
  const rel = Math.exp(-1 / (sr * 0.08));
  const req = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = env[i] * g;
    req[i] = p > c ? c / p : 1;
  }
  // 앞으로 la 칸 안의 최솟값 (덱으로 빠르게)
  const mn = new Float32Array(n);
  const dq = new Int32Array(n + la + 1);
  let h = 0, tl = 0;
  for (let j = 0; j < n + la; j++) {
    if (j < n) {
      while (tl > h && req[dq[tl - 1]] >= req[j]) tl--;
      dq[tl++] = j;
    }
    const i = j - la;
    if (i >= 0) {
      while (dq[h] < i) h++;
      mn[i] = req[dq[h]];
    }
  }
  // 천천히 풀리기 (release)
  let e = 1;
  for (let i = 0; i < n; i++) {
    e = mn[i] < e ? mn[i] : mn[i] - (mn[i] - e) * rel;
    mn[i] = e;
  }
  // la 길이 평균으로 부드럽게 (평균도 항상 필요한 값 이하가 됨)
  let acc = 0;
  const gain = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    acc += mn[i];
    if (i >= la) acc -= mn[i - la];
    gain[i] = acc / Math.min(i + 1, la);
  }
  for (const ch of channels) {
    for (let i = 0; i < n; i++) {
      let v = ch[i] * gain[i];
      if (v > c) v = c; else if (v < -c) v = -c;
      ch[i] = v;
    }
  }
  return channels;
}

// 디지털→아날로그 변환 시 생기는 진짜 최대값을 4배 보간으로 추정
export function truePeak(channels) {
  let peak = 0;
  for (const ch of channels) {
    const n = ch.length;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
      if (a < peak * 0.5) continue;
      for (const w of PHASES) {
        let s = 0;
        for (let k = 0; k < w.length; k++) {
          const idx = i + k - TAPS + 1;
          if (idx >= 0 && idx < n) s += ch[idx] * w[k];
        }
        const v = Math.abs(s);
        if (v > peak) peak = v;
      }
    }
  }
  return peak;
}

// 마스터링: 목표 음량으로 맞추고 리미터로 마무리
export function master(channels, sr, { target = -14, ceiling = -1 } = {}) {
  const before = lufs(channels, sr);
  const wanted = target != null && before > -60;
  let gainDb = wanted ? Math.max(-20, Math.min(18, target - before)) : 0;
  const first = gainDb;
  const env = peakEnvelope(channels);
  const src = wanted ? channels.map(ch => ch.slice()) : null;
  // 리미터가 깎는 만큼 목표보다 작아지므로, 모자란 만큼 더 올려 다시 한다 (소리가 뭉개지지 않게 +5dB까지만)
  for (let round = 0; ; round++) {
    const g = Math.pow(10, gainDb / 20);
    if (src) channels.forEach((ch, c) => { for (let k = 0; k < ch.length; k++) ch[k] = src[c][k] * g; });
    limiter(channels, sr, ceiling - 0.1, env, g);
    if (!wanted || round === 3) break;
    const short = target - lufs(channels, sr);
    if (short < 0.2 || gainDb >= first + 5) break;
    gainDb = Math.min(first + 5, gainDb + short * 1.3);
  }
  let tp = truePeak(channels);
  const ceilLin = Math.pow(10, ceiling / 20);
  if (tp > ceilLin) {
    const k = ceilLin / tp * 0.995;
    for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] *= k;
    tp = truePeak(channels);
  }
  return { before, after: lufs(channels, sr), truePeakDb: 20 * Math.log10(tp || 1e-9), gainDb };
}
