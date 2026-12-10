// 자동 편곡: 멜로디를 읽어서 코드를 찾고, 화음·패드·베이스·드럼 트랙을 스타일에 맞게 채운다
import { harmonizeMelody, fitChords, chordNotes, bassNotes, chordName } from './theory.js';
import { INSTRUMENTS, BASS_INSTRUMENTS } from './instruments.js';
import { makeTrack } from './store.js';

// 드럼 패턴: 한 마디(16칸) 기준, [칸, 세기]
const beat8 = v => [0, 2, 4, 6, 8, 10, 12, 14].map(s => [s, s % 4 ? v * 0.6 : v]);
const DRUM_PATTERNS = {
  pop: {
    full: { kick: [[0, 1], [8, 0.95], [10, 0.8]], snare: [[4, 0.95], [12, 0.95]], chh: beat8(0.8) },
    light: { kick: [[0, 0.9], [8, 0.8]], chh: [[0, 0.55], [4, 0.45], [8, 0.55], [12, 0.45]] },
  },
  ballad: {
    full: { kick: [[0, 1], [10, 0.8]], snare: [[4, 0.85], [12, 0.85]], chh: beat8(0.55) },
    light: { kick: [[0, 0.8]], rim: [[4, 0.6], [12, 0.6]], chh: [[0, 0.4], [8, 0.4]] },
  },
  house: {
    full: { kick: [[0, 1], [4, 1], [8, 1], [12, 1]], clap: [[4, 0.9], [12, 0.9]], ohh: [[2, 0.6], [6, 0.6], [10, 0.6], [14, 0.6]], chh: [[0, 0.4], [4, 0.4], [8, 0.4], [12, 0.4]] },
    light: { kick: [[0, 0.9], [4, 0.9], [8, 0.9], [12, 0.9]], chh: [[2, 0.5], [6, 0.5], [10, 0.5], [14, 0.5]] },
  },
  trap: {
    full: { kick: [[0, 1], [7, 0.85], [10, 0.9]], clap: [[8, 1]], chh: Array.from({ length: 16 }, (_, s) => [s, s % 2 ? 0.45 : 0.75]) },
    light: { kick: [[0, 0.9]], chh: beat8(0.6) },
  },
  folk: {
    full: { kick: [[0, 1], [8, 0.9]], snare: [[4, 0.85], [12, 0.85]], chh: beat8(0.5) },
    light: { kick: [[0, 0.8], [8, 0.7]], rim: [[4, 0.55], [12, 0.55]] },
  },
};

export const ARRANGE_STYLES = {
  pop: {
    name: '팝', desc: '일렉 피아노 + 패드 + 그루브 베이스',
    chord: { inst: 'epiano', style: 'beat' }, pad: 'pad', bass: { inst: 'bass', style: 'groove' }, kit: 'basic', drums: 'pop',
  },
  ballad: {
    name: '발라드', desc: '피아노 아르페지오 + 스트링',
    chord: { inst: 'piano', style: 'arp' }, pad: 'strings', bass: { inst: 'bass', style: 'hold' }, kit: 'acoustic', drums: 'ballad',
  },
  dance: {
    name: '댄스 / EDM', desc: '플럭 + 신스 베이스 + 네 박 킥',
    chord: { inst: 'pluck', style: 'eighth' }, pad: 'pad', bass: { inst: 'synthbass', style: 'octave' }, kit: 'basic', drums: 'house',
  },
  hiphop: {
    name: '힙합 / R&B', desc: '일렉 피아노 + 808 + 트랩 비트',
    chord: { inst: 'epiano', style: 'hold' }, pad: null, bass: { inst: 'sub808', style: 'hold' }, kit: '808', drums: 'trap',
  },
  acoustic: {
    name: '어쿠스틱', desc: '기타 스트로크 + 담백한 드럼',
    chord: { inst: 'guitar', style: 'beat' }, pad: null, bass: { inst: 'bass', style: 'eighth' }, kit: 'acoustic', drums: 'folk',
  },
};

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
  chords: { name: '화음 (자동)', fx: { volume: 0.68, pan: -0.15, reverb: 0.18, delay: 0, tone: 0.9 } },
  pad: { name: '패드 (자동)', fx: { volume: 0.55, pan: 0.15, reverb: 0.4, delay: 0, tone: 0.75 } },
  bass: { name: '베이스 (자동)', fx: { volume: 0.8, pan: 0, reverb: 0.02, delay: 0, tone: 1 } },
  drums: { name: '드럼 (자동)', fx: { volume: 0.85, pan: 0, reverb: 0.06, delay: 0, tone: 1 } },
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
  if (role === 'chords') t.delay = style === 'dance' ? 0.16 : 0;
  return t;
}

function drumNotes(pattern, energy, bars) {
  const p = DRUM_PATTERNS[pattern] || DRUM_PATTERNS.pop;
  const bar = energy === 'light' ? p.light : p.full;
  const notes = [];
  for (let b = 0; b < bars; b++) {
    for (const [r, hits] of Object.entries(bar)) for (const [s, v] of hits) notes.push({ s: b * 16 + s, r, v });
  }
  if (energy === 'chorus') notes.push({ s: 0, r: 'crash', v: 0.8 });
  // 구간 끝에 작은 필인 (코러스·벌스)
  if (energy !== 'light' && bars >= 2) {
    const last = (bars - 1) * 16;
    for (const [s, v] of [[12, 0.6], [13, 0.7], [14, 0.8], [15, 0.9]]) {
      for (let i = notes.length - 1; i >= 0; i--) if (notes[i].s === last + s && notes[i].r !== 'kick') notes.splice(i, 1);
      notes.push({ s: last + s, r: energy === 'chorus' ? 'snare' : 'tom', v });
    }
  }
  return notes;
}

// 노래에서 뽑은 멜로디를 "멜로디 (노래에서)" 트랙에 넣는다 (기본은 음소거: 노래가 이미 들리니까)
export function applySungMelody(song, notesBySec) {
  let t = song.tracks.find(x => x.role === 'melody');
  if (!t) {
    t = makeTrack('inst', 'lead', song.tracks);
    t.role = 'melody';
    t.name = '멜로디 (노래에서)';
    t.mute = true;
    t.volume = 0.6;
    t.reverb = 0.15;
    song.tracks.push(t);
  }
  for (const sec of song.sections) sec.data[t.id] = (notesBySec.get(sec.id) || []).map(n => ({ ...n }));
  return t.id;
}

// opts: { melodyId, style, win, scope: 'section'|'all', sectionId, parts: {chords,pad,bass,drums} }
// song을 직접 바꾼다 (store.update 안에서 부를 것). 결과 요약을 돌려준다.
export function arrangeSong(song, opts) {
  const st = ARRANGE_STYLES[opts.style] || ARRANGE_STYLES.pop;
  const mel = song.tracks.find(t => t.id === opts.melodyId);
  if (!mel) throw new Error('멜로디 트랙을 찾을 수 없어요');
  const targets = opts.scope === 'all' ? song.sections : song.sections.filter(s => s.id === opts.sectionId);
  const parts = opts.parts;

  // 1) 멜로디가 있는 구간마다 코드 찾기
  const found = new Map();
  for (const sec of targets) {
    const notes = sec.data[mel.id] || [];
    if (notes.length) found.set(sec.id, harmonizeMelody(notes, sec.bars, song.key, song.scale, opts.win));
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
  const allMel = song.sections.flatMap(s => s.data[mel.id] || []);
  const avg = allMel.length ? allMel.reduce((a, n) => a + n.p, 0) / allMel.length : 66;
  const chordCenter = Math.round(Math.max(50, Math.min(62, avg - 9)));

  const tChord = parts.chords ? roleTrack(song, 'chords', 'inst', st.chord.inst, opts.style) : null;
  const tPad = parts.pad && st.pad ? roleTrack(song, 'pad', 'inst', st.pad, opts.style) : song.tracks.find(t => t.role === 'pad');
  const tBass = parts.bass ? roleTrack(song, 'bass', 'inst', st.bass.inst, opts.style) : null;
  // 드럼: 사용자가 직접 찍은 드럼이 있으면 그대로 두고, 자동 드럼 트랙만 채운다
  let tDrum = null;
  if (parts.drums) {
    tDrum = song.tracks.find(t => t.role === 'drums');
    const userDrum = song.tracks.find(t => t.type === 'drum' && !t.role && !t.mute);
    if (userDrum && !tDrum) {
      // 기존 드럼 트랙을 자동 드럼으로 바꾸지 않고, 비어 있는 구간만 채운다
      tDrum = userDrum;
    } else {
      tDrum = roleTrack(song, 'drums', 'drum', null, opts.style);
    }
    if (tDrum.role === 'drums') tDrum.kit = st.kit;
  }

  const bassCenter = INSTRUMENTS[st.bass.inst]?.center ?? 40;
  const summary = [];
  for (const { sec, chords } of plan) {
    const energy = sectionEnergy(sec.name);
    sec.chords = chords.map(c => ({ s: c.s, l: c.l, rootPc: c.rootPc, ints: c.ints, deg: c.deg }));
    if (tChord) {
      const style = energy === 'light' && st.chord.style !== 'arp' ? 'hold' : st.chord.style;
      sec.data[tChord.id] = chordNotes(chords, style, chordCenter);
    }
    if (tPad) sec.data[tPad.id] = parts.pad && st.pad && energy === 'chorus' || (parts.pad && st.pad && opts.style === 'ballad' && energy !== 'light')
      ? chordNotes(chords, 'hold', chordCenter + 5) : [];
    if (tBass) {
      const style = energy === 'light' ? 'hold' : st.bass.style;
      sec.data[tBass.id] = bassNotes(chords, style, bassCenter);
    }
    if (tDrum) {
      const has = (sec.data[tDrum.id] || []).length;
      if (tDrum.role === 'drums' || !has) {
        sec.data[tDrum.id] = drumNotes(st.drums, energy === 'mid' && opts.style === 'ballad' ? 'light' : energy, sec.bars);
      }
    }
    summary.push(`${sec.name}: ${chords.map(c => chordName(c.rootPc, c.ints)).join(' ')}`);
  }
  return summary;
}
