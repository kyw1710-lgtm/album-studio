// 보컬 녹음 데이터 관리: 저장(IndexedDB), 처리(잡음 제거·음정 보정) 요청, 재생용 버퍼
import { db } from './db.js';
import { SCALES } from './theory.js';
import { activeTake } from './engine.js';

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

  settingsKey(song, track) {
    const v = track.vocal || {};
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
      if (p && p.key === this.settingsKey(song, track)) return p.buffer;
    }
    return this.raw.get(take.id)?.buffer || null;
  }

  // 테이크를 현재 설정으로 처리해 둔다 (이미 됐으면 바로 끝)
  async ensure(song, track, take = activeTake(track)) {
    if (!take) return null;
    const key = this.settingsKey(song, track);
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
        const latest = nowTrack ? this.settingsKey(nowSong, nowTrack) : key;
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
