// 한 구간(루프) → 전체 곡으로 확장, 그리고 구간 역할별 변형 규칙 (자동 편곡도 이 규칙을 같이 쓴다)
// 같은 루프를 그대로 복사하면 3분 내내 똑같이 들리므로, 구간 역할마다 악기를 빼고 더하고
// 세기·리듬·음역을 바꾸고, 구간 사이·4마디 프레이즈 끝에 자연스러운 연결(필인·연결음·라이저·임팩트)을 넣는다.
import { inScale } from './theory.js';
import { BASS_INSTRUMENTS } from './instruments.js';
import { GENRES, drumPattern, structureFor } from './genres.js';

const BAR = 16;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// 구간 이름 → 역할
export function sectionKind(name) {
  const n = (name || '').toLowerCase();
  if (/인트로|intro/.test(n)) return 'intro';
  if (/아웃트로|outro|엔딩|ending/.test(n)) return 'outro';
  if (/포스트|post/.test(n)) return 'post';
  if (/댄스|브레이크|break/.test(n)) return 'break';
  if (/프리|pre/.test(n)) return 'pre';
  if (/브릿지|bridge|브리지/.test(n)) return 'bridge';
  if (/(마지막|last|final).*(코러스|후렴|chorus|hook|훅|드롭|drop)/.test(n)) return 'final';
  if (/코러스|후렴|chorus|hook|훅|드롭|drop/.test(n)) return 'chorus';
  if (/벌스|verse|절/.test(n)) return 'verse';
  return 'plain';
}

// 트랙마다 맡은 역할을 추측한다: drums / bass / pad / arp / melody / harmony
export function classifyTracks(song, src) {
  const roles = new Map();
  const rest = [];
  for (const t of song.tracks) {
    if (t.type === 'drum') roles.set(t.id, 'drums');
    else if (t.type !== 'inst') continue;
    else if (t.role === 'chords') roles.set(t.id, 'harmony');
    else if (t.role === 'arp') roles.set(t.id, 'arp');
    else if (['counter', 'mharm', 'mdouble', 'madlib', 'mriff'].includes(t.role)) roles.set(t.id, 'layer');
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
export function tile(arr, srcBars, bars) {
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
const withoutSteps = (notes, s0, s1, keepKick = false) => notes.filter(n => n.s < s0 || n.s >= s1 || (keepKick && n.r === 'kick'));

// 구간 마지막 박을 비워 "멈췄다가 터지는" 효과
function breakLastBeat(notes, bars) {
  const cut = bars * BAR - 4;
  return notes.filter(n => n.s < cut).map(n => (n.s + n.l > cut ? { ...n, l: Math.max(1, cut - n.s) } : n));
}
// 마디 첫 음(들)만 남기고 마디 끝까지 늘린다 (긴 음으로 받쳐 주기)
function holdBars(notes) {
  const firsts = new Map();
  for (const n of notes) {
    const b = Math.floor(n.s / BAR);
    const cur = firsts.get(b);
    if (!cur || n.s < cur[0].s) firsts.set(b, [n]);
    else if (n.s === cur[0].s && !cur.some(x => x.p === n.p)) cur.push(n);
  }
  return [...firsts.entries()].flatMap(([b, ns]) => ns.map(n => ({ ...n, s: b * BAR, l: BAR })));
}

// 4마디 프레이즈가 바뀌기 직전, 다음 마디 첫 베이스 음으로 이어지는 연결음을 넣는다
function bassApproach(notes, bars, key, scale) {
  if (key == null) return notes;
  let out = notes;
  for (let b = 4; b < bars; b += 4) {
    const s0 = b * BAR;
    const target = out.filter(n => n.s === s0).sort((x, y) => x.p - y.p)[0];
    if (!target) continue;
    let p = target.p - 1;
    while (p > target.p - 4 && !inScale(p, key, scale)) p--;
    if (p === target.p - 1 && inScale(target.p - 2, key, scale)) p = target.p - 2; // 반음보다 온음 접근이 자연스럽다
    const at = s0 - 2;
    out = out.filter(n => n.s < at || n.s >= s0).map(n => (n.s < at && n.s + n.l > at ? { ...n, l: at - n.s } : n));
    out.push({ s: at, p, l: 2, v: defV(target) * 0.85 });
  }
  return out;
}

// 4마디마다 작은 필인 (구간 마지막 마디는 큰 필인을 따로 넣으니 제외)
function phraseFills(notes, bars, soft) {
  let out = notes;
  for (let b = 3; b < bars - 1; b += 4) {
    const s = b * BAR;
    out = withoutSteps(out, s + 14, s + 16, true);
    out.push({ s: s + 14, r: soft ? 'tom' : 'snare', v: 0.4 }, { s: s + 15, r: soft ? 'tom' : 'snare', v: 0.55 });
  }
  return out;
}
function endFill(notes, bars, kind, soft) {
  const last = (bars - 1) * BAR;
  const out = withoutSteps(notes, last + 12, last + 16, true);
  const rows = soft ? ['tom', 'tom', 'tom', 'tom'] : kind === 'chorus' ? ['snare', 'snare', 'snare', 'snare'] : ['snare', 'snare', 'tom', 'tom'];
  rows.forEach((r, i) => out.push({ s: last + 12 + i, r, v: (soft ? 0.35 : 0.5) + i * 0.13 }));
  return out;
}

// 빌드업(프리코러스) 드럼: 장르마다 다르게 차오른다
function buildUp(bars, o) {
  const G = (o.G || GENRES[o.genre]);
  const style = G?.build || 'roll';
  const last = (bars - 1) * BAR;
  const out = [];
  if (style === 'soft') {
    // 발라드·어쿠스틱: 조용히 받치다가 탐으로 부드럽게 올라감
    for (let b = 0; b < bars; b++) {
      out.push({ s: b * BAR, r: 'kick', v: 0.7 + 0.05 * b });
      for (const s of [4, 12]) out.push({ s: b * BAR + s, r: b < bars - 1 ? 'rim' : 'snare', v: 0.5 + 0.08 * b });
      for (const s of [0, 4, 8, 12]) out.push({ s: b * BAR + s, r: 'chh', v: 0.3 + 0.04 * b });
    }
    for (let i = 0; i < 8; i++) out.push({ s: last + 8 + i, r: 'tom', v: 0.3 + i * 0.07 });
    if (o.transitions) out.push({ s: (bars - 1) * BAR, r: 'riser', v: 0.5, l: BAR });
    return withoutSteps(out, last + 8, last + 16).concat(out.filter(n => n.s >= last + 8 && n.r === 'tom'));
  }
  if (style === 'trap') {
    // 힙합: 하이햇이 16분으로 점점 세지고, 마지막 마디는 비트가 빠지며 라이저만
    for (let b = 0; b < bars - 1; b++) {
      out.push({ s: b * BAR, r: 'kick', v: 0.9 }, { s: b * BAR + 10, r: 'kick', v: 0.7 });
      out.push({ s: b * BAR + 4, r: 'snare', v: 0.8 }, { s: b * BAR + 12, r: 'snare', v: 0.8 });
      for (let s = 0; s < BAR; s++) out.push({ s: b * BAR + s, r: 'chh', v: clamp(0.3 + (b * BAR + s) / (bars * BAR) * 0.5 + (s % 2 ? 0 : 0.1), 0, 1) });
    }
    for (const s of [0, 4, 8]) out.push({ s: last + s, r: 'chh', v: 0.5 });
    if (o.transitions) out.push({ s: last, r: 'riser', v: 0.9, l: BAR });
    return out;
  }
  // roll / edm: 킥은 네 박, 스네어가 4분 → 8분 → 16분으로 빨라진다 (edm은 처음부터 쌓는다)
  const edm = style === 'edm';
  for (let b = 0; b < bars; b++) {
    for (const s of [0, 4, 8, 12]) out.push({ s: b * BAR + s, r: 'kick', v: 0.8 });
    const left = bars - 1 - b;
    const step = left >= 2 ? (edm ? 4 : 8) : left === 1 ? (edm ? 2 : 4) : 1;
    const from = step >= 8 ? 4 : 0;
    for (let s = from; s < BAR; s += step) {
      const k = (b * BAR + s) / (bars * BAR);
      out.push({ s: b * BAR + s, r: 'snare', v: clamp(0.3 + k * 0.65, 0, 1) });
    }
  }
  if (o.transitions) out.push({ s: Math.max(0, bars - (edm ? 2 : 1)) * BAR, r: 'riser', v: 0.9, l: (edm ? 2 : 1) * BAR });
  // 마지막 박은 킥을 비워 코러스 첫 박이 더 크게 들리게
  return out.filter(n => !(n.r === 'kick' && n.s >= bars * BAR - 4));
}

// 드럼 변형 (d: 루프에서 이어 붙인 드럼 또는 장르의 코러스 패턴)
const DRUM = {
  intro(d, bars, o) {
    const G = (o.G || GENRES[o.genre]);
    const half = Math.floor(bars / 2);
    const src = G ? drumPattern(G.drums.light, bars) : d.filter(n => n.r === 'chh' || n.r === 'rim' || (n.r === 'kick' && n.s % BAR === 0));
    let out = inBars(src, half, bars);
    if (o.transitions && out.length) out = endFill(out, bars, 'intro', G?.build === 'soft');
    return out;
  },
  verse(d, bars, o) {
    const G = (o.G || GENRES[o.genre]);
    let out = G ? drumPattern(G.drums.verse, bars)
      : scaleV(d.filter(n => !['crash', 'ohh', 'riser', 'impact'].includes(n.r)).filter(n => n.r !== 'chh' || n.s % 2 === 0), 0.85);
    const soft = G?.build === 'soft';
    out = phraseFills(out, bars, soft);
    return o.transitions ? endFill(out, bars, 'verse', soft) : out;
  },
  pre(d, bars, o) { return buildUp(bars, o); },
  chorus(d, bars, o, big) {
    const G = (o.G || GENRES[o.genre]);
    let out = d.filter(n => n.r !== 'riser' && n.r !== 'impact' && !(n.r === 'crash' && n.s % (4 * BAR) === 0));
    out = scaleV(out, big ? 1.05 : 1);
    for (let b = 0; b < bars; b += big ? 2 : 4) out.push({ s: b * BAR, r: 'crash', v: b ? 0.65 : 0.85 });
    if (o.transitions && G?.build !== 'soft') out.push({ s: 0, r: 'impact', v: big ? 0.9 : 0.75 });
    if (big && !out.some(n => n.r === 'ohh')) {
      // 마지막 코러스: 오픈햇을 엇박에 더해 더 들뜨게
      for (let b = 0; b < bars; b++) for (const s of [2, 6, 10, 14]) out.push({ s: b * BAR + s, r: 'ohh', v: 0.45 });
    }
    out = phraseFills(out, bars, G?.build === 'soft');
    return o.transitions ? endFill(out, bars, 'chorus', G?.build === 'soft') : out;
  },
  bridge(d, bars, o) {
    // 앞 절반은 드럼 없이, 뒤 절반은 하프타임(스네어를 3박에만)으로 다시 쌓는다
    const half = Math.floor(bars / 2);
    const out = [];
    for (let b = half; b < bars; b++) {
      out.push({ s: b * BAR, r: 'kick', v: 0.9 }, { s: b * BAR + 8, r: 'snare', v: 0.8 });
      if (d.some(n => n.r === 'kick' && n.s % BAR === 10)) out.push({ s: b * BAR + 10, r: 'kick', v: 0.7 });
      for (const s of [0, 4, 8, 12]) out.push({ s: b * BAR + s, r: 'chh', v: 0.5 });
    }
    if (!o.transitions) return out;
    out.push({ s: (bars - 1) * BAR, r: 'riser', v: 0.9, l: BAR });
    return endFill(out, bars, 'bridge', (o.G || GENRES[o.genre])?.build === 'soft');
  },
  post(d, bars, o) {
    // 포스트코러스: 코러스의 비트 그대로(드롭), 크래시 대신 임팩트 없이 깔끔하게
    let out = d.filter(n => !['riser', 'impact', 'crash'].includes(n.r));
    out.push({ s: 0, r: 'crash', v: 0.55 });
    return o.transitions ? endFill(out, bars, 'verse', (o.G || GENRES[o.genre])?.build === 'soft') : out;
  },
  break(d, bars, o) {
    // 댄스 브레이크: 킥을 더 쪼개고 마지막 마디는 클랩이 몰아친 뒤 한 박 정지
    const out = d.filter(n => !['riser', 'impact', 'crash', 'ohh'].includes(n.r));
    for (let b = 0; b < bars - 1; b++) for (const s of [6, 14]) out.push({ s: b * BAR + s, r: 'kick', v: 0.7 });
    const last = (bars - 1) * BAR;
    const res = out.filter(n => n.s < last || n.r === 'kick' && n.s < last + 12);
    for (let s = 0; s < 12; s += 2) res.push({ s: last + s, r: 'clap', v: 0.5 + s * 0.04 });
    if (o.transitions) res.push({ s: last, r: 'riser', v: 0.9, l: BAR });
    return res;
  },
  outro(d, bars) {
    const half = Math.max(1, Math.floor(bars / 2));
    const out = inBars(d, 0, half).filter(n => ['kick', 'chh', 'rim', 'snare', 'clap'].includes(n.r));
    out.push({ s: (bars - 1) * BAR, r: 'crash', v: 0.6 }, { s: (bars - 1) * BAR, r: 'kick', v: 0.8 });
    return rampV(out, bars * BAR, 0.9, 0.5);
  },
  plain(d, bars, o) { return o.transitions ? endFill(d, bars, 'verse', false) : d; },
};

// 구간 역할(kind) × 트랙 역할(role) → 변형된 음표
// o: { transitions, finalLift, genre, key, scale }
export function vary(kind, role, notes, bars, o) {
  const total = bars * BAR;
  if (!notes.length) return []; // 비어 있는 트랙에 필인 등을 새로 만들지 않는다
  if (role === 'drums') {
    if (kind === 'chorus' || kind === 'final') return DRUM.chorus(notes, bars, o, kind === 'final' && o.finalLift);
    if (kind === 'post' || kind === 'break') return DRUM[kind](notes, bars, o);
    return (DRUM[kind] || DRUM.plain)(notes, bars, o);
  }
  if (role === 'layer') return kind === 'chorus' || kind === 'final' ? notes : []; // 멜로디 겹은 코러스에서만
  const softGenre = (o.G || GENRES[o.genre])?.build === 'soft';
  const hook = (o.G || GENRES[o.genre])?.introHook;
  switch (kind) {
    case 'intro':
      // K팝: 인트로에서 보컬 찹 훅을 살짝 먼저 들려준다 (뒤 절반, 점점 커지게)
      if (role === 'arp' && hook) return rampV(inBars(notes, Math.floor(bars / 2), bars), total, 0.3, 0.8);
      if (role === 'melody' || role === 'arp') return [];
      if (role === 'bass') return inBars(notes, Math.floor(bars / 2), bars);
      return rampV(notes, total, 0.45, 0.85);
    case 'verse':
      if (role === 'pad') return softGenre ? scaleV(notes, 0.6) : [];
      if (role === 'arp') return [];
      if (role === 'harmony') return scaleV(notes, 0.82);
      if (role === 'bass') return bassApproach(notes, bars, o.key, o.scale);
      if (role === 'melody') {
        // 벌스는 코러스보다 낮은 음역에서 → 코러스에서 올라가며 터지는 느낌
        const avg = notes.length ? notes.reduce((a, n) => a + n.p, 0) / notes.length : 0;
        return scaleV(avg >= 67 ? notes.map(n => ({ ...n, p: n.p - 12 })) : notes, 0.9);
      }
      return notes;
    case 'pre': {
      let out = notes;
      if (role === 'bass') out = holdBars(notes);
      else if (role === 'pad' || role === 'arp') out = rampV(notes, total, 0.4, 1);
      else if (role === 'harmony') out = rampV(notes, total, 0.75, 1);
      return o.transitions ? breakLastBeat(out, bars) : out;
    }
    case 'chorus':
      return role === 'bass' ? bassApproach(notes, bars, o.key, o.scale) : notes;
    case 'final': {
      const base = role === 'bass' ? bassApproach(notes, bars, o.key, o.scale) : notes;
      if (!o.finalLift) return base;
      if (role === 'melody') return base.concat(base.filter(n => n.p + 12 <= 100).map(n => ({ ...n, p: n.p + 12, v: defV(n) * 0.45 })));
      if (role === 'harmony' || role === 'pad' || role === 'arp') return scaleV(base, 1.08);
      return base;
    }
    case 'post':
      // 포스트코러스: 노래 멜로디는 쉬고 보컬 찹·신스가 훅을 받는다
      if (role === 'melody') return [];
      if (role === 'arp') return scaleV(notes, 1.15);
      if (role === 'harmony') return scaleV(notes, 0.8);
      return notes;
    case 'break':
      // 댄스 브레이크: 리듬 중심. 화음은 마디 첫 박만 짧게 찌르고, 끝 박은 비운다
      if (role === 'melody' || role === 'pad') return [];
      if (role === 'harmony') return breakLastBeat(holdBars(notes).map(n => ({ ...n, l: 2 })), bars);
      return o.transitions ? breakLastBeat(notes, bars) : notes;
    case 'bridge':
      // 분위기 전환: 멜로디는 비우고, 화음은 길게 깔고, 베이스는 마디마다 한 번
      if (role === 'melody') return [];
      if (role === 'bass') return holdBars(notes);
      if (role === 'harmony') return scaleV(holdBars(notes), 0.75);
      if (role === 'arp') return scaleV(notes, 0.55);
      return notes;
    case 'outro': {
      if (role === 'melody' || role === 'arp') return [];
      // 마지막 마디는 첫 화음만 길게 울리고 끝
      const lastBar = (bars - 1) * BAR;
      let out = notes.filter(n => n.s < lastBar).concat(holdBars(notes.filter(n => n.s >= lastBar && n.s < lastBar + 4)));
      if (role === 'bass') out = out.filter(n => n.s < Math.floor(bars / 2) * BAR || n.s === lastBar);
      return rampV(out, total, 0.9, 0.45);
    }
  }
  return notes;
}

// opts: { vary, transitions, finalLift }. song을 직접 바꾼다 (store.update 안에서). 만든 구간 id들을 돌려준다.
export function expandLoop(song, srcId, opts, makeId) {
  const STRUCTURE = structureFor(opts.genre);
  const src = song.sections.find(s => s.id === srcId);
  const roles = classifyTracks(song, src);
  const o = { ...opts, key: song.key, scale: song.scale };
  const made = {};
  for (const [name, bars] of STRUCTURE.sections) {
    const data = {};
    for (const [k, arr] of Object.entries(src.data)) {
      const base = tile(arr, src.bars, bars);
      const role = roles.get(k);
      data[k] = opts.vary && role ? vary(sectionKind(name), role, base, bars, o) : base;
    }
    const sec = { id: makeId(), name, bars, data, lyrics: '' };
    if (src.chords) sec.chords = tile(src.chords, src.bars, bars);
    song.sections.push(sec);
    made[name] = sec.id;
  }
  song.arrangement = STRUCTURE.order.map(n => made[n]);
  return { made, roles };
}

// 키 체인지: 마지막 코러스부터 끝까지 악기 음과 코드를 반음 단위로 올린다 (K팝의 클라이맥스 장치)
// 이 구간들은 곡에서 한 번만 나오므로(마지막 코러스·아웃트로) 다른 부분은 영향받지 않는다
export function keyChange(song, semis) {
  const ids = [];
  let from = song.arrangement.findIndex(id => sectionKind(song.sections.find(s => s.id === id)?.name) === 'final');
  if (from < 0 || !semis) return ids;
  for (const id of song.arrangement.slice(from)) {
    if (ids.includes(id) || song.arrangement.slice(0, from).includes(id)) continue;
    const sec = song.sections.find(s => s.id === id);
    for (const t of song.tracks) {
      if (t.type !== 'inst' || !sec.data[t.id]) continue;
      sec.data[t.id] = sec.data[t.id].map(n => ({ ...n, p: Math.min(108, n.p + semis) }));
    }
    if (sec.chords) sec.chords = sec.chords.map(c => ({ ...c, rootPc: (c.rootPc + semis) % 12 }));
    sec.keyShift = semis;
    ids.push(id);
  }
  return ids;
}
