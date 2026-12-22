// 자동 편곡: 멜로디를 읽어서 코드를 찾고, 화음·패드·베이스·드럼 트랙을 스타일에 맞게 채운다
import { tr } from './i18n.js';
import { harmonizeMelody, fitChords, chordNotes, bassNotes, chordName, colorChords } from './theory.js';
import { INSTRUMENTS, BASS_INSTRUMENTS } from './instruments.js';
import { makeTrack } from './store.js';
import { GENRES, drumPattern } from './genres.js';
import { vary, sectionKind } from './expand.js';
import { genreVariant } from './variation.js';

// 장르 목록 (편곡 화면에서 고르는 스타일)
export const ARRANGE_STYLES = GENRES;

// 구간 이름으로 세기를 정한다: 인트로·아웃트로는 가볍게, 코러스는 꽉 차게
export function sectionEnergy(name) {
  const n = (name || '').toLowerCase();
  if (/인트로|아웃트로|intro|outro|엔딩/.test(n)) return 'light';
  if (/프리|pre/.test(n)) return 'mid'; // '프리코러스'가 코러스로 잘못 잡히지 않게 먼저 본다
  if (/코러스|후렴|chorus|hook|훅|드롭|drop/.test(n)) return 'chorus';
  if (/벌스|verse|프리|pre|브릿지|bridge/.test(n)) return 'mid';
  return 'mid';
}

// 멜로디로 쓸 만한 트랙: 베이스·자동 편곡 트랙이 아닌 악기 중 음이 가장 많은 것
export function melodyCandidates(song) {
  return song.tracks.filter(t => t.type === 'inst' && (!t.role || t.role === 'melody') && !BASS_INSTRUMENTS.has(t.instrument));
}

export function pickMelody(song, sec) {
  let best = null, bestN = 0;
  for (const t of melodyCandidates(song)) {
    const n = sec ? (sec.data[t.id] || []).length : song.sections.reduce((a, s) => a + (s.data[t.id] || []).length, 0);
    if (n > bestN) { best = t; bestN = n; }
  }
  return best;
}

const ROLE_INFO = {
  chords: { name: tr('화음 (자동)'), fx: { volume: 0.68, pan: -0.15, reverb: 0.18, delay: 0, tone: 0.9 } },
  pad: { name: tr('패드 (자동)'), fx: { volume: 0.55, pan: 0.15, reverb: 0.4, delay: 0, tone: 0.75 } },
  arp: { name: tr('아르페지오 (자동)'), fx: { volume: 0.42, pan: 0.3, reverb: 0.3, delay: 0.2, tone: 0.85 } },
  bass: { name: tr('베이스 (자동)'), fx: { volume: 0.8, pan: 0, reverb: 0.02, delay: 0, tone: 1 } },
  drums: { name: tr('드럼 (자동)'), fx: { volume: 0.85, pan: 0, reverb: 0.06, delay: 0, tone: 1 } },
};

function roleTrack(song, role, type, inst, style) {
  let t = song.tracks.find(x => x.role === role);
  if (!t && role === 'bass') {
    // 아무 음도 없는 베이스 트랙이 있으면 새로 만들지 않고 그것을 쓴다
    t = song.tracks.find(x => x.type === 'inst' && !x.role && BASS_INSTRUMENTS.has(x.instrument)
      && song.sections.every(s => !(s.data[x.id] || []).length));
    if (t) t.role = role;
  }
  if (!t) {
    t = makeTrack(type, inst, song.tracks);
    t.role = role;
    t.name = ROLE_INFO[role].name;
    Object.assign(t, ROLE_INFO[role].fx);
    song.tracks.push(t);
  }
  if (type === 'inst') t.instrument = inst;
  if (role === 'chords') t.delay = style === 'edm' ? 0.16 : 0;
  if (role === 'arp') {
    // 짧게 끊는 훅은 가운데 가까이·딜레이 조금, 일반 아르페지오는 옆으로
    const chop = inst === 'vox' || GENRES[style]?.arp?.style === 'chop';
    t.name = tr(inst === 'vox' ? '보컬 찹 (자동)' : '아르페지오 (자동)');
    Object.assign(t, chop ? { volume: 0.5, pan: 0.1, delay: 0.18, reverb: 0.25 } : { pan: 0.3 });
  }
  return t;
}

// 노래에서 뽑은 멜로디를 "멜로디 (노래에서)" 트랙에 넣는다 (기본은 음소거: 노래가 이미 들리니까)
export function applySungMelody(song, notesBySec) {
  let t = song.tracks.find(x => x.role === 'melody');
  if (!t) {
    t = makeTrack('inst', 'lead', song.tracks);
    t.role = 'melody';
    t.name = tr('멜로디 (노래에서)');
    t.mute = true;
    t.volume = 0.6;
    t.reverb = 0.15;
    song.tracks.push(t);
  }
  for (const sec of song.sections) sec.data[t.id] = (notesBySec.get(sec.id) || []).map(n => ({ ...n }));
  return t.id;
}

// opts: { melodyId, style, win, scope: 'section'|'all', sectionId, parts: {chords,pad,arp,bass,drums} }
// song을 직접 바꾼다 (store.update 안에서 부를 것). 결과 요약을 돌려준다.
export function arrangeSong(song, opts) {
  // 변형 번호(opts.variant)가 있으면 같은 장르 안에서 악기·리듬·그루브·보이싱을 바꾼 버전을 쓴다
  const V0 = genreVariant(GENRES[opts.style] ? opts.style : 'pop', opts.variant || 0);
  const st = V0.G;
  const mel = song.tracks.find(t => t.id === opts.melodyId) || null;
  const targets = opts.scope === 'all' ? song.sections : song.sections.filter(s => s.id === opts.sectionId);
  const parts = { arp: true, ...opts.parts };

  // 1) 멜로디가 있는 구간마다 코드 찾기 (멜로디가 없으면 전에 찾아 둔 코드를 쓴다)
  const found = new Map();
  for (const sec of targets) {
    const notes = mel ? sec.data[mel.id] || [] : [];
    if (notes.length) found.set(sec.id, harmonizeMelody(notes, sec.bars, song.key, song.scale, opts.win, V0.rand));
    else if (sec.chords?.length && !mel) found.set(sec.id, sec.chords);
  }
  if (!found.size) throw new Error('이 구간에는 멜로디가 없어요. 먼저 멜로디 트랙에 음을 넣어 주세요');
  // 멜로디 없는 구간(인트로 등)은 가장 가까운 앞 구간(없으면 첫 구간)의 코드를 빌려 쓴다
  const firstWith = song.sections.find(s => found.has(s.id));
  let lastWith = null;
  const plan = [];
  for (const sec of song.sections) {
    if (!targets.includes(sec)) { if (found.has(sec.id)) lastWith = sec; continue; }
    let chords = found.get(sec.id);
    if (chords) lastWith = sec;
    else {
      const src = lastWith || firstWith;
      chords = fitChords(found.get(src.id), src.bars, sec.bars);
    }
    plan.push({ sec, chords });
  }

  // 2) 멜로디보다 아래에서 화음이 울리도록 높이를 정한다
  const allMel = mel ? song.sections.flatMap(s => s.data[mel.id] || []) : [];
  const avg = allMel.length ? allMel.reduce((a, n) => a + n.p, 0) / allMel.length : 66;
  const chordCenter = Math.round(Math.max(48, Math.min(65, avg - 9 + V0.centerShift)));

  const tChord = parts.chords ? roleTrack(song, 'chords', 'inst', st.chord.inst, opts.style) : null;
  // 이 장르에 없는 파트(예: 힙합의 패드)는 비워 둔다
  const tPad = parts.pad && st.pad ? roleTrack(song, 'pad', 'inst', st.pad, opts.style) : song.tracks.find(t => t.role === 'pad');
  const tArp = parts.arp && st.arp && parts.chords ? roleTrack(song, 'arp', 'inst', st.arp.inst, opts.style) : song.tracks.find(t => t.role === 'arp');
  // 직접 친 베이스(음이 있는 것)가 있으면 겹치지 않게 자동 베이스를 만들지 않는다
  const userBass = song.tracks.find(t => t.type === 'inst' && !t.role && BASS_INSTRUMENTS.has(t.instrument) && !t.mute
    && song.sections.some(s => (s.data[t.id] || []).length));
  const tBass = parts.bass && !userBass ? roleTrack(song, 'bass', 'inst', st.bass.inst, opts.style) : null;
  for (const [t, k] of [[tChord, 1], [tPad, 1], [tArp, 1], [tBass, 0.5]]) if (t && t.role) t.pump = st.pump * k;
  // 드럼: 사용자가 직접 찍은 드럼이 있으면 그대로 두고, 자동 드럼 트랙만 채운다
  let tDrum = null;
  if (parts.drums) {
    tDrum = song.tracks.find(t => t.role === 'drums');
    const userDrum = song.tracks.find(t => t.type === 'drum' && !t.role && !t.mute);
    if (userDrum && !tDrum && opts.replaceDrums) {
      // "드럼도 장르에 맞게": 기존 드럼 트랙을 자동 드럼으로 바꿔 장르 비트로 채운다 (↶ 로 되돌릴 수 있음)
      userDrum.role = 'drums';
      tDrum = userDrum;
    } else if (userDrum && !tDrum) {
      // 기존 드럼 트랙을 자동 드럼으로 바꾸지 않고, 비어 있는 구간만 채운다
      tDrum = userDrum;
    } else {
      tDrum = roleTrack(song, 'drums', 'drum', null, opts.style);
    }
    if (tDrum.role === 'drums') tDrum.kit = st.kit;
  }

  const bassCenter = INSTRUMENTS[st.bass.inst]?.center ?? 40;
  const summary = [];
  // 구간 역할별 변형은 "전체 곡으로 확장"과 같은 규칙을 쓴다 → 인트로·벌스·프리코러스·코러스가 자연스럽게 이어짐
  const vo = { transitions: true, finalLift: true, genre: GENRES[opts.style] ? opts.style : 'pop', G: st, key: song.key, scale: song.scale };
  for (const { sec, chords } of plan) {
    const kind = sectionKind(sec.name);
    const V = (role, notes) => vary(kind, role, notes, sec.bars, vo);
    // 장르의 화음 색(add9·7화음)을 입힌다. 베이스는 근음만 쓰므로 그대로.
    const colored = colorChords(chords.map(c => ({ ...c, ints: c.ints.slice(0, 3) })), song.key, song.scale, st.color);
    sec.chords = colored.map(c => ({ s: c.s, l: c.l, rootPc: c.rootPc, ints: c.ints, deg: c.deg }));
    if (tChord) sec.data[tChord.id] = V('harmony', chordNotes(colored, st.chord.style, chordCenter));
    if (tPad) sec.data[tPad.id] = parts.pad && st.pad ? V('pad', chordNotes(chords, 'hold', chordCenter + 5)) : [];
    if (tArp) sec.data[tArp.id] = parts.arp && st.arp && tChord ? V('arp', chordNotes(chords, st.arp.style, Math.min(76, chordCenter + 12))) : [];
    if (tBass) sec.data[tBass.id] = V('bass', bassNotes(chords, st.bass.style, bassCenter));
    if (tDrum) {
      const has = (sec.data[tDrum.id] || []).length;
      if (tDrum.role === 'drums' || !has) sec.data[tDrum.id] = V('drums', drumPattern(st.drums.chorus, sec.bars));
    }
    summary.push(`${sec.name}: ${chords.map(c => chordName(c.rootPc, c.ints)).join(' ')}`);
  }
  summary.variantDesc = V0.desc;
  return summary;
}
