// 재생 엔진: 미리 앞서 음을 예약하는 스케줄러, 메트로놈·카운트인, 보컬 재생, 오프라인 렌더링
import { playDrum, INSTRUMENTS, prewarm } from './instruments.js';
import { midiToFreq } from './theory.js';
import { buildFx, buildChannel, updateChannel, buildMaster, updateMaster, channelTrim, stereoInput } from './fx.js';
import { VoiceBank, voiceOf } from './voices.js';

export { trackGain } from './fx.js';
export const STEPS_PER_BAR = 16;
export const stepDur = bpm => 60 / bpm / 4;

export function triggerNote(ctx, out, track, note, t, sd, bank = null) {
  const voice = bank && voiceOf(track, note, sd);
  if (voice) {
    if (bank.play(ctx, out, voice, t, note.v ?? (track.type === 'drum' ? 0.9 : 0.8))) return;
    if (bank.live) bank.request(voice); // 다음번부터는 만들어 둔 소리로
  }
  if (track.type === 'drum') {
    playDrum(ctx, out, note.r, t, note.v ?? 0.9, track.kit, (note.l || 16) * sd);
  } else if (track.type === 'inst') {
    const inst = INSTRUMENTS[track.instrument] || INSTRUMENTS.piano;
    inst.play(ctx, out, t, midiToFreq(note.p), note.l * sd, note.v ?? 0.8);
  }
}

// 재생할 구간 목록과 각 구간이 곡 전체에서 시작하는 마디
export function segmentsWithBars(song, mode, sectionId) {
  const full = [];
  let bar = 0;
  for (const id of song.arrangement) {
    const sec = song.sections.find(s => s.id === id);
    if (!sec) continue;
    full.push({ sec, bar0: bar });
    bar += sec.bars;
  }
  if (mode === 'section') {
    const sec = song.sections.find(s => s.id === sectionId) || song.sections[0];
    if (!sec) return [];
    const occ = full.find(f => f.sec.id === sec.id);
    return [{ sec, bar0: occ ? occ.bar0 : null }];
  }
  return full;
}

export function songBars(song) {
  return segmentsWithBars(song, 'song').reduce((a, s) => a + s.sec.bars, 0);
}

export function activeTake(track) {
  return (track.takes || []).find(x => x.id === track.activeTake) || null;
}

function metClick(ctx, dest, t, accent) {
  const o = ctx.createOscillator();
  o.type = 'square';
  o.frequency.value = accent ? 1760 : 1175;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.3 : 0.18, t + 0.001);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + 0.05);
}

function scheduleVocal(env, track, seg, t) {
  if (seg.bar0 == null || track.id === env.muteTrackId) return;
  const take = activeTake(track);
  if (!take) return;
  const buf = env.vocalSource && env.vocalSource(track, take);
  if (!buf) return;
  const barSec = 16 * env.sd;
  const segStart = seg.bar0 * barSec;
  const segEnd = segStart + seg.sec.bars * barSec;
  const ts = take.offset + (take.nudge || 0) / 1000;
  const from = Math.max(segStart, ts);
  const to = Math.min(segEnd, ts + buf.duration);
  if (to - from < 0.01) return;
  const src = env.ctx.createBufferSource();
  src.buffer = buf;
  src.connect(env.getOut(track));
  // 폰이 버벅여 예약이 늦었으면 늦은 만큼 건너뛰어 반주와 계속 맞게
  const at = t + (from - segStart);
  const late = Math.max(0, (env.now ?? at) - at);
  if (to - from - late < 0.01) return;
  src.start(at + late, from - ts + late, to - from - late);
  if (env.sources) env.sources.push(src);
}

function scheduleStep(env, seg, step, t) {
  const { ctx, song, sd } = env;
  const swing = step % 2 === 1 ? ((song.swing || 0) / 100) * sd * 0.5 : 0;
  // 사이드체인은 킥 소리가 안 들려도(음소거·솔로) 킥 박자를 따라 움직인다
  const kickHit = song.tracks.some(tr => tr.type === 'drum'
    && (seg.sec.data[tr.id] || []).some(n => n.s === step && (n.r === 'kick' || n.r === 'impact')));
  if (kickHit) {
    for (const tr of song.tracks) {
      if (!(tr.pump > 0) || tr.type !== 'inst' || !(seg.sec.data[tr.id] || []).length) continue;
      const g = env.getOut(tr).duck;
      if (!g) continue;
      const tt = Math.max(t + swing, env.now ?? 0);
      g.gain.setTargetAtTime(1 - Math.min(0.85, tr.pump), tt, 0.008);
      g.gain.setTargetAtTime(1, tt + 0.03, Math.max(0.03, sd * 1.1));
    }
  }
  // 이미 지나간 박자의 음은 울리지 않는다 (늦게 시작하면 소리가 중간부터 튀어나와 "틱" 한다)
  const late = env.now != null ? env.now - (t + swing) : 0;
  const at = late > 0 ? env.now : t + swing;
  for (const track of song.tracks) {
    if (track.type === 'vocal') {
      if (step === 0) scheduleVocal(env, track, seg, t);
      continue;
    }
    if (late > 0.04) continue;
    const notes = seg.sec.data[track.id];
    if (!notes || !notes.length) continue;
    let out = null;
    for (const n of notes) {
      if (n.s !== step) continue;
      out = out || env.getOut(track);
      triggerNote(ctx, out, track, n, at, sd, env.bank);
    }
  }
}

export class Engine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.session = null;
    this.playing = false;
    this.queue = [];
    this.timer = null;
    this.onStateChange = null;
    this.onEnded = null;
    this.vocalSource = null;
    this.songT0 = null;
  }

  async ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = buildMaster(this.ctx, {}, true);
    }
    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch { /* 사용자 동작 후 다시 시도됨 */ }
    }
    return this.ctx;
  }

  getOut(song, track) {
    const s = this.session;
    let c = s.channels.get(track.id);
    if (!c) {
      c = buildChannel(this.ctx, s.bus, s.fx, song, track);
      s.channels.set(track.id, c);
    }
    return c.input;
  }

  syncMix(song) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    updateMaster(this.master, song.master || {}, now);
    const s = this.session;
    if (!s) return;
    s.fx.setBpm(song.bpm, now);
    for (const t of song.tracks) {
      const c = s.channels.get(t.id);
      if (!c) continue;
      if (t.type === 'vocal' && c.preset !== (t.vocal?.preset || 'natural')) {
        // 보컬 사운드가 바뀌면 다음 구간부터 새 체인으로 (지금 소리는 그대로 끝까지)
        c.vol.gain.setTargetAtTime(0, now + 0.05, 0.02);
        s.channels.delete(t.id);
        continue;
      }
      updateChannel(c, song, t, now);
    }
  }

  // start: { startSeg, countInBars, loop, muteTrackId }
  play(getSong, getOpts, start = {}) {
    if (!this.ctx) return;
    this.stop(true);
    const song = getSong();
    prewarm(this.ctx, song);
    if (!this.bank) { this.bank = new VoiceBank(this.ctx.sampleRate); this.bank.live = true; }
    const opts = getOpts();
    this.bank.warm(song, segmentsWithBars(song, opts.mode, opts.sectionId), stepDur(song.bpm));
    const bus = this.ctx.createGain();
    bus.connect(this.master.input);
    this.session = { bus, fx: buildFx(this.ctx, bus, song.bpm), channels: new Map(), sources: [] };
    this.getSong = getSong;
    this.getOpts = getOpts;
    this.start = { startSeg: 0, countInBars: 0, loop: true, muteTrackId: null, ...start };
    this.pos = { seg: this.start.startSeg || 0, step: 0 };
    this.countIn = (this.start.countInBars || 0) * 16;
    this.nextTime = this.ctx.currentTime + 0.1;
    this.songT0 = null;
    this.songT0Bar = 0;
    this.endAt = null;
    this.playing = true;
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
    this.onStateChange?.();
  }

  stop(silent = false) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const was = this.playing;
    this.playing = false;
    this.queue = [];
    const s = this.session;
    if (s) {
      const now = this.ctx.currentTime;
      s.bus.gain.setTargetAtTime(0, now, 0.03);
      for (const src of s.sources) { try { src.stop(now + 0.15); } catch { /* 이미 끝남 */ } }
      setTimeout(() => { try { s.bus.disconnect(); } catch { /* 무시 */ } }, 500);
    }
    this.session = null;
    if (was && !silent) this.onStateChange?.();
  }

  tick() {
    const ctx = this.ctx;
    const song = this.getSong();
    const opts = this.getOpts();
    const segs = segmentsWithBars(song, opts.mode, opts.sectionId);
    if (!segs.length) { this.stop(); this.onEnded?.(); return; }
    if (this.endAt != null) {
      if (ctx.currentTime > this.endAt + 0.05) { this.stop(); this.onEnded?.(); }
      return;
    }
    const sd = stepDur(song.bpm);
    if (this.nextTime < ctx.currentTime - 2) this.nextTime = ctx.currentTime + 0.02;
    // 0.25초 앞까지 미리 예약: 휴대폰이 잠깐 버벅여도 소리가 끊기거나 튀지 않게
    const horizon = ctx.currentTime + 0.25;
    const env = {
      ctx, song, sd, bank: this.bank, now: ctx.currentTime + 0.005,
      getOut: tr => this.getOut(song, tr),
      vocalSource: this.vocalSource,
      muteTrackId: this.start.muteTrackId,
      sources: this.session.sources,
    };
    let guard = 0;
    while (this.nextTime < horizon && guard++ < 256) {
      if (this.countIn > 0) {
        const k = this.start.countInBars * 16 - this.countIn;
        if (k % 4 === 0) metClick(ctx, this.session.bus, this.nextTime, k % 16 === 0);
        this.queue.push({ time: this.nextTime, countIn: true, step: k, beat: Math.floor(k / 4) });
        this.countIn--;
        this.nextTime += sd;
        continue;
      }
      if (this.pos.seg >= segs.length) {
        if (!this.start.loop && opts.mode === 'song') { this.endAt = this.nextTime; break; }
        this.pos.seg = 0;
      }
      const seg = segs[this.pos.seg];
      if (this.pos.step >= seg.sec.bars * 16) { this.pos.step = 0; this.pos.seg++; continue; }
      if (this.songT0 == null) { this.songT0 = this.nextTime; this.songT0Bar = seg.bar0 ?? 0; }
      if (opts.metronome && this.pos.step % 4 === 0) metClick(ctx, this.session.bus, this.nextTime, this.pos.step % 16 === 0);
      scheduleStep(env, seg, this.pos.step, this.nextTime);
      this.queue.push({
        time: this.nextTime, sectionId: seg.sec.id, step: this.pos.step, seg: this.pos.seg,
        songStep: seg.bar0 == null ? null : seg.bar0 * 16 + this.pos.step,
      });
      this.pos.step++;
      this.nextTime += sd;
    }
    const cutoff = ctx.currentTime - 0.5;
    while (this.queue.length > 2 && this.queue[0].time < cutoff) this.queue.shift();
    if (this.session.sources.length > 200) this.session.sources.splice(0, 100);
  }

  // 지금 스피커에서 들리고 있는 위치
  position() {
    if (!this.playing || !this.ctx) return null;
    const now = this.ctx.currentTime - (this.ctx.outputLatency || 0);
    let cur = null;
    for (const q of this.queue) {
      if (q.time <= now) cur = q;
      else break;
    }
    return cur;
  }

  // 연주 입력용: 사용자가 들은 소리 기준으로 가장 가까운 칸
  nearestStep() {
    if (!this.playing || !this.ctx) return null;
    const heard = this.ctx.currentTime - (this.ctx.outputLatency || 0);
    let best = null;
    for (const q of this.queue) {
      if (q.countIn) continue;
      if (!best || Math.abs(q.time - heard) < Math.abs(best.time - heard)) best = q;
    }
    return best;
  }

  // 편집 중 바로 들어보기 (음소거된 트랙도 들림)
  async preview(song, track, note) {
    await this.ensure();
    const ctx = this.ctx;
    const g = stereoInput(ctx, Math.max(track.volume * track.volume, 0.3) * channelTrim(track));
    const p = ctx.createStereoPanner();
    p.pan.value = track.pan || 0;
    g.connect(p).connect(this.master.input);
    const n = track.type === 'drum' ? note : { ...note, l: Math.min(note.l || 2, 4) };
    triggerNote(ctx, g, track, n, ctx.currentTime + 0.01, stepDur(song.bpm));
    setTimeout(() => { try { g.disconnect(); p.disconnect(); } catch { /* 무시 */ } }, 4000);
  }

  // 보컬 테이크 하나만 듣기
  async playBuffer(buf, onEnd) {
    await this.ensure();
    this.stopBuffer();
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.master.input);
    src.onended = () => { if (this.solo === src) { this.solo = null; onEnd?.(); } };
    src.start();
    this.solo = src;
  }

  stopBuffer() {
    if (this.solo) { try { this.solo.stop(); } catch { /* 무시 */ } this.solo = null; }
  }

  // 녹음 싱크 측정용 클릭
  clickAt(t) {
    metClick(this.ctx, this.master.input, t, true);
  }
}

// 곡 전체를 파일로 만들기 위한 오프라인 렌더링
export async function renderSong(song, { mode = 'song', sectionId, vocalSource, sampleRate = 44100, raw = false, bank = new VoiceBank(sampleRate) } = {}) {
  let segs = segmentsWithBars(song, mode, sectionId);
  if (!segs.length) segs = [{ sec: song.sections[0], bar0: 0 }];
  const sd = stepDur(song.bpm);
  const steps = segs.reduce((a, s) => a + s.sec.bars * 16, 0);
  const seconds = steps * sd + 4;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  prewarm(ctx, song);
  await bank.warm(song, segs, sd);
  // raw: 마스터를 거치지 않은 소리 (자동 믹싱에서 트랙 크기를 잴 때)
  const master = raw ? { input: ctx.createGain() } : buildMaster(ctx, song.master || {});
  if (raw) master.input.connect(ctx.destination);
  const fx = buildFx(ctx, master.input, song.bpm);
  const chans = new Map();
  const env = {
    ctx, song, sd, vocalSource, bank,
    getOut: tr => {
      let c = chans.get(tr.id);
      if (!c) { c = buildChannel(ctx, master.input, fx, song, tr); chans.set(tr.id, c); }
      return c.input;
    },
  };
  // 음을 한꺼번에 다 만들어 두면 노드 수만 개가 처음부터 연결돼 긴 곡일수록 기하급수로 느려진다.
  // 2초씩 끊어서, 렌더링이 그 지점에 오면 다음 2초 분량만 만든다.
  const items = [];
  let t = 0.05;
  for (const seg of segs) {
    for (let s = 0; s < seg.sec.bars * 16; s++) { items.push([seg, s, t]); t += sd; }
  }
  const CHUNK = 2;
  let idx = 0;
  const feed = until => {
    while (idx < items.length && items[idx][2] < until) {
      const [seg, s, tt] = items[idx++];
      scheduleStep(env, seg, s, tt);
    }
  };
  feed(CHUNK + 0.5);
  for (let at = CHUNK; at < t; at += CHUNK) {
    ctx.suspend(at).then(() => { feed(at + CHUNK + 0.5); ctx.resume(); });
  }
  return ctx.startRendering();
}
