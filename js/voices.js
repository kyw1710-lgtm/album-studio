// 음 미리 만들기: 곡에 나오는 음(악기·높이·길이)을 한 번만 합성해 두고, 재생할 때는 그 소리를 튼다.
// 음마다 오실레이터·필터를 수십 개씩 새로 만들지 않아서, 트랙이 많은 전체 곡도 휴대폰이 따라올 수 있다.
import { playDrum, INSTRUMENTS, chokeOpenHat } from './instruments.js';
import { midiToFreq } from './theory.js';

// 피아노·기타는 이미 계산된 소리를 쓰고, 세기에 따라 밝기가 달라지므로 제외
const LIVE_ONLY = new Set(['piano', 'guitar']);
// 똑같은 소리가 기계처럼 반복되지 않게 몇 가지를 번갈아 쓰는 드럼
const VARIANTS = { chh: 3, snare: 3, clap: 3, rim: 2 };
const MAX_BYTES = ((navigator.deviceMemory || 4) <= 4 ? 48 : 96) * 1048576;

export function voiceOf(track, note, sd) {
  if (track.type === 'drum') {
    const kit = track.kit || 'basic';
    const dur = note.r === 'riser' ? (note.l || 16) * sd : 0;
    const vr = VARIANTS[note.r] ? note.s % VARIANTS[note.r] : 0;
    return { key: `d:${kit}:${note.r}:${Math.round(dur * 1000)}:${vr}`, kit, row: note.r, dur, len: dur ? dur + 0.2 : 2.3 };
  }
  if (track.type !== 'inst') return null;
  const inst = INSTRUMENTS[track.instrument] ? track.instrument : 'piano';
  if (LIVE_ONLY.has(inst)) return null;
  const dur = note.l * sd;
  return { key: `i:${inst}:${note.p}:${Math.round(dur * 1000)}`, inst, p: note.p, dur, len: dur + 2.2 };
}

async function render(v, sampleRate) {
  const ctx = new OfflineAudioContext(2, Math.ceil(v.len * sampleRate), sampleRate);
  if (v.row) playDrum(ctx, ctx.destination, v.row, 0, 1, v.kit, v.dur || 2);
  else INSTRUMENTS[v.inst].play(ctx, ctx.destination, 0, midiToFreq(v.p), v.dur, 1);
  const b = await ctx.startRendering();
  const L = b.getChannelData(0), R = b.getChannelData(1);
  let end = 0, mono = true;
  for (let i = 0; i < L.length; i++) {
    if (Math.abs(L[i]) > 1e-4 || Math.abs(R[i]) > 1e-4) end = i;
    if (mono && Math.abs(L[i] - R[i]) > 1e-6) mono = false;
  }
  // 조용해진 뒤는 잘라 메모리를 아끼고, 끝은 부드럽게 0으로
  const fade = Math.floor(sampleRate * 0.01);
  const n = Math.min(L.length, end + 1 + fade);
  const out = new AudioBuffer({ numberOfChannels: mono ? 1 : 2, length: n, sampleRate });
  for (let c = 0; c < out.numberOfChannels; c++) {
    const d = out.getChannelData(c);
    d.set((c ? R : L).subarray(0, n));
    for (let i = 0; i < fade && i < n; i++) d[n - 1 - i] *= i / fade;
  }
  return out;
}

export class VoiceBank {
  constructor(sampleRate, maxBytes = MAX_BYTES) {
    this.sampleRate = sampleRate;
    this.maxBytes = maxBytes;
    this.map = new Map();   // key → AudioBuffer (오래 안 쓴 것이 앞쪽)
    this.queue = new Map(); // 만들 차례를 기다리는 음
    this.bytes = 0;
    this.running = null;
  }

  static size(b) { return b.length * b.numberOfChannels * 4; }

  request(v) {
    if (!v || this.map.has(v.key) || this.queue.has(v.key)) return;
    this.queue.set(v.key, v);
    this.running ||= this.work();
  }

  async work() {
    // 부른 쪽이 queue를 다 채운 다음 시작하도록 한 박자 쉰다
    await null;
    while (this.queue.size) {
      const [key, v] = this.queue.entries().next().value;
      try {
        const b = await render(v, this.sampleRate);
        this.map.set(key, b);
        this.bytes += VoiceBank.size(b);
        for (const [k, old] of this.map) {
          if (this.bytes <= this.maxBytes || k === key) break;
          this.map.delete(k);
          this.bytes -= VoiceBank.size(old);
        }
      } catch (e) {
        console.warn('voice', key, e);
      }
      this.queue.delete(key);
    }
    this.running = null;
  }

  /** 곡에 나오는 음을 재생 순서대로 준비. 메모리 한도를 넘는 만큼은 재생할 때 바로 합성한다. */
  warm(song, segs, sd) {
    this.queue.clear();
    const seen = new Set();
    let bytes = 0;
    for (const { sec } of segs) {
      for (const tr of song.tracks) {
        for (const n of sec.data[tr.id] || []) {
          const v = voiceOf(tr, n, sd);
          if (!v || seen.has(v.key)) continue;
          seen.add(v.key);
          const have = this.map.get(v.key);
          bytes += have ? VoiceBank.size(have) : (v.row ? 0.5 : v.dur + 0.6) * this.sampleRate * 8;
          if (bytes > this.maxBytes * 0.9) return this.running;
          if (have) { this.map.delete(v.key); this.map.set(v.key, have); } else this.request(v);
        }
      }
    }
    return this.running;
  }

  /** 준비된 소리가 있으면 틀고 true. 없으면 false (부른 쪽이 직접 합성) */
  play(ctx, out, v, t, vel) {
    const b = this.map.get(v.key);
    if (!b) return false;
    const s = ctx.createBufferSource();
    s.buffer = b;
    const g = ctx.createGain();
    g.gain.value = vel;
    s.connect(g).connect(out);
    // 샘플 경계에 맞춰야 고음이 흐려지지 않는다
    const at = Math.round(t * ctx.sampleRate) / ctx.sampleRate;
    if (v.row === 'chh' || v.row === 'ohh') chokeOpenHat(out, at);
    if (v.row === 'ohh') out._ohh = g;
    s.start(at);
    return true;
  }
}
