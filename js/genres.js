// 장르별 편곡 재료: 악기, 화음·베이스 리듬, 구간별 드럼, 빌드업 방식, 펌핑(사이드체인), 추천 빠르기
// 드럼 패턴은 한 마디(16칸) 기준 { 줄: [[칸, 세기], ...] }

const every = (step, v, from = 0) => Array.from({ length: Math.ceil((16 - from) / step) }, (_, i) => [from + i * step, v]);
const alt16 = (a, b) => Array.from({ length: 16 }, (_, s) => [s, s % 2 ? b : a]);

export const GENRES = {
  pop: {
    name: '팝', desc: '일렉 피아노 + 패드 + 그루브 베이스', bpm: 104,
    chord: { inst: 'epiano', style: 'beat' }, pad: 'pad', arp: null,
    bass: { inst: 'bass', style: 'groove' }, kit: 'basic', build: 'roll', pump: 0.15,
    drums: {
      light: { kick: [[0, 0.8]], chh: every(4, 0.45) },
      verse: { kick: [[0, 1], [8, 0.9], [10, 0.7]], snare: [[4, 0.85], [12, 0.85]], chh: every(2, 0.6) },
      chorus: { kick: [[0, 1], [8, 0.95], [10, 0.8]], snare: [[4, 0.95], [12, 0.95]], clap: [[4, 0.5], [12, 0.5]], chh: every(2, 0.8), ohh: [[14, 0.5]] },
    },
  },
  kpop: {
    name: 'K팝', desc: '신스 플럭 + 반짝이는 아르페지오 + 탄탄한 댄스 비트', bpm: 118,
    chord: { inst: 'pluck', style: 'synco' }, pad: 'pad', arp: { inst: 'bell', style: 'arp' },
    bass: { inst: 'synthbass', style: 'synco' }, kit: 'basic', build: 'roll', pump: 0.35,
    drums: {
      light: { kick: [[0, 0.8], [10, 0.6]], chh: every(2, 0.4) },
      verse: { kick: [[0, 1], [6, 0.8], [10, 0.85]], clap: [[4, 0.7], [12, 0.7]], chh: every(2, 0.55), rim: [[14, 0.4]] },
      chorus: { kick: [[0, 1], [4, 1], [8, 1], [12, 1], [14, 0.6]], snare: [[4, 0.9], [12, 0.9]], clap: [[4, 0.8], [12, 0.8]], chh: alt16(0.7, 0.4), ohh: [[6, 0.45], [14, 0.45]] },
    },
  },
  edm: {
    name: 'EDM', desc: '네 박 킥 + 엇박 베이스 + 강한 펌핑, 코러스는 드롭', bpm: 126,
    chord: { inst: 'pluck', style: 'offbeat' }, pad: 'pad', arp: { inst: 'pluck', style: 'arp16' },
    bass: { inst: 'synthbass', style: 'offbeat' }, kit: 'basic', build: 'edm', pump: 0.6,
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
    bass: { inst: 'sub808', style: 'trap808' }, kit: '808', build: 'trap', pump: 0,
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
