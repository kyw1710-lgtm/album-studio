// K팝 예제 틀: 이 앱을 위해 새로 만든 4마디 훅(멜로디 + 코드 진행)
// 고르면 장르에 맞춰 편곡된 루프가 만들어지고, 원하면 바로 전체 곡까지 펼친다.
// 멜로디는 [칸(16분음표), 으뜸음에서 반음 거리, 길이]. 코드는 마디마다 스케일 몇 도 화음인지.
import { tr } from './i18n.js';
import { createSong, makeTrack } from './store.js';
import { chordForDegree, chordName } from './theory.js';
import { GENRES } from './genres.js';

export const EXAMPLES = [
  {
    id: 'neon', name: '네온 하이웨이', genre: 'kpop', bpm: 120, key: 6, scale: 'minor', tonic: 66,
    desc: 'F#m · 같은 리듬을 코드마다 되풀이하는 중독성 훅',
    deg: [1, 6, 3, 7],
    mel: [
      [0, 7, 2], [2, 7, 2], [4, 10, 1], [5, 7, 3], [8, 3, 2], [10, 5, 2], [12, 7, 4],
      [16, 8, 2], [18, 8, 2], [20, 12, 1], [21, 8, 3], [24, 3, 2], [26, 5, 2], [28, 3, 4],
      [32, 7, 2], [34, 7, 2], [36, 10, 1], [37, 12, 3], [40, 15, 2], [42, 12, 2], [44, 10, 4],
      [48, 14, 2], [50, 12, 2], [52, 10, 2], [54, 7, 2], [56, 10, 6], [62, 5, 2],
    ],
  },
  {
    id: 'bubble', name: '버블 팝', genre: 'kpop_bounce', bpm: 140, key: 4, scale: 'major', tonic: 64,
    desc: 'E장조 · 짧게 톡톡 끊는 밝은 바운스 멜로디',
    deg: [1, 5, 6, 4],
    mel: [
      [0, 4, 1], [2, 4, 1], [3, 7, 2], [6, 4, 1], [8, 12, 2], [11, 11, 1], [12, 7, 2], [14, 4, 2],
      [16, 2, 1], [18, 2, 1], [19, 7, 2], [22, 2, 1], [24, 11, 2], [27, 9, 1], [28, 7, 4],
      [32, 4, 1], [34, 4, 1], [35, 9, 2], [38, 4, 1], [40, 12, 2], [43, 11, 1], [44, 9, 2], [46, 7, 2],
      [48, 9, 2], [50, 7, 2], [52, 4, 4], [58, 2, 1], [59, 4, 1], [60, 0, 4],
    ],
  },
  {
    id: 'window', name: '여름 창가', genre: 'kpop_garage', bpm: 132, key: 2, scale: 'major', tonic: 62,
    desc: 'D장조 · 4-5-3-6 진행 위에 흐르듯 부르는 이지리스닝',
    deg: [4, 5, 3, 6],
    mel: [
      [0, 9, 3], [3, 11, 3], [6, 12, 2], [8, 11, 2], [10, 9, 2], [12, 7, 4],
      [16, 7, 2], [18, 9, 2], [20, 11, 4], [26, 9, 2], [28, 7, 4],
      [32, 4, 3], [35, 7, 3], [38, 9, 2], [40, 11, 2], [42, 9, 2], [44, 7, 2], [46, 4, 2],
      [48, 2, 2], [50, 4, 2], [52, 9, 6], [60, 7, 2], [62, 4, 2],
    ],
  },
  {
    id: 'crown', name: '블랙 크라운', genre: 'kpop_trap', bpm: 140, key: 2, scale: 'minor', tonic: 62,
    desc: 'D단조 · 낮게 외치듯 부르는 걸크러시 훅',
    deg: [1, 6, 7, 5],
    mel: [
      [0, 0, 2], [2, 0, 1], [3, 3, 2], [6, 0, 2], [8, 7, 4], [12, 5, 2], [14, 3, 2],
      [16, 3, 2], [18, 3, 1], [19, 5, 2], [22, 3, 2], [24, 8, 4], [28, 7, 4],
      [32, 7, 2], [34, 7, 1], [35, 10, 2], [38, 7, 2], [40, 12, 4], [44, 10, 2], [46, 7, 2],
      [48, 7, 6], [54, 5, 2], [56, 3, 2], [58, 2, 2], [60, 2, 4],
    ],
  },
  {
    id: 'snow', name: '첫눈 오는 밤', genre: 'ballad', bpm: 72, key: 3, scale: 'major', tonic: 63,
    desc: 'E♭장조 · 길게 끌어 부르는 K팝 발라드 후렴',
    deg: [1, 5, 6, 4],
    mel: [
      [0, 7, 4], [4, 9, 2], [6, 7, 2], [8, 4, 4], [12, 2, 2], [14, 4, 2],
      [16, 2, 6], [22, 4, 2], [24, 7, 4], [28, 11, 4],
      [32, 12, 4], [36, 11, 2], [38, 12, 2], [40, 14, 4], [44, 12, 2], [46, 9, 2],
      [48, 9, 4], [52, 7, 2], [54, 5, 2], [56, 7, 8],
    ],
  },
];

// 예제 → 새 노래 (훅 한 구간: 멜로디 트랙 + 코드). 편곡은 app 쪽에서 장르로 채운다.
export function buildExample(ex) {
  const s = createSong(tr(ex.name));
  s.bpm = ex.bpm;
  s.key = ex.key;
  s.scale = ex.scale;
  s.swing = GENRES[ex.genre]?.swing || 0;
  s.meta.genre = GENRES[ex.genre]?.name || '';
  const sec = s.sections[0];
  sec.name = tr('훅');
  sec.bars = 4;
  const drum = s.tracks.find(t => t.type === 'drum');
  sec.data[drum.id] = [];
  const mel = makeTrack('inst', 'lead', s.tracks);
  Object.assign(mel, { role: 'melody', name: tr('멜로디 (예제)'), volume: 0.7, reverb: 0.22, delay: 0.12 });
  s.tracks.push(mel);
  sec.data[mel.id] = ex.mel.map(([st, o, l]) => ({ s: st, p: ex.tonic + o, l }));
  sec.chords = ex.deg.map((d, i) => ({ s: i * 16, l: 16, deg: d, ...chordForDegree(ex.key, ex.scale, d) }));
  // 가사 붙이기 안내: 마디마다 음 개수 = 붙일 글자 수
  const counts = [0, 1, 2, 3].map(b => ex.mel.filter(([st]) => st >= b * 16 && st < b * 16 + 16).length);
  sec.lyrics = [
    tr(`(예제 훅 · ${sec.chords.map(c => chordName(c.rootPc, c.ints)).join(' - ')})`),
    tr('음 하나에 글자 하나씩 붙여 보세요.'),
    counts.map((n, i) => tr(`${i + 1}마디: ${n}글자`)).join(' / '),
    tr('같은 리듬이 되풀이되는 곳에 같은 말을 넣으면 훅이 귀에 꽂혀요.'),
  ].join('\n');
  return s;
}
