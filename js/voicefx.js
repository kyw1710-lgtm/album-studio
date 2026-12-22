// 목소리 방식 처리: 부른 노래를 원하는 음으로 옮기기, 로봇 음성(보코더)
// 순수 함수만 둔다 (워커와 테스트에서 그대로 쓴다)
import { fft, hann, tuneCurve } from './dsp.js';

const toMidi = f => 69 + 12 * Math.log2(f / 440);
const toHz = m => 440 * Math.pow(2, (m - 69) / 12);
const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

/** 시각 t에 불러야 할 음. 음과 음 사이는 가까운 쪽을 따르고, 멀리 떨어져 있으면 -1 */
function noteAt(notes, t, from) {
  let i = from;
  while (i + 1 < notes.length && notes[i + 1].t0 <= t) i++;
  const a = notes[i], b = notes[i + 1];
  if (!a) return { i: 0, k: -1 };
  if (t >= a.t0 && t <= a.t1) return { i, k: i };
  const da = t < a.t0 ? a.t0 - t : t - a.t1;
  const db = b ? b.t0 - t : Infinity;
  if (Math.min(da, db) > 0.6) return { i, k: -1 };
  return { i, k: db < da ? i + 1 : i };
}

/**
 * 부른 음정을 악보의 음으로 옮기는 곡선.
 * notes: [{t0, t1, m}] (녹음 시작 기준 초, 시간순), human 0~1: 떨림과 미끄러짐을 얼마나 남길지
 * octave: 자동으로 맞춘 높이에서 몇 옥타브 더 올리거나 내릴지
 */
export function targetCurve(f0, hopSec, offSec, notes, { key, steps, human = 0.6, octave = 0 } = {}) {
  const n = f0.length;
  const base = tuneCurve(f0, hopSec, { key, steps, strength: 1, speed: human * 0.2 });
  if (!notes?.length) return base;
  const m = Float32Array.from(f0, f => (f > 0 ? toMidi(f) : NaN));
  const which = new Int32Array(n);
  const diffs = [];
  for (let i = 0, from = 0; i < n; i++) {
    const r = noteAt(notes, offSec + i * hopSec, from);
    from = r.i;
    which[i] = r.k;
    if (r.k >= 0 && f0[i] > 0) diffs.push(notes[r.k].m - m[i]);
  }
  if (!diffs.length) return base;
  // 남자 목소리로 높은 멜로디를 불러도 자연스럽도록, 부른 높이에 가장 가까운 옥타브로
  const shift = Math.round(median(diffs) / 12) * 12 - octave * 12;
  const half = Math.max(1, Math.round(0.1 / hopSec));
  const glide = human * 0.05;
  const a = glide < 0.002 ? 1 : 1 - Math.exp(-hopSec / glide);
  const ratio = new Float32Array(n).fill(1);
  const corrected = new Float32Array(n);
  let cur = null;
  for (let i = 0; i < n; i++) {
    if (!(f0[i] > 0)) { cur = null; continue; }
    const T = which[i] >= 0 ? notes[which[i]].m - shift : toMidi(base.corrected[i]) + octave * 12;
    cur = cur == null ? T : cur + (T - cur) * a;
    // 목소리의 떨림(비브라토)만 남긴다: 앞뒤 0.1초 평균에서 벗어난 만큼
    let s = 0, c = 0;
    for (let k = i; k >= 0 && k >= i - half && f0[k] > 0; k--) { s += m[k]; c++; }
    for (let k = i + 1; k < n && k <= i + half && f0[k] > 0; k++) { s += m[k]; c++; }
    const wob = Math.max(-0.6, Math.min(0.6, m[i] - s / c)) * human;
    ratio[i] = Math.max(0.3, Math.min(3.4, Math.pow(2, (cur + wob - m[i]) / 12)));
    corrected[i] = f0[i] * ratio[i];
  }
  return { ratio, corrected };
}

/** 모든 소리를 한 음으로 (저음 로봇): 곡의 으뜸음 가운데 부른 높이보다 낮은 것 */
export function monotone(f0, key = 0) {
  const v = Array.from(f0).filter(f => f > 0).map(toMidi);
  const mid = v.length ? median(v) : 57;
  let t = Math.round(mid) - 5;
  while (((t - key) % 12 + 12) % 12) t--;
  const hz = toHz(Math.max(33, t));
  return Float32Array.from(f0, f => (f > 0 ? hz : 0));
}

/**
 * 보코더: 목소리의 입 모양(대역별 크기)을 신스 소리에 입힌다. 다프트 펑크식 로봇 음성.
 * hz: 프레임마다 신스가 낼 음 높이 (0이면 자음·숨소리 → 잡음으로 대신한다)
 */
export function vocoder(x, sr, hz, hop, off, { sub = 0.22 } = {}) {
  const len = x.length;
  // 1) 신스: 살짝 어긋난 톱니파 둘 + 한 옥타브 아래
  const car = new Float32Array(len);
  let last = 0;
  for (const f of hz) if (f > 0) { last = f; break; }
  last = last || 110;
  const ph = [0, 0.37, 0.71];
  const det = [0.9965, 1.0035, 0.5];
  const amp = [0.5, 0.5, sub];
  let vo = 0, f = last, seed = 1;
  const kv = 1 - Math.exp(-1 / (sr * 0.006));
  const kf = 1 - Math.exp(-1 / (sr * 0.004));
  for (let i = 0; i < len; i++) {
    const fr = hz.length ? hz[Math.min(hz.length - 1, Math.max(0, Math.round((i - off) / hop)))] : 0;
    if (fr > 0) last = fr;
    vo += ((fr > 0 ? 1 : 0) - vo) * kv;
    f += (last - f) * kf;
    let s = 0;
    for (let k = 0; k < 3; k++) {
      const dt = (f * det[k]) / sr;
      let p = ph[k] + dt;
      if (p >= 1) p -= 1;
      ph[k] = p;
      let v = 2 * p - 1;
      if (p < dt) { const q = p / dt; v -= q + q - q * q - 1; } else if (p > 1 - dt) { const q = (p - 1) / dt; v -= q * q + q + q + 1; }
      s += v * amp[k];
    }
    seed = (seed * 16807) % 2147483647;
    const noise = seed / 1073741823.5 - 1;
    car[i] = s * vo * 0.6 + noise * (0.03 + 0.5 * (1 - vo));
  }
  // 2) 대역 나누기
  const N = 1024, H = N / 4, half = N / 2;
  const top = Math.min(sr * 0.46, 15000);
  const edges = [];
  for (let i = 0, B = 28; i <= B; i++) edges.push(Math.round((90 * Math.pow(top / 90, i / B)) / (sr / N)));
  for (let i = 1; i < edges.length; i++) if (edges[i] < edges[i - 1] + 2) edges[i] = edges[i - 1] + 2;
  const nb = edges.length - 1;
  const cen = Array.from({ length: nb }, (_, b) => (edges[b] + edges[b + 1] - 1) / 2);
  const binA = new Uint8Array(half + 1), binW = new Float32Array(half + 1);
  for (let k = 0, b = 0; k <= half; k++) {
    while (b < nb - 2 && k > cen[b + 1]) b++;
    binA[k] = b;
    binW[k] = Math.max(0, Math.min(1, (k - cen[b]) / (cen[b + 1] - cen[b])));
  }
  // 3) 목소리(실수부)와 신스(허수부)를 한 번에 변환해서 대역별 크기를 옮긴다
  const win = hann(N);
  const out = new Float32Array(len + 2 * N);
  const re = new Float64Array(N), im = new Float64Array(N);
  const cr = new Float64Array(half + 1), ci = new Float64Array(half + 1);
  const em = new Float64Array(nb), ec = new Float64Array(nb), g = new Float64Array(nb);
  for (let o = 0; o + N <= out.length; o += H) {
    let e = 0;
    for (let i = 0; i < N; i++) {
      const j = o + i - N;
      const a = j >= 0 && j < len ? x[j] : 0;
      e += a * a;
      re[i] = a * win[i];
      im[i] = j >= 0 && j < len ? car[j] * win[i] : 0;
    }
    if (e < 1e-9) continue;
    fft(re, im);
    em.fill(0); ec.fill(0);
    let maxC = 0;
    for (let k = 0, b = 0; k <= half; k++) {
      const q = (N - k) % N;
      const xr = (re[k] + re[q]) / 2, xi = (im[k] - im[q]) / 2;
      cr[k] = (im[k] + im[q]) / 2; ci[k] = (re[q] - re[k]) / 2;
      while (b < nb && k >= edges[b + 1]) b++;
      if (b < nb && k >= edges[b]) { em[b] += xr * xr + xi * xi; ec[b] += cr[k] * cr[k] + ci[k] * ci[k]; }
    }
    for (let b = 0; b < nb; b++) maxC = Math.max(maxC, ec[b]);
    for (let b = 0; b < nb; b++) g[b] = Math.sqrt(em[b] / (ec[b] + maxC * 1e-3 + 1e-9));
    for (let k = 0; k <= half; k++) {
      const w = binW[k];
      const v = k < edges[0] - 1 || k > edges[nb] ? 0 : g[binA[k]] * (1 - w) + g[binA[k] + 1] * w;
      re[k] = cr[k] * v; im[k] = ci[k] * v;
      if (k > 0 && k < half) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }
    im[0] = 0; im[half] = 0;
    fft(re, im, true);
    for (let i = 0; i < N; i++) out[o + i] += re[i] * win[i];
  }
  const res = new Float32Array(len);
  for (let i = 0; i < len; i++) res[i] = out[i + N] / 1.5;
  return res;
}
