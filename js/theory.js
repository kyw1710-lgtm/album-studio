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
];
export const BASS_STYLES = [
  { id: 'hold', name: '길게' },
  { id: 'eighth', name: '8분 반복' },
  { id: 'octave', name: '옥타브 점프' },
  { id: 'groove', name: '그루브' },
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
  if (ints[3] != null) {
    const sev = ints[3];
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
    } else if (style === 'arp') {
      const seq = [...pitches, r + 12, ...pitches.slice(1).reverse()];
      for (let s = c.s, k = 0; s < c.s + c.l; s += 2, k++) notes.push({ s, p: seq[k % seq.length], l: 2 });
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

// 곡 뼈대 템플릿
export const STRUCTURE = {
  sections: [['인트로', 2], ['벌스', 4], ['코러스', 4], ['브릿지', 4], ['아웃트로', 2]],
  order: ['인트로', '벌스', '코러스', '벌스', '코러스', '브릿지', '코러스', '아웃트로'],
};
