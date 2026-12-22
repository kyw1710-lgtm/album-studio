import { trStructure } from './i18n.js';
// 음악 이론 도우미: 음 이름, 스케일, 화음, 코드 진행, 베이스 자동 생성
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const DOREMI = ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'];
export const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

export const SCALES = {
  major: { name: '메이저 (밝게)', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: '마이너 (슬프게)', steps: [0, 2, 3, 5, 7, 8, 10] },
  majpent: { name: '메이저 펜타토닉', steps: [0, 2, 4, 7, 9] },
  minpent: { name: '마이너 펜타토닉', steps: [0, 3, 5, 7, 10] },
  blues: { name: '블루스', steps: [0, 3, 5, 6, 7, 10] },
  dorian: { name: '도리안', steps: [0, 2, 3, 5, 7, 9, 10] },
  chromatic: { name: '모든 음 (반음 전부)', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export const mod12 = n => ((n % 12) + 12) % 12;

export function inScale(midi, key, scale) {
  return (SCALES[scale] || SCALES.major).steps.includes(mod12(midi - key));
}

export function noteName(midi) {
  return NOTE_NAMES[mod12(midi)] + (Math.floor(midi / 12) - 1);
}

export const midiToFreq = m => 440 * Math.pow(2, (m - 69) / 12);

// 누른 음을 바닥음으로 스케일 안에서 3화음을 쌓는다 (스케일 밖이면 메이저 3화음)
export function chordFrom(p, key, scale) {
  const steps = (SCALES[scale] || SCALES.major).steps;
  if (steps.length >= 12 || !inScale(p, key, scale)) return [p, p + 4, p + 7];
  const up = [];
  for (let m = p; m <= p + 24 && up.length < 5; m++) if (inScale(m, key, scale)) up.push(m);
  return [up[0], up[2], up[4]];
}

// ── 코드 진행 ──
export const PROGRESSIONS = [
  { id: 'pop', name: '팝 기본', desc: '1-5-6-4 · 가장 많이 쓰는 진행', deg: [1, 5, 6, 4] },
  { id: 'ballad', name: '감성 발라드', desc: '6-4-1-5 · 애절하게', deg: [6, 4, 1, 5] },
  { id: 'kpop', name: 'K-팝 / 시티팝', desc: '4-5-3-6 · 세련된 느낌', deg: [4, 5, 3, 6] },
  { id: 'canon', name: '캐논', desc: '1-5-6-3-4-1-4-5 · 8개 코드', deg: [1, 5, 6, 3, 4, 1, 4, 5] },
  { id: 'sad', name: '마이너 감성', desc: '1-6-3-7 · 마이너 키에서 좋아요', deg: [1, 6, 3, 7] },
  { id: 'jazz', name: '재즈 느낌', desc: '2-5-1-1 · 7화음', deg: [2, 5, 1, 1], seventh: true },
  { id: 'loop2', name: '두 코드 반복', desc: '1-4 · 힙합·R&B 루프', deg: [1, 4] },
];

export const CHORD_STYLES = [
  { id: 'hold', name: '길게' },
  { id: 'beat', name: '박자마다' },
  { id: 'eighth', name: '8분 리듬' },
  { id: 'arp', name: '아르페지오' },
  { id: 'arp16', name: '빠른 아르페지오' },
  { id: 'synco', name: 'K팝 당김음' },
  { id: 'offbeat', name: 'EDM 엇박' },
  { id: 'chop', name: '잘게 끊는 훅 리듬' },
];
export const BASS_STYLES = [
  { id: 'hold', name: '길게' },
  { id: 'eighth', name: '8분 반복' },
  { id: 'octave', name: '옥타브 점프' },
  { id: 'groove', name: '그루브' },
  { id: 'synco', name: 'K팝 당김음' },
  { id: 'offbeat', name: 'EDM 엇박' },
  { id: 'trap808', name: '808 리듬' },
];

// 7음 스케일이 아니면 가까운 메이저/마이너로 화음을 만든다
export function diatonicSteps(scale) {
  const st = (SCALES[scale] || SCALES.major).steps;
  if (st.length === 7) return st;
  return st.includes(3) && !st.includes(4) ? SCALES.minor.steps : SCALES.major.steps;
}

export function chordForDegree(key, scale, deg, seventh = false) {
  const st = diatonicSteps(scale);
  const i = deg - 1;
  const offs = [0, 2, 4].concat(seventh ? [6] : []).map(k => {
    const idx = i + k;
    return st[idx % 7] + 12 * Math.floor(idx / 7);
  });
  return { rootPc: mod12(key + offs[0]), ints: offs.map(o => o - offs[0]) };
}

export function chordName(rootPc, ints) {
  const third = ints[1];
  const fifth = ints[2];
  let q = third === 3 ? (fifth === 6 ? 'dim' : 'm') : (fifth === 8 ? 'aug' : '');
  if (ints[3] === 14) return NOTE_NAMES[rootPc] + (q === 'm' ? 'm(add9)' : 'add9');
  if (ints[3] != null) {
    const sev = ints[3];
    if (ints[4] === 14) return NOTE_NAMES[rootPc] + (q === 'm' ? 'm9' : sev === 11 ? 'maj9' : '9');
    if (q === 'dim') q = sev === 10 ? 'm7b5' : 'dim7';
    else if (q === 'm') q = sev === 10 ? 'm7' : 'm(maj7)';
    else q = sev === 11 ? 'maj7' : '7';
  }
  return NOTE_NAMES[rootPc] + q;
}

// 근음이 center 근처에 오도록 옥타브를 정한다
function rootMidi(rootPc, center) {
  let m = center - 7;
  while (mod12(m) !== rootPc) m++;
  return m;
}

// 구간 길이에 맞춰 코드 진행을 펼친다 → [{s, l, rootPc, ints, deg}]
export function layoutProgression(prog, bars, key, scale) {
  const total = bars * 16;
  const n = prog.deg.length;
  const per = n > bars ? Math.max(4, Math.floor(total / n)) : 16;
  const out = [];
  for (let s = 0, k = 0; s < total; s += per, k++) {
    const deg = prog.deg[k % n];
    const c = chordForDegree(key, scale, deg, !!prog.seventh);
    out.push({ s, l: Math.min(per, total - s), deg, ...c });
  }
  return out;
}

// 화음에 색 입히기: 'add9'(9도를 더함, 맑고 세련됨) 또는 '7'(7도를 더함, R&B 느낌)
// 스케일 안의 음만 더해서 멜로디와 부딪히지 않게 한다. 딸림화음(V)은 7도만, 감화음은 그대로.
export function colorChords(chords, key, scale, color) {
  if (!color) return chords;
  const st = diatonicSteps(scale);
  const inSc = pc => st.includes(mod12(pc - key));
  return chords.map(c => {
    if (!c.ints || c.ints.length > 3 || c.ints[2] !== 7) return c; // 이미 7화음이거나 감·증화음
    const add = [];
    const sev = c.ints[1] === 4 && c.deg !== 5 ? 11 : 10; // 장3화음은 maj7, 단3화음·V는 b7
    const nine = 14;
    if (color === '7' || c.deg === 5) { if (inSc(c.rootPc + sev)) add.push(sev); }
    else if (inSc(c.rootPc + 2)) add.push(nine);
    if (color === '7' && c.ints[1] === 3 && inSc(c.rootPc + 2)) add.push(nine); // m9
    return add.length ? { ...c, ints: [...c.ints, ...add] } : c;
  });
}

export function chordNotes(chords, style, center) {
  const notes = [];
  for (const c of chords) {
    const r = rootMidi(c.rootPc, center);
    const pitches = c.ints.map(i => r + i);
    if (style === 'hold') {
      for (const p of pitches) notes.push({ s: c.s, p, l: c.l });
    } else if (style === 'beat' || style === 'eighth') {
      const step = style === 'beat' ? 4 : 2;
      for (let s = c.s; s < c.s + c.l; s += step) {
        for (const p of pitches) notes.push({ s, p, l: Math.min(step, c.s + c.l - s) });
      }
    } else if (style === 'arp' || style === 'arp16') {
      const step = style === 'arp' ? 2 : 1;
      const seq = [...pitches, r + 12, ...pitches.slice(1).reverse()];
      for (let s = c.s, k = 0; s < c.s + c.l; s += step, k++) notes.push({ s, p: seq[k % seq.length], l: step });
    } else if (style === 'chop') {
      // 보컬 찹 훅: 짧게 끊긴 당김음 리듬으로 화음의 윗음들을 오르내린다
      const top = [...pitches].sort((a, b) => b - a);
      const seq = [top[0], top[1] ?? top[0], r + 12, top[0], top[1] ?? top[0], top[0]];
      const hits = [[0, 1], [3, 1], [6, 2], [8, 1], [11, 1], [14, 2]];
      for (let b = c.s; b < c.s + c.l; b += 16) {
        hits.forEach(([o, l], i) => { if (b + o < c.s + c.l) notes.push({ s: b + o, p: seq[i], l, v: i % 3 === 0 ? 0.9 : 0.7 }); });
      }
    } else if (style === 'synco' || style === 'offbeat') {
      // synco: K팝식 당김음 (1박, 2박 반, 4박) / offbeat: EDM 엇박 (8분음표 뒤)
      const hits = style === 'synco' ? [[0, 3], [6, 2], [10, 2], [12, 3]] : [[2, 2], [6, 2], [10, 2], [14, 2]];
      for (let b = c.s; b < c.s + c.l; b += 16) {
        for (const [o, l] of hits) if (b + o < c.s + c.l) for (const p of pitches) notes.push({ s: b + o, p, l: Math.min(l, c.s + c.l - b - o) });
      }
    }
  }
  return notes;
}

export function bassNotes(chords, style, center = 40) {
  const notes = [];
  for (const c of chords) {
    const r = rootMidi(c.rootPc, center);
    const end = c.s + c.l;
    if (style === 'hold') {
      notes.push({ s: c.s, p: r, l: c.l });
    } else if (style === 'eighth') {
      for (let s = c.s; s < end; s += 2) notes.push({ s, p: r, l: 2 });
    } else if (style === 'octave') {
      for (let s = c.s, k = 0; s < end; s += 2, k++) notes.push({ s, p: k % 2 ? r + 12 : r, l: 2 });
    } else if (style === 'offbeat' || style === 'synco' || style === 'trap808') {
      const pat = {
        offbeat: [[2, 2, 0], [6, 2, 0], [10, 2, 0], [14, 2, 0]],
        synco: [[0, 3, 0], [3, 2, 12], [6, 3, 0], [10, 2, 0], [12, 2, 12], [14, 2, 0]],
        trap808: [[0, 7, 0], [7, 3, 0], [10, 6, 0]],
      }[style];
      for (let s = c.s; s < end; s += 16) {
        for (const [o, l, add] of pat) if (s + o < end) notes.push({ s: s + o, p: r + add, l: Math.min(l, end - s - o) });
      }
    } else if (style === 'groove') {
      for (let s = c.s; s < end; s += 16) {
        for (const [o, l, add] of [[0, 3, 0], [3, 3, 0], [6, 2, 7], [8, 3, 0], [11, 2, 0], [14, 2, 12]]) {
          if (s + o < end) notes.push({ s: s + o, p: r + add, l: Math.min(l, end - s - o) });
        }
      }
    }
  }
  return notes;
}

// 다른 트랙의 화음을 읽어서 코드(근음)를 추정한다
export function guessChords(sec, tracks, skipTrackId) {
  const total = sec.bars * 16;
  const notes = [];
  for (const t of tracks) {
    if (t.type !== 'inst' || t.id === skipTrackId) continue;
    for (const n of sec.data[t.id] || []) notes.push(n);
  }
  if (!notes.length) return [];
  const out = [];
  let prev = null;
  for (let s = 0; s < total; s += 8) {
    const sounding = notes.filter(n => n.s <= s + 1 && n.s + n.l > s);
    let low = sounding.length ? Math.min(...sounding.map(n => n.p)) : null;
    if (low == null && prev == null) {
      const later = notes.filter(n => n.s >= s && n.s < s + 8);
      if (later.length) low = Math.min(...later.map(n => n.p));
    }
    const pc = low == null ? prev : mod12(low);
    if (pc == null) continue;
    if (out.length && out[out.length - 1].rootPc === pc) out[out.length - 1].l += 8;
    else out.push({ s, l: 8, rootPc: pc, ints: [0, 4, 7] });
    prev = pc;
  }
  return out;
}

// ── 멜로디에 어울리는 코드 찾기 ──
// 구간을 일정 길이(win 칸)로 나누고, 각 칸마다 멜로디 음과 잘 맞는 코드에 점수를 준 뒤
// 코드끼리 자연스럽게 이어지는 경로(비터비)를 고른다.
function chordCandidates(key, scale) {
  const minorish = diatonicSteps(scale)[2] === 3;
  const out = [];
  for (let deg = 1; deg <= 7; deg++) {
    const c = chordForDegree(key, scale, deg);
    const dim = c.ints[2] === 6;
    out.push({ deg, ...c, prior: dim ? -0.7 : ({ 1: 0.15, 4: 0.1, 5: 0.1, 6: 0.1, 2: 0.04, 3: 0, 7: 0.02 }[deg]) });
  }
  // 마이너에서는 5도 메이저 코드(E in A minor)도 후보: 끝맺음이 강해진다
  if (minorish) out.push({ deg: 5, rootPc: mod12(key + 7), ints: [0, 4, 7], prior: -0.05, dominant: true });
  return out;
}

function transition(a, b, key) {
  const iv = mod12(b.rootPc - a.rootPc);
  let s = { 0: -0.12, 5: 0.35, 7: 0.2, 2: 0.1, 10: 0.12, 9: 0.08, 3: 0.08 }[iv] ?? -0.05;
  if (b.deg === 1 && a.deg === 5) s += 0.3;
  if (a.deg === 4 && b.deg === 5) s += 0.2;
  if (a.dominant && b.rootPc !== key) s -= 0.4; // 5도 메이저 다음엔 1도로 가야 자연스럽다
  return s;
}

// rand(선택): 같은 멜로디에도 조금 다른 코드 진행을 고르게 하는 흔들기 (다시 편곡할 때 변형용)
export function harmonizeMelody(notes, bars, key, scale, win = 16, rand = null) {
  const total = bars * 16;
  const cands = chordCandidates(key, scale);
  const nWin = Math.ceil(total / win);
  // 칸별 멜로디 음 무게
  const weights = Array.from({ length: nWin }, () => new Map());
  for (const n of notes) {
    if (n.p == null) continue;
    for (let w = 0; w < nWin; w++) {
      const a = w * win, b = Math.min(total, a + win);
      const ov = Math.min(b, n.s + (n.l || 1)) - Math.max(a, n.s);
      if (ov <= 0) continue;
      let wt = ov;
      if (n.s % 4 === 0) wt *= 1.5;
      if (n.s === a) wt *= 1.6;
      const pc = mod12(n.p);
      weights[w].set(pc, (weights[w].get(pc) || 0) + wt);
    }
  }
  const jit = rand ? Array.from({ length: nWin }, () => cands.map(() => (rand() - 0.5) * 0.7)) : null;
  const fit = (c, w) => {
    const m = weights[w];
    const j0 = jit ? jit[w][cands.indexOf(c)] : 0;
    let sum = 0, tot = 0;
    for (const [pc, wt] of m) {
      tot += wt;
      const iv = mod12(pc - c.rootPc);
      if (c.ints.some(i => mod12(i) === iv)) sum += wt * (iv === 0 ? 1.25 : 1);
      else sum -= wt * (inScale(pc + 60, key, scale) ? 0.45 : 0.9);
    }
    return (tot ? (sum / tot) * 2 : 0) + j0;
  };
  // 비터비
  let score = cands.map(c => fit(c, 0) + c.prior + ({ 1: 0.45, 6: 0.2, 4: 0.1 }[c.deg] || 0) - (c.dominant ? 0.3 : 0));
  const back = [];
  for (let w = 1; w < nWin; w++) {
    const last = w === nWin - 1;
    const ns = [];
    const bp = [];
    cands.forEach((c, j) => {
      let best = -Infinity, arg = 0;
      cands.forEach((p, i) => { const v = score[i] + transition(p, c, key); if (v > best) { best = v; arg = i; } });
      let end = 0;
      if (last) end = c.deg === 1 && !c.dominant ? 0.25 : (c.deg === 5 ? 0.2 : 0);
      ns[j] = best + fit(c, w) + c.prior + end;
      bp[j] = arg;
    });
    back.push(bp);
    score = ns;
  }
  let j = score.indexOf(Math.max(...score));
  const path = [j];
  for (let w = back.length - 1; w >= 0; w--) { j = back[w][j]; path.unshift(j); }
  const out = [];
  path.forEach((ci, w) => {
    const c = cands[ci];
    const s = w * win;
    const l = Math.min(win, total - s);
    const prev = out[out.length - 1];
    if (prev && prev.rootPc === c.rootPc && prev.ints.join() === c.ints.join()) prev.l += l;
    else out.push({ s, l, deg: c.deg, rootPc: c.rootPc, ints: [...c.ints] });
  });
  return out;
}

// 다른 길이의 구간에 코드 진행을 반복해서 맞춘다
export function fitChords(chords, srcBars, bars) {
  const out = [];
  const srcTotal = srcBars * 16;
  for (let off = 0; off < bars * 16; off += srcTotal) {
    for (const c of chords) {
      const s = off + c.s;
      if (s >= bars * 16) break;
      out.push({ ...c, ints: [...c.ints], s, l: Math.min(c.l, bars * 16 - s) });
    }
  }
  return out;
}

// 곡 뼈대 템플릿
export const STRUCTURE = trStructure({
  sections: [['인트로', 4], ['벌스', 8], ['프리코러스', 4], ['코러스', 8], ['브릿지', 8], ['마지막 코러스', 8], ['아웃트로', 4]],
  order: ['인트로', '벌스', '프리코러스', '코러스', '벌스', '프리코러스', '코러스', '브릿지', '마지막 코러스', '아웃트로'],
});
