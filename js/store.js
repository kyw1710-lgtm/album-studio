// 곡 데이터 구조, 자동 저장(localStorage), 실행 취소/다시 실행, 설정, 음반
import { tr } from './i18n.js';
import { SCALES } from './theory.js';
import { INSTRUMENTS, DRUM_KITS } from './instruments.js';
import { VOCAL_PRESETS } from './fx.js';

const STORAGE_KEY = 'album-studio:v1';
const UNDO_LIMIT = 80;

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

export const TRACK_COLORS = ['#f97316', '#22d3ee', '#a78bfa', '#f472b6', '#34d399', '#facc15', '#60a5fa', '#fb7185'];

export const DEFAULT_VOCAL = {
  mode: 'natural', target: null, robot: 'vocoder', human: 0.6, octave: 0,
  denoise: 2, tuneOn: false, strength: 0.8, speed: 0.35, preset: 'natural',
};

export function makeTrack(type, instrument, existing = []) {
  const base = tr(type === 'drum' ? '드럼' : type === 'vocal' ? '보컬' : (INSTRUMENTS[instrument]?.name || '악기'));
  const names = new Set(existing.map(t => t.name));
  let name = base;
  for (let i = 2; names.has(name); i++) name = `${base} ${i}`;
  const used = new Set(existing.map(t => t.color));
  const color = TRACK_COLORS.find(c => !used.has(c)) || TRACK_COLORS[existing.length % TRACK_COLORS.length];
  const t = {
    id: uid(), name, type,
    instrument: type === 'inst' ? instrument : type,
    volume: type === 'drum' ? 0.85 : type === 'vocal' ? 0.9 : 0.75,
    pan: 0, mute: false, solo: false, color,
    reverb: type === 'drum' ? 0.04 : type === 'vocal' ? VOCAL_PRESETS.natural.reverb : 0.12,
    delay: 0, tone: 1,
  };
  if (type === 'drum') t.kit = 'basic';
  if (type === 'vocal') { t.takes = []; t.activeTake = null; t.vocal = { ...DEFAULT_VOCAL }; }
  return t;
}

function demoBeat(bars) {
  const n = [];
  for (let b = 0; b < bars; b++) {
    const o = b * 16;
    for (const s of [0, 8, 10]) n.push({ s: o + s, r: 'kick' });
    for (const s of [4, 12]) n.push({ s: o + s, r: 'snare' });
    for (let s = 0; s < 16; s += 2) n.push({ s: o + s, r: 'chh', v: s % 4 ? 0.55 : 0.9 });
  }
  return n;
}

export const DEFAULT_META = { artist: '', featuring: '', lyricist: '', composer: '', arranger: '', explicit: false, genre: '' };

export function createSong(name = tr('새 노래')) {
  const drum = makeTrack('drum', null, []);
  const bass = makeTrack('inst', 'bass', [drum]);
  const sec = { id: uid(), name: 'A', bars: 2, data: { [drum.id]: demoBeat(2) }, lyrics: '' };
  return {
    id: uid(), name, bpm: 96, key: 9, scale: 'minor', swing: 0,
    tracks: [drum, bass], sections: [sec], arrangement: [sec.id],
    master: { bass: 0, treble: 0, target: -14 },
    meta: { ...DEFAULT_META },
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);

export function normalizeSong(raw) {
  const s = { ...raw };
  s.id = s.id || uid();
  s.name = String(s.name || tr('이름 없는 노래'));
  s.bpm = Math.round(clamp(s.bpm, 50, 200, 96));
  s.key = Math.round(clamp(s.key, 0, 11, 0));
  if (!SCALES[s.scale]) s.scale = 'minor';
  s.swing = clamp(s.swing, 0, 100, 0);
  s.tracks = (Array.isArray(s.tracks) ? s.tracks : []).map((t, i) => {
    const type = ['drum', 'inst', 'vocal'].includes(t.type) ? t.type : 'inst';
    const n = {
      ...t,
      id: t.id || uid(),
      name: String(t.name || tr('트랙')),
      type,
      instrument: type === 'inst' ? (INSTRUMENTS[t.instrument] ? t.instrument : 'piano') : type,
      volume: clamp(t.volume, 0, 1, 0.75),
      pan: clamp(t.pan, -1, 1, 0),
      mute: !!t.mute, solo: !!t.solo,
      color: t.color || TRACK_COLORS[i % TRACK_COLORS.length],
      reverb: clamp(t.reverb, 0, 1, type === 'drum' ? 0.04 : 0.12),
      delay: clamp(t.delay, 0, 1, 0),
      tone: clamp(t.tone, 0, 1, 1),
      pump: clamp(t.pump, 0, 1, 0),
    };
    if (type === 'drum') n.kit = DRUM_KITS[t.kit] ? t.kit : 'basic';
    if (type === 'vocal') {
      n.takes = Array.isArray(t.takes) ? t.takes : [];
      n.activeTake = n.takes.find(x => x.id === t.activeTake) ? t.activeTake : (n.takes[0]?.id ?? null);
      n.vocal = { ...DEFAULT_VOCAL, ...(t.vocal || {}) };
    }
    return n;
  });
  s.sections = (Array.isArray(s.sections) ? s.sections : []).map(x => ({
    ...x,
    id: x.id || uid(),
    name: String(x.name || 'A'),
    bars: [1, 2, 4, 8].includes(x.bars) ? x.bars : 2,
    data: x.data && typeof x.data === 'object' ? x.data : {},
    lyrics: String(x.lyrics || ''),
  }));
  if (!s.sections.length) s.sections = [{ id: uid(), name: 'A', bars: 2, data: {}, lyrics: '' }];
  const ids = new Set(s.sections.map(x => x.id));
  s.arrangement = (Array.isArray(s.arrangement) ? s.arrangement : []).filter(id => ids.has(id));
  s.master = { bass: 0, treble: 0, target: -14, ...(s.master || {}) };
  s.meta = { ...DEFAULT_META, ...(s.meta || {}) };
  s.createdAt = s.createdAt || Date.now();
  s.updatedAt = s.updatedAt || Date.now();
  return s;
}

export const DEFAULT_SETTINGS = { metronome: false, countIn: 1, latencyMs: null, phoneNs: false };

export function createAlbum(title = tr('나의 첫 음반')) {
  return { id: uid(), title, artist: '', genre: '', releaseDate: '', label: '', songIds: [], coverKey: null, createdAt: Date.now() };
}

class Store {
  constructor() {
    this.state = null;
    this.subs = new Set();
    this.timer = null;
    this.undoStack = [];
    this.redoStack = [];
    this.lastKey = null;
    this.lastT = 0;
  }

  load() {
    let s = null;
    const raw = localStorage.getItem(STORAGE_KEY);
    try { s = JSON.parse(raw); } catch {
      // 읽을 수 없는 데이터를 새 노래로 덮어쓰지 않도록 따로 남겨 둔다
      try { localStorage.setItem(STORAGE_KEY + ':broken', raw); } catch { /* 공간 부족 */ }
    }
    if (!s || !Array.isArray(s.songs) || !s.songs.length) {
      const song = createSong(tr('첫 번째 노래'));
      s = { songs: [song], currentId: song.id };
    }
    s.songs = s.songs.map(normalizeSong);
    if (!s.songs.find(x => x.id === s.currentId)) s.currentId = s.songs[0].id;
    s.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
    s.albums = Array.isArray(s.albums) ? s.albums : [];
    if (!s.albums.length) s.albums.push(createAlbum());
    if (!s.albums.find(a => a.id === s.currentAlbumId)) s.currentAlbumId = s.albums[0].id;
    this.state = s;
    this.saveNow();
  }

  get song() { return this.state.songs.find(s => s.id === this.state.currentId); }
  get settings() { return this.state.settings; }
  get album() { return this.state.albums.find(a => a.id === this.state.currentAlbumId); }

  // history: false = 되돌리기에 남기지 않음, coalesce = 같은 키로 연달아 바꾸면 하나로 묶음 (슬라이더)
  update(fn, { render = true, history = true, coalesce = null } = {}) {
    if (history) this.snapshot(coalesce);
    fn(this.song);
    this.song.updatedAt = Date.now();
    this.save();
    if (render) this.emit();
  }

  // 곡이 아닌 설정·음반 변경 (되돌리기 대상 아님)
  updateState(fn, { render = true } = {}) {
    fn(this.state);
    this.save();
    if (render) this.emit();
  }

  snapshot(key) {
    const now = Date.now();
    if (key && key === this.lastKey && now - this.lastT < 1500) { this.lastT = now; return; }
    this.lastKey = key;
    this.lastT = now;
    this.undoStack.push(JSON.stringify(this.song));
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.onHistory?.();
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  replaceSong(json) {
    const s = normalizeSong(JSON.parse(json));
    const i = this.state.songs.findIndex(x => x.id === s.id);
    if (i >= 0) this.state.songs[i] = s;
  }

  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(JSON.stringify(this.song));
    this.replaceSong(this.undoStack.pop());
    this.lastKey = null;
    this.saveNow();
    this.emit();
    return true;
  }

  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(JSON.stringify(this.song));
    this.replaceSong(this.redoStack.pop());
    this.lastKey = null;
    this.saveNow();
    this.emit();
    return true;
  }

  clearHistory() { this.undoStack = []; this.redoStack = []; this.lastKey = null; }

  emit() { for (const f of this.subs) f(); }
  subscribe(f) { this.subs.add(f); }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), 400);
  }

  saveNow() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      this.saveFailed = false;
    } catch (e) {
      console.warn('저장 실패', e);
      if (!this.saveFailed) { this.saveFailed = true; this.onSaveError?.(); }
    }
  }

  flush() { if (this.timer) this.saveNow(); }

  setCurrent(id) {
    this.state.currentId = id;
    this.clearHistory();
    this.saveNow();
    this.emit();
  }

  addSong(song) {
    const names = new Set(this.state.songs.map(s => s.name));
    let name = tr('새 노래');
    for (let i = 2; names.has(name); i++) name = tr(`새 노래 ${i}`);
    const s = song || createSong(name);
    this.state.songs.push(s);
    this.state.currentId = s.id;
    this.clearHistory();
    this.saveNow();
    this.emit();
    return s;
  }

  deleteSong(id) {
    this.state.songs = this.state.songs.filter(s => s.id !== id);
    for (const a of this.state.albums) a.songIds = a.songIds.filter(x => x !== id);
    if (!this.state.songs.length) this.state.songs.push(createSong(tr('새 노래')));
    if (!this.state.songs.find(s => s.id === this.state.currentId)) this.state.currentId = this.state.songs[0].id;
    this.clearHistory();
    this.saveNow();
    this.emit();
  }

  // 모든 곡에서 쓰는 녹음 id (안 쓰는 녹음 정리용)
  usedTakeIds() {
    const ids = new Set();
    for (const s of this.state.songs) for (const t of s.tracks) for (const k of t.takes || []) ids.add(k.id);
    return ids;
  }

  exportJSON() {
    return JSON.stringify({ app: 'album-studio', version: 2, exportedAt: new Date().toISOString(), songs: this.state.songs, albums: this.state.albums }, null, 1);
  }

  importData(obj) {
    const songs = Array.isArray(obj?.songs) ? obj.songs : (obj?.tracks ? [obj] : null);
    if (!songs || !songs.length) throw new Error('음반 스튜디오 백업 파일이 아니에요');
    const ids = new Set(this.state.songs.map(s => s.id));
    const remap = new Map();
    for (const raw of songs) {
      const s = normalizeSong(raw);
      if (ids.has(s.id)) { const nid = uid(); remap.set(s.id, nid); s.id = nid; }
      ids.add(s.id);
      this.state.songs.push(s);
    }
    if (Array.isArray(obj.albums)) {
      const aids = new Set(this.state.albums.map(a => a.id));
      for (const a of obj.albums) {
        const al = { ...createAlbum(), ...a };
        if (aids.has(al.id)) al.id = uid();
        al.songIds = (al.songIds || []).map(id => remap.get(id) || id);
        this.state.albums.push(al);
      }
    }
    this.saveNow();
    this.emit();
    return songs.length;
  }
}

export const store = new Store();
