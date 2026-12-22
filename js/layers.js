// 멜로디 겹치기: 멜로디 하나를 K팝 음원처럼 여러 겹으로 쌓는다
// 화음(아래로 받치기) · 옥타브(코러스 두껍게) · 애드리브(빈자리 채우기) · 훅 리프(포스트코러스·댄스 브레이크)
import { tr } from './i18n.js';
import { makeTrack } from './store.js';
import { chordForDegree, diatonicSteps, guessChords, inScale, mod12 } from './theory.js';
import { sectionKind } from './expand.js';
import { pickMelody } from './arranger.js';
import { rng } from './variation.js';

// main: 주 멜로디, dbl: 옥타브, harm: 화음, riff: 훅 리프
export const MELODY_SOUNDS = [
  { id: 'auto', name: '장르에 맞게' },
  { id: 'vocal', name: '팝 리드', main: 'lead', dbl: 'airlead', harm: 'strings', riff: 'pluck' },
  { id: 'hyper', name: '하이퍼·Y2K', main: 'hyperlead', dbl: 'glass', harm: 'supersaw', riff: 'brass' },
  { id: 'dreamy', name: '몽환·이지리스닝', main: 'airlead', dbl: 'glass', harm: 'strings', riff: 'mallet' },
  { id: 'dark', name: '걸크러시', main: 'flute', dbl: 'hyperlead', harm: 'strings', riff: 'brass' },
  { id: 'retro', name: '레트로 신스', main: 'lead', dbl: 'supersaw', harm: 'strings', riff: 'brass' },
  { id: 'keys', name: '건반·발라드', main: 'piano', dbl: 'glass', harm: 'strings', riff: 'bell' },
  // 전자 목소리는 호불호가 커서 직접 고를 때만 쓴다
  { id: 'synthvox', name: '전자 목소리', main: 'voxlead', dbl: 'airlead', harm: 'choir', riff: 'hyperlead', adlib: 'voxlead' },
];
const BY_GENRE = {
  kpop: 'vocal', kpop_bounce: 'hyper', kpop_garage: 'dreamy', kpop_trap: 'dark', kpop_house: 'vocal', kpop_dnb: 'dreamy',
  kpop_afro: 'vocal', kpop_retro: 'retro', kpop_y2k: 'hyper', edm: 'hyper', hiphop: 'dark', ballad: 'keys', acoustic: 'vocal', pop: 'vocal',
};
export const soundFor = (id, genre) => MELODY_SOUNDS.find(m => m.id === (!id || id === 'auto' ? BY_GENRE[genre] || 'vocal' : id)) || MELODY_SOUNDS[1];

export const LAYERS = {
  harm: { role: 'mharm', name: '멜로디 화음 (자동)', label: '화음', desc: '코러스에서 아래로 받쳐 주는 화음', fx: { volume: 0.55, pan: -0.25, reverb: 0.3, delay: 0 } },
  dbl: { role: 'mdouble', name: '멜로디 옥타브 (자동)', label: '옥타브', desc: '코러스를 한 옥타브 위로 겹쳐 두껍게', fx: { volume: 0.45, pan: 0.2, reverb: 0.25, delay: 0.1 } },
  adlib: { role: 'madlib', name: '애드리브 (자동)', label: '애드리브', desc: '빈자리와 마지막 코러스를 채우는 짧은 꾸밈', fx: { volume: 0.5, pan: 0.35, reverb: 0.4, delay: 0.25 } },
  riff: { role: 'mriff', name: '훅 리프 (자동)', label: '훅 리프', desc: '포스트코러스·댄스 브레이크·인트로의 악기 훅', fx: { volume: 0.65, pan: 0, reverb: 0.15, delay: 0.1 } },
};
export const LAYER_ROLES = new Set(Object.values(LAYERS).map(l => l.role));
export const hasLayers = song => song.tracks.some(t => LAYER_ROLES.has(t.role));

/** 구간의 화음. 저장된 것이 없으면 반주에서 읽는다 */
export function sectionChords(song, sec, skipId) {
  if (sec.chords?.length) return sec.chords;
  const key = mod12(song.key + (sec.keyShift || 0));
  const deg = Array.from({ length: 7 }, (_, i) => chordForDegree(key, song.scale, i + 1));
  return guessChords(sec, song.tracks.filter(t => !LAYER_ROLES.has(t.role)), skipId)
    .map(c => { const d = deg.find(x => x.rootPc === c.rootPc); return d ? { ...c, ints: d.ints } : c; });
}
const chordAt = (chords, s) => chords.find(c => s >= c.s && s < c.s + c.l) || null;
const pcs = c => c.ints.slice(0, 3).map(i => mod12(c.rootPc + i));

// 한 번에 한 음만 남긴다 (옥타브로 겹쳐 둔 마지막 코러스 등)
function single(notes) {
  const by = new Map();
  for (const n of notes) { const o = by.get(n.s); if (!o || n.p < o.p) by.set(n.s, n); }
  return [...by.values()].sort((a, b) => a.s - b.s);
}

function harmony(mel, chords, song, sec, from) {
  const key = mod12(song.key + (sec.keyShift || 0));
  const out = [];
  for (const n of mel) {
    if (n.s < from || n.l < 2) continue;
    const c = chordAt(chords, n.s);
    // 화음 음 가운데 3도~6도 아래, 없으면 스케일 3도 아래
    let p = null;
    for (let d = 3; d <= 9 && p == null; d++) {
      const x = n.p - d;
      if (c ? pcs(c).includes(mod12(x)) : (d === 3 || d === 4) && inScale(x, key, song.scale)) p = x;
    }
    if (p != null) out.push({ s: n.s, p, l: n.l, v: (n.v ?? 0.8) * 0.8 });
  }
  return out;
}

const octave = (mel, k) => mel.filter(n => n.l >= 2 || n.s % 4 === 0).map(n => ({ ...n, p: n.p + (n.p > 76 ? -12 : 12), v: (n.v ?? 0.8) * k }));

// 멜로디가 쉬거나 길게 끄는 마디 뒤쪽에, 화음 음을 타고 내려오는 짧은 꾸밈
function adlibs(mel, chords, bars, rand, dense) {
  const out = [];
  for (let b = 0; b < bars; b++) {
    if (!dense && b % 4 !== 3) continue;
    if (dense && b % 2 === 0) continue;
    const at = b * 16;
    const last = mel.filter(n => n.s < at + 16 && n.s + n.l > at).pop();
    const start = last ? Math.max(last.s + Math.min(last.l, 4), at + 8) : at + 8;
    if (mel.some(n => n.s > start && n.s < at + 14) || start > at + 13) continue;
    const c = chordAt(chords, start);
    if (!c) continue;
    const tones = [];
    for (let p = 84; p >= 67; p--) if (pcs(c).includes(mod12(p))) tones.push(p);
    let i = Math.floor(rand() * 2);
    const step = rand() < 0.5 ? 1 : 2;
    for (let s = start + (start % 2); s < at + 16 && i < tones.length; s += step, i++) out.push({ s, p: tones[i], l: s + step >= at + 16 ? 16 - (s - at) : step, v: 0.75 - (s - start) * 0.02 });
  }
  return out;
}

const RIFFS = ['0.1 3.1 6.2 8.1 11.1 14.2', '0.2 3.1 4.2 7.1 10.2 12.2', '0.1 2.1 3.2 6.1 8.1 10.1 11.2 14.1', '2.1 3.1 6.2 10.1 11.1 14.2', '0.3 3.3 6.2 8.3 11.3 14.2'];
// 한 마디 모양을 화음 따라 옮기며 되풀이하는 악기 훅
function riff(chords, bars, seed, song, sec) {
  const r = rng(seed);
  const cell = RIFFS[Math.floor(r() * RIFFS.length)].split(' ').map(x => x.split('.').map(Number));
  const shape = cell.map(() => Math.floor(r() * 4));
  const key = mod12(song.key + (sec.keyShift || 0));
  const penta = (diatonicSteps(song.scale)[2] === 3 ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9]).map(x => mod12(key + x));
  const out = [];
  for (let b = 0; b < bars; b++) {
    const c = chordAt(chords, b * 16);
    if (!c) continue;
    const tones = [];
    for (let p = 67; p <= 84; p++) if (pcs(c).includes(mod12(p))) tones.push(p);
    cell.forEach(([s, l], i) => {
      let p = tones[Math.min(shape[i], tones.length - 1)];
      // 짧은 약박은 펜타토닉 이웃 음으로 살짝 비튼다 (마디마다 같은 자리)
      if (l === 1 && s % 4 && i % 3 === 1) { for (const d of [2, 3]) if (penta.includes(mod12(p + d))) { p += d; break; } }
      if (b % 4 === 3 && i === cell.length - 1) p = tones[Math.min(3, tones.length - 1)]; // 네 마디마다 끝을 올린다
      out.push({ s: b * 16 + s, p, l, v: s % 4 === 0 ? 0.85 : 0.72 });
    });
  }
  return out;
}

/**
 * 겹 트랙을 만들고 채운다 (song을 직접 바꾼다). 멜로디 음표는 그대로 둔다.
 * opts: { sound, layers: {harm,dbl,adlib,riff}, seed, setMain, only: 구간 id }
 */
export function layerMelody(song, opts) {
  const mel = pickMelody(song);
  if (!mel) throw new Error('먼저 멜로디가 있어야 해요. 자동 작곡으로 멜로디를 만들거나 멜로디 트랙에 음을 넣어 주세요');
  const S = soundFor(opts.sound, song.arrangeStyle);
  const on = opts.layers;
  if (opts.setMain) mel.instrument = S.main;
  const inst = { harm: S.harm, dbl: S.dbl, adlib: S.adlib || (S.main === 'piano' || S.main === 'airlead' ? 'glass' : 'airlead'), riff: S.riff };
  const T = {};
  for (const [k, L] of Object.entries(LAYERS)) {
    let t = song.tracks.find(x => x.role === L.role);
    if (!on[k]) { // 끈 겹은 지운다
      if (t) { song.tracks = song.tracks.filter(x => x !== t); for (const s of song.sections) delete s.data[t.id]; }
      continue;
    }
    if (!t) {
      t = makeTrack('inst', inst[k], song.tracks);
      Object.assign(t, { role: L.role, name: tr(L.name) }, L.fx);
      song.tracks.splice(song.tracks.indexOf(mel) + 1 + Object.keys(T).length, 0, t);
    }
    if (!opts.only) t.instrument = inst[k];
    T[k] = t.id;
  }
  // 이름 붙은 코러스가 없는 곡(짧은 루프)은 모든 구간을 코러스처럼 다룬다
  const named = song.sections.some(s => ['chorus', 'final'].includes(sectionKind(s.name)));
  const placed = new Set(song.arrangement);
  for (const sec of song.sections) {
    if (opts.only && sec.id !== opts.only) continue;
    let kind = sectionKind(sec.name);
    if (kind === 'plain' && !named) kind = 'chorus';
    const notes = single(sec.data[mel.id] || []);
    const chords = sectionChords(song, sec, mel.id);
    const rand = rng((opts.seed || 1) + song.sections.indexOf(sec) * 101);
    const full = kind === 'chorus' || kind === 'final';
    if (full && on.dbl) sec.data[mel.id] = notes; // 옥타브는 옥타브 트랙이 맡는다
    if (T.harm) sec.data[T.harm] = full ? harmony(notes, chords, song, sec, kind === 'final' ? 0 : Math.floor(sec.bars / 4) * 16)
      : kind === 'pre' || kind === 'bridge' ? harmony(notes, chords, song, sec, Math.floor(sec.bars / 2) * 16) : [];
    if (T.dbl) sec.data[T.dbl] = full ? octave(notes, kind === 'final' ? 0.9 : 0.7) : [];
    if (T.adlib) sec.data[T.adlib] = full || kind === 'bridge' ? adlibs(notes, chords, sec.bars, rand, kind === 'final') : [];
    if (T.riff) {
      const want = kind === 'post' || kind === 'break' || (kind === 'intro' && !notes.length);
      let rf = want ? riff(chords, sec.bars, (opts.seed || 1) * 31 + 7, song, sec) : [];
      if (kind === 'intro') rf = rf.filter(n => n.s >= Math.floor(sec.bars / 2) * 16).map(n => ({ ...n, v: n.v * 0.7 }));
      // 포스트코러스에 보컬 찹이 있으면 주고받는다: 두 마디 중 끝 반 마디만 찹이 대답
      const arp = kind === 'post' && song.tracks.find(t => t.role === 'arp');
      if (arp && (sec.data[arp.id] || []).length) {
        const answer = n => n.s % 32 >= 24;
        sec.data[arp.id] = sec.data[arp.id].filter(answer);
        if (sec.data[arp.id].length) rf = rf.filter(n => !answer(n));
      }
      sec.data[T.riff] = rf;
    }
  }
  // 쓸 자리가 없는 겹(예: 포스트코러스가 없는 곡의 훅 리프)은 빈 트랙으로 남기지 않는다
  for (const id of Object.values(T)) {
    if (song.sections.some(s => (s.data[id] || []).length && (placed.has(s.id) || !placed.size))) continue;
    song.tracks = song.tracks.filter(t => t.id !== id);
    for (const s of song.sections) delete s.data[id];
  }
  song.melody = { sound: opts.sound || 'auto', layers: { ...on }, seed: opts.seed || 1 };
  return S;
}

/** 멜로디나 코드가 바뀐 뒤 겹을 다시 맞춘다 */
export function refreshLayers(song, only) {
  if (hasLayers(song) && song.melody) layerMelody(song, { ...song.melody, only });
}
