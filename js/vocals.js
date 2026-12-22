// 보컬 녹음 데이터 관리: 저장(IndexedDB), 처리(잡음 제거·음정 보정) 요청, 재생용 버퍼
import { db } from './db.js';
import { SCALES } from './theory.js';
import { activeTake, segmentsWithBars, stepDur } from './engine.js';
import { pickMelody } from './arranger.js';

// 목소리 방식: 원하는 음으로 / 로봇 음성 / 내 목소리 그대로
export const VOICE_MODES = {
  melody: { icon: '🎯', name: '원하는 음으로', desc: '대충 불러도 멜로디 음에 맞춰 줘요' },
  robot: { icon: '🤖', name: '로봇 음성', desc: 'EDM에서 많이 쓰는 기계 목소리' },
  natural: { icon: '🎤', name: '내 목소리 그대로', desc: '부른 음 그대로, 잡음만 정리해요' },
};
export const ROBOTS = { vocoder: '보코더', tune: '강한 오토튠', low: '저음 로봇' };
export const voiceMode = track => (VOICE_MODES[track.vocal?.mode] ? track.vocal.mode : 'natural');

/** 목소리가 따라갈 악보 트랙. 고르지 않았으면 '원하는 음으로'는 멜로디 트랙, 로봇은 없음(부른 음) */
export function guideTrack(song, track) {
  const mode = voiceMode(track);
  if (mode === 'natural' || (mode === 'robot' && track.vocal.robot === 'low')) return null;
  const t = song.tracks.find(x => x.id === track.vocal.target && x.type === 'inst');
  if (t || mode === 'robot') return t || null;
  return pickMelody(song);
}

/** 악보의 음을 녹음 시작 기준 시각으로 옮긴다. 같은 때 여러 음이면 가장 높은 음만 */
export function guideNotes(song, track, take) {
  const g = guideTrack(song, track);
  if (!g) return [];
  const sd = stepDur(song.bpm);
  const start = take.offset + (take.nudge || 0) / 1000;
  const out = [];
  for (const { sec, bar0 } of segmentsWithBars(song, 'song')) {
    const by = new Map();
    for (const n of sec.data[g.id] || []) { const o = by.get(n.s); if (!o || n.p > o.p) by.set(n.s, n); }
    for (const n of by.values()) {
      const t0 = (bar0 * 16 + n.s) * sd - start;
      out.push({ t0: Math.round(t0 * 1000) / 1000, t1: Math.round((t0 + n.l * sd) * 1000) / 1000, m: n.p });
    }
  }
  out.sort((a, b) => a.t0 - b.t0);
  for (let i = 0; i + 1 < out.length; i++) out[i].t1 = Math.min(out[i].t1, out[i + 1].t0);
  return out.filter(n => n.t1 > 0 && n.t0 < take.duration);
}

let worker = null;
let jobId = 0;
const jobs = new Map();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./dsp-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = e => {
      const j = jobs.get(e.data.id);
      if (!j) return;
      if (e.data.progress != null) { j.onProgress?.(e.data.progress, e.data.label); return; }
      jobs.delete(e.data.id);
      if (e.data.ok) j.resolve(e.data.res); else j.reject(new Error(e.data.error));
    };
    worker.onerror = e => {
      for (const j of jobs.values()) j.reject(new Error(e.message || '처리 중 오류'));
      jobs.clear();
      worker = null;
    };
  }
  return worker;
}

export function runJob(msg, transfer = [], onProgress) {
  const id = ++jobId;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ ...msg, id }, transfer);
  });
}

function toBuffer(data, sr) {
  const b = new AudioBuffer({ length: Math.max(1, data.length), sampleRate: sr, numberOfChannels: 1 });
  b.copyToChannel(data, 0);
  return b;
}

export class VocalManager {
  constructor(store) {
    this.store = store;
    this.raw = new Map();       // takeId → { sr, data, buffer, peaks }
    this.proc = new Map();      // takeId → { key, buffer, f0, corrected, hopSec, offSec }
    this.status = new Map();    // takeId → { busy, p, label, error }
    this.running = new Map();   // takeId → promise
    this.listeners = new Set();
    this.useRaw = false;        // 원본/보정 비교
  }

  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  emit() { for (const f of this.listeners) f(); }

  settingsKey(song, track, take = activeTake(track)) {
    const v = track.vocal || {};
    const mode = voiceMode(track);
    if (mode !== 'natural') {
      const notes = take ? guideNotes(song, track, take).map(n => `${n.t0},${n.t1},${n.m}`).join(';') : '';
      return JSON.stringify([mode, v.denoise, mode === 'robot' ? v.robot : v.human, v.octave || 0, song.key, song.scale, notes]);
    }
    return JSON.stringify([v.denoise, v.tuneOn, v.tuneOn ? v.strength : 0, v.tuneOn ? v.speed : 0, song.key, song.scale]);
  }

  async saveRaw(take, data, sr) {
    await db.put('audio', `raw:${take.id}`, { sr, data });
    this.raw.set(take.id, { sr, data, buffer: toBuffer(data, sr) });
  }

  async loadRaw(takeId) {
    let r = this.raw.get(takeId);
    if (r) return r;
    const v = await db.get('audio', `raw:${takeId}`);
    if (!v) return null;
    r = { sr: v.sr, data: v.data, buffer: toBuffer(v.data, v.sr) };
    this.raw.set(takeId, r);
    return r;
  }

  // 화면에 그릴 파형 (작게 줄인 최대값 목록)
  peaks(takeId, perSec = 50) {
    const r = this.raw.get(takeId);
    if (!r) return null;
    if (r.peaks && r.peaksPerSec === perSec) return r.peaks;
    const step = Math.max(1, Math.round(r.sr / perSec));
    const n = Math.ceil(r.data.length / step);
    const p = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let m = 0;
      const e = Math.min(r.data.length, (i + 1) * step);
      for (let j = i * step; j < e; j++) { const a = Math.abs(r.data[j]); if (a > m) m = a; }
      p[i] = m;
    }
    r.peaks = p;
    r.peaksPerSec = perSec;
    return p;
  }

  // 재생에 쓸 버퍼: 처리된 것이 준비됐으면 그것, 아니면 원본
  bufferFor(track, take) {
    if (!take) return null;
    if (!this.useRaw) {
      const p = this.proc.get(take.id);
      const song = this.store.state.songs.find(s => s.tracks.includes(track)) || this.store.song;
      // 방식을 바꿨거나 악보를 고친 직후에는 새 처리가 끝날 때까지 직전 결과를 들려준다
      if (p && (voiceMode(track) !== 'natural' || p.key === this.settingsKey(song, track, take))) return p.buffer;
    }
    return this.raw.get(take.id)?.buffer || null;
  }

  // 테이크를 현재 설정으로 처리해 둔다 (이미 됐으면 바로 끝)
  async ensure(song, track, take = activeTake(track)) {
    if (!take) return null;
    const key = this.settingsKey(song, track, take);
    const cur = this.proc.get(take.id);
    if (cur && cur.key === key) return cur;
    const runKey = take.id + key;
    if (this.running.has(runKey)) return this.running.get(runKey);
    const p = (async () => {
      const raw = await this.loadRaw(take.id);
      if (!raw) return null;
      const stored = await db.get('audio', `proc:${take.id}`).catch(() => null);
      if (stored && stored.key === key) {
        const entry = { ...stored, buffer: toBuffer(stored.data, raw.sr) };
        this.proc.set(take.id, entry);
        this.emit();
        return entry;
      }
      this.status.set(take.id, { busy: true, p: 0, label: '준비 중' });
      this.emit();
      const v = track.vocal;
      const opts = {
        denoise: v.denoise, noiseEnd: take.noiseEnd || 0,
        mode: voiceMode(track), robot: v.robot, human: v.human, octave: v.octave || 0, notes: guideNotes(song, track, take),
        tuneOn: v.tuneOn, strength: v.strength, speed: v.speed,
        key: song.key, steps: (SCALES[song.scale] || SCALES.major).steps,
      };
      try {
        const data = raw.data.slice();
        const res = await runJob({ type: 'vocal', data, sr: raw.sr, opts }, [data.buffer], (pp, label) => {
          this.status.set(take.id, { busy: true, p: pp, label });
          this.emit();
        });
        const entry = { key, data: res.data, f0: res.f0, corrected: res.corrected, hopSec: res.hopSec, offSec: res.offSec };
        // 저장은 비동기로 나중에 복사되므로, AudioBuffer를 붙이기 전의 사본을 넘긴다
        db.put('audio', `proc:${take.id}`, { ...entry }).catch(() => {});
        entry.buffer = toBuffer(res.data, raw.sr);
        // 처리 도중 설정이 또 바뀌었을 수 있다: 이미 최신 설정 결과가 있으면 덮어쓰지 않는다
        const nowSong = this.store.state.songs.find(s => s.id === song.id);
        const nowTrack = nowSong?.tracks.find(t => t.id === track.id);
        const latest = nowTrack ? this.settingsKey(nowSong, nowTrack, nowTrack.takes.find(k => k.id === take.id) || take) : key;
        const have = this.proc.get(take.id);
        if (!(have && have.key === latest && key !== latest)) this.proc.set(take.id, entry);
        this.status.delete(take.id);
        this.emit();
        return entry;
      } catch (err) {
        this.status.set(take.id, { busy: false, error: err.message });
        this.emit();
        throw err;
      } finally {
        this.running.delete(runKey);
      }
    })();
    this.running.set(runKey, p);
    return p;
  }

  // 모든 보컬이 지금 설정대로 처리돼 있는지
  ready(song) {
    return song.tracks.every(t => {
      const take = t.type === 'vocal' && !t.mute && activeTake(t);
      return !take || this.useRaw || this.status.get(take.id)?.error || this.proc.get(take.id)?.key === this.settingsKey(song, t, take);
    });
  }

  // 노래 전체에 쓰이는 보컬을 모두 준비 (재생·내보내기 전에)
  async ensureSong(song) {
    const jobsList = [];
    for (const t of song.tracks) {
      if (t.type !== 'vocal') continue;
      const take = activeTake(t);
      if (take) jobsList.push(this.ensure(song, t, take).catch(() => null));
    }
    await Promise.all(jobsList);
  }

  async loadSong(song) {
    for (const t of song.tracks) {
      if (t.type !== 'vocal') continue;
      for (const k of t.takes || []) await this.loadRaw(k.id).catch(() => null);
      const take = activeTake(t);
      if (take) this.ensure(song, t, take).catch(() => null);
    }
    this.emit();
  }

  async deleteTake(takeId) {
    this.raw.delete(takeId);
    this.proc.delete(takeId);
    // 실제 파일은 되돌리기를 위해 남겨 두고, 다음에 앱을 열 때 안 쓰는 것만 정리한다
  }
}
