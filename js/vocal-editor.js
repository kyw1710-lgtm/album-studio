// 보컬 화면: 반주 들으며 녹음, 테이크 관리, 잡음 제거·음정 보정, 가사 프롬프터
import { h, icon, pushLayer, closeTop, openSheet, field, toast } from './dom.js';
import { segmentsWithBars, songBars, stepDur, activeTake } from './engine.js';
import { VOCAL_PRESETS } from './fx.js';
import { measureLatency } from './recorder.js';
import { uid, makeTrack } from './store.js';
import { VOICE_MODES, ROBOTS, voiceMode, guideTrack } from './vocals.js';
import { vocalToSectionNotes } from './transcribe.js';
import { tr as T } from './i18n.js';

const PX_PER_BAR = 30;
const DENOISE = ['끄기', '약하게', '보통', '강하게'];
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export class VocalEditor {
  constructor(app) {
    this.app = app; // { engine, store, vocals, recorder, stopPlayback, trackOptions, openLyrics, renderTransport }
    this.store = app.store;
    this.engine = app.engine;
    this.vocals = app.vocals;
    this.recorder = app.recorder;
    this.el = document.getElementById('vocal');
    this.trackId = null;
    this.startSeg = 0;
    this.recording = null;
    this.level = 0;
    app.vocals.onChange(() => { if (this.trackId) { this.renderStatus(); this.drawTimeline(); this.renderTakes(); } });
    this.recorder.onLevel = p => { this.level = Math.max(p, this.level * 0.85); };
  }

  get song() { return this.store.song; }
  get track() { return this.trackId ? this.song.tracks.find(t => t.id === this.trackId) : null; }

  open(trackId) {
    this.trackId = trackId;
    this.startSeg = Math.min(this.startSeg, Math.max(0, this.song.arrangement.length - 1));
    this.el.replaceChildren();
    this.build();
    this.el.classList.remove('hidden');
    pushLayer(() => this.hide());
    this.refresh();
    const tr = this.track;
    const take = activeTake(tr);
    if (take) this.vocals.ensure(this.song, tr, take).catch(() => {});
  }

  hide() {
    if (this.recording) this.stopRecording();
    this.trackId = null;
    this.el.classList.add('hidden');
    this.el.replaceChildren();
  }

  close() { return closeTop(); }

  build() {
    this.titleEl = h('b');
    const head = h('div', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': '뒤로', onclick: () => this.close() }, icon('back')),
      h('div', { class: 'ed-title' }, this.titleEl, h('small', {}, '보컬 녹음')),
      h('button', { class: 'small-play js-play', 'aria-label': '재생', onclick: () => this.playFromStart() }, icon('play')),
      h('button', { class: 'icon-btn', 'aria-label': '트랙 설정', onclick: () => this.app.trackOptions(this.trackId) }, icon('more')));

    this.canvas = h('canvas', { class: 'vt-canvas' });
    this.vPlayhead = h('div', { class: 'vt-playhead hidden' });
    this.timeline = h('div', { class: 'vt-scroll' }, h('div', { class: 'vt-inner' }, this.canvas, this.vPlayhead));
    this.canvas.addEventListener('click', e => this.onTimelineTap(e));

    this.prompter = h('div', { class: 'prompter' });
    this.recBtn = h('button', { class: 'rec-btn', 'aria-label': '녹음', onclick: () => this.toggleRecord() });
    this.meter = h('div', { class: 'meter' }, h('span'));
    this.recInfo = h('div', { class: 'rec-info' });
    this.startSel = h('select', { class: 'inp sm', 'aria-label': '녹음 시작 위치', onchange: e => { this.startSeg = +e.target.value; this.drawTimeline(); this.renderPrompter(); } });
    this.takesEl = h('div', { class: 'takes' });
    this.procEl = h('div');
    this.modeEl = h('div');
    this.statusEl = h('div', { class: 'proc-status' });

    const body = h('div', { class: 'vocal-body' },
      this.timeline,
      this.prompter,
      h('section', { class: 'card' },
        h('div', { class: 'rec-row' }, this.recBtn,
          h('div', { class: 'rec-side' },
            h('label', { class: 'mini-label' }, '시작 위치'), this.startSel,
            this.meter, this.recInfo)),
        h('p', { class: 'tip' }, '🎧 유선 이어폰을 끼고 녹음하세요. 스피커 소리가 마이크에 들어가면 반주가 같이 녹음돼요.'),
        this.recOptions = h('div')),
      h('section', { class: 'card' }, h('h4', {}, '목소리 방식'), this.modeEl, this.statusEl),
      h('section', { class: 'card' }, h('h4', {}, '테이크'), this.takesEl,
        h('button', { class: 'btn block', onclick: () => this.importFile() }, '다른 앱에서 녹음한 파일 가져오기')),
      h('button', {
        class: 'tile block accent', style: 'margin-top:10px',
        onclick: () => {
          if (!activeTake(this.track)) { toast('먼저 노래를 녹음해 주세요'); return; }
          this.app.openArrange(`vocal:${this.trackId}`);
        },
      }, h('b', {}, '✨ 내 노래에 맞춰 자동 편곡'), h('small', {}, '부른 음정을 악보로 옮기고, 어울리는 화음·베이스·드럼을 채워요')),
      h('section', { class: 'card' }, h('h4', {}, '보정'), this.procEl));
    this.el.append(head, body);
  }

  refresh() {
    if (!this.trackId) return;
    const tr = this.track;
    if (!tr) { this.close(); return; }
    this.titleEl.textContent = tr.name;
    const segs = segmentsWithBars(this.song, 'song');
    if (this.startSeg >= segs.length) this.startSeg = 0;
    const sd = stepDur(this.song.bpm);
    this.startSel.replaceChildren(...segs.map((s, i) =>
      h('option', { value: i, selected: i === this.startSeg }, `${i + 1}. ${s.sec.name} (${fmt(s.bar0 * 16 * sd)})`)));
    if (!segs.length) this.startSel.append(h('option', {}, '곡 구성이 비어 있어요'));
    this.renderRecButton();
    this.renderRecOptions();
    this.renderTakes();
    this.renderMode();
    this.renderProc();
    this.renderStatus();
    this.renderPrompter();
    this.drawTimeline();
    // 되돌리기 등으로 설정이 바뀌었으면 다시 처리한다
    const take = activeTake(tr);
    if (take && !this.recording && this.vocals.proc.has(take.id)) this.vocals.ensure(this.song, tr, take).catch(() => {});
  }

  // ── 타임라인 ──
  drawTimeline() {
    if (!this.canvas) return;
    const song = this.song;
    const tr = this.track;
    if (!tr) return;
    const segs = segmentsWithBars(song, 'song');
    const bars = Math.max(4, songBars(song));
    const w = bars * PX_PER_BAR + 24;
    const ht = 150;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${ht}px`;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(ht * dpr);
    const g = this.canvas.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = '#12151b';
    g.fillRect(0, 0, w, ht);
    const barSec = 16 * stepDur(song.bpm);
    const xOf = sec => (sec / barSec) * PX_PER_BAR;
    // 구간 띠
    segs.forEach((s, i) => {
      const x = s.bar0 * PX_PER_BAR;
      const ww = s.sec.bars * PX_PER_BAR;
      g.fillStyle = i === this.startSeg ? '#8b5cf655' : (i % 2 ? '#262b35' : '#1f232c');
      g.fillRect(x, 0, ww - 1, 20);
      g.fillStyle = '#cfd3dc';
      g.font = '11px system-ui, sans-serif';
      g.fillText(s.sec.name, x + 4, 14, ww - 6);
    });
    g.fillStyle = '#ffffff10';
    for (let b = 0; b <= bars; b++) g.fillRect(b * PX_PER_BAR, 20, 1, ht - 20);
    // 시작 위치 표시
    if (segs[this.startSeg]) {
      const x = segs[this.startSeg].bar0 * PX_PER_BAR;
      g.fillStyle = '#f05252';
      g.beginPath(); g.moveTo(x, 20); g.lineTo(x + 8, 20); g.lineTo(x, 30); g.fill();
      g.fillRect(x, 20, 2, ht - 20);
    }
    const take = activeTake(tr);
    if (!take) {
      g.fillStyle = '#8d95a7';
      g.font = '13px system-ui, sans-serif';
      g.fillText('아직 녹음이 없어요. 빨간 버튼을 눌러 녹음하세요.', 12, 90);
      return;
    }
    const start = take.offset + (take.nudge || 0) / 1000;
    const peaks = this.vocals.peaks(take.id, 50);
    const mid = 85;
    const amp = 50;
    if (peaks) {
      g.fillStyle = tr.color + 'aa';
      for (let i = 0; i < peaks.length; i++) {
        const x = xOf(start + i / 50);
        if (x < 0 || x > w) continue;
        const a = Math.min(1, peaks[i] * 2.5) * amp;
        g.fillRect(x, mid - a, Math.max(1, PX_PER_BAR / (barSec * 50)), a * 2);
      }
    }
    // 음정 곡선 (회색: 원래 음정, 색: 보정된 음정)
    const p = this.vocals.proc.get(take.id);
    if (p && p.f0) {
      const yOf = f => { const m = 69 + 12 * Math.log2(f / 440); return 140 - ((m - 45) / 36) * 110; };
      const draw = (arr, color, wd) => {
        g.strokeStyle = color;
        g.lineWidth = wd;
        g.beginPath();
        let on = false;
        for (let i = 0; i < arr.length; i++) {
          const f = arr[i];
          if (!f) { on = false; continue; }
          const x = xOf(start + p.offSec + i * p.hopSec);
          const y = yOf(f);
          if (on) g.lineTo(x, y); else g.moveTo(x, y);
          on = true;
        }
        g.stroke();
      };
      draw(p.f0, '#ffffff55', 1);
      if (p.corrected) draw(p.corrected, '#22d3ee', 1.5);
    }
  }

  onTimelineTap(e) {
    const r = this.canvas.getBoundingClientRect();
    const bar = (e.clientX - r.left) / PX_PER_BAR;
    const segs = segmentsWithBars(this.song, 'song');
    const i = segs.findIndex(s => bar >= s.bar0 && bar < s.bar0 + s.sec.bars);
    if (i >= 0) {
      this.startSeg = i;
      this.startSel.value = String(i);
      this.drawTimeline();
      this.renderPrompter();
    }
  }

  // ── 가사 프롬프터 ──
  renderPrompter(pos) {
    const segs = segmentsWithBars(this.song, 'song');
    let idx = this.startSeg;
    if (pos && !pos.countIn && pos.seg != null) idx = pos.seg;
    const cur = segs[idx];
    const next = segs[idx + 1];
    const key = `${idx}|${cur?.sec.lyrics}|${pos?.countIn ? pos.beat : ''}`;
    if (key === this.lastPrompt) return;
    this.lastPrompt = key;
    const count = pos?.countIn ? h('div', { class: 'count' }, String(4 - (pos.beat % 4))) : null;
    this.prompter.replaceChildren(
      ...(count ? [count] : []),
      h('div', { class: 'p-sec' }, cur ? cur.sec.name : '', next ? h('span', {}, ` → 다음: ${next.sec.name}`) : null),
      h('div', { class: 'p-lyrics' }, cur?.sec.lyrics?.trim() || h('span', { class: 'muted' }, '가사가 없어요. ')),
      h('button', { class: 'link', onclick: () => this.app.openLyrics() }, '가사 쓰기·고치기'));
  }

  // ── 녹음 ──
  renderRecButton() {
    this.recBtn.classList.toggle('on', !!this.recording);
    this.recBtn.replaceChildren(this.recording ? h('span', { class: 'sq' }) : h('span', { class: 'dot' }));
    const s = this.store.settings;
    const lat = s.latencyMs != null ? `${s.latencyMs}ms (측정값)` : '자동';
    this.recInfo.textContent = this.recording ? '녹음 중... 다시 누르면 멈춰요' : `카운트인 ${s.countIn}마디 · 싱크 보정 ${lat}`;
  }

  renderRecOptions() {
    const s = this.store.settings;
    const set = (k, v) => { this.store.updateState(st => { st.settings[k] = v; }, { render: false }); this.renderRecOptions(); this.renderRecButton(); };
    this.recOptions.replaceChildren(
      h('div', { class: 'opt-row' },
        h('span', {}, '카운트인'),
        h('div', { class: 'seg' }, [1, 2].map(n => h('button', { class: s.countIn === n ? 'on' : '', onclick: () => set('countIn', n) }, `${n}마디`)))),
      h('div', { class: 'opt-row' },
        h('span', {}, '녹음 중 메트로놈'),
        h('button', { class: 'toggle' + (s.metronome ? ' on' : ''), onclick: () => set('metronome', !s.metronome) }, s.metronome ? '켜짐' : '꺼짐')),
      h('div', { class: 'opt-row' },
        h('span', {}, '폰 자체 잡음 억제', h('small', {}, ' 주변이 아주 시끄러울 때만')),
        h('button', { class: 'toggle' + (s.phoneNs ? ' on' : ''), onclick: () => { set('phoneNs', !s.phoneNs); this.recorder.close(); } }, s.phoneNs ? '켜짐' : '꺼짐')),
      h('div', { class: 'opt-row' },
        h('span', {}, '녹음 싱크', h('small', {}, s.latencyMs != null ? ` ${s.latencyMs}ms` : ' 자동')),
        h('div', { class: 'seg' },
          h('button', { onclick: () => set('latencyMs', Math.max(0, (s.latencyMs ?? this.autoLatencyMs()) - 10)) }, '−10'),
          h('button', { onclick: () => set('latencyMs', (s.latencyMs ?? this.autoLatencyMs()) + 10) }, '+10'),
          h('button', { onclick: () => this.calibrate() }, '자동 측정'),
          s.latencyMs != null ? h('button', { onclick: () => set('latencyMs', null) }, '초기화') : null)));
  }

  autoLatencyMs() {
    const ctx = this.engine.ctx;
    const out = ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0.02;
    return Math.round((out + (this.recorder.isOpen ? this.recorder.inputLatency : 0.01)) * 1000);
  }

  async calibrate() {
    if (!confirm('이어폰을 빼고 스피커 소리를 키워 주세요. "딱" 소리 6번을 내서 마이크로 돌아오는 시간을 잴게요.')) return;
    try {
      this.app.stopPlayback();
      await this.engine.ensure();
      await this.recorder.open(this.engine.ctx, { phoneNs: false });
      toast('측정 중... 조용히 해 주세요');
      const ms = await measureLatency(this.engine, this.recorder);
      this.store.updateState(st => { st.settings.latencyMs = ms; }, { render: false });
      this.renderRecOptions();
      this.renderRecButton();
      toast(`측정 완료: ${ms}ms. 이제 이어폰을 끼고 녹음하세요`);
    } catch (e) {
      alert(e.message);
    }
  }

  async toggleRecord() {
    if (this.recording) { await this.stopRecording(); return; }
    const song = this.song;
    const tr = this.track;
    const segs = segmentsWithBars(song, 'song');
    if (!segs.length) { toast('곡 구성이 비어 있어요. 먼저 구간을 곡 구성에 넣어 주세요'); return; }
    await this.engine.ensure();
    try {
      await this.recorder.open(this.engine.ctx, { phoneNs: this.store.settings.phoneNs });
    } catch (e) {
      alert(e.name === 'NotAllowedError' ? '마이크 권한이 필요해요. 크롬 설정에서 이 사이트의 마이크를 허용해 주세요.' : `마이크를 열 수 없어요: ${e.message}`);
      return;
    }
    this.app.stopPlayback();
    await this.vocals.ensureSong(song).catch(() => {});
    const s = this.store.settings;
    this.recording = { startBar: segs[this.startSeg].bar0, bpm: song.bpm, trackId: tr.id };
    this.recorder.start();
    this.engine.play(() => this.store.song, () => ({ mode: 'song', metronome: s.metronome }), {
      startSeg: this.startSeg, countInBars: Math.max(1, s.countIn), loop: false, muteTrackId: tr.id,
    });
    this.renderRecButton();
  }

  async stopRecording() {
    const rec = this.recording;
    if (!rec || rec.stopping) return;
    rec.stopping = true;
    const ctx = this.engine.ctx;
    const songT0 = this.engine.songT0;
    this.engine.stop();
    const { data, startFrame, sr } = await this.recorder.stop();
    this.recording = null;
    this.renderRecButton();
    this.app.renderTransport();
    if (songT0 == null || data.length < sr * 0.8) { toast('녹음이 너무 짧아요'); return; }
    const s = this.store.settings;
    const L = s.latencyMs != null ? s.latencyMs / 1000 : (ctx.outputLatency || ctx.baseLatency || 0) + this.recorder.inputLatency;
    const barSec = 16 * stepDur(rec.bpm);
    const startT = startFrame / sr;
    const offset = startT - L - songT0 + rec.startBar * barSec;
    const noiseEnd = Math.max(0, Math.floor((songT0 + L - startT - 0.15) * sr));
    const tr0 = this.store.song.tracks.find(t => t.id === rec.trackId);
    if (!tr0) return;
    const take = {
      id: uid(), name: `테이크 ${(tr0.takes?.length || 0) + 1}`, offset, nudge: 0, bpm: rec.bpm,
      duration: data.length / sr, sr, noiseEnd, createdAt: Date.now(),
    };
    try {
      await this.vocals.saveRaw(take, data, sr);
    } catch (e) {
      alert('녹음을 저장하지 못했어요 (저장 공간 부족?): ' + e.message);
      return;
    }
    this.store.update(song => {
      const t = song.tracks.find(x => x.id === rec.trackId);
      t.takes.push(take);
      t.activeTake = take.id;
    });
    const tr = this.store.song.tracks.find(t => t.id === rec.trackId);
    this.vocals.ensure(this.store.song, tr, take).catch(e => toast('보정 실패: ' + e.message));
    toast('녹음했어요. 고른 방식대로 목소리를 다듬는 중이에요');
  }

  async playFromStart() {
    if (this.recording) return;
    if (this.engine.playing) { this.app.stopPlayback(); return; }
    await this.engine.ensure();
    await this.vocals.ensureSong(this.song).catch(() => {});
    this.engine.play(() => this.store.song, () => ({ mode: 'song', metronome: false }), { startSeg: this.startSeg, loop: false });
  }

  async importFile() {
    const inp = h('input', { type: 'file', accept: 'audio/*' });
    inp.onchange = async () => {
      const f = inp.files[0];
      if (!f) return;
      try {
        await this.engine.ensure();
        toast('파일을 읽는 중...');
        const buf = await this.engine.ctx.decodeAudioData(await f.arrayBuffer());
        const data = new Float32Array(buf.length);
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const d = buf.getChannelData(c);
          for (let i = 0; i < d.length; i++) data[i] += d[i] / buf.numberOfChannels;
        }
        const segs = segmentsWithBars(this.song, 'song');
        const bar0 = segs[this.startSeg]?.bar0 || 0;
        const take = {
          id: uid(), name: f.name.replace(/\.[^.]+$/, '').slice(0, 30), offset: bar0 * 16 * stepDur(this.song.bpm), nudge: 0,
          bpm: this.song.bpm, duration: data.length / buf.sampleRate, sr: buf.sampleRate, noiseEnd: 0, createdAt: Date.now(),
        };
        await this.vocals.saveRaw(take, data, buf.sampleRate);
        const tid = this.trackId;
        this.store.update(song => { const t = song.tracks.find(x => x.id === tid); t.takes.push(take); t.activeTake = take.id; });
        this.vocals.ensure(this.song, this.track, take).catch(() => {});
        toast(`'${segs[this.startSeg]?.sec.name || '처음'}' 위치에 넣었어요. 어긋나면 테이크 설정에서 위치를 조정하세요`);
      } catch (e) {
        alert('이 파일은 읽을 수 없어요: ' + e.message);
      }
    };
    inp.click();
  }

  // ── 테이크 목록 ──
  renderTakes() {
    const tr = this.track;
    if (!tr || !this.takesEl) return;
    const takes = tr.takes || [];
    if (!takes.length) { this.takesEl.replaceChildren(h('p', { class: 'sub' }, '녹음하면 여기에 쌓여요. 여러 번 불러보고 가장 좋은 것을 고르세요.')); return; }
    this.takesEl.replaceChildren(...takes.slice().reverse().map(k => {
      const on = k.id === tr.activeTake;
      const warn = k.bpm !== this.song.bpm ? h('small', { class: 'warn' }, ` · 녹음 때 ${k.bpm}BPM (지금과 달라요)`) : null;
      return h('div', { class: 'list-item' + (on ? ' current' : '') },
        h('button', {
          class: 'radio' + (on ? ' on' : ''), 'aria-label': '이 테이크 쓰기',
          onclick: () => {
            const tid = this.trackId;
            this.store.update(song => { song.tracks.find(t => t.id === tid).activeTake = k.id; });
            this.vocals.ensure(this.song, this.track, k).catch(() => {});
          },
        }),
        h('span', { class: 'grow' }, h('b', {}, k.name), h('br'), h('small', {}, `${fmt(k.duration)} · ${new Date(k.createdAt).toLocaleString(document.documentElement.lang === 'en' ? 'en-US' : 'ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`), warn),
        h('button', { class: 'icon-btn', 'aria-label': '이 테이크만 듣기', onclick: () => this.soloTake(k) }, icon('play')),
        h('button', { class: 'icon-btn', 'aria-label': '테이크 설정', onclick: () => this.takeSheet(k) }, icon('more')));
    }));
  }

  async soloTake(k) {
    await this.vocals.loadRaw(k.id);
    const tr = this.track;
    const buf = this.vocals.bufferFor(tr, k);
    if (!buf) return;
    this.app.stopPlayback();
    this.engine.playBuffer(buf);
    toast(`${k.name} 단독 재생 (${this.vocals.useRaw ? '원본' : '보정본'})`);
  }

  takeSheet(k) {
    const tid = this.trackId;
    openSheet(k.name, (body, api) => {
      const tr = this.store.song.tracks.find(t => t.id === tid);
      const take = tr?.takes.find(x => x.id === k.id);
      if (!take) return;
      const setK = (fn, opts) => this.store.update(song => fn(song.tracks.find(t => t.id === tid).takes.find(x => x.id === k.id)), opts);
      const nudgeLabel = h('span', { class: 'muted' }, `${take.nudge || 0}ms`);
      body.append(
        field('이름', h('input', { class: 'inp', value: take.name, maxlength: 30, onchange: e => setK(x => { x.name = e.target.value.trim() || x.name; }) })),
        field(h('span', {}, '박자 위치 미세 조정 · ', nudgeLabel),
          h('input', {
            type: 'range', min: -300, max: 300, step: 5, value: take.nudge || 0,
            oninput: e => { nudgeLabel.textContent = `${e.target.value}ms`; setK(x => { x.nudge = +e.target.value; }, { render: false, coalesce: `nudge:${k.id}` }); this.drawTimeline(); },
            onchange: () => this.store.emit(),
          }),
          h('p', { class: 'sub' }, '목소리가 반주보다 늦게 들리면 왼쪽(−), 빠르면 오른쪽(+)으로 옮기세요.')),
        h('button', {
          class: 'btn danger block',
          onclick: async () => {
            if (!confirm(`'${take.name}'을(를) 지울까요?`)) return;
            await api.close();
            this.store.update(song => {
              const t = song.tracks.find(x => x.id === tid);
              t.takes = t.takes.filter(x => x.id !== k.id);
              if (t.activeTake === k.id) t.activeTake = t.takes[t.takes.length - 1]?.id ?? null;
            });
            this.vocals.deleteTake(k.id);
          },
        }, icon('trash'), ' 테이크 지우기'));
    });
  }

  // ── 목소리 방식 ──
  renderMode() {
    const tr = this.track;
    if (!tr) return;
    const v = tr.vocal;
    const tid = this.trackId;
    const mode = voiceMode(tr);
    const setV = fn => {
      this.store.update(song => fn(song.tracks.find(t => t.id === tid).vocal));
      const take = activeTake(this.track);
      if (take) this.vocals.ensure(this.song, this.track, take).catch(() => {});
    };
    const items = [h('div', { class: 'voice-modes' }, Object.entries(VOICE_MODES).map(([k, m]) => h('button', {
      class: 'tile' + (mode === k ? ' on' : ''), 'aria-pressed': String(mode === k),
      onclick: () => { if (mode !== k) setV(x => { x.mode = k; if (k === 'natural') x.tuneOn = false; }); },
    }, h('b', {}, h('span', { class: 'vm-icon' }, m.icon), h('span', {}, m.name)), h('small', {}, m.desc))))];
    if (mode === 'robot') {
      items.push(field('로봇 종류', h('div', { class: 'seg wide' }, Object.entries(ROBOTS).map(([k, name]) =>
        h('button', { class: v.robot === k ? 'on' : '', onclick: () => setV(x => { x.robot = k; }) }, name)))));
    }
    if (mode === 'melody' || (mode === 'robot' && v.robot !== 'low')) {
      const cur = guideTrack(this.song, tr);
      const tracks = this.song.tracks.filter(t => t.type === 'inst');
      items.push(field('따라 부를 음', h('select', {
        class: 'inp', 'aria-label': '따라 부를 음', onchange: e => setV(x => { x.target = e.target.value || null; }),
      }, mode === 'robot' || !cur ? h('option', { value: '', selected: !cur }, '내가 부른 음 (키에 맞춤)') : null,
      tracks.map(t => h('option', { value: t.id, selected: cur?.id === t.id }, t.name)))));
      if (mode === 'melody' && !cur) items.push(h('p', { class: 'sub' }, '멜로디 트랙이 아직 없어서 부른 음을 키에 맞춰 드려요. 아래 버튼으로 악보를 꺼내면 음을 하나씩 고칠 수 있어요.'));
      items.push(field('높이', h('div', { class: 'seg wide' }, [[-1, '낮게'], [0, '내 목소리에 맞게'], [1, '높게']].map(([o, name]) =>
        h('button', { class: (v.octave || 0) === o ? 'on' : '', onclick: () => setV(x => { x.octave = o; }) }, name)))));
    }
    if (mode === 'melody') {
      items.push(field('느낌', h('input', {
        type: 'range', min: 0, max: 1, step: 0.05, value: 1 - v.human, 'aria-label': '느낌', style: `--c:${tr.color}`,
        onchange: e => setV(x => { x.human = Math.round((1 - e.target.value) * 100) / 100; }),
      }), h('div', { class: 'range-ends' }, h('span', {}, '자연스럽게'), h('span', {}, '또렷하게'))),
      h('button', { class: 'btn block', onclick: () => this.pullNotes() }, '🎼 부른 음을 악보로 꺼내 직접 고치기'));
    }
    this.modeEl.replaceChildren(...items);
  }

  // 부른 음정을 소리 없는 악보 트랙으로 옮기고, 목소리가 그 악보를 따라가게 한다
  async pullNotes() {
    const tid = this.trackId;
    const take = activeTake(this.track);
    if (!take) { toast('먼저 노래를 녹음해 주세요'); return; }
    try {
      const p = await this.vocals.ensure(this.song, this.track, take);
      const map = p?.f0 ? vocalToSectionNotes(this.song, take, p) : new Map();
      if (!map.size) { toast('노래에서 음정을 찾지 못했어요. 또렷하게 "아~" 또는 가사로 불러 주세요'); return; }
      let name = '';
      this.store.update(song => {
        const t = makeTrack('inst', 'piano', song.tracks);
        t.name = name = T('보컬 악보');
        for (let i = 2; song.tracks.some(x => x.name === t.name); i++) t.name = name = `${T('보컬 악보')} ${i}`;
        t.mute = true;
        t.role = 'vguide';
        song.tracks.push(t);
        for (const sec of song.sections) sec.data[t.id] = (map.get(sec.id) || []).map(n => ({ ...n, v: 0.8 }));
        song.tracks.find(x => x.id === tid).vocal.target = t.id;
      });
      this.vocals.ensure(this.song, this.track, take).catch(() => {});
      toast(`'${name}' 트랙을 만들었어요. 뒤로 가서 그 트랙의 음을 옮기면 목소리도 따라가요`);
    } catch (e) { toast('보정 실패: ' + e.message); }
  }

  // ── 보정 설정 ──
  renderProc() {
    const tr = this.track;
    if (!tr) return;
    const v = tr.vocal;
    const tid = this.trackId;
    const setV = (fn, process = true) => {
      this.store.update(song => fn(song.tracks.find(t => t.id === tid)));
      if (process) {
        const t = this.track;
        const take = activeTake(t);
        if (take) this.vocals.ensure(this.song, t, take).catch(() => {});
      }
    };
    const natural = voiceMode(tr) === 'natural';
    const robot = 1 - v.speed / 0.6;
    const strLabel = h('span', { class: 'muted' }, `${Math.round(v.strength * 100)}%`);
    const spdLabel = h('span', { class: 'muted' }, robot > 0.85 ? '로봇 효과' : robot > 0.5 ? '또렷하게' : '자연스럽게');
    this.procEl.replaceChildren(...[
      field('잡음 제거', h('div', { class: 'seg wide' }, DENOISE.map((l, i) =>
        h('button', { class: v.denoise === i ? 'on' : '', onclick: () => setV(t => { t.vocal.denoise = i; }) }, l)))),
      natural ? h('div', { class: 'opt-row' },
        h('span', {}, '음정 보정 (오토튠)', h('small', {}, ` 키: 곡 설정의 키·스케일 기준`)),
        h('button', { class: 'toggle' + (v.tuneOn ? ' on' : ''), onclick: () => setV(t => { t.vocal.tuneOn = !t.vocal.tuneOn; }) }, v.tuneOn ? '켜짐' : '꺼짐')) : null,
      natural && v.tuneOn ? field(h('span', {}, '보정 강도 · ', strLabel), h('input', {
        type: 'range', min: 0, max: 1, step: 0.05, value: v.strength, style: `--c:${tr.color}`,
        oninput: e => { strLabel.textContent = `${Math.round(e.target.value * 100)}%`; },
        onchange: e => setV(t => { t.vocal.strength = +e.target.value; }),
      })) : null,
      natural && v.tuneOn ? field(h('span', {}, '보정 속도 · ', spdLabel), h('input', {
        type: 'range', min: 0, max: 1, step: 0.05, value: robot, style: `--c:${tr.color}`,
        oninput: e => { const r = +e.target.value; spdLabel.textContent = r > 0.85 ? '로봇 효과' : r > 0.5 ? '또렷하게' : '자연스럽게'; },
        onchange: e => setV(t => { t.vocal.speed = Math.round((1 - +e.target.value) * 0.6 * 100) / 100; }),
      }), h('div', { class: 'range-ends' }, h('span', {}, '자연스럽게'), h('span', {}, '로봇'))) : null,
      field('보컬 사운드', h('div', { class: 'chips wrap' }, Object.entries(VOCAL_PRESETS).map(([k, p]) =>
        h('button', {
          class: 'chip' + (v.preset === k ? ' active' : ''),
          onclick: () => setV(t => { t.vocal.preset = k; t.reverb = p.reverb; t.delay = p.delay; }, false),
        }, p.name)))),
      h('div', { class: 'opt-row' },
        h('span', {}, '비교 듣기', h('small', {}, ' 보정 전 원본으로 재생')),
        h('button', {
          class: 'toggle' + (this.vocals.useRaw ? ' on' : ''),
          onclick: () => { this.vocals.useRaw = !this.vocals.useRaw; this.renderProc(); toast(this.vocals.useRaw ? '원본으로 들어요' : '보정본으로 들어요'); },
        }, this.vocals.useRaw ? '원본' : '보정본'))].filter(Boolean));
  }

  renderStatus() {
    const tr = this.track;
    if (!tr || !this.statusEl) return;
    const take = activeTake(tr);
    if (!take) { this.statusEl.replaceChildren(); return; }
    const st = this.vocals.status.get(take.id);
    if (st?.busy) {
      this.statusEl.replaceChildren(h('div', { class: 'progress' }, h('span', { style: `width:${Math.round(st.p * 100)}%` })),
        h('small', {}, `${st.label || '처리 중'}... ${Math.round(st.p * 100)}%`));
    } else if (st?.error) {
      this.statusEl.replaceChildren(h('small', { class: 'warn' }, `처리 실패: ${st.error}`));
    } else if (this.vocals.proc.get(take.id)?.key === this.vocals.settingsKey(this.song, tr)) {
      this.statusEl.replaceChildren(h('small', { class: 'ok' }, '✓ 준비 완료 · 재생하면 이 방식으로 들려요'));
    } else {
      this.statusEl.replaceChildren(h('small', { class: 'muted' }, '보정 준비 중...'));
    }
  }

  // 매 프레임
  tick(pos) {
    if (!this.trackId) return;
    if (this.recorder.isOpen) {
      const fill = this.meter.firstChild;
      const db = 20 * Math.log10(this.level || 1e-6);
      fill.style.width = `${Math.max(0, Math.min(100, (db + 60) / 60 * 100))}%`;
      fill.classList.toggle('hot', this.level > 0.9);
      this.level *= 0.92;
    }
    if (pos && pos.songStep != null) {
      this.vPlayhead.classList.remove('hidden');
      const x = (pos.songStep / 16) * PX_PER_BAR;
      this.vPlayhead.style.transform = `translateX(${x}px)`;
      const sc = this.timeline;
      if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = Math.max(0, x - 40);
    } else if (!pos || !pos.countIn) {
      this.vPlayhead.classList.add('hidden');
    }
    this.renderPrompter(pos);
  }
}
