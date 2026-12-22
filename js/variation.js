// 자동 편곡 변형: 같은 장르라도 다시 누를 때마다 다른 편곡이 나오게 한다
// 변형 0 = 장르 기본형. 1, 2, 3… = 번호로 정해지는 무작위(같은 번호면 언제나 같은 결과)
// 장르의 성격(빠르기·킥 뼈대·백비트)은 지키고, 악기·리듬·그루브·보이싱·코드 색만 바꾼다.
import { GENRES } from './genres.js';
import { INSTRUMENTS } from './instruments.js';

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

// 장르 계열마다 어울리는 대안들
const FAMILY = {
  dance: { // K팝·EDM
    chord: [['pluck', 'synco'], ['pluck', 'offbeat'], ['epiano', 'synco'], ['piano', 'beat'], ['pluck', 'eighth'], ['supersaw', 'synco']],
    bass: [['synthbass', 'synco'], ['synthbass', 'offbeat'], ['synthbass', 'octave'], ['sub808', 'synco'], ['bass', 'groove']],
    pad: ['pad', 'supersaw', 'strings'],
    arp: [['glass', 'chop'], ['bell', 'arp'], ['pluck', 'arp16'], ['mallet', 'arp']],
    color: ['add9', '7', null],
  },
  pop: {
    chord: [['epiano', 'beat'], ['piano', 'beat'], ['epiano', 'synco'], ['guitar', 'beat'], ['pluck', 'eighth'], ['piano', 'arp']],
    bass: [['bass', 'groove'], ['bass', 'eighth'], ['bass', 'synco'], ['synthbass', 'octave']],
    pad: ['pad', 'strings'],
    arp: [['bell', 'arp'], ['pluck', 'arp16']],
    color: ['add9', '7', null],
  },
  ballad: {
    chord: [['piano', 'arp'], ['piano', 'hold'], ['epiano', 'arp'], ['guitar', 'arp'], ['piano', 'beat']],
    bass: [['bass', 'hold'], ['bass', 'eighth']],
    pad: ['strings', 'pad'],
    arp: [['bell', 'arp']],
    color: [null, 'add9', '7'],
  },
  hiphop: {
    chord: [['epiano', 'hold'], ['epiano', 'synco'], ['piano', 'hold'], ['bell', 'arp'], ['strings', 'hold']],
    bass: [['sub808', 'trap808'], ['sub808', 'hold'], ['sub808', 'synco']],
    pad: ['strings', 'pad'],
    arp: [['glass', 'chop'], ['bell', 'arp']],
    color: ['7', 'add9'],
  },
  acoustic: {
    chord: [['guitar', 'beat'], ['guitar', 'eighth'], ['guitar', 'arp'], ['piano', 'beat']],
    bass: [['bass', 'eighth'], ['bass', 'hold'], ['bass', 'groove']],
    pad: ['strings'],
    arp: [['bell', 'arp']],
    color: [null, 'add9'],
  },
};
const familyOf = g => (g.startsWith('kpop') || g === 'edm' ? 'dance' : FAMILY[g] ? g : 'pop');

const INST_KO = id => INSTRUMENTS[id]?.name || id;
const STYLE_KO = { hold: '길게', beat: '박자마다', eighth: '8분', arp: '아르페지오', arp16: '빠른 아르페지오', synco: '당김음', offbeat: '엇박', chop: '찹', octave: '옥타브', groove: '그루브', trap808: '808 리듬' };

// 드럼 패턴 흔들기: 킥 뼈대(첫 박)와 백비트는 그대로, 고스트 킥·하이햇 밀도·스네어/클랩·퍼커션을 바꾼다
function mutateDrums(pattern, r, notes) {
  const p = Object.fromEntries(Object.entries(pattern || {}).map(([k, v]) => [k, v.map(x => [...x])]));
  if (!p.kick?.length) return p;
  const has = (row, s) => (p[row] || []).some(x => x[0] === s);
  if (r() < 0.65) {
    const s = pick(r, [3, 6, 7, 11, 14].filter(x => !has('kick', x)));
    if (s != null) { p.kick.push([s, 0.6 + r() * 0.15]); notes.add('킥 그루브'); }
  }
  if (p.chh && r() < 0.45) {
    const dense = p.chh.length >= 12;
    p.chh = dense ? Array.from({ length: 8 }, (_, i) => [i * 2, i % 2 ? 0.45 : 0.7])
      : Array.from({ length: 16 }, (_, s) => [s, s % 2 ? 0.35 : 0.65]);
    notes.add(dense ? '하이햇 여유 있게' : '하이햇 촘촘하게');
  }
  if (r() < 0.3 && (p.snare || p.clap)) {
    if (p.snare && !p.clap) { p.clap = p.snare.map(([s, v]) => [s, v * 0.8]); notes.add('클랩 추가'); }
    else if (p.clap && !p.snare) { p.snare = p.clap.map(([s, v]) => [s, v * 0.8]); notes.add('스네어 추가'); }
  }
  if (r() < 0.4) { p.rim = [...(p.rim || []), [pick(r, [7, 14, 15]), 0.45]]; notes.add('퍼커션'); }
  if (r() < 0.25 && !p.ohh) { p.ohh = [[14, 0.4]]; notes.add('오픈햇'); }
  return p;
}

// 변형 번호 → { G: 바뀐 장르 설명, centerShift, rand(코드 흔들기 또는 null), desc: 바뀐 점 }
export function genreVariant(genre, n) {
  const base = GENRES[genre] || GENRES.pop;
  if (!n) return { G: base, centerShift: 0, rand: null, desc: [] };
  const r = rng(hash(genre) * 1009 + n * 7919);
  const F = FAMILY[familyOf(genre)];
  const desc = [];
  const G = { ...base, drums: { ...base.drums } };
  const [ci, cs] = pick(r, base.sig?.chord || F.chord);
  G.chord = { inst: ci, style: cs };
  desc.push(`화음 ${INST_KO(ci)} ${STYLE_KO[cs] || cs}`);
  const [bi, bs] = pick(r, base.sig?.bass || F.bass);
  G.bass = { inst: bi, style: bs };
  desc.push(`베이스 ${STYLE_KO[bs] || bs}`);
  if (base.pad) { G.pad = pick(r, F.pad); if (G.pad !== base.pad) desc.push(`배경 ${INST_KO(G.pad)}`); }
  if (base.arp || r() < 0.3) {
    const [ai, as] = pick(r, F.arp);
    G.arp = { inst: ai, style: as };
    desc.push(`${ai === 'vox' ? '보컬 찹' : INST_KO(ai)} ${STYLE_KO[as] || as}`);
  }
  G.color = pick(r, F.color);
  const notes = new Set();
  G.drums.verse = mutateDrums(base.drums.verse, r, notes);
  G.drums.chorus = mutateDrums(base.drums.chorus, r, notes);
  if (notes.size) desc.push('드럼 ' + [...notes].join('·'));
  const centerShift = pick(r, [-3, 0, 3, 5]);
  // 절반쯤은 코드 진행도 살짝 다르게 (멜로디에 맞는 범위 안에서)
  const reharm = r() < 0.5;
  if (reharm) desc.push('코드 진행 변형');
  return { G, centerShift, rand: reharm ? rng(n * 131 + 17) : null, desc };
}
