// 트랙 편집 화면: 드럼은 스텝 격자, 악기는 피아노롤
import { h, icon, pushLayer, closeTop, openSheet, field, toast } from './dom.js';
import { DRUM_ROWS, INSTRUMENTS, BASS_INSTRUMENTS } from './instruments.js';
import {
  inScale, noteName, chordFrom, DOREMI, BLACK_KEYS, PROGRESSIONS, CHORD_STYLES, BASS_STYLES,
  layoutProgression, chordNotes, bassNotes, guessChords, chordName, SCALES,
} from './theory.js';
import { connectMidi, DRUM_FROM_NOTE } from './midi.js';

const LEN_OPTIONS = [[1, '16분'], [2, '8분'], [4, '1박'], [8, '2박'], [16, '1마디']];
const VEL_OPTIONS = [[1, '강'], [0.7, '중'], [0.42, '약']];
const LOW = 24, HIGH = 96;
const LABEL_W = 64, HEAD_H = 28;

const ALL16 = Array.from({ length: 16 }, (_, i) => i);
const PRESETS = [
  { name: '팝 / 록', desc: '가장 기본적인 8비트', rows: { kick: [0, 8, 10], snare: [4, 12], chh: [0, 2, 4, 6, 8, 10, 12, 14] } },
  { name: '힙합', desc: '느긋한 붐뱁 느낌', rows: { kick: [0, 3, 10], snare: [4, 12], chh: [0, 2, 4, 6, 8, 10, 12], ohh: [14] } },
  { name: '하우스 / 댄스', desc: '쿵쿵쿵쿵 네 박 킥', rows: { kick: [0, 4, 8, 12], clap: [4, 12], ohh: [2, 6, 10, 14] } },
  { name: '트랩', desc: '잘게 쪼갠 하이햇', rows: { kick: [0, 7, 10], clap: [8], chh: ALL16 } },
  { name: '발라드', desc: '차분하고 여유롭게', rows: { kick: [0, 10], rim: [4, 12], chh: [0, 4, 8, 12] } },
  { name: '레게톤', desc: '쿵-짝짝 라틴 리듬', rows: { kick: [0, 4, 8, 12], snare: [3, 6, 11, 14], chh: [0, 2, 4, 6, 8, 10, 12, 14] } },
];
const FILLS = [['clear', '지움'], ['beat', '1박'], ['back', '2·4박'], ['8th', '8분'], ['16th', '16분']];
const fillTest = {
  clear: () => false, beat: s => s % 4 === 0, back: s => s % 8 === 4, '8th': s => s % 2 === 0, '16th': () => true,
};
// 8분 하이햇은 박마다 세게, 사이는 약하게 해야 자연스럽다
const fillVel = (kind, s) => (kind === '8th' || kind === '16th') && s % 4 !== 0 ? 0.6 : 0.9;

export class Editor {
  constructor(app) {
    this.app = app; // { engine, store, getSection, togglePlay, trackOptions, setSection, undo, redo }
    this.engine = app.engine;
    this.store = app.store;
    this.el = document.getElementById('editor');
    this.trackId = null;
    this.len = 2;
    this.vel = 1;
    this.mode = 'draw';
    this.scaleOnly = true;
    this.chord = false;
    this.live = false;
    this.liveRec = false;
    this.liveOct = 4;
    this.structKey = '';
    this.lastStep = undefined;
  }

  get song() { return this.store.song; }
  get track() { return this.trackId ? this.song.tracks.find(t => t.id === this.trackId) : null; }
  get isDrum() { return this.track?.type === 'drum'; }
  getSection() { return this.app.getSection(); }

  open(trackId) {
    this.trackId = trackId;
    this.structKey = '';
    this.mode = 'draw';
    this.live = false;
    this.liveRec = false;
    const inst = INSTRUMENTS[this.track?.instrument];
    this.liveOct = inst ? Math.floor(inst.center / 12) - 1 : 4;
    this.el.replaceChildren();
    this.buildShell();
    this.el.classList.remove('hidden');
    pushLayer(() => this.hide());
    this.refresh();
    requestAnimationFrame(() => this.scrollToContent());
  }

  hide() {
    this.trackId = null;
    this.playhead = null;
    this.el.classList.add('hidden');
    this.el.replaceChildren();
  }

  close() { return closeTop(); }

  buildShell() {
    this.titleEl = h('b');
    this.subEl = h('small');
    this.secSelect = h('select', { 'aria-label': '구간 선택', onchange: e => this.app.setSection(e.target.value) });
    const head = h('div', { class: 'ed-head' },
      h('button', { class: 'icon-btn', 'aria-label': '뒤로', onclick: () => this.close() }, icon('back')),
      h('div', { class: 'ed-title' }, this.titleEl, this.subEl),
      this.secSelect,
      h('button', { class: 'small-play js-play', 'aria-label': '재생', onclick: () => this.app.togglePlay() }, icon('play')),
      h('button', { class: 'icon-btn', 'aria-label': '트랙 설정', onclick: () => this.app.trackOptions(this.trackId) }, icon('more')));
    this.scroll = h('div', { class: 'roll-scroll' });
    this.livePanel = h('div', { class: 'live-panel hidden' });
    this.foot = h('div', { class: 'ed-foot' });
    this.el.append(head, this.scroll, this.livePanel, this.foot);
    this.renderFoot();
  }

  refresh() {
    if (!this.trackId) return;
    const tr = this.track;
    if (!tr) { this.close(); return; }
    const sec = this.getSection();
    this.titleEl.textContent = tr.name;
    this.subEl.textContent = tr.type === 'drum' ? '드럼 세트' : (INSTRUMENTS[tr.instrument]?.name || '');
    this.secSelect.replaceChildren(...this.song.sections.map(s =>
      h('option', { value: s.id, selected: s.id === sec.id }, `${s.name} · ${s.bars}마디`)));
    this.renderGrid();
    this.renderUndo();
  }

  renderUndo() {
    this.el.querySelectorAll('.js-undo').forEach(b => { b.disabled = !this.store.canUndo; });
    this.el.querySelectorAll('.js-redo').forEach(b => { b.disabled = !this.store.canRedo; });
  }

  pitchRows(sec) {
    const { key, scale } = this.song;
    const used = new Set((sec.data[this.trackId] || []).map(n => n.p));
    const rows = [];
    for (let p = HIGH; p >= LOW; p--) {
      const ins = inScale(p, key, scale);
      if (this.scaleOnly && !ins && !used.has(p)) continue;
      rows.push({
        key: p, p, label: noteName(p), sub: DOREMI[p % 12],
        black: BLACK_KEYS.has(p % 12), root: ((p - key) % 12 + 12) % 12 === 0, out: !ins,
      });
    }
    return rows;
  }

  renderGrid() {
    const tr = this.track;
    const sec = this.getSection();
    const cols = sec.bars * 16;
    const drum = tr.type === 'drum';
    const rows = drum ? DRUM_ROWS.map(r => ({ key: r.id, label: r.name })) : this.pitchRows(sec);
    const chords = !drum && sec.chords ? sec.chords.map(c => `${c.s}:${c.rootPc}:${c.ints.join('.')}`).join(',') : '';
    const key = [drum, cols, tr.color, this.song.key, rows.map(r => r.key).join(','), chords].join('|');
    if (key !== this.structKey) {
      this.structKey = key;
      this.buildGrid(rows, cols, drum, sec);
    }
    this.renderNotes();
  }

  buildGrid(rows, cols, drum, sec) {
    const cw = drum ? 42 : 36;
    const ch = drum ? 46 : 30;
    Object.assign(this, { cw, ch, rows, cols });
    this.rowIndex = new Map(rows.map((r, i) => [r.key, i]));
    const tr = this.track;

    const chordAt = new Map();
    if (!drum && sec.chords) for (const c of sec.chords) chordAt.set(c.s, chordName(c.rootPc, c.ints));
    const head = h('div', { class: 'roll-head' }, Array.from({ length: cols }, (_, s) => {
      const cn = chordAt.get(s);
      if (cn) return h('span', { class: 'chord' + (s % 16 === 0 ? ' bar' : '') }, cn);
      return h('span', { class: s % 16 === 0 ? 'bar' : '' }, s % 16 === 0 ? String(s / 16 + 1) : (s % 4 === 0 ? '·' : ''));
    }));
    const labels = h('div', { class: 'roll-labels' }, rows.map(r =>
      h('button', {
        class: [r.black && 'black', r.root && 'root', r.out && 'out'].filter(Boolean).join(' '),
        onclick: () => this.previewRow(r),
      }, r.label, r.sub ? h('small', {}, r.sub) : null)));
    const rowsEl = h('div', { class: 'roll-rows' }, rows.map(r =>
      h('div', { class: drum ? 'drow' : [r.black ? 'black' : 'white', r.root && 'root'].filter(Boolean).join(' ') })));
    this.notesEl = h('div', { class: 'roll-notes' });
    this.playhead = h('div', { class: 'playhead hidden' });
    const body = h('div', {
      class: 'roll-body' + (drum ? ' drum' : ''),
      style: `width:${cols * cw}px;height:${rows.length * ch}px`,
    }, rowsEl, h('div', { class: 'roll-lines' }), this.notesEl, this.playhead);
    body.addEventListener('click', e => this.onBodyClick(e, body));
    this.body = body;
    const inner = h('div', {
      class: 'roll-inner',
      style: `--cw:${cw}px;--ch:${ch}px;--lw:${LABEL_W}px;--hh:${HEAD_H}px;--c:${tr.color}`,
    }, h('div', { class: 'roll-corner' }), head, labels, body);
    this.scroll.replaceChildren(inner);
    this.lastStep = undefined;
  }

  renderNotes() {
    const tr = this.track;
    const notes = this.getSection().data[tr.id] || [];
    const { cw, ch, cols } = this;
    const edit = this.mode === 'edit' && tr.type === 'inst';
    const els = [];
    notes.forEach((n, i) => {
      if (n.s >= cols) return;
      if (tr.type === 'drum') {
        const ri = this.rowIndex.get(n.r);
        if (ri == null) return;
        els.push(h('div', { class: 'pad-on', style: `left:${n.s * cw}px;top:${ri * ch}px;opacity:${0.35 + 0.65 * (n.v ?? 0.9)}` }));
      } else {
        const ri = this.rowIndex.get(n.p);
        if (ri == null) return;
        const w = Math.min(n.l, cols - n.s) * cw;
        const el = h('div', {
          class: 'note' + (edit ? ' editable' : ''),
          style: `left:${n.s * cw + 1}px;top:${ri * ch}px;width:${w - 2}px`,
        }, w > 44 ? noteName(n.p) : '');
        if (edit) el.addEventListener('pointerdown', e => this.startDrag(e, el, i));
        els.push(el);
      }
    });
    this.notesEl.replaceChildren(...els);
  }

  // ── 끌어서 옮기기 / 길이 바꾸기 (편집 모드) ──
  startDrag(e, el, index) {
    e.preventDefault();
    e.stopPropagation();
    const sec = this.getSection();
    const n = (sec.data[this.trackId] || [])[index];
    if (!n) return;
    const rect = el.getBoundingClientRect();
    const resize = e.clientX - rect.left > Math.max(rect.width * 0.65, rect.width - 22);
    const st = { x: e.clientX, y: e.clientY, s: n.s, l: n.l, ri: this.rowIndex.get(n.p), ds: 0, dr: 0, dl: 0, moved: false };
    try { el.setPointerCapture(e.pointerId); } catch { /* 캡처가 안 되는 환경 */ }
    el.classList.add('dragging');
    let lastPitch = n.p;
    const move = ev => {
      const dx = Math.round((ev.clientX - st.x) / this.cw);
      const dy = Math.round((ev.clientY - st.y) / this.ch);
      if (dx || dy) st.moved = true;
      if (resize) {
        st.dl = Math.max(1 - st.l, Math.min(this.cols - st.s - st.l, dx));
        el.style.width = `${(st.l + st.dl) * this.cw - 2}px`;
      } else {
        st.ds = Math.max(-st.s, Math.min(this.cols - st.s - st.l, dx));
        st.dr = Math.max(-st.ri, Math.min(this.rows.length - 1 - st.ri, dy));
        el.style.left = `${(st.s + st.ds) * this.cw + 1}px`;
        el.style.top = `${(st.ri + st.dr) * this.ch}px`;
        const p = this.rows[st.ri + st.dr].p;
        if (p !== lastPitch) { lastPitch = p; el.textContent = el.offsetWidth > 44 ? noteName(p) : ''; this.engine.preview(this.song, this.track, { p, l: 1 }); }
      }
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (!st.moved) { this.renderNotes(); toast('끌면 옮겨지고, 오른쪽 끝을 끌면 길이가 바뀌어요'); return; }
      const secId = sec.id;
      this.store.update(song => {
        const s2 = song.sections.find(s => s.id === secId);
        const nn = s2.data[this.trackId][index];
        if (!nn) return;
        if (resize) nn.l = st.l + st.dl;
        else { nn.s = st.s + st.ds; nn.p = this.rows[st.ri + st.dr].p; }
      });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  onBodyClick(e, body) {
    if (this.mode === 'edit' && !this.isDrum) return;
    const r = body.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left) / this.cw);
    const ri = Math.floor((e.clientY - r.top) / this.ch);
    if (col < 0 || col >= this.cols || ri < 0 || ri >= this.rows.length) return;
    const row = this.rows[ri];
    const tr = this.track;
    const secId = this.getSection().id;
    const cols = this.cols;
    const quiet = this.engine.playing;

    if (tr.type === 'drum') {
      let added = false;
      const vel = this.vel;
      this.store.update(song => {
        const sec = song.sections.find(s => s.id === secId);
        const arr = (sec.data[tr.id] ||= []);
        const i = arr.findIndex(n => n.s === col && n.r === row.key);
        if (i >= 0) {
          if (Math.abs((arr[i].v ?? 0.9) - vel) < 0.08 || (vel === 1 && (arr[i].v ?? 0.9) >= 0.9)) arr.splice(i, 1);
          else { arr[i].v = vel; added = true; }
        } else { arr.push({ s: col, r: row.key, v: vel }); added = true; }
      });
      if (added && !quiet) this.engine.preview(this.song, tr, { r: row.key, v: vel });
      return;
    }

    const added = [];
    this.store.update(song => {
      const sec = song.sections.find(s => s.id === secId);
      const arr = (sec.data[tr.id] ||= []);
      const hit = arr.findIndex(n => n.p === row.p && col >= n.s && col < n.s + n.l);
      if (hit >= 0) { arr.splice(hit, 1); return; }
      const pitches = this.chord ? chordFrom(row.p, song.key, song.scale) : [row.p];
      const l = Math.min(this.len, cols - col);
      for (const q of pitches) {
        if (q > HIGH || q < LOW) continue;
        removeOverlap(arr, q, col, l);
        arr.push({ s: col, p: q, l });
        added.push(q);
      }
    });
    if (!quiet) for (const q of added) this.engine.preview(this.song, tr, { p: q, l: Math.min(this.len, 4) });
  }

  previewRow(r) {
    const tr = this.track;
    if (tr.type === 'drum') this.engine.preview(this.song, tr, { r: r.key });
    else this.engine.preview(this.song, tr, { p: r.p, l: 2 });
  }

  scrollToContent() {
    if (!this.trackId || !this.rows) return;
    this.scroll.scrollLeft = 0;
    if (this.isDrum) { this.scroll.scrollTop = 0; return; }
    const notes = this.getSection().data[this.trackId] || [];
    const target = notes.length
      ? Math.round(notes.reduce((a, n) => a + n.p, 0) / notes.length)
      : (INSTRUMENTS[this.track.instrument]?.center ?? 60);
    let ri = this.rows.findIndex(r => r.p <= target);
    if (ri < 0) ri = this.rows.length - 1;
    this.scroll.scrollTop = Math.max(0, ri * this.ch + HEAD_H - this.scroll.clientHeight / 2);
  }

  renderFoot() {
    if (!this.foot) return;
    const tr = this.track;
    if (!tr) return;
    const undoBtns = [
      h('button', { class: 'icon-btn sm js-undo', 'aria-label': '실행 취소', disabled: !this.store.canUndo, onclick: () => this.app.undo() }, icon('undo')),
      h('button', { class: 'icon-btn sm js-redo', 'aria-label': '다시 실행', disabled: !this.store.canRedo, onclick: () => this.app.redo() }, icon('redo')),
    ];
    const liveBtn = h('button', { class: 'toggle' + (this.live ? ' on' : ''), onclick: () => this.toggleLive() }, icon('keys'), ' 연주');
    if (tr.type === 'drum') {
      this.foot.replaceChildren(
        ...undoBtns,
        h('span', { class: 'foot-label' }, '세기'),
        h('div', { class: 'seg' }, VEL_OPTIONS.map(([v, l]) =>
          h('button', { class: this.vel === v ? 'on' : '', onclick: () => { this.vel = v; this.renderFoot(); } }, l))),
        h('button', { class: 'toggle', onclick: () => this.openPatternSheet() }, icon('wand'), ' 도우미'),
        liveBtn);
      return;
    }
    this.foot.replaceChildren(
      ...undoBtns,
      h('div', { class: 'seg' },
        h('button', { class: this.mode === 'draw' ? 'on' : '', onclick: () => this.setMode('draw') }, '그리기'),
        h('button', { class: this.mode === 'edit' ? 'on' : '', onclick: () => this.setMode('edit') }, '옮기기')),
      h('div', { class: 'seg' }, LEN_OPTIONS.map(([v, l]) =>
        h('button', { class: this.len === v ? 'on' : '', onclick: () => { this.len = v; this.renderFoot(); } }, l))),
      h('button', {
        class: 'toggle' + (this.scaleOnly ? ' on' : ''),
        onclick: () => {
          this.scaleOnly = !this.scaleOnly;
          this.renderFoot();
          this.refresh();
          requestAnimationFrame(() => this.scrollToContent());
        },
      }, '스케일 음만'),
      h('button', {
        class: 'toggle' + (this.chord ? ' on' : ''),
        onclick: () => { this.chord = !this.chord; this.renderFoot(); toast(this.chord ? '누른 음 위로 화음(3화음)이 쌓여요' : '한 음씩 입력해요'); },
      }, '화음 입력'),
      h('button', { class: 'toggle', onclick: () => this.openToolsSheet() }, icon('wand'), ' 도우미'),
      liveBtn);
  }

  setMode(m) {
    this.mode = m;
    this.renderFoot();
    this.renderNotes();
    if (m === 'edit') toast('음표를 끌어서 옮기고, 오른쪽 끝을 끌어 길이를 바꿔요');
  }

  // ── 공통 편집 도구 ──
  setNotes(fn) {
    const secId = this.getSection().id;
    const tid = this.trackId;
    this.store.update(song => {
      const sec = song.sections.find(s => s.id === secId);
      sec.data[tid] = fn(sec.data[tid] || [], sec, song);
    });
  }

  barTools(body, api) {
    const sec = this.getSection();
    const bars = Array.from({ length: sec.bars }, (_, i) => i);
    if (sec.bars > 1) {
      const from = h('select', { class: 'inp sm' }, bars.map(b => h('option', { value: b }, `${b + 1}마디`)));
      const to = h('select', { class: 'inp sm' }, bars.map(b => h('option', { value: b, selected: b === 1 }, `${b + 1}마디`)));
      body.append(
        field('마디 복사', h('div', { class: 'row' }, from, h('span', {}, '→'), to,
          h('button', {
            class: 'btn', onclick: () => {
              const f = +from.value, t = +to.value;
              if (f === t) return;
              this.setNotes(arr => [
                ...arr.filter(n => n.s < t * 16 || n.s >= t * 16 + 16),
                ...arr.filter(n => n.s >= f * 16 && n.s < f * 16 + 16).map(n => ({ ...n, s: n.s - f * 16 + t * 16 })),
              ]);
              toast(`${f + 1}마디를 ${t + 1}마디에 복사했어요`);
            },
          }, '복사'))),
        h('button', {
          class: 'btn block', onclick: () => {
            this.setNotes(arr => {
              const first = arr.filter(n => n.s < 16);
              const out = [...first];
              for (let b = 1; b < sec.bars; b++) out.push(...first.map(n => ({ ...n, s: n.s + b * 16 })));
              return out;
            });
            toast('첫 마디를 모든 마디에 반복했어요');
            api.close();
          },
        }, '첫 마디를 모든 마디에 반복'));
    }
    const others = this.song.sections.filter(s => s.id !== sec.id && (s.data[this.trackId] || []).length);
    if (others.length) {
      body.append(field('다른 구간에서 가져오기', h('div', { class: 'chips wrap' }, others.map(o => h('button', {
        class: 'chip', onclick: () => {
          if ((sec.data[this.trackId] || []).length && !confirm(`지금 구간의 이 트랙 음을 '${o.name}' 구간 것으로 바꿀까요?`)) return;
          this.setNotes(() => {
            const src = o.data[this.trackId] || [];
            const out = [];
            for (let b = 0; b < sec.bars; b++) {
              const sb = b % o.bars;
              for (const n of src) if (n.s >= sb * 16 && n.s < sb * 16 + 16) out.push({ ...n, s: n.s - sb * 16 + b * 16 });
            }
            return out;
          });
          toast(`'${o.name}'에서 가져왔어요`);
          api.close();
        },
      }, o.name)))));
    }
    body.append(h('button', {
      class: 'btn danger block', style: 'margin-top:8px',
      onclick: () => { if (confirm('이 구간에서 이 트랙의 음을 모두 지울까요?')) { this.setNotes(() => []); api.close(); } },
    }, icon('trash'), ' 이 구간 모두 지우기'));
  }

  openToolsSheet() {
    const tr = this.track;
    const isBass = BASS_INSTRUMENTS.has(tr.instrument);
    openSheet('작곡 도우미', (body, api) => {
      const song = this.song;
      const sec = this.getSection();
      let style = isBass ? 'groove' : 'hold';
      const styleSeg = () => h('div', { class: 'seg wide' }, (isBass ? BASS_STYLES : CHORD_STYLES).map(s =>
        h('button', { class: style === s.id ? 'on' : '', onclick: e => { style = s.id; e.target.parentNode.replaceWith(styleSeg()); } }, s.name)));
      const center = INSTRUMENTS[tr.instrument]?.center ?? 60;

      body.append(h('p', { class: 'sub' },
        `키 ${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][song.key]} ${SCALES[song.scale].name.split(' ')[0]}에 맞춰 만들어요. 지금 구간의 이 트랙 음은 새로 바뀌어요.`));
      if (isBass) {
        const guessed = sec.chords?.length ? sec.chords : guessChords(sec, song.tracks, tr.id);
        body.append(
          field('베이스 자동 생성', styleSeg(),
            h('button', {
              class: 'btn primary block', style: 'margin-top:8px',
              onclick: () => {
                if (!guessed.length) { toast('먼저 피아노나 패드에 화음을 넣거나, 아래에서 코드 진행을 골라주세요'); return; }
                this.setNotes(() => bassNotes(guessed, style, center));
                toast('화음을 따라가는 베이스를 만들었어요');
                api.close();
              },
            }, guessed.length ? `다른 트랙 화음을 따라 만들기 (${guessed.map(c => chordName(c.rootPc, c.ints)).slice(0, 4).join(' ')}…)` : '다른 트랙 화음을 따라 만들기')));
      } else {
        if (!tr.role && (sec.data[tr.id] || []).length) {
          body.append(h('button', {
            class: 'tile block accent',
            onclick: async () => { await api.close(); this.app.openArrange(tr.id); },
          }, h('b', {}, '✨ 이 멜로디로 자동 편곡'), h('small', {}, '어울리는 코드를 찾아 화음·패드·베이스·드럼을 한 번에 채워요')));
        }
        body.append(field('연주 방식', styleSeg()));
      }
      body.append(h('div', { class: 'label', style: 'margin-top:14px' }, h('span', {}, isBass ? '또는 코드 진행으로 만들기' : '코드 진행 넣기')));
      body.append(h('div', { class: 'grid2' }, PROGRESSIONS.map(p => {
        const names = layoutProgression(p, Math.max(sec.bars, p.deg.length), song.key, song.scale).slice(0, p.deg.length).map(c => chordName(c.rootPc, c.ints));
        return h('button', {
          class: 'tile',
          onclick: () => {
            const chords = layoutProgression(p, sec.bars, song.key, song.scale);
            const secId = sec.id;
            const tid = this.trackId;
            this.store.update(s => {
              const sc = s.sections.find(x => x.id === secId);
              sc.chords = chords.map(({ s: st, l, rootPc, ints, deg }) => ({ s: st, l, rootPc, ints, deg }));
              sc.data[tid] = isBass ? bassNotes(chords, style, center) : chordNotes(chords, style, center);
            });
            this.engine.preview(this.song, this.track, { p: center, l: 4 });
            toast(`${p.name} 진행을 넣었어요. 베이스 트랙에서 "도우미 → 베이스 자동 생성"을 눌러보세요`);
            api.close();
          },
        }, h('b', {}, p.name), h('small', {}, names.join(' · ')), h('small', { class: 'dim' }, p.desc));
      })));
      body.append(h('div', { class: 'label', style: 'margin-top:16px' }, h('span', {}, '편집 도구')));
      body.append(h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => { this.setNotes(arr => arr.map(n => ({ ...n, p: Math.max(LOW, n.p - 12) }))); toast('한 옥타브 내렸어요'); } }, '옥타브 ↓'),
        h('button', { class: 'btn', onclick: () => { this.setNotes(arr => arr.map(n => ({ ...n, p: Math.min(HIGH, n.p + 12) }))); toast('한 옥타브 올렸어요'); } }, '옥타브 ↑')));
      this.barTools(body, api);
    });
  }

  // ── 드럼 패턴 도우미 ──
  openPatternSheet() {
    const trackId = this.trackId;
    openSheet('드럼 도우미', (body, api) => {
      body.append(
        h('div', { class: 'label' }, h('span', {}, '기본 비트 (지금 구간 전체에 채워요)')),
        h('div', { class: 'grid2' }, PRESETS.map(p => h('button', {
          class: 'tile',
          onclick: async () => {
            const has = (this.getSection().data[trackId] || []).length;
            if (has && !confirm('지금 찍은 드럼을 지우고 이 비트로 바꿀까요?')) return;
            this.setNotes((arr, sec) => {
              const notes = [];
              for (let b = 0; b < sec.bars; b++) {
                for (const [r, steps] of Object.entries(p.rows)) {
                  for (const s of steps) notes.push({ s: b * 16 + s, r, v: r === 'chh' && s % 4 ? 0.6 : 0.9 });
                }
              }
              return notes;
            });
            await api.close();
            toast(`${p.name} 비트를 넣었어요`);
          },
        }, h('b', {}, p.name), h('small', {}, p.desc)))),
        h('div', { class: 'label', style: 'margin-top:18px' }, h('span', {}, '줄마다 채우기')));
      for (const r of DRUM_ROWS) {
        body.append(h('div', { class: 'list-item' },
          h('span', { class: 'grow' }, h('b', {}, r.name)),
          h('div', { class: 'seg' }, FILLS.map(([id, label]) => h('button', {
            onclick: () => {
              this.setNotes((arr, sec) => {
                const out = arr.filter(n => n.r !== r.id);
                for (let s = 0; s < sec.bars * 16; s++) if (fillTest[id](s)) out.push({ s, r: r.id, v: fillVel(id, s) });
                return out;
              });
              toast(`${r.name}: ${label}`);
            },
          }, label)))));
      }
      body.append(h('div', { class: 'label', style: 'margin-top:18px' }, h('span', {}, '마디 도구')));
      this.barTools(body, api);
    });
  }

  // ── 실시간 연주 입력 ──
  toggleLive() {
    this.live = !this.live;
    if (!this.live) this.liveRec = false;
    this.renderFoot();
    this.renderLive();
  }

  renderLive() {
    const p = this.livePanel;
    if (!this.live) { p.classList.add('hidden'); p.replaceChildren(); return; }
    p.classList.remove('hidden');
    const tr = this.track;
    const top = h('div', { class: 'live-top' },
      h('button', {
        class: 'toggle rec' + (this.liveRec ? ' on' : ''),
        onclick: () => {
          this.liveRec = !this.liveRec;
          this.renderLive();
          toast(this.liveRec ? '재생하면서 치면 가까운 칸에 음이 찍혀요' : '듣기만 해요 (찍히지 않음)');
        },
      }, this.liveRec ? '● 찍는 중' : '○ 찍기'),
      h('button', {
        class: 'toggle', onclick: async () => {
          try {
            const n = await connectMidi((note, vel) => this.liveInput(note, vel, true));
            toast(n ? `미디 건반 ${n}개 연결됨` : '연결된 미디 건반이 없어요. USB로 연결해 주세요');
          } catch (e) { toast(e.message); }
        },
      }, 'USB 건반'),
      tr.type === 'inst' ? h('div', { class: 'seg' },
        h('button', { onclick: () => { this.liveOct = Math.max(1, this.liveOct - 1); this.renderLive(); } }, '−'),
        h('button', { class: 'on' }, `옥타브 ${this.liveOct}`),
        h('button', { onclick: () => { this.liveOct = Math.min(6, this.liveOct + 1); this.renderLive(); } }, '+')) : null);
    let pads;
    if (tr.type === 'drum') {
      pads = h('div', { class: 'pads drum' }, DRUM_ROWS.map(r => this.padButton(r.name, () => this.liveInput(r.id, this.vel))));
    } else {
      const { key, scale } = this.song;
      const notes = [];
      for (let m = (this.liveOct + 1) * 12; notes.length < 16 && m <= HIGH; m++) if (!this.scaleOnly || inScale(m, key, scale)) notes.push(m);
      pads = h('div', { class: 'pads keys' }, notes.map(m => this.padButton(noteName(m), () => this.liveInput(m, 0.85), DOREMI[m % 12])));
    }
    p.replaceChildren(top, pads);
  }

  padButton(label, fn, sub) {
    const b = h('button', { class: 'pad' }, label, sub ? h('small', {}, sub) : null);
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.classList.add('hit'); fn(); });
    const off = () => b.classList.remove('hit');
    b.addEventListener('pointerup', off);
    b.addEventListener('pointerleave', off);
    return b;
  }

  // what: 드럼 줄 id 또는 미디 음 번호
  liveInput(what, vel, fromMidi = false) {
    const tr = this.track;
    if (!tr) return;
    let note;
    if (tr.type === 'drum') {
      const r = fromMidi ? DRUM_FROM_NOTE[what] : what;
      if (!r) return;
      note = { r, v: vel };
    } else {
      note = { p: what, l: this.len, v: vel };
    }
    this.engine.preview(this.song, tr, note);
    if (!this.liveRec || !this.engine.playing) return;
    const pos = this.engine.nearestStep();
    const sec = this.getSection();
    if (!pos || pos.sectionId !== sec.id) return;
    const s = pos.step;
    this.store.update(song => {
      const sc = song.sections.find(x => x.id === sec.id);
      const arr = (sc.data[tr.id] ||= []);
      if (tr.type === 'drum') {
        if (!arr.some(n => n.s === s && n.r === note.r)) arr.push({ s, r: note.r, v: vel });
      } else {
        const l = Math.min(this.len, sc.bars * 16 - s);
        removeOverlap(arr, note.p, s, l);
        arr.push({ s, p: note.p, l });
      }
    }, { coalesce: 'live' });
  }

  // 재생 위치 표시 (매 프레임 호출)
  tick(pos) {
    if (!this.trackId || !this.playhead) return;
    const sec = this.getSection();
    const step = pos && !pos.countIn && pos.sectionId === sec.id ? pos.step : null;
    if (step === this.lastStep) return;
    this.lastStep = step;
    if (step == null) {
      this.playhead.classList.add('hidden');
    } else {
      this.playhead.classList.remove('hidden');
      this.playhead.style.transform = `translateX(${step * this.cw}px)`;
      // 연주 중이면 재생 위치가 화면 밖으로 나가지 않게 따라간다
      if (this.live) {
        const x = step * this.cw;
        const view = this.scroll.clientWidth - LABEL_W;
        if (x < this.scroll.scrollLeft || x > this.scroll.scrollLeft + view - this.cw) this.scroll.scrollLeft = Math.max(0, x - 8);
      }
    }
  }
}

function removeOverlap(arr, p, s, l) {
  for (let i = arr.length - 1; i >= 0; i--) {
    const n = arr[i];
    if (n.p === p && n.s < s + l && n.s + n.l > s) arr.splice(i, 1);
  }
}
