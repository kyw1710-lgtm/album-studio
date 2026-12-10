// MIDI 파일 내보내기 (다른 작곡 프로그램으로 옮기기) + USB 미디 건반 입력
import { segmentsWithBars } from './engine.js';

const GM_DRUM = { kick: 36, snare: 38, clap: 39, chh: 42, ohh: 46, tom: 45, rim: 37, crash: 49 };
export const DRUM_FROM_NOTE = { 35: 'kick', 36: 'kick', 37: 'rim', 38: 'snare', 40: 'snare', 39: 'clap', 42: 'chh', 44: 'chh', 46: 'ohh', 41: 'tom', 43: 'tom', 45: 'tom', 47: 'tom', 48: 'tom', 49: 'crash', 57: 'crash' };
const PPQ = 96;
const TICKS_PER_STEP = PPQ / 4;

function vlq(n) {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

function trackChunk(events) {
  events.sort((a, b) => a.t - b.t || a.order - b.order);
  const data = [];
  let last = 0;
  for (const e of events) {
    data.push(...vlq(e.t - last), ...e.bytes);
    last = e.t;
  }
  data.push(0, 0xff, 0x2f, 0);
  const head = [0x4d, 0x54, 0x72, 0x6b, (data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255];
  return [...head, ...data];
}

const textEvent = (type, s) => {
  const b = Array.from(new TextEncoder().encode(s));
  return [0xff, type, ...vlq(b.length), ...b];
};

export function songToMidi(song) {
  const segs = segmentsWithBars(song, 'song');
  const list = segs.length ? segs : [{ sec: song.sections[0], bar0: 0 }];
  const tracks = [];
  const tempo = Math.round(60000000 / song.bpm);
  tracks.push(trackChunk([
    { t: 0, order: 0, bytes: textEvent(0x03, song.name) },
    { t: 0, order: 1, bytes: [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] },
    { t: 0, order: 2, bytes: [0xff, 0x58, 4, 4, 2, 24, 8] },
  ]));
  let ch = 0;
  for (const tr of song.tracks) {
    if (tr.type === 'vocal') continue;
    const drum = tr.type === 'drum';
    const channel = drum ? 9 : ch++;
    if (ch === 9) ch++;
    const ev = [{ t: 0, order: 0, bytes: textEvent(0x03, tr.name) }];
    let bar = 0;
    for (const seg of list) {
      const base = seg.bar0 ?? bar;
      for (const n of seg.sec.data[tr.id] || []) {
        if (n.s >= seg.sec.bars * 16) continue;
        const pitch = drum ? GM_DRUM[n.r] : n.p;
        if (pitch == null) continue;
        const vel = Math.max(1, Math.min(127, Math.round((n.v ?? (drum ? 0.9 : 0.8)) * 127)));
        const t0 = (base * 16 + n.s) * TICKS_PER_STEP;
        const len = (drum ? 1 : Math.min(n.l, seg.sec.bars * 16 - n.s)) * TICKS_PER_STEP;
        ev.push({ t: t0, order: 2, bytes: [0x90 | channel, pitch, vel] });
        ev.push({ t: t0 + len - 1, order: 1, bytes: [0x80 | channel, pitch, 0] });
      }
      bar = base + seg.sec.bars;
    }
    tracks.push(trackChunk(ev));
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255];
  return new Blob([new Uint8Array([...head, ...tracks.flat()])], { type: 'audio/midi' });
}

// USB 미디 건반: 누를 때마다 onNote(note, velocity) 호출
export async function connectMidi(onNote) {
  if (!navigator.requestMIDIAccess) throw new Error('이 브라우저는 미디 건반을 지원하지 않아요 (안드로이드 크롬은 https 주소에서 지원)');
  const access = await navigator.requestMIDIAccess();
  const bind = () => {
    let count = 0;
    for (const input of access.inputs.values()) {
      count++;
      input.onmidimessage = e => {
        const [st, note, vel] = e.data;
        if ((st & 0xf0) === 0x90 && vel > 0) onNote(note, vel / 127);
      };
    }
    return count;
  };
  access.onstatechange = bind;
  return bind();
}
