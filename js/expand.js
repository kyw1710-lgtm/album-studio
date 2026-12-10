// 한 구간(루프) → 전체 곡으로 확장
// 같은 루프를 그대로 복사하면 3분 내내 똑같이 들리므로, 구간 역할마다 악기를 빼고 더하고
// 세기·리듬을 바꾸고, 구간 사이에 전환 효과(필인·라이저·임팩트·정지)를 넣는다.
import { STRUCTURE } from './theory.js';
import { BASS_INSTRUMENTS } from './instruments.js';

const BAR = 16;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// 트랙마다 맡은 역할을 추측한다: drums / bass / pad / melody / harmony
export function classifyTracks(song, src) {
  const roles = new Map();
  const rest = [];
  for (const t of song.tracks) {
    if (t.type === 'drum') roles.set(t.id, 'drums');
    else if (t.type !== 'inst') continue;
    else if (t.role === 'chords') roles.set(t.id, 'harmony');
    else if (t.role === 'pad' || t.instrument === 'pad' || t.instrument === 'strings') roles.set(t.id, 'pad');
    else if (t.role === 'bass' || BASS_INSTRUMENTS.has(t.instrument)) roles.set(t.id, 'bass');
    else if (t.role === 'melody') roles.set(t.id, 'melody');
    else rest.push(t);
  }
  // 남은 악기: 한 번에 한 음씩 나오는(단선율) 가장 높은 트랙이 멜로디, 나머지는 반주
  let best = null, bestPitch = -1;
  const hasMelody = [...roles.values()].includes('melody');
  for (const t of rest) {
    const notes = src.data[t.id] || [];
    roles.set(t.id, 'harmony');
    if (hasMelody || notes.length < 3) continue;
    const starts = new Map();
    for (const n of notes) starts.set(n.s, (starts.get(n.s) || 0) + 1);
    const poly = notes.filter(n => starts.get(n.s) > 1).length / notes.length;
    const avg = notes.reduce((a, n) => a + n.p, 0) / notes.length;
    if (poly < 0.3 && avg > bestPitch) { best = t; bestPitch = avg; }
  }
  if (best) roles.set(best.id, 'melody');
  return roles;
}

// 루프를 원하는 길이만큼 마디 단위로 이어 붙인다
function tile(arr, srcBars, bars) {
  const out = [];
  for (let b = 0; b < bars; b++) {
    const sb = b % srcBars;
    for (const n of arr) if (n.s >= sb * BAR && n.s < sb * BAR + BAR) out.push({ ...n, s: n.s - sb * BAR + b * BAR });
  }
  return out;
}

const defV = n => n.v ?? (n.r ? 0.9 : 0.8);
const scaleV = (notes, k) => notes.map(n => ({ ...n, v: clamp(defV(n) * k, 0.05, 1) }));
// 구간 처음→끝으로 세기를 서서히 바꾼다 (페이드 인·아웃)
const rampV = (notes, total, from, to) => notes.map(n => ({ ...n, v: clamp(defV(n) * (from + (to - from) * (n.s / total)), 0.05, 1) }));
const inBars = (notes, b0, b1) => notes.filter(n => n.s >= b0 * BAR && n.s < b1 * BAR);
// 구간 마지막 박을 비워 "멈췄다가 터지는" 효과
function breakLastBeat(notes, bars) {
  const cut = bars * BAR - 4;
  return notes.filter(n => n.s < cut).map(n => (n.s + n.l > cut ? { ...n, l: Math.max(1, cut - n.s) } : n));
}
// 마디 첫 음만 남기고 마디 끝까지 늘린다 (긴 음으로 받쳐 주기)
function holdBars(notes) {
  const firsts = new Map();
  for (const n of notes) {
    const b = Math.floor(n.s / BAR);
    const cur = firsts.get(b);
    if (!cur || n.s < cur[0].s) firsts.set(b, [n]);
    else if (n.s === cur[0].s) cur.push(n);
  }
  return [...firsts.entries()].flatMap(([b, ns]) => ns.map(n => ({ ...n, s: b * BAR, l: BAR })));
}

function fill(bars, row = 'snare', from = 0.5) {
  const last = (bars - 1) * BAR;
  return [12, 13, 14, 15].map((s, i) => ({ s: last + s, r: i < 2 && row === 'tom' ? 'tom' : row, v: from + i * 0.15 }));
}
const withoutSteps = (notes, s0, s1) => notes.filter(n => n.s < s0 || n.s >= s1);

// 드럼 변형
const DRUM = {
  intro(d, bars, fx) {
    const half = Math.floor(bars / 2);
    const out = inBars(d, half, bars).filter(n => n.r === 'chh' || n.r === 'rim' || (n.r === 'kick' && n.s % BAR === 0));
    return fx ? withoutSteps(out, bars * BAR - 4, bars * BAR).concat(fill(bars, 'snare', 0.35)) : out;
  },
  verse(d, bars, fx) {
    let out = d.filter(n => n.r !== 'crash' && n.r !== 'ohh' && n.r !== 'riser' && n.r !== 'impact')
      .filter(n => n.r !== 'chh' || n.s % 2 === 0);
    out = scaleV(out, 0.85);
    return fx ? withoutSteps(out, bars * BAR - 4, bars * BAR).concat(fill(bars, 'tom', 0.45)) : out;
  },
  pre(d, bars, fx) {
    // 킥은 네 박 모두, 하이햇은 빼고, 마지막 마디는 스네어가 점점 빨라지며 차오른다
    const out = [];
    for (let b = 0; b < bars; b++) {
      for (const s of [0, 4, 8, 12]) out.push({ s: b * BAR + s, r: 'kick', v: 0.8 });
      if (b < bars - 1) {
        const step = b < bars - 2 ? 8 : 4;
        for (let s = 4; s < BAR; s += step) out.push({ s: b * BAR + s, r: 'snare', v: 0.55 + 0.1 * b });
      }
    }
    const last = (bars - 1) * BAR;
    for (let s = 0; s < BAR; s++) out.push({ s: last + s, r: 'snare', v: 0.3 + 0.045 * s });
    if (fx) out.push({ s: last, r: 'riser', v: 0.9, l: BAR });
    // 마지막 박은 킥을 비워 코러스 첫 박이 더 크게 들리게
    return out.filter(n => !(n.r === 'kick' && n.s >= bars * BAR - 4));
  },
  chorus(d, bars, fx, big) {
    let out = d.filter(n => n.r !== 'riser' && n.r !== 'impact' && !(n.r === 'crash' && n.s % (4 * BAR) === 0));
    out = scaleV(out, big ? 1.05 : 1);
    for (let b = 0; b < bars; b += big ? 2 : 4) out.push({ s: b * BAR, r: 'crash', v: b ? 0.65 : 0.85 });
    if (fx) out.push({ s: 0, r: 'impact', v: big ? 0.9 : 0.75 });
    if (big) {
      // 마지막 코러스: 오픈햇을 엇박에 더해 더 들뜨게
      for (let b = 0; b < bars; b++) for (const s of [2, 6, 10, 14]) out.push({ s: b * BAR + s, r: 'ohh', v: 0.45 });
    }
    return fx ? withoutSteps(out, bars * BAR - 4, bars * BAR).concat(fill(bars, 'snare', 0.55)) : out;
  },
  bridge(d, bars, fx) {
    // 앞 절반은 드럼 없이, 뒤 절반은 하프타임(스네어를 3박에만)으로 다시 쌓는다
    const half = Math.floor(bars / 2);
    const out = [];
    for (let b = half; b < bars; b++) {
      out.push({ s: b * BAR, r: 'kick', v: 0.9 }, { s: b * BAR + 8, r: 'snare', v: 0.8 });
      if (d.some(n => n.r === 'kick' && n.s % BAR === 10)) out.push({ s: b * BAR + 10, r: 'kick', v: 0.7 });
      for (const s of [0, 4, 8, 12]) out.push({ s: b * BAR + s, r: 'chh', v: 0.5 });
    }
    if (fx) out.push({ s: (bars - 1) * BAR, r: 'riser', v: 0.9, l: BAR });
    return fx ? withoutSteps(out, bars * BAR - 4, bars * BAR).concat(fill(bars, 'tom', 0.55)) : out;
  },
  outro(d, bars) {
    const half = Math.max(1, Math.floor(bars / 2));
    const out = inBars(d, 0, half).filter(n => n.r === 'kick' || n.r === 'chh' || n.r === 'rim' || n.r === 'snare');
    out.push({ s: (bars - 1) * BAR, r: 'crash', v: 0.6 }, { s: (bars - 1) * BAR, r: 'kick', v: 0.8 });
    return rampV(out, bars * BAR, 0.9, 0.5);
  },
};

// 구간 역할 → 트랙 역할별 변형 규칙
function vary(kind, role, notes, bars, o) {
  const fx = o.transitions;
  const total = bars * BAR;
  if (role === 'drums') {
    if (kind === 'chorus' || kind === 'final') return DRUM.chorus(notes, bars, fx, kind === 'final' && o.finalLift);
    return DRUM[kind](notes, bars, fx);
  }
  switch (kind) {
    case 'intro':
      if (role === 'melody') return [];
      if (role === 'bass') return inBars(notes, Math.floor(bars / 2), bars);
      return rampV(notes, total, 0.45, 0.85);
    case 'verse':
      if (role === 'pad') return [];
      if (role === 'harmony') return scaleV(notes, 0.82);
      if (role === 'melody') return scaleV(notes, 0.9);
      return notes;
    case 'pre': {
      let out = notes;
      if (role === 'bass') out = holdBars(notes);
      else if (role === 'pad') out = rampV(notes, total, 0.5, 1);
      else if (role === 'harmony') out = rampV(notes, total, 0.75, 1);
      return fx ? breakLastBeat(out, bars) : out;
    }
    case 'chorus':
      return notes;
    case 'final': {
      if (!o.finalLift) return notes;
      if (role === 'melody') return notes.concat(notes.filter(n => n.p + 12 <= 100).map(n => ({ ...n, p: n.p + 12, v: defV(n) * 0.45 })));
      if (role === 'harmony' || role === 'pad') return scaleV(notes, 1.08);
      return notes;
    }
    case 'bridge':
      if (role === 'melody') return [];
      if (role === 'bass') return holdBars(notes);
      if (role === 'harmony') return scaleV(notes, 0.8);
      return notes;
    case 'outro': {
      if (role === 'melody') return [];
      // 마지막 마디는 첫 화음만 길게 울리고 끝
      const lastBar = (bars - 1) * BAR;
      let out = notes.filter(n => n.s < lastBar).concat(notes.filter(n => n.s === lastBar).map(n => ({ ...n, l: BAR })));
      if (role === 'bass') out = out.filter(n => n.s < Math.floor(bars / 2) * BAR || n.s === lastBar);
      return rampV(out, total, 0.9, 0.45);
    }
  }
  return notes;
}

const KIND = { 인트로: 'intro', 벌스: 'verse', 프리코러스: 'pre', 코러스: 'chorus', '마지막 코러스': 'final', 브릿지: 'bridge', 아웃트로: 'outro' };

// opts: { vary, transitions, finalLift }. song을 직접 바꾼다 (store.update 안에서). 만든 구간 id 목록을 돌려준다.
export function expandLoop(song, srcId, opts, makeId) {
  const src = song.sections.find(s => s.id === srcId);
  const roles = classifyTracks(song, src);
  const made = {};
  for (const [name, bars] of STRUCTURE.sections) {
    const data = {};
    for (const [k, arr] of Object.entries(src.data)) {
      const base = tile(arr, src.bars, bars);
      const role = roles.get(k);
      data[k] = opts.vary && role ? vary(KIND[name] || 'chorus', role, base, bars, opts) : base;
    }
    const sec = { id: makeId(), name, bars, data, lyrics: '' };
    if (src.chords) sec.chords = tile(src.chords, src.bars, bars);
    song.sections.push(sec);
    made[name] = sec.id;
  }
  song.arrangement = STRUCTURE.order.map(n => made[n]);
  return { made, roles };
}
