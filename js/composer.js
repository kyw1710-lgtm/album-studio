// 자동 작곡: 장르와 분위기만 고르면 구간마다 다른 코드 진행과 멜로디를 지어 전체 곡을 만든다.
// 멜로디는 짧은 동기(리듬 + 오르내림)를 되풀이하고 조금씩 바꾸는 방식으로 짓고,
// 후보를 여러 개 만들어 부르기 좋고 귀에 남는 것을 고른다. 같은 씨앗 번호면 언제나 같은 곡이 나온다.
import { tr } from './i18n.js';
import { createSong, makeTrack, uid } from './store.js';
import { chordForDegree, diatonicSteps, mod12 } from './theory.js';
import { GENRES, drumPattern, structureFor } from './genres.js';
import { sectionKind, vary, keyChange } from './expand.js';
import { arrangeSong, pickMelody } from './arranger.js';
import { layerMelody, refreshLayers, sectionChords, soundFor } from './layers.js';
import { rng } from './variation.js';

export const MOODS = [
  { id: 'auto', name: '알아서' },
  { id: 'bright', name: '밝고 신나게', scale: 'major', tempo: 1.04 },
  { id: 'dreamy', name: '몽환적으로', scale: 'major', tempo: 0.96, first: [4, 5, 3, 6] },
  { id: 'sad', name: '슬프고 애절하게', scale: 'minor', tempo: 0.95 },
  { id: 'dark', name: '강하고 어둡게', scale: 'minor', tempo: 1, low: 1 },
];

const PROGS = {
  major: {
    chorus: [[1, 5, 6, 4], [4, 5, 3, 6], [6, 4, 1, 5], [1, 6, 4, 5], [4, 1, 5, 6], [1, 3, 4, 5]],
    verse: [[1, 6, 4, 5], [1, 4, 1, 5], [6, 4, 1, 5], [1, 3, 6, 4], [1, 5, 4, 4], [4, 1, 4, 5]],
    pre: [[4, 5, 6, 5], [2, 3, 4, 5], [4, 4, 5, 5], [6, 4, 2, 5]],
    bridge: [[6, 3, 4, 1, 6, 3, 4, 5], [4, 1, 2, 6, 4, 1, 2, 5], [2, 5, 1, 6, 2, 3, 4, 5]],
  },
  minor: {
    chorus: [[1, 6, 3, 7], [6, 7, 1, 3], [6, 7, 5, 1], [1, 7, 6, 7], [4, 7, 3, 6], [1, 4, 6, 7]],
    verse: [[1, 6, 1, 7], [1, 4, 1, 7], [1, 1, 6, 7], [6, 1, 7, 4], [1, 3, 6, 7]],
    pre: [[4, 6, 7, 5], [6, 7, 6, 5], [4, 4, 6, 5]],
    bridge: [[6, 3, 7, 1, 6, 3, 4, 5], [4, 1, 6, 7, 4, 1, 6, 5]],
  },
};

// 한 마디 리듬 [칸, 길이]
const RHYTHM = {
  dance: {
    chorus: ['0.2 2.2 4.1 5.3 8.2 10.2 12.4', '0.3 3.3 6.2 8.3 11.3 14.2', '0.1 2.1 3.2 6.1 8.2 11.1 12.3', '0.2 3.1 4.2 6.2 8.4 14.2', '0.3 3.3 6.4 12.2 14.2'],
    verse: ['0.2 2.2 4.2 6.2 8.4', '2.2 4.2 6.2 8.2 10.4', '0.3 3.1 4.2 6.2 10.2 12.3', '0.2 3.3 6.2 8.2 10.2'],
    answer: ['0.3 3.3 6.6', '0.2 2.4 8.6', '2.2 4.4 10.4', '0.4 6.2 8.6'],
  },
  trap: {
    chorus: ['0.2 2.1 3.2 6.2 8.4 12.2 14.2', '0.2 2.2 4.1 5.2 8.3 11.3', '0.3 3.2 6.2 8.2 10.1 11.2 14.2'],
    verse: ['0.1 1.1 2.2 4.2 6.2 8.2 10.2 12.2', '0.2 2.1 3.1 4.2 6.2 8.3 11.2', '2.1 3.1 4.2 6.1 7.1 8.2 10.4'],
    answer: ['0.3 3.3 6.4', '0.6 8.2 10.4', '2.2 4.2 6.6'],
  },
  slow: {
    chorus: ['0.4 4.2 6.2 8.4 12.2 14.2', '0.6 6.2 8.4 12.4', '0.3 3.3 6.2 8.4 12.4', '0.4 4.4 8.2 10.2 12.4'],
    verse: ['0.2 2.2 4.4 8.2 10.2 12.4', '2.2 4.2 6.2 8.4 12.2', '0.3 3.1 4.4 10.2 12.3'],
    answer: ['0.4 4.8', '0.2 2.2 4.8', '0.6 6.8', '4.2 6.2 8.6'],
  },
  pop: {
    chorus: ['0.2 2.2 4.4 8.2 10.2 12.3', '0.3 3.3 6.2 8.4 14.2', '0.2 2.2 4.2 6.4 10.2 12.4', '0.4 4.2 6.2 8.3 11.3'],
    verse: ['0.2 2.2 4.2 6.2 8.4', '2.2 4.2 6.2 8.2 10.4', '0.3 3.1 4.4 8.2 10.4'],
    answer: ['0.4 4.8', '0.3 3.3 6.6', '2.2 4.2 6.6', '0.2 2.2 4.8'],
  },
  pre: ['0.2 2.2 4.2 6.2 8.4 12.4', '0.4 4.2 6.2 8.4 12.2', '0.3 3.3 6.2 8.3 11.4'],
  bridge: ['0.6 6.2 8.6', '0.4 4.4 8.8', '0.8 8.4 12.4', '4.4 8.6'],
  hold: ['0.10', '0.2 2.10', '0.4 4.8'],
};
const FEEL = { ballad: 'slow', acoustic: 'slow', hiphop: 'trap', kpop_trap: 'trap', pop: 'pop', kpop_dnb: 'slow', kpop_retro: 'pop', kpop_y2k: 'trap' };
const feelOf = g => FEEL[g] || 'dance';
const parse = str => str.split(' ').map(x => x.split('.').map(Number));

const pickOf = (r, a) => a[Math.floor(r() * a.length)];
const LOW = 55, HIGH = 79; // 부르기 편한 범위 (G3 ~ G5)

// 오르내림: 반복·이웃 음 위주, 가끔 도약하고 도약 뒤에는 반대로 한 걸음
function contour(n, r, leapy) {
  const out = [0];
  let last = 0;
  const dir0 = r() < 0.5 ? 1 : -1;
  for (let i = 1; i < n; i++) {
    let mv;
    if (Math.abs(last) >= 2) mv = -Math.sign(last);
    else {
      const x = r();
      const dir = r() < 0.65 ? (i < n / 2 ? dir0 : -dir0) : (r() < 0.5 ? 1 : -1);
      mv = x < 0.28 ? 0 : x < 1 - leapy ? dir : dir * (r() < 0.6 ? 2 : 3);
    }
    out.push(out[i - 1] + mv);
    last = mv;
  }
  return out;
}

const chordAt = (chords, s) => chords.find(c => s >= c.s && s < c.s + c.l) || chords[chords.length - 1];

/** 구간 하나의 멜로디. chords: [{s,l,rootPc,ints}] → [{s,p,l,v}] */
export function composeMelody({ kind, bars, chords, key, scale, genre = 'pop', low = 0, rand }) {
  const K = kind === 'verse' || kind === 'pre' || kind === 'bridge' ? kind
    : kind === 'intro' || kind === 'outro' ? 'bridge' : 'chorus';
  const st = diatonicSteps(scale);
  const tonic = 57 + mod12(key - 57);
  const midi = d => tonic + st[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
  const stepNear = m => { let b = -14; for (let d = -14; d < 21; d++) if (Math.abs(midi(d) - m) < Math.abs(midi(b) - m)) b = d; return b; };
  const pcsAt = s => { const c = chordAt(chords, s); return c.ints.slice(0, 3).map(i => mod12(c.rootPc + i)); };
  const isCT = (d, s) => pcsAt(s).includes(mod12(midi(d)));
  // 5도 메이저 화음에서는 스케일의 7음이 반음으로 부딪힌다
  const clash = (d, s) => pcsAt(s).some(p => mod12(midi(d) - p) === 11 || mod12(p - midi(d)) === 11) && !st.includes(mod12(pcsAt(s)[1] - key));
  const inRange = d => midi(d) >= LOW && midi(d) <= HIGH;
  const nearCT = (d, s, toward) => {
    for (let k = 0; k < 5; k++) {
      const two = toward >= d ? [d + k, d - k] : [d - k, d + k];
      for (const x of two) if (isCT(x, s) && inRange(x)) return x;
    }
    return d;
  };
  const center = stepNear({ chorus: 69, verse: 63, pre: 65, bridge: 66 }[K] - low * 2);
  const R = RHYTHM[feelOf(genre)];
  const isStrong = (s, l) => s % 8 === 0 || l >= 4 || (s % 4 === 0 && l >= 2);

  const make = () => {
    const main = parse(pickOf(rand, K === 'pre' ? RHYTHM.pre : K === 'bridge' ? RHYTHM.bridge : R[K]));
    const second = parse(pickOf(rand, K === 'pre' ? RHYTHM.pre : K === 'bridge' ? RHYTHM.bridge : rand() < 0.5 ? R[K] : R.answer));
    const cells = { A: main, B: second, C: parse(pickOf(rand, R.answer)), D: parse(pickOf(rand, RHYTHM.hold)) };
    const leapy = { chorus: 0.24, verse: 0.12, pre: 0.1, bridge: 0.2 }[K];
    const shape = {};
    for (const k in cells) shape[k] = contour(cells[k].length, rand, leapy);
    const form = K === 'chorus' ? 'ABACABAD' : K === 'verse' ? 'AABCAABD' : K === 'pre' ? 'AAAD' : 'ABACABAD';
    const seen = new Map(); // 같은 동기 + 같은 화음 = 똑같이 되풀이 (귀에 남는 이유)
    const out = [];
    let prev = center;
    for (let b = 0; b < bars; b++) {
      const lastBar = b === bars - 1;
      const L = lastBar ? 'D' : form[b % form.length];
      const at = b * 16;
      const target = center + (K === 'pre' ? b % 4 : K === 'chorus' && b % 4 === 2 ? 1 : 0);
      const c0 = chordAt(chords, at);
      const memo = `${L}:${c0.rootPc}:${c0.ints}:${target}`;
      let ds = seen.get(memo);
      if (!ds || lastBar) {
        const cell = cells[L], sh = shape[L];
        let best = Infinity, off = 0;
        for (let t = target - 6; t <= target + 6; t++) {
          let cost = Math.max(0, Math.abs(sh[0] + t - prev) - 2) * 0.35;
          let sum = 0;
          cell.forEach(([s, l], i) => {
            const d = sh[i] + t;
            sum += d;
            if (!isCT(d, at + s)) cost += isStrong(s, l) ? 0.8 + l / 6 : 0.08;
            if (!inRange(d)) cost += 3;
          });
          cost += Math.abs(sum / cell.length - target) * 0.4;
          if (cost < best) { best = cost; off = t; }
        }
        ds = cell.map(([s, l], i) => {
          const d = sh[i] + off;
          return isStrong(s, l) || clash(d, at + s) || !inRange(d) ? nearCT(d, at + s, prev) : d;
        });
        // 화음 밖의 짧은 음은 다음 음으로 한 걸음에 이어질 때만 쓴다
        for (let i = 0; i < ds.length; i++) {
          const nx = ds[i + 1];
          if (!isCT(ds[i], at + cell[i][0]) && (nx == null || Math.abs(nx - ds[i]) > 1)) ds[i] = nearCT(ds[i], at + cell[i][0], nx ?? prev);
        }
        if (lastBar && K !== 'pre') {
          // 끝은 으뜸음으로 (화음에 없으면 가까운 화음 음으로)
          const i = ds.length - 1, s = at + cell[i][0];
          const home = Math.round(ds[i] / 7) * 7;
          ds[i] = isCT(home, s) && inRange(home) ? home : nearCT(ds[i], s, home);
          for (let j = i - 1; j >= 0; j--) if (Math.abs(ds[j] - ds[j + 1]) > 4) ds[j] = nearCT(ds[j + 1] + Math.sign(ds[j] - ds[j + 1]) * 2, at + cell[j][0], ds[j + 1]);
        }
        seen.set(memo, ds);
      }
      cells[L].forEach(([s, l], i) => {
        out.push({ s: at + s, p: midi(ds[i]), l, v: s % 8 === 0 ? 0.88 : s % 4 === 0 ? 0.8 : 0.72 });
      });
      prev = ds[ds.length - 1];
    }
    return out;
  };

  const score = ns => {
    const ps = ns.map(n => n.p);
    const hi = Math.max(...ps), lo = Math.min(...ps);
    let v = -Math.abs(hi - lo - (K === 'chorus' ? 11 : 8)) * 0.2, stepw = 0, run = 1;
    for (let i = 1; i < ps.length; i++) {
      const iv = Math.abs(ps[i] - ps[i - 1]);
      if (iv > 12) v -= 3; else if (iv > 7) v -= 0.8; else if (iv === 6) v -= 0.6;
      if (iv && iv <= 2) stepw++;
      run = iv ? 1 : run + 1;
      if (run > 4) v -= 0.4;
    }
    v -= Math.abs(stepw / ps.length - 0.5) * 2;
    const kinds = new Set(ps).size;
    if (kinds < 4) v -= (4 - kinds) * 1.2;
    const tops = ps.filter(p => p === hi).length;
    if (tops > ps.length * 0.25) v -= 1;
    if (K === 'chorus' && ns[ps.indexOf(hi)].s % 64 >= 24) v += 0.4; // 가장 높은 음은 프레이즈 뒤쪽에서
    return v;
  };
  let best = null, bs = -Infinity;
  for (let i = 0; i < 48; i++) {
    const c = make(), v = score(c);
    if (v > bs) { bs = v; best = c; }
  }
  return best;
}

function progression(degs, bars, key, scale, tension) {
  const out = [];
  for (let b = 0; b < bars; b++) {
    const deg = degs[b % degs.length];
    const c = chordForDegree(key, scale, deg);
    // 마이너 프리코러스 끝: 5도 메이저로 긴장을 올려 코러스가 더 시원하게 터지게
    if (tension && b === bars - 1 && deg === 5 && scale === 'minor') c.ints = [0, 4, 7];
    out.push({ s: b * 16, l: 16, deg, ...c });
  }
  return out;
}

// 멜로디가 쉬는 자리를 화음 음으로 받아 주는 응답 멜로디
function answers(mel, chords, bars) {
  const out = [];
  for (let b = 0; b < bars; b++) {
    const at = b * 16;
    const used = Array(16).fill(false);
    for (const n of mel) for (let s = n.s; s < n.s + n.l; s++) if (s >= at && s < at + 16) used[s - at] = true;
    let from = 16;
    while (from > 0 && !used[from - 1]) from--;
    from += from % 2;
    if (16 - from < 4) continue;
    const c = chordAt(chords, at + from);
    const r = 72 + mod12(c.rootPc - 72);
    const seq = [r + c.ints[2], r + c.ints[1], r, r + c.ints[1]];
    for (let s = from, k = 0; s < 16 && k < 4; s += 2, k++) out.push({ s: at + s, p: seq[k] > 84 ? seq[k] - 12 : seq[k], l: 2, v: 0.7 - k * 0.06 });
  }
  return out;
}

const ADJ = ['푸른', '새벽의', '투명한', '느린', '반짝이는', '비밀의', '마지막', '낯선', '조용한', '뜨거운', '은빛', '흩어진'];
const NOUN = ['파도', '신호', '정거장', '궤도', '여름밤', '유리창', '불꽃', '편지', '그림자', '오로라', '계절', '심장'];

export function autoTitle(seed, taken = new Set()) {
  const r = rng(seed ^ 0x5bd1e995);
  let name = '';
  for (let i = 0; i < 40; i++) {
    name = `${tr(pickOf(r, ADJ))} ${tr(pickOf(r, NOUN))}`;
    if (!taken.has(name)) return name;
  }
  return `${name} ${seed % 1000}`;
}

/** 새 곡을 통째로 짓는다. 돌려주는 값은 저장 전의 노래 객체 */
export function composeSong({ genre = 'kpop', mood = 'auto', length = 'full', sound = 'auto', layers = { harm: true, dbl: true, adlib: true, riff: true }, seed }) {
  const rand = rng(seed);
  const G = GENRES[genre];
  const M = MOODS.find(m => m.id === mood) || MOODS[0];
  const scale = M.scale || (rand() < ({ hiphop: 0.75, kpop_trap: 0.9, edm: 0.6, kpop: 0.55, kpop_house: 0.6, kpop_dnb: 0.4, kpop_afro: 0.5, kpop_retro: 0.55, kpop_y2k: 0.5 }[genre] ?? 0.35) ? 'minor' : 'major');
  const s = createSong(autoTitle(seed));
  s.key = Math.floor(rand() * 12);
  s.scale = scale;
  s.bpm = Math.round(G.bpm * (M.tempo || 1) * (0.97 + rand() * 0.06));
  s.swing = G.swing || 0;
  s.master = { ...s.master, ...(G.master || {}) };
  s.meta.genre = '';
  s.auto = { genre, mood, length, sound, seed };

  const P = PROGS[scale];
  const chorusProg = M.first && rand() < 0.6 ? M.first : pickOf(rand, P.chorus);
  const versePool = P.verse.filter(p => p.join() !== chorusProg.join());
  const progs = { chorus: chorusProg, verse: pickOf(rand, versePool), pre: pickOf(rand, P.pre), bridge: pickOf(rand, P.bridge) };

  const ST = structureFor(genre);
  const nameOf = k => ST.sections.find(([n]) => sectionKind(n) === k)?.[0];
  let order = ST.order.map(n => [n, sectionKind(n)]);
  if (length === 'short') order = ['intro', 'verse', 'pre', 'chorus', 'outro'].map(k => [nameOf(k), k]);
  const barsOf = k => ST.sections.find(([n]) => sectionKind(n) === k)[1];

  s.tracks = [];
  const drums = makeTrack('drum', null, []);
  drums.role = 'drums';
  s.tracks.push(drums);
  const mel = makeTrack('inst', soundFor(sound, genre).main, s.tracks);
  Object.assign(mel, { role: 'melody', name: tr('멜로디 (자동)'), volume: 0.74, reverb: 0.2, delay: 0.1 });
  s.tracks.push(mel);

  const low = M.low || 0;
  const melFor = (kind, bars, chords) => composeMelody({ kind, bars, chords, key: s.key, scale, genre, low, rand });
  const made = {};
  s.sections = [];
  s.arrangement = [];
  let verses = 0;
  for (const [name, kind] of order) {
    let id = name;
    if (kind === 'verse' && ++verses === 2) id = `${name} 2`;
    if (!made[id]) {
      const bars = barsOf(kind);
      const src = kind === 'final' || kind === 'post' || kind === 'break' || kind === 'intro' || kind === 'outro' ? 'chorus' : kind;
      const chords = progression(progs[src] || progs.chorus, bars, s.key, scale, kind === 'pre');
      if (kind === 'outro') Object.assign(chords[bars - 1], { deg: 1, ...chordForDegree(s.key, scale, 1) }); // 끝은 으뜸화음으로 마무리
      made[id] = { id: uid(), name: id, bars, data: {}, lyrics: '', chords, kind };
      s.sections.push(made[id]);
    }
    s.arrangement.push(made[id].id);
  }
  // 코러스부터 짓고 나머지를 맞춘다
  const by = k => s.sections.filter(x => x.kind === k);
  const chorus = by('chorus')[0];
  const hook = chorus.data[mel.id] = melFor('chorus', chorus.bars, chorus.chords);
  for (const x of by('final')) x.data[mel.id] = hook.map(n => ({ ...n }));
  for (const x of by('pre')) x.data[mel.id] = melFor('pre', x.bars, x.chords);
  for (const x of by('bridge')) x.data[mel.id] = melFor('bridge', x.bars, x.chords);
  const [v1, v2] = by('verse');
  if (v1) v1.data[mel.id] = melFor('verse', v1.bars, v1.chords);
  if (v2) {
    // 2절: 앞 절반은 1절과 같게, 뒤 절반은 새로
    const half = v2.bars * 8;
    const fresh = melFor('verse', v2.bars, v2.chords);
    v2.data[mel.id] = v1.data[mel.id].filter(n => n.s < half).map(n => ({ ...n })).concat(fresh.filter(n => n.s >= half));
  }
  // 인트로 뒤쪽에서 코러스 첫머리를 살짝 들려준다
  for (const x of by('intro')) {
    const off = (x.bars - 2) * 16;
    if (rand() < 0.7) {
      x.data[mel.id] = hook.filter(n => n.s < 32).map(n => ({ ...n, s: n.s + off, v: n.v * 0.6 }));
      for (let b = 0; b < 2; b++) x.chords[x.bars - 2 + b] = { ...chorus.chords[b], s: off + b * 16 };
    }
  }

  const variant = Math.floor(rand() * 24);
  const parts = { chords: true, pad: true, arp: true, bass: true, drums: true };
  arrangeSong(s, { style: genre, variant, win: 16, scope: 'all', melodyId: null, replaceDrums: true, parts });
  s.arrangeStyle = genre;
  s.arrangeVariant = variant;

  // 요즘 K팝처럼 2절에서 비트가 하프타임으로 바뀌기도 한다 (끝 필인은 그대로)
  if (v2 && ST === structureFor('kpop') && genre !== 'kpop_trap' && rand() < 0.4) {
    const cut = (v2.bars - 1) * 16;
    v2.data[drums.id] = drumPattern(GENRES.kpop_trap.drums.verse, v2.bars).filter(n => n.s < cut).concat(v2.data[drums.id].filter(n => n.s >= cut));
  }
  layerMelody(s, { sound, layers, seed });

  if (!layers.adlib && !s.tracks.some(t => t.role === 'arp')) {
    const c = makeTrack('inst', feelOf(genre) === 'slow' ? 'epiano' : 'bell', s.tracks);
    Object.assign(c, { role: 'counter', name: tr('응답 멜로디 (자동)'), volume: 0.45, pan: 0.35, reverb: 0.35, delay: 0.2 });
    s.tracks.push(c);
    for (const x of s.sections) if (x.kind === 'chorus' || x.kind === 'final') x.data[c.id] = answers(hook, x.chords, x.bars);
  }
  for (const x of s.sections) delete x.kind;
  if (length === 'full' && rand() < 0.35) keyChange(s, rand() < 0.5 ? 1 : 2);
  return s;
}

/** 지금 곡의 한 구간만 멜로디를 새로 짓는다 (song을 직접 바꾼다). 멜로디 트랙 id를 돌려준다 */
export function recomposeSection(song, secId, seed) {
  const sec = song.sections.find(x => x.id === secId);
  const rand = rng(seed);
  let mel = pickMelody(song, sec) || pickMelody(song) || song.tracks.find(t => t.role === 'melody');
  const key = mod12(song.key + (sec.keyShift || 0));
  const scale = song.scale === 'chromatic' ? 'major' : song.scale;
  let chords = sectionChords(song, sec, mel?.id);
  if (!chords.length) {
    const minor = diatonicSteps(scale)[2] === 3;
    chords = progression(pickOf(rand, PROGS[minor ? 'minor' : 'major'].chorus), sec.bars, key, minor ? 'minor' : 'major');
    sec.chords = chords;
  }
  if (!mel) {
    mel = makeTrack('inst', soundFor('auto', song.arrangeStyle).main, song.tracks);
    Object.assign(mel, { role: 'melody', name: tr('멜로디 (자동)'), volume: 0.74, reverb: 0.2, delay: 0.1 });
    song.tracks.push(mel);
  }
  const kind = sectionKind(sec.name);
  const notes = composeMelody({ kind, bars: sec.bars, chords, key, scale, genre: song.arrangeStyle || song.auto?.genre || 'pop', rand });
  const layered = song.melody && song.tracks.some(t => t.role === 'mdouble');
  sec.data[mel.id] = kind === 'final' && !layered ? vary('final', 'melody', notes, sec.bars, { finalLift: true }) : notes;
  refreshLayers(song, sec.id);
  return mel.id;
}
