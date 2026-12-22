// 자동 믹싱: 트랙을 하나씩 따로 들어 보고(실제 크기 측정) 역할에 맞는 크기가 되게 볼륨을 맞춘다
import { renderSong } from './engine.js';
import { VoiceBank } from './voices.js';
import { lufs } from './dsp.js';
import { classifyTracks, sectionKind } from './expand.js';

// 노래(보컬·멜로디)를 0으로 봤을 때 각 역할의 크기 (LUFS 차이)
const LEVEL = { vocal: 0, melody: -1.5, drums: -1, bass: -5, harmony: -7, arp: -9, counter: -10, pad: -11, mharm: -7, mdouble: -8, madlib: -7, mriff: -2.5 };
const SR = 22050;

function rolesOf(song) {
  const all = { sections: song.sections, data: {} };
  for (const s of song.sections) for (const [k, a] of Object.entries(s.data)) (all.data[k] ||= []).push(...a);
  const m = classifyTracks(song, all);
  for (const t of song.tracks) {
    if (t.type === 'vocal') m.set(t.id, 'vocal');
    else if (t.role in LEVEL) m.set(t.id, t.role);
  }
  return m;
}

/** 트랙별 새 볼륨 Map(id → 0~1). 노래는 바꾸지 않는다. vocalSource는 보컬이 있을 때만 필요 */
export async function measureMix(song, { vocalSource, onProgress } = {}) {
  const roles = rolesOf(song);
  const soft = ['ballad', 'acoustic'].includes(song.arrangeStyle);
  const levelOf = r => (r === 'drums' && soft ? -5 : LEVEL[r] ?? -7); // 발라드·어쿠스틱은 드럼을 뒤로
  const bank = new VoiceBank(SR);
  const audible = song.tracks.filter(t => !t.mute && t.volume > 0.02);
  const placed = song.sections.filter(s => song.arrangement.includes(s.id));
  const pool = placed.length ? placed : song.sections;
  const loud = s => (['chorus', 'final'].includes(sectionKind(s.name)) ? 1000 : 0);
  const found = [];
  let done = 0;
  for (const t of audible) {
    onProgress?.(done++ / audible.length);
    // 코러스를 먼저, 없으면 음이 많은 구간. 보컬은 어디서 불렀는지 모르므로 차례로 찾아본다
    const count = s => (s.data[t.id] || []).length;
    const secs = t.type === 'vocal' ? [...pool].sort((a, b) => loud(b) - loud(a))
      : pool.filter(count).sort((a, b) => loud(b) + count(b) / b.bars - loud(a) - count(a) / a.bars).slice(0, 1);
    for (const sec of secs) {
      const solo = { ...song, tracks: song.tracks.map(x => ({ ...x, solo: false, mute: x.id !== t.id })) };
      const b = await renderSong(solo, { mode: 'section', sectionId: sec.id, vocalSource, sampleRate: SR, raw: true, bank });
      const l = lufs([b.getChannelData(0), b.getChannelData(1)], SR);
      if (l > -55) { found.push({ t, l, want: levelOf(roles.get(t.id)) }); break; }
    }
  }
  const out = new Map();
  if (found.length < 2) return out;
  // 전체 크기는 그대로 두고 균형만 바꾼다
  const pow = f => found.reduce((a, x) => a + 10 ** (f(x) / 10), 0);
  let shift = 10 * Math.log10(pow(x => x.l) / pow(x => x.want));
  const vol = (x, sh) => x.t.volume * 10 ** ((x.want + sh - x.l) / 40); // 실제 크기는 볼륨의 제곱
  const top = Math.max(...found.map(x => vol(x, shift)));
  // 원래 작은 소리 하나 때문에 곡 전체가 작아지지 않게 1.5dB까지만 내리고, 그 트랙은 최대로 둔다
  if (top > 1) shift -= Math.min(1.5, 40 * Math.log10(top));
  for (const x of found) out.set(x.t.id, Math.round(Math.max(0.08, Math.min(1, vol(x, shift))) * 100) / 100);
  onProgress?.(1);
  return out;
}

export function applyMix(song, volumes) {
  for (const t of song.tracks) if (volumes.has(t.id)) t.volume = volumes.get(t.id);
}
