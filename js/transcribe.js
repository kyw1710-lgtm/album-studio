// 노래(보컬 녹음)의 음정을 읽어서 박자 칸에 맞춘 음표로 바꾼다 → 자동 편곡의 멜로디로 쓴다
import { segmentsWithBars, stepDur } from './engine.js';
import { SCALES, mod12 } from './theory.js';

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}

// 스케일 안에서 가장 가까운 음으로
function snap(m, key, scale) {
  const steps = (SCALES[scale] || SCALES.major).steps;
  const r = Math.round(m);
  // 또렷하게 부른 음(30센트 이내)은 스케일 밖이어도 그대로 둔다 (마이너의 G# 같은 음)
  if (steps.length >= 12 || Math.abs(m - r) <= 0.3) return r;
  let best = r, bd = Infinity;
  for (let c = r - 2; c <= r + 2; c++) {
    if (!steps.includes(mod12(c - key))) continue;
    const d = Math.abs(c - m);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

// proc: { f0, hopSec, offSec } (vocals.proc 항목), take: 녹음 정보
// 결과: Map(구간 id → [{s, p, l}])
export function vocalToSectionNotes(song, take, proc) {
  const sd = stepDur(song.bpm);
  const start = take.offset + (take.nudge || 0) / 1000;
  const { f0, hopSec, offSec } = proc;
  // 1) 프레임 음정(미디 번호), 짧은 튐을 줄이려고 5프레임 중앙값
  const raw = Array.from(f0, f => (f > 0 ? 69 + 12 * Math.log2(f / 440) : NaN));
  const mid = raw.map((v, i) => {
    if (Number.isNaN(v)) return NaN;
    const w = [];
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < raw.length && !Number.isNaN(raw[k])) w.push(raw[k]);
    return median(w);
  });
  // 2) 16분음표 칸마다 대표 음정
  const segs = segmentsWithBars(song, 'song');
  const totalSteps = segs.reduce((a, s) => a + s.sec.bars * 16, 0);
  const stepPitch = new Array(totalSteps).fill(null);
  let prev = null;
  for (let k = 0; k < totalSteps; k++) {
    const t0 = k * sd - start - offSec;
    const i0 = Math.max(0, Math.floor(t0 / hopSec));
    const i1 = Math.min(mid.length, Math.ceil((t0 + sd) / hopSec));
    if (i1 <= i0) { prev = null; continue; }
    const voiced = [];
    for (let i = i0; i < i1; i++) if (!Number.isNaN(mid[i])) voiced.push(mid[i]);
    if (voiced.length < (i1 - i0) * 0.4) { prev = null; continue; }
    const m = median(voiced);
    // 앞 음과 거의 같으면 그대로 유지 (떨림 때문에 음이 쪼개지지 않게)
    const p = prev != null && Math.abs(m - prev) < 0.65 ? prev : snap(m, song.key, song.scale);
    stepPitch[k] = p;
    prev = p;
  }
  // 3) 자음 등으로 한 칸 끊긴 곳은 이어 붙인다
  for (let k = 1; k < totalSteps - 1; k++) {
    if (stepPitch[k] == null && stepPitch[k - 1] != null && stepPitch[k - 1] === stepPitch[k + 1]) stepPitch[k] = stepPitch[k - 1];
  }
  // 4) 같은 음이 이어지는 칸을 하나의 음표로
  let notes = [];
  for (let k = 0; k < totalSteps;) {
    const p = stepPitch[k];
    if (p == null) { k++; continue; }
    let e = k + 1;
    while (e < totalSteps && stepPitch[e] === p) e++;
    notes.push({ s: k, p, l: e - k });
    k = e;
  }
  // 5) 한 칸짜리 스쳐 가는 음은 앞 음에 붙인다 (음이 미끄러질 때 생기는 조각)
  const clean = [];
  for (const n of notes) {
    const last = clean[clean.length - 1];
    if (n.l === 1 && last && last.s + last.l === n.s && Math.abs(last.p - n.p) <= 2) { last.l += 1; continue; }
    clean.push(n);
  }
  // 음 시작에서 미끄러져 들어가는 한 칸 조각은 뒤 음에 붙인다
  notes = [];
  for (let i = 0; i < clean.length; i++) {
    const n = clean[i], nx = clean[i + 1];
    if (n.l === 1 && nx && n.s + 1 === nx.s && Math.abs(nx.p - n.p) <= 2 && nx.l >= 2) { nx.s = n.s; nx.l += 1; continue; }
    notes.push(n);
  }
  // 6) 구간별로 나눈다. 같은 구간이 여러 번 나오면 음이 가장 많이 들어간 차례를 쓴다
  const bySec = new Map();
  for (const seg of segs) {
    const a = seg.bar0 * 16, b = a + seg.sec.bars * 16;
    const part = notes.filter(n => n.s >= a && n.s < b).map(n => ({ s: n.s - a, p: n.p, l: Math.min(n.l, b - n.s) }));
    const len = part.reduce((x, n) => x + n.l, 0);
    const prevBest = bySec.get(seg.sec.id);
    if (!prevBest || len > prevBest.len) bySec.set(seg.sec.id, { notes: part, len });
  }
  const out = new Map();
  for (const [id, v] of bySec) if (v.notes.length) out.set(id, v.notes);
  return out;
}
