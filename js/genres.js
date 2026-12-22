import { tr, trStructure } from './i18n.js';
// 장르별 편곡 재료: 악기, 화음·베이스 리듬, 구간별 드럼, 빌드업 방식, 펌핑(사이드체인), 추천 빠르기
// 드럼 패턴은 한 마디(16칸) 기준 { 줄: [[칸, 세기], ...] }

const every = (step, v, from = 0) => Array.from({ length: Math.ceil((16 - from) / step) }, (_, i) => [from + i * step, v]);
const alt16 = (a, b) => Array.from({ length: 16 }, (_, s) => [s, s % 2 ? b : a]);

// 요즘 K팝 음원처럼: 저음은 단단하게, 고음은 밝게, 크게(-9 LUFS)
const KPOP_MASTER = { bass: 1.5, treble: 3, target: -9 };

// 곡 구성 템플릿. K팝은 코러스 뒤 보컬 찹 훅(포스트코러스)과 마지막 코러스 앞 댄스 브레이크가 특징
export const STRUCTURES = trAll({
  default: {
    sections: [['인트로', 4], ['벌스', 8], ['프리코러스', 4], ['코러스', 8], ['브릿지', 8], ['마지막 코러스', 8], ['아웃트로', 4]],
    order: ['인트로', '벌스', '프리코러스', '코러스', '벌스', '프리코러스', '코러스', '브릿지', '마지막 코러스', '아웃트로'],
  },
  kpop: {
    sections: [['인트로', 4], ['벌스', 8], ['프리코러스', 4], ['코러스', 8], ['포스트코러스', 4], ['브릿지', 8], ['댄스 브레이크', 4], ['마지막 코러스', 8], ['아웃트로', 4]],
    order: ['인트로', '벌스', '프리코러스', '코러스', '포스트코러스', '벌스', '프리코러스', '코러스', '포스트코러스', '브릿지', '댄스 브레이크', '마지막 코러스', '아웃트로'],
  },
});
function trAll(o) { for (const k in o) o[k] = trStructure(o[k]); return o; }
export function structureFor(genre) {
  return STRUCTURES[GENRES[genre]?.structure] || STRUCTURES.default;
}
export const structureBars = st => st.order.reduce((a, n) => a + st.sections.find(x => x[0] === n)[1], 0);

export const GENRES = {
  pop: {
    name: '팝', desc: '일렉 피아노 + 패드 + 그루브 베이스', bpm: 104, color: 'add9', master: { treble: 1.5, target: -11 },
    chord: { inst: 'epiano', style: 'beat' }, pad: 'pad', arp: null,
    bass: { inst: 'bass', style: 'groove' }, kit: 'basic', build: 'roll', pump: 0.15,
    drums: {
      light: { kick: [[0, 0.8]], chh: every(4, 0.45) },
      verse: { kick: [[0, 1], [8, 0.9], [10, 0.7]], snare: [[4, 0.85], [12, 0.85]], chh: every(2, 0.6) },
      chorus: { kick: [[0, 1], [8, 0.95], [10, 0.8]], snare: [[4, 0.95], [12, 0.95]], clap: [[4, 0.5], [12, 0.5]], chh: every(2, 0.8), ohh: [[14, 0.5]] },
    },
  },
  kpop: {
    name: 'K팝 댄스', desc: '슈퍼소우 + 잘게 끊는 훅 + 네 박 킥 코러스, 포스트코러스·댄스 브레이크', bpm: 120,
    chord: { inst: 'pluck', style: 'synco' }, pad: 'supersaw', arp: { inst: 'glass', style: 'chop' },
    bass: { inst: 'synthbass', style: 'synco' }, kit: 'kpop', build: 'roll', pump: 0.4, color: 'add9',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    drums: {
      light: { kick: [[0, 0.8], [10, 0.6]], rim: [[4, 0.5], [12, 0.5]], chh: every(2, 0.4) },
      verse: { kick: [[0, 1], [6, 0.8], [10, 0.85]], rim: [[4, 0.7], [12, 0.7]], chh: every(2, 0.55) },
      chorus: { kick: [[0, 1], [4, 1], [8, 1], [12, 1], [14, 0.55]], snare: [[4, 0.9], [12, 0.9]], chh: alt16(0.7, 0.35), ohh: [[6, 0.45], [14, 0.45]] },
    },
  },
  kpop_bounce: {
    name: 'K팝 바운스', desc: '통통 튀는 저지클럽풍 킥 + 핑거 스냅 + 맑은 훅', bpm: 140,
    chord: { inst: 'epiano', style: 'hold' }, pad: 'pad', arp: { inst: 'glass', style: 'chop' },
    bass: { inst: 'sub808', style: 'hold' }, kit: 'kpop', build: 'roll', pump: 0.3, color: 'add9',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    drums: {
      light: { kick: [[0, 0.8]], rim: [[4, 0.5], [12, 0.5]] },
      verse: { kick: [[0, 1], [10, 0.85]], rim: [[4, 0.7], [12, 0.7]], chh: every(2, 0.45) },
      chorus: { kick: [[0, 1], [3, 0.85], [6, 0.9], [10, 0.95], [12, 0.85]], clap: [[4, 0.9], [12, 0.9]], rim: [[8, 0.45], [14, 0.5]], chh: every(2, 0.5) },
    },
  },
  kpop_garage: {
    name: 'K팝 이지리스닝', desc: 'UK 개러지풍 2스텝 + 부드러운 7화음 + 스윙', bpm: 132, swing: 40,
    chord: { inst: 'epiano', style: 'synco' }, pad: 'pad', arp: { inst: 'glass', style: 'chop' },
    bass: { inst: 'sub808', style: 'synco' }, kit: 'kpop', build: 'roll', pump: 0.25, color: '7',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    drums: {
      light: { chh: every(4, 0.45, 2), rim: [[12, 0.45]] },
      verse: { kick: [[0, 1], [10, 0.85]], rim: [[4, 0.65], [12, 0.65]], chh: every(4, 0.5, 2) },
      chorus: { kick: [[0, 1], [7, 0.6], [10, 0.9]], snare: [[4, 0.85], [12, 0.85]], chh: [...every(4, 0.6, 2), [3, 0.25], [11, 0.25], [15, 0.3]], ohh: [[14, 0.35]] },
    },
  },
  kpop_trap: {
    name: 'K팝 걸크러시', desc: '하프타임 트랩 + 묵직한 808 + 어두운 스트링', bpm: 140,
    chord: { inst: 'epiano', style: 'hold' }, pad: 'strings', arp: { inst: 'glass', style: 'chop' },
    bass: { inst: 'sub808', style: 'trap808' }, kit: 'kpop', build: 'trap', pump: 0, color: '7',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    drums: {
      light: { kick: [[0, 0.8]], chh: every(4, 0.4) },
      verse: { kick: [[0, 1], [11, 0.8]], snare: [[8, 0.9]], chh: every(2, 0.5) },
      chorus: { kick: [[0, 1], [3, 0.7], [10, 0.9], [11, 0.6]], snare: [[8, 1]], clap: [[8, 0.6]], chh: alt16(0.7, 0.4), ohh: [[14, 0.4]] },
    },
  },
  // sig: 다시 편곡해도 지켜야 하는 그 장르만의 베이스·화음
  kpop_house: {
    name: 'K팝 하우스', desc: '피아노 스탭 + 네 박 킥 + 엇박 오픈햇, 세련된 클럽 느낌', bpm: 124,
    chord: { inst: 'piano', style: 'synco' }, pad: 'pad', arp: { inst: 'glass', style: 'chop' },
    bass: { inst: 'synthbass', style: 'octave' }, kit: 'kpop', build: 'edm', pump: 0.45, color: '7',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    sig: { bass: [['synthbass', 'octave'], ['synthbass', 'offbeat'], ['bass', 'groove']], chord: [['piano', 'synco'], ['organ', 'offbeat'], ['piano', 'offbeat']] },
    drums: {
      light: { kick: every(4, 0.7), chh: every(4, 0.4, 2) },
      verse: { kick: every(4, 0.95), rim: [[4, 0.5], [12, 0.5], [7, 0.35]], chh: every(4, 0.5, 2) },
      chorus: { kick: every(4, 1), clap: [[4, 0.9], [12, 0.9]], ohh: every(4, 0.5, 2), chh: alt16(0.45, 0.25), rim: [[3, 0.4], [10, 0.4]] },
    },
  },
  kpop_dnb: {
    name: 'K팝 드럼앤베이스', desc: '빠른 브레이크비트 + 꿈틀대는 베이스 + 잔잔한 코드', bpm: 172,
    chord: { inst: 'epiano', style: 'hold' }, pad: 'pad', arp: { inst: 'glass', style: 'arp' },
    bass: { inst: 'reese', style: 'hold' }, kit: 'kpop', build: 'roll', pump: 0.2, color: '7',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    sig: { bass: [['reese', 'hold'], ['sub808', 'hold'], ['reese', 'synco']], chord: [['epiano', 'hold'], ['glass', 'hold'], ['pad', 'hold']] },
    drums: {
      light: { chh: every(2, 0.4), rim: [[4, 0.45], [12, 0.45]] },
      verse: { kick: [[0, 1], [10, 0.9]], rim: [[4, 0.8], [12, 0.8]], chh: every(2, 0.5) },
      chorus: { kick: [[0, 1], [10, 0.95]], snare: [[4, 1], [12, 1], [7, 0.3], [9, 0.3], [15, 0.3]], chh: every(2, 0.6), ohh: [[14, 0.3]] },
    },
  },
  kpop_afro: {
    name: 'K팝 아프로', desc: '아프로비츠 리듬 + 로그 드럼 베이스 + 말렛, 느긋한 그루브', bpm: 108, swing: 15,
    chord: { inst: 'epiano', style: 'synco' }, pad: 'pad', arp: { inst: 'mallet', style: 'chop' },
    bass: { inst: 'logdrum', style: 'synco' }, kit: 'kpop', build: 'roll', pump: 0.2, color: '7',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    sig: { bass: [['logdrum', 'synco'], ['logdrum', 'groove'], ['sub808', 'synco']], chord: [['epiano', 'synco'], ['guitar', 'synco'], ['mallet', 'synco']] },
    drums: {
      light: { rim: [[3, 0.5], [6, 0.5], [10, 0.45]], chh: every(4, 0.4, 2) },
      verse: { kick: [[0, 0.95], [8, 0.8]], rim: [[3, 0.65], [6, 0.65], [11, 0.6], [14, 0.55]], chh: every(2, 0.4) },
      chorus: { kick: [[0, 1], [4, 0.6], [8, 0.95], [12, 0.6]], snare: [[12, 0.75]], rim: [[3, 0.75], [6, 0.75], [10, 0.6], [15, 0.4]], chh: alt16(0.5, 0.3), ohh: [[14, 0.35]] },
    },
  },
  kpop_retro: {
    name: 'K팝 레트로 신스', desc: '80년대 신스팝 + 달리는 8분 베이스 + 신스 브라스', bpm: 116,
    chord: { inst: 'brass', style: 'synco' }, pad: 'supersaw', arp: { inst: 'pluck', style: 'arp16' },
    bass: { inst: 'synthbass', style: 'eighth' }, kit: 'basic', build: 'roll', pump: 0.3, color: 'add9',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    sig: { bass: [['synthbass', 'eighth'], ['synthbass', 'octave']], chord: [['brass', 'synco'], ['supersaw', 'synco'], ['glass', 'eighth']] },
    drums: {
      light: { kick: [[0, 0.8], [8, 0.7]], chh: every(2, 0.4) },
      verse: { kick: [[0, 1], [8, 0.95]], snare: [[4, 0.8], [12, 0.8]], chh: every(2, 0.55) },
      chorus: { kick: every(4, 1), snare: [[4, 1], [12, 1]], clap: [[4, 0.6], [12, 0.6]], chh: every(2, 0.6), ohh: every(4, 0.35, 2), tom: [[14, 0.4], [15, 0.45]] },
    },
  },
  kpop_y2k: {
    name: 'K팝 Y2K 하이퍼', desc: '번쩍이는 신스 + 쪼개지는 킥 + 빠른 하이햇, 하이퍼팝 느낌', bpm: 150,
    chord: { inst: 'supersaw', style: 'synco' }, pad: 'supersaw', arp: { inst: 'glass', style: 'arp16' },
    bass: { inst: 'sub808', style: 'synco' }, kit: 'kpop', build: 'edm', pump: 0.45, color: 'add9',
    structure: 'kpop', introHook: true, master: KPOP_MASTER,
    sig: { bass: [['sub808', 'synco'], ['synthbass', 'offbeat'], ['sub808', 'trap808']], chord: [['supersaw', 'synco'], ['hyperlead', 'offbeat'], ['pluck', 'eighth']] },
    drums: {
      light: { kick: [[0, 0.8], [6, 0.6]], chh: every(2, 0.45) },
      verse: { kick: [[0, 1], [6, 0.85], [10, 0.8]], clap: [[4, 0.8], [12, 0.8]], chh: every(2, 0.5) },
      chorus: { kick: [[0, 1], [3, 0.8], [6, 0.9], [8, 1], [11, 0.8], [14, 0.85]], clap: [[4, 1], [12, 1]], snare: [[4, 0.7], [12, 0.7]], chh: alt16(0.7, 0.45), ohh: [[2, 0.35], [10, 0.35]] },
    },
  },
  edm: {
    name: 'EDM', desc: '네 박 킥 + 엇박 베이스 + 강한 펌핑, 코러스는 드롭', bpm: 126,
    chord: { inst: 'pluck', style: 'offbeat' }, pad: 'pad', arp: { inst: 'pluck', style: 'arp16' },
    bass: { inst: 'synthbass', style: 'offbeat' }, kit: 'basic', build: 'edm', pump: 0.6, master: { bass: 1.5, treble: 2, target: -9 },
    drums: {
      light: { kick: every(4, 0.8), chh: every(4, 0.4, 2) },
      verse: { kick: every(4, 0.95), clap: [[4, 0.55], [12, 0.55]], chh: every(4, 0.55, 2) },
      chorus: { kick: every(4, 1), clap: [[4, 0.95], [12, 0.95]], ohh: every(4, 0.6, 2), chh: [[0, 0.35], [1, 0.3], [3, 0.3], [4, 0.35], [5, 0.3], [7, 0.3], [8, 0.35], [9, 0.3], [11, 0.3], [12, 0.35], [13, 0.3], [15, 0.3]] },
    },
  },
  ballad: {
    name: '발라드', desc: '피아노 아르페지오 + 스트링, 벌스는 조용히', bpm: 72,
    chord: { inst: 'piano', style: 'arp' }, pad: 'strings', arp: null,
    bass: { inst: 'bass', style: 'hold' }, kit: 'acoustic', build: 'soft', pump: 0,
    drums: {
      light: {},
      verse: { kick: [[0, 0.8], [10, 0.5]], rim: [[4, 0.55], [12, 0.55]], chh: every(4, 0.32) },
      chorus: { kick: [[0, 1], [8, 0.6], [10, 0.8]], snare: [[4, 0.85], [12, 0.85]], chh: every(2, 0.5) },
    },
  },
  hiphop: {
    name: '힙합 / R&B', desc: '일렉 피아노 + 808 베이스 + 묵직한 비트', bpm: 88,
    chord: { inst: 'epiano', style: 'hold' }, pad: null, arp: null,
    bass: { inst: 'sub808', style: 'trap808' }, kit: '808', build: 'trap', pump: 0, color: '7', master: { bass: 2, treble: 1, target: -11 },
    drums: {
      light: { kick: [[0, 0.8]], chh: every(2, 0.4) },
      verse: { kick: [[0, 1], [7, 0.8], [10, 0.9]], snare: [[4, 0.9], [12, 0.9]], chh: every(2, 0.55) },
      chorus: { kick: [[0, 1], [7, 0.85], [10, 0.9], [15, 0.6]], snare: [[4, 0.95], [12, 0.95]], clap: [[4, 0.6], [12, 0.6]], chh: alt16(0.7, 0.4) },
    },
  },
  acoustic: {
    name: '어쿠스틱', desc: '기타 스트로크 + 담백한 드럼', bpm: 92,
    chord: { inst: 'guitar', style: 'beat' }, pad: null, arp: null,
    bass: { inst: 'bass', style: 'eighth' }, kit: 'acoustic', build: 'soft', pump: 0,
    drums: {
      light: { kick: [[0, 0.7]] },
      verse: { kick: [[0, 0.9], [8, 0.8]], rim: [[4, 0.55], [12, 0.55]], chh: every(2, 0.4) },
      chorus: { kick: [[0, 1], [8, 0.9], [10, 0.7]], snare: [[4, 0.85], [12, 0.85]], chh: every(2, 0.55) },
    },
  },
};

// 패턴을 원하는 마디 수만큼 깔기
export function drumPattern(pattern, bars) {
  const out = [];
  for (let b = 0; b < bars; b++) {
    for (const [r, hits] of Object.entries(pattern || {})) for (const [s, v] of hits) out.push({ s: b * 16 + s, r, v });
  }
  return out;
}
