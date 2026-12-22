// 음반 스튜디오: 메인 화면, 탭, 각종 설정 시트
import { tr, LANG, LANGS, setLang } from './i18n.js';
import { store, uid, makeTrack } from './store.js';
import { Engine, stepDur, segmentsWithBars, songBars, activeTake } from './engine.js';
import { INSTRUMENTS, INSTRUMENT_ORDER, DRUM_ROWS, DRUM_KITS } from './instruments.js';
import { NOTE_NAMES, DOREMI, SCALES, STRUCTURE } from './theory.js';
import { expandLoop, classifyTracks, keyChange, sectionKind } from './expand.js';
import { structureFor, structureBars } from './genres.js';
import { EXAMPLES, buildExample } from './examples.js';
import { MOODS, composeSong, recomposeSection } from './composer.js';
import { layerMelody, refreshLayers, hasLayers, MELODY_SOUNDS, LAYERS, soundFor } from './layers.js';
import { measureMix, applyMix } from './automix.js';
import { encodeWav, decodeWav } from './wav.js';
import { h, icon, openSheet, field, toast } from './dom.js';
import { Editor } from './editor.js';
import { VocalEditor } from './vocal-editor.js';
import { VocalManager } from './vocals.js';
import { Recorder } from './recorder.js';
import { Mixer } from './mixer.js';
import { AlbumView, renderMastered, wavMeta, safeName } from './album.js';
import { openGuideSheet } from './guide.js';
import { ARRANGE_STYLES, arrangeSong, melodyCandidates, pickMelody, applySungMelody } from './arranger.js';
import { vocalToSectionNotes } from './transcribe.js';
import { songToMidi } from './midi.js';
import { makeZip, readZip } from './zip.js';
import { db, requestPersist, cleanupAudio } from './db.js';
import { isNative, keepAwake, saveFile, shareFile, initAds, maybeInterstitial, needsPrivacyOptions, showPrivacyOptions, PRIVACY_URL, openUrl } from './native.js';

const $ = s => document.querySelector(s);
store.load();
const engine = new Engine();
const vocals = new VocalManager(store);
const recorder = new Recorder();
engine.vocalSource = (track, take) => vocals.bufferFor(track, take);

const ui = { sectionId: null, playMode: 'section', tab: 'compose' };
const song = () => store.song;

function section() {
  const s = song();
  let sec = s.sections.find(x => x.id === ui.sectionId);
  if (!sec) { sec = s.sections[0]; ui.sectionId = sec.id; }
  return sec;
}

const app = {
  engine, store, vocals, recorder,
  getSection: section,
  togglePlay: () => togglePlay(),
  autoMix: () => autoMix(),
  stopPlayback: () => stopPlayback(),
  renderTransport: () => renderTransport(),
  trackOptions: id => openTrackSheet(id),
  setSection: id => { ui.sectionId = id; renderMain(); editor.refresh(); },
  undo: () => doUndo(),
  redo: () => doRedo(),
  openLyrics: () => openLyricsSheet(),
  openArrange: id => openArrangeSheet(id),
  openGuide: () => openGuideSheet(store),
  downloadBlob: (b, n) => downloadBlob(b, n),
  afterBigTask: () => maybeInterstitial(),
};
const editor = new Editor(app);
const vocalEditor = new VocalEditor(app);
const mixer = new Mixer(app);
const albumView = new AlbumView(app);

store.subscribe(() => {
  engine.syncMix(song());
  renderMain();
  editor.refresh();
  vocalEditor.refresh();
  if (ui.tab === 'mixer') mixer.render();
});
store.onHistory = () => {
  $('#btn-undo').disabled = !store.canUndo;
  $('#btn-redo').disabled = !store.canRedo;
  editor.renderUndo();
};
engine.onStateChange = () => { renderTransport(); setWake(engine.playing); };
engine.onEnded = () => {
  if (vocalEditor.recording) vocalEditor.stopRecording();
  renderTransport();
};

function doUndo() {
  if (store.undo()) { toast('되돌렸어요'); vocals.loadSong(song()); }
}
function doRedo() {
  if (store.redo()) { toast('다시 했어요'); vocals.loadSong(song()); }
}

// ───────── 재생 ─────────
let wakeLock = null;
async function setWake(on) {
  if (isNative) { keepAwake(on); return; }
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* 지원하지 않는 환경 */ }
}

let waitingVoice = false;
async function togglePlay() {
  if (vocalEditor.recording) { vocalEditor.stopRecording(); return; }
  if (engine.playing) { stopPlayback(); return; }
  if (ui.playMode === 'song' && !song().arrangement.length) {
    toast('곡 구성이 비어 있어요. 먼저 구간을 추가하세요.');
    return;
  }
  await engine.ensure();
  engine.syncMix(song());
  // 방식이나 악보를 바꾼 뒤 첫 재생이면 목소리가 준비될 때까지 잠깐 기다린다
  if (!vocals.ready(song())) {
    if (waitingVoice) return;
    waitingVoice = true;
    toast('목소리를 다듬는 중이에요. 끝나면 바로 재생해요');
    try { await vocals.ensureSong(song()); } finally { waitingVoice = false; }
    if (engine.playing) return;
  }
  engine.play(() => song(), () => ({ mode: ui.playMode, sectionId: section().id, metronome: store.settings.metronome }));
  setWake(true);
}

function stopPlayback() {
  engine.stopBuffer();
  if (engine.playing) engine.stop();
  setWake(false);
  renderTransport();
}

function renderTransport() {
  const on = engine.playing;
  document.querySelectorAll('.js-play').forEach(b => {
    b.classList.toggle('playing', on);
    b.replaceChildren(icon(on ? 'stop' : 'play'));
    b.setAttribute('aria-label', on ? '정지' : '재생');
  });
}

// ───────── 메인 화면 ─────────
function fmtTime(sec) {
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
}

function arrangementInfo(s) {
  const bars = songBars(s);
  return `${bars}마디 · ${fmtTime(bars * 16 * stepDur(s.bpm))}`;
}

function renderMain() {
  const s = song();
  const sec = section();
  $('#song-name').textContent = s.name;
  $('#info-chip').replaceChildren(
    h('b', {}, `${s.bpm} BPM`, store.settings.metronome ? h('span', { class: 'met-dot', title: '메트로놈 켜짐' }) : null),
    h('small', {}, `${NOTE_NAMES[s.key]} ${SCALES[s.scale].name.split(' ')[0]}${s.swing ? ` · 스윙 ${s.swing}%` : ''} · 설정`));
  document.querySelectorAll('#play-mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === ui.playMode));
  $('#btn-undo').disabled = !store.canUndo;
  $('#btn-redo').disabled = !store.canRedo;

  $('#section-chips').replaceChildren(
    ...s.sections.map(x => h('button', {
      class: 'chip' + (x.id === sec.id ? ' active' : ''),
      'data-sec': x.id,
      onclick: () => {
        if (x.id === ui.sectionId) openSectionSheet(x.id);
        else { ui.sectionId = x.id; renderMain(); }
      },
    }, x.name, h('small', {}, `${x.bars}마디`))),
    h('button', { class: 'chip add', 'aria-label': '구간 추가', onclick: openAddSectionSheet }, '+'));

  const items = segmentsWithBars(s, 'song').map((x, i) => h('span', { class: 'a', 'data-seg': i }, x.sec.name));
  $('#arr-strip').replaceChildren(...(items.length ? items : [h('span', { class: 'empty' }, '눌러서 곡 순서를 정하세요')]));
  $('#arr-total').textContent = arrangementInfo(s);

  renderTracks();
  renderTransport();
  lastHL = null;
}

function drawMini(canvas, track, sec) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const ht = canvas.clientHeight;
  if (!w) return;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(ht * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  const empty = text => {
    g.fillStyle = '#8d95a7';
    g.font = '12px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, ht / 2);
  };
  if (track.type === 'vocal') {
    const take = activeTake(track);
    const peaks = take && vocals.peaks(take.id, 20);
    if (!peaks) { empty(take ? '불러오는 중...' : '녹음 없음 · 눌러서 녹음'); return; }
    const total = Math.max(1, songBars(song()) * 16 * stepDur(song().bpm));
    const start = take.offset + (take.nudge || 0) / 1000;
    g.fillStyle = track.color;
    for (let i = 0; i < peaks.length; i++) {
      const x = ((start + i / 20) / total) * w;
      if (x < 0 || x > w) continue;
      const a = Math.min(1, peaks[i] * 2.5) * (ht / 2 - 2);
      g.fillRect(x, ht / 2 - a, Math.max(1, w / (total * 20)), a * 2 + 1);
    }
    return;
  }
  const cols = sec.bars * 16;
  const cw = w / cols;
  const notes = sec.data[track.id] || [];
  g.fillStyle = '#ffffff12';
  for (let b = 1; b < sec.bars; b++) g.fillRect(Math.round(b * 16 * cw), 0, 1, ht);
  if (!notes.length) { empty('비어 있음 · 눌러서 찍기'); return; }
  g.fillStyle = track.color;
  if (track.type === 'drum') {
    const rh = ht / DRUM_ROWS.length;
    for (const n of notes) {
      const ri = DRUM_ROWS.findIndex(r => r.id === n.r);
      if (ri < 0 || n.s >= cols) continue;
      g.globalAlpha = 0.35 + 0.65 * (n.v ?? 0.9);
      g.fillRect(n.s * cw + 0.5, ri * rh + 0.5, Math.max(cw - 1, 1), Math.max(rh - 1, 1));
    }
    g.globalAlpha = 1;
  } else {
    const ps = notes.map(n => n.p);
    let lo = Math.min(...ps) - 1;
    let hi = Math.max(...ps) + 1;
    if (hi - lo < 12) { const m = (hi + lo) / 2; lo = m - 6; hi = m + 6; }
    const rh = ht / (hi - lo + 1);
    for (const n of notes) {
      if (n.s >= cols) continue;
      g.fillRect(n.s * cw + 0.5, (hi - n.p) * rh, Math.max(Math.min(n.l, cols - n.s) * cw - 1, 1), Math.max(rh, 2));
    }
  }
}

function trackSubtitle(tr, sec) {
  if (tr.type === 'vocal') {
    const n = tr.takes?.length || 0;
    return `보컬 · ${n ? `테이크 ${n}개` : '녹음 없음'}`;
  }
  const count = (sec.data[tr.id] || []).length;
  const kind = tr.type === 'drum' ? `드럼 · ${DRUM_KITS[tr.kit]?.name || ''}` : (INSTRUMENTS[tr.instrument]?.name || '');
  return `${kind} · ${count ? `음 ${count}개` : '비어 있음'}`;
}

function openTrack(tr) {
  if (tr.type === 'vocal') vocalEditor.open(tr.id);
  else editor.open(tr.id);
}

function renderTracks() {
  const s = song();
  const sec = section();
  const anySolo = s.tracks.some(t => t.solo);
  const cards = s.tracks.map(tr => {
    const silent = tr.mute || (anySolo && !tr.solo);
    const canvas = h('canvas', { class: 'mini' });
    const vol = h('input', {
      type: 'range', min: 0, max: 1, step: 0.01, value: tr.volume, 'aria-label': `${tr.name} 볼륨`,
      oninput: e => {
        store.update(x => { x.tracks.find(t => t.id === tr.id).volume = +e.target.value; }, { render: false, coalesce: `vol:${tr.id}` });
        engine.syncMix(song());
      },
    });
    const card = h('div', { class: 'track' + (silent ? ' muted' : ''), style: `--c:${tr.color}` },
      h('div', { class: 'track-top' },
        h('button', { class: 'track-main', onclick: () => openTrack(tr) },
          h('span', { class: 'track-icon' }, icon(tr.type === 'drum' ? 'drum' : tr.type === 'vocal' ? 'mic' : 'note')),
          h('span', { class: 'track-text' }, h('b', {}, tr.name), h('small', {}, trackSubtitle(tr, sec)))),
        h('button', { class: 'ms m' + (tr.mute ? ' on' : ''), 'aria-label': '음소거', onclick: () => toggleTrack(tr.id, 'mute') }, 'M'),
        h('button', { class: 'ms s' + (tr.solo ? ' on' : ''), 'aria-label': '솔로', onclick: () => toggleTrack(tr.id, 'solo') }, 'S'),
        h('button', { class: 'icon-btn', 'aria-label': '트랙 설정', onclick: () => openTrackSheet(tr.id) }, icon('more'))),
      h('button', { class: 'mini-btn', 'aria-label': `${tr.name} 편집`, onclick: () => openTrack(tr) }, canvas),
      h('div', { class: 'vol-row' }, h('span', {}, '볼륨'), vol));
    card._draw = () => drawMini(canvas, tr, sec);
    return card;
  });
  $('#track-list').replaceChildren(
    ...cards,
    h('button', { class: 'add-track', onclick: openAddTrackSheet }, icon('plus'), ' 트랙 추가'),
    s.tracks.length <= 3
      ? h('div', {}, h('p', { class: 'hint' }, '트랙을 누르면 편집 화면이 열려요. 드럼 → 베이스 → 화음(피아노·패드) → 멜로디 → 보컬 순서로 하나씩 쌓으면 쉬워요.'),
        h('button', { class: 'btn primary block', onclick: () => openComposeSheet() }, '🎼 자동 작곡으로 한 곡 만들기'),
        h('button', { class: 'btn block', style: 'margin-top:8px', onclick: openExamplesSheet }, '🎵 막막하면 K팝 예제로 시작해 보세요'))
      : '');
  requestAnimationFrame(() => cards.forEach(c => c._draw()));
}

function toggleTrack(id, key) {
  store.update(x => { const t = x.tracks.find(t => t.id === id); t[key] = !t[key]; });
}

// 재생 중인 구간 표시
let lastHL = null;
function highlight(pos) {
  document.querySelectorAll('#section-chips [data-sec]').forEach(el =>
    el.classList.toggle('playing', !!pos && !pos.countIn && el.dataset.sec === pos.sectionId));
  const songMode = ui.playMode === 'song' || vocalEditor.trackId;
  document.querySelectorAll('#arr-strip [data-seg]').forEach(el =>
    el.classList.toggle('playing', !!pos && !pos.countIn && songMode && +el.dataset.seg === pos.seg));
}
function frame() {
  const pos = engine.playing ? engine.position() : null;
  const key = pos ? `${pos.sectionId}:${pos.seg}:${ui.playMode}:${!!pos.countIn}` : '';
  if (key !== lastHL) { lastHL = key; highlight(pos); }
  editor.tick(pos);
  vocalEditor.tick(pos);
  if (ui.tab === 'mixer') mixer.tick();
  requestAnimationFrame(frame);
}

// ───────── 탭 ─────────
function showTab(t) {
  ui.tab = t;
  for (const v of ['compose', 'mixer', 'album']) $(`#view-${v}`).classList.toggle('hidden', v !== t);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  if (t === 'mixer') mixer.render();
  if (t === 'album') albumView.render();
  window.scrollTo(0, 0);
}

// ───────── 트랙 ─────────
function openAddTrackSheet() {
  openSheet('트랙 추가', (body, api) => {
    const opts = [
      ['vocal', null, '보컬 (녹음)', '원하는 음으로 · 로봇 음성 · 내 목소리 그대로'],
      ['drum', null, '드럼 세트', '킥·스네어·하이햇 등 8가지'],
      ...INSTRUMENT_ORDER.map(k => ['inst', k, INSTRUMENTS[k].name, INSTRUMENTS[k].desc]),
    ];
    body.append(
      h('p', { class: 'sub' }, '어떤 소리를 쌓을까요?'),
      h('div', { class: 'grid2' }, opts.map(([type, inst, name, desc]) => h('button', {
        class: 'tile' + (type === 'vocal' ? ' accent' : ''),
        onclick: async () => {
          let tr;
          store.update(x => { tr = makeTrack(type, inst, x.tracks); x.tracks.push(tr); });
          await api.close();
          openTrack(tr);
        },
      }, h('b', {}, name), h('small', {}, desc)))));
  });
}

const panText = v => (Math.abs(v) < 0.05 ? '가운데' : v < 0 ? `왼쪽 ${Math.round(-v * 100)}` : `오른쪽 ${Math.round(v * 100)}`);

function openTrackSheet(id) {
  openSheet('트랙 설정', (body, api) => {
    const tr = song().tracks.find(t => t.id === id);
    if (!tr) return;
    const setT = (fn, opts) => store.update(x => fn(x.tracks.find(t => t.id === id)), opts);

    body.append(field('트랙 이름', h('input', {
      class: 'inp', value: tr.name, maxlength: 30,
      onchange: e => setT(t => { t.name = e.target.value.trim() || t.name; }),
    })));

    if (tr.type === 'inst') {
      body.append(field('악기', h('div', { class: 'grid2' }, INSTRUMENT_ORDER.map(k => h('button', {
        class: 'tile' + (tr.instrument === k ? ' on' : ''),
        onclick: () => {
          setT(t => { t.instrument = k; });
          engine.preview(song(), song().tracks.find(t => t.id === id), { p: INSTRUMENTS[k].center, l: 4 });
          api.refresh();
        },
      }, h('b', {}, INSTRUMENTS[k].name), h('small', {}, INSTRUMENTS[k].desc))))));
    }
    if (tr.type === 'drum') {
      body.append(field('드럼 소리', h('div', { class: 'grid2' }, Object.entries(DRUM_KITS).map(([k, kit]) => h('button', {
        class: 'tile' + (tr.kit === k ? ' on' : ''),
        onclick: () => {
          setT(t => { t.kit = k; });
          const t2 = song().tracks.find(t => t.id === id);
          engine.preview(song(), t2, { r: 'kick' });
          setTimeout(() => engine.preview(song(), t2, { r: 'snare' }), 250);
          api.refresh();
        },
      }, h('b', {}, kit.name), h('small', {}, kit.desc))))));
    }

    const panLabel = h('span', { class: 'muted' }, panText(tr.pan));
    body.append(field(h('span', {}, '좌우 위치 · ', panLabel), h('input', {
      type: 'range', min: -1, max: 1, step: 0.05, value: tr.pan, style: `--c:${tr.color}`,
      oninput: e => {
        setT(t => { t.pan = +e.target.value; }, { render: false, coalesce: `pan:${id}` });
        engine.syncMix(song());
        panLabel.textContent = panText(+e.target.value);
      },
    })));
    body.append(h('p', { class: 'sub' }, '리버브·딜레이·밝기는 아래 "믹서" 탭에서 조절해요.'));

    const row = h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: async () => { await api.close(); duplicateTrack(id); } }, '트랙 복제'));
    if (tr.type !== 'vocal') {
      row.append(h('button', {
        class: 'btn',
        onclick: () => {
          if (!confirm('지금 구간에서 이 트랙의 음을 모두 지울까요?')) return;
          const secId = section().id;
          store.update(x => { delete x.sections.find(s => s.id === secId).data[id]; });
          toast('지웠어요');
        },
      }, '이 구간 비우기'));
    }
    body.append(row, h('button', {
      class: 'btn danger block', style: 'margin-top:8px',
      onclick: async () => {
        if (!confirm(`'${tr.name}' 트랙을 삭제할까요?${tr.type === 'vocal' ? ' 녹음도 함께 지워져요.' : ' 모든 구간의 음이 함께 지워져요.'} (실행 취소로 되돌릴 수 있어요)`)) return;
        await api.close();
        store.update(x => {
          x.tracks = x.tracks.filter(t => t.id !== id);
          for (const s of x.sections) delete s.data[id];
        });
      },
    }, icon('trash'), ' 트랙 삭제'));
  });
}

function duplicateTrack(id) {
  store.update(x => {
    const src = x.tracks.find(t => t.id === id);
    if (!src) return;
    const copy = { ...JSON.parse(JSON.stringify(src)), ...makeTrack(src.type, src.instrument, x.tracks) };
    Object.assign(copy, { volume: src.volume, pan: src.pan, reverb: src.reverb, delay: src.delay, tone: src.tone, name: tr(`${src.name} 복사`) });
    if (src.kit) copy.kit = src.kit;
    if (src.type === 'vocal') { copy.takes = src.takes.map(k => ({ ...k })); copy.activeTake = src.activeTake; copy.vocal = { ...src.vocal }; }
    x.tracks.splice(x.tracks.indexOf(src) + 1, 0, copy);
    for (const s of x.sections) if (s.data[id]) s.data[copy.id] = s.data[id].map(n => ({ ...n }));
  });
  toast('트랙을 복제했어요');
}

// ───────── 자동 편곡 ─────────
const arrangeOpts = { style: 'pop', win: 16, scope: 'section', setBpm: false, replaceDrums: false, master: true, parts: { chords: true, pad: true, arp: true, bass: true, drums: true } };
const hasVocalTakes = s => s.tracks.some(t => t.type === 'vocal' && (t.takes || []).length);

// 보컬 녹음에서 음정을 읽어 구간별 음표로
async function sungMelody(vocalTrackId) {
  const s = song();
  const tr = s.tracks.find(t => t.id === vocalTrackId);
  const take = tr && activeTake(tr);
  if (!take) throw new Error('먼저 노래를 녹음해 주세요');
  const p = await vocals.ensure(s, tr, take);
  if (!p || !p.f0) throw new Error('노래의 음정을 아직 분석하지 못했어요. 잠시 후 다시 해 주세요');
  const map = vocalToSectionNotes(song(), take, p);
  if (!map.size) throw new Error('노래에서 음정을 찾지 못했어요. 또렷하게 "아~" 또는 가사로 불러 주세요');
  return map;
}

function openArrangeSheet(prefId) {
  // 이미 편곡된 곡이면 그 장르에서 시작하고, 자동으로 지은 곡이면 곡 전체를 바꾼다
  if (ARRANGE_STYLES[song().arrangeStyle]) arrangeOpts.style = song().arrangeStyle;
  if (song().auto) arrangeOpts.scope = 'all';
  openSheet('자동 편곡', (body, api) => {
    const s = song();
    const sec = section();
    const cands = melodyCandidates(s);
    const sung = s.tracks.filter(t => t.type === 'vocal' && activeTake(t));
    if (!cands.length && !sung.length) {
      body.append(
        h('p', { class: 'sub' }, '멜로디를 넣으면 거기에 어울리는 화음·베이스·드럼을 자동으로 채워 줘요.'),
        h('p', { class: 'sub' }, '멜로디는 두 가지로 넣을 수 있어요: ① 피아노·리드 트랙에 음을 찍거나, ② 보컬 트랙에서 직접 노래를 녹음하면 음정을 읽어서 멜로디로 바꿔요.'),
        h('button', { class: 'btn primary block', onclick: async () => { await api.close(); openComposeSheet(); } }, '🎼 멜로디도 자동으로 만들기'),
        h('button', { class: 'btn block', style: 'margin-top:8px', onclick: async () => { await api.close(); openAddTrackSheet(); } }, icon('plus'), ' 트랙 추가 (악기 또는 보컬)'));
      return;
    }
    const valid = id => id && (cands.some(t => t.id === id) || sung.some(t => `vocal:${t.id}` === id));
    let melId = valid(prefId) ? prefId
      : (pickMelody(s, sec) || pickMelody(s))?.id || (sung[0] ? `vocal:${sung[0].id}` : cands[0].id);
    const o = arrangeOpts;
    // 이미 이 장르로 편곡한 곡이면 다시 누를 때 다음 변형을 만든다
    const arranged = s.arrangeStyle === o.style && s.tracks.some(t => ['chords', 'pad', 'arp', 'bass', 'drums'].includes(t.role));
    const nextVariant = arranged ? (s.arrangeVariant || 0) + 1 : 0;
    const runArrange = async (e, variant) => {
      let summary;
      const btn = e.currentTarget;
      const label = btn.textContent;
      try {
        let sungMap = null;
        if (melId.startsWith('vocal:')) {
          btn.disabled = true;
          btn.textContent = '노래 음정 읽는 중...';
          sungMap = await sungMelody(melId.slice(6));
        }
        store.update(x => {
          const id = sungMap ? applySungMelody(x, sungMap) : melId;
          applyGenreFeel(x, o.style, { tempo: o.setBpm, master: o.master });
          summary = arrangeSong(x, { ...o, variant, melodyId: id, sectionId: sec.id, parts: { ...o.parts } });
          x.arrangeStyle = o.style;
          refreshLayers(x); // 코드가 바뀌었을 수 있으니 멜로디 화음도 다시 맞춘다
          x.arrangeVariant = variant;
        });
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
        btn.textContent = label;
        return;
      }
      await api.close();
      engine.syncMix(song());
      const v = variant ? `변형 ${variant} (${summary.variantDesc.slice(0, 3).join(', ')})` : '기본형';
      toast(`편곡 완료 · ${v} · ${summary[0]}${melId.startsWith('vocal:') ? ' · 노래에서 읽은 음은 "멜로디 (노래에서)" 트랙에 있어요' : ''}`);
    };
    const seg = (items, get, set) => h('div', { class: 'seg wide' }, items.map(([v, l]) =>
      h('button', { class: get() === v ? 'on' : '', onclick: () => { set(v); api.refresh(); } }, l)));
    body.append(
      h('p', { class: 'sub' }, '멜로디에 어울리는 코드를 찾아서 화음·패드·베이스·드럼을 스타일에 맞게 채워요. 구간 이름(인트로·벌스·코러스…)에 따라 세기도 달라져요. 마음에 안 들면 ↶ 로 되돌리면 돼요.'),
      field('멜로디', h('select', { class: 'inp', onchange: e => { melId = e.target.value; } },
        sung.map(t => h('option', { value: `vocal:${t.id}`, selected: `vocal:${t.id}` === melId }, `🎤 ${t.name} · 내 노래에서 멜로디 읽기`)),
        cands.map(t => h('option', { value: t.id, selected: t.id === melId }, `${t.name} (음 ${s.sections.reduce((a, x) => a + (x.data[t.id] || []).length, 0)}개)`))),
        sung.length ? h('p', { class: 'sub' }, '🎤 를 고르면 녹음한 노래의 음정을 악보로 옮긴 뒤 거기에 맞춰 편곡해요. 메트로놈이나 드럼 박자에 맞춰 부른 노래일수록 정확해요.') : null),
      field('편곡 스타일', h('div', { class: 'grid2' }, Object.entries(ARRANGE_STYLES).map(([k, st]) => h('button', {
        class: 'tile' + (o.style === k ? ' on' : ''), onclick: () => { o.style = k; api.refresh(); },
      }, h('b', {}, st.name), h('small', {}, st.desc))))),
      field('빠르기', hasVocalTakes(s)
        ? h('p', { class: 'sub' }, `녹음한 노래가 있어서 빠르기(${s.bpm} BPM)는 그대로 둬요.`)
        : h('button', { class: 'toggle' + (o.setBpm ? ' on' : ''), onclick: () => { o.setBpm = !o.setBpm; api.refresh(); } },
          (o.setBpm ? '✓ ' : '') + `장르 추천 빠르기로 (${s.bpm} → ${ARRANGE_STYLES[o.style].bpm} BPM)`)),
      field('코드 바꾸는 빈도', seg([[16, '1마디마다'], [8, '반 마디마다']], () => o.win, v => { o.win = v; })),
      field('범위', seg([['section', `'${sec.name}' 구간만`], ['all', '모든 구간']], () => o.scope, v => { o.scope = v; })),
      field('채울 파트', h('div', { class: 'chips wrap' }, [['chords', '화음'], ['pad', '패드'], ['arp', '아르페지오'], ['bass', '베이스'], ['drums', '드럼']].map(([k, l]) =>
        h('button', { class: 'toggle' + (o.parts[k] ? ' on' : ''), onclick: () => { o.parts[k] = !o.parts[k]; api.refresh(); } }, (o.parts[k] ? '✓ ' : '') + l)))),
      h('button', { class: 'btn primary block', style: 'margin-top:12px', onclick: e => runArrange(e, nextVariant) },
        arranged ? `🎲 다르게 다시 편곡 (변형 ${nextVariant})` : '✨ 자동 편곡하기'),
      arranged ? h('p', { class: 'sub', style: 'text-align:center;margin:6px 0' },
        `누를 때마다 같은 ${ARRANGE_STYLES[o.style].name} 안에서 악기·리듬·드럼 그루브·코드가 다르게 나와요. 마음에 들던 변형은 ↶ 로 돌아가면 돼요. `,
        h('button', { class: 'linkish', onclick: e => runArrange(e, 0) }, '기본형으로 편곡')) : '',
      h('button', { class: 'toggle' + (o.replaceDrums ? ' on' : ''), style: 'margin-top:10px', onclick: () => { o.replaceDrums = !o.replaceDrums; api.refresh(); } },
        (o.replaceDrums ? '✓ ' : '') + '내 드럼도 장르 비트로 바꾸기'),
      ARRANGE_STYLES[o.style].master ? h('button', { class: 'toggle' + (o.master ? ' on' : ''), style: 'margin-top:10px;margin-left:6px', onclick: () => { o.master = !o.master; api.refresh(); } },
        (o.master ? '✓ ' : '') + '장르 마스터링') : '',
      h('p', { class: 'sub' }, '이 옵션을 끄면 직접 만든 드럼은 그대로 두고 빈 구간만 채워요. 자동으로 만든 트랙은 이름에 "(자동)"이 붙고, 다시 편곡하면 그 트랙만 새로 바뀌어요.'));
  });
}

// ───────── 구간 ─────────
function nextSectionName(s) {
  const names = new Set(s.sections.map(x => x.name));
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!names.has(c)) return c;
  return String(s.sections.length + 1);
}

// 원래 구간의 음을 새 길이에 맞게 마디 단위로 반복 복사
function fitData(src, bars) {
  const data = {};
  for (const [k, arr] of Object.entries(src.data)) {
    const out = [];
    for (let b = 0; b < bars; b++) {
      const sb = b % src.bars;
      for (const n of arr) if (n.s >= sb * 16 && n.s < sb * 16 + 16) out.push({ ...n, s: n.s - sb * 16 + b * 16 });
    }
    data[k] = out;
  }
  return data;
}

function addSection(copyFrom = null) {
  let id;
  const cur = section();
  store.update(x => {
    const src = copyFrom ? x.sections.find(s => s.id === copyFrom) : null;
    const sec = {
      id: uid(), name: nextSectionName(x), bars: src ? src.bars : cur.bars,
      data: src ? fitData(src, src.bars) : {}, lyrics: '', chords: src?.chords ? src.chords.map(c => ({ ...c })) : undefined,
    };
    const at = src ? x.sections.indexOf(src) + 1 : x.sections.length;
    x.sections.splice(at, 0, sec);
    x.arrangement.push(sec.id);
    id = sec.id;
  });
  ui.sectionId = id;
  renderMain();
  toast(copyFrom ? '구간을 복제했어요. 조금씩 바꿔서 변화를 주세요' : '새 구간을 만들고 곡 구성 끝에 넣었어요');
}

function openAddSectionSheet() {
  openSheet('구간 추가', (body, api) => {
    const cur = section();
    body.append(
      h('button', { class: 'tile block', onclick: async () => { await api.close(); addSection(); } },
        h('b', {}, '빈 구간'), h('small', {}, '아무것도 없는 새 구간')),
      h('button', { class: 'tile block', onclick: async () => { await api.close(); addSection(cur.id); } },
        h('b', {}, `'${cur.name}' 복제`), h('small', {}, '지금 구간을 그대로 복사해서 조금만 바꾸기')),
      h('button', {
        class: 'tile block accent',
        onclick: async () => { await api.close(); openExpandSheet(cur.id); },
      }, h('b', {}, '✨ 전체 곡으로 확장'), h('small', {}, `'${cur.name}' 루프로 인트로부터 아웃트로까지 64마디 곡을 만들어요`)));
  });
}

const expandOpts = { vary: true, transitions: true, finalLift: true, genre: '', setBpm: false, replaceDrums: true, master: true, keyUp: 0 };
// 장르의 빠르기·스윙과 마스터 음색을 곡에 적용
function applyGenreFeel(x, g, { tempo, master }) {
  const G = ARRANGE_STYLES[g];
  if (!G) return;
  if (tempo && !hasVocalTakes(x)) { x.bpm = G.bpm; x.swing = G.swing || 0; }
  if (master && G.master) x.master = { ...x.master, bass: 0, treble: 0, ...G.master };
}
// ───────── 자동 작곡 ─────────
const composeOpts = { genre: 'kpop', mood: 'auto', length: 'full', sound: 'auto' };
const layerOpts = { sound: 'auto', layers: { harm: true, dbl: true, adlib: true, riff: true }, seed: 0 };
const newSeed = () => Math.floor(Math.random() * 2 ** 31);

// 트랙 크기를 재서 볼륨 균형을 맞춘다. 재는 동안 곡이 바뀌었으면 적용하지 않는다
async function autoMix({ history = true } = {}) {
  const s = song();
  const at = s.updatedAt;
  await vocals.ensureSong(s);
  const vol = await measureMix(s, { vocalSource: (t, k) => vocals.bufferFor(t, k) });
  if (!vol.size) throw new Error('소리가 나는 트랙이 두 개 이상 있어야 균형을 맞출 수 있어요');
  if (song().id !== s.id || song().updatedAt !== at) throw new Error('재는 동안 곡이 바뀌어서 그만뒀어요. 다시 눌러 주세요');
  store.update(x => applyMix(x, vol), { history });
  engine.syncMix(song());
}

function openComposeSheet() {
  openSheet('자동 작곡', (body, api) => {
    const s = song();
    const sec = section();
    const o = composeOpts;
    const redo = s.auto && !hasVocalTakes(s); // 자동으로 만든 곡이면 그 자리에서 다시 짓기
    const run = async (e, replace) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '작곡하고 소리 맞추는 중...';
      let n;
      try {
        await new Promise(r => setTimeout(r, 30)); // 글자가 먼저 보이게
        n = composeSong({ ...o, seed: newSeed() });
        const names = new Set(store.state.songs.map(x => x.name));
        for (let i = 2, base = n.name; names.has(n.name); i++) n.name = `${base} ${i}`;
        applyMix(n, await measureMix(n).catch(() => new Map())); // 크기를 못 재도 곡은 만든다
      } catch (err) {
        api.refresh();
        toast(err.message);
        return;
      }
      if (replace && song().id !== s.id) return;
      stopPlayback();
      if (replace) {
        store.update(x => {
          for (const k of ['tracks', 'sections', 'arrangement', 'bpm', 'key', 'scale', 'swing', 'master', 'auto', 'melody', 'arrangeStyle', 'arrangeVariant']) x[k] = n[k];
        }, { render: false });
      } else store.addSong(n);
      ui.sectionId = song().sections.find(x => sectionKind(x.name) === 'chorus')?.id;
      await api.close();
      engine.syncMix(song());
      renderMain();
      toast(`${replace ? '다르게 다시 지었어요' : `'${n.name}' 완성`} · ${ARRANGE_STYLES[o.genre].name} ▶ 전체 곡 재생으로 들어 보세요`);
    };
    body.append(...[
      h('p', { class: 'sub' }, '장르와 분위기만 고르면 멜로디·코드·반주·드럼까지 전체 곡을 새로 지어요. 누를 때마다 다른 곡이 나와요.'),
      field('장르', h('div', { class: 'grid2' }, Object.entries(ARRANGE_STYLES).map(([k, g]) => h('button', {
        class: 'tile' + (o.genre === k ? ' on' : ''), onclick: () => { o.genre = k; api.refresh(); },
      }, h('b', {}, g.name), h('small', {}, g.desc))))),
      field('분위기', h('div', { class: 'chips wrap' }, MOODS.map(m => h('button', {
        class: 'toggle' + (o.mood === m.id ? ' on' : ''), onclick: () => { o.mood = m.id; api.refresh(); },
      }, m.name)))),
      field('멜로디 소리', h('div', { class: 'chips wrap' }, MELODY_SOUNDS.map(m => h('button', {
        class: 'toggle' + (o.sound === m.id ? ' on' : ''), onclick: () => { o.sound = m.id; api.refresh(); },
      }, m.name)))),
      field('곡 길이', h('div', { class: 'seg wide' }, [['full', '전체 곡'], ['short', '짧게 (1분~1분 40초)']].map(([v, l]) =>
        h('button', { class: o.length === v ? 'on' : '', onclick: () => { o.length = v; api.refresh(); } }, l)))),
      h('button', { class: 'btn primary block', style: 'margin-top:12px', onclick: e => run(e, false) }, '🎼 새 곡 만들기'),
      redo ? h('button', { class: 'btn block', style: 'margin-top:8px', onclick: e => run(e, true) }, '🎲 지금 곡을 다르게 다시 짓기') : null,
      redo ? h('p', { class: 'sub' }, '지금 곡의 음이 모두 바뀌어요. ↶ 로 되돌릴 수 있어요.') : null,
      h('div', { class: 'label', style: 'margin-top:18px' }, h('span', {}, '지금 곡에서 멜로디만')),
      h('button', {
        class: 'btn block',
        onclick: async () => {
          store.update(x => { recomposeSection(x, sec.id, newSeed()); });
          await api.close();
          engine.syncMix(song());
          toast(`'${sec.name}' 멜로디를 새로 지었어요. 마음에 안 들면 다시 누르거나 ↶ 로 되돌리세요`);
        },
      }, `🎲 '${sec.name}' 멜로디 새로 만들기`),
      h('p', { class: 'sub' }, '이 구간의 코드에 맞춰 멜로디만 바꿔요. 드럼과 반주는 그대로예요.'),
    ].filter(Boolean));
  });
}

// ───────── 멜로디 강화 ─────────
function openMelodySheet() {
  openSheet('멜로디 강화', (body, api) => {
    const s = song();
    const mel = pickMelody(s);
    if (!mel) {
      body.append(
        h('p', { class: 'sub' }, '이 곡에는 아직 멜로디가 없어요. 자동 작곡으로 만들거나, 멜로디 트랙에 음을 찍은 뒤 다시 눌러 주세요.'),
        h('button', { class: 'btn primary block', onclick: async () => { await api.close(); openComposeSheet(); } }, '🎼 자동 작곡'));
      return;
    }
    const o = layerOpts;
    const S = soundFor(o.sound, s.arrangeStyle);
    const nm = id => INSTRUMENTS[id].name;
    const had = hasLayers(s);
    body.append(...[
      h('p', { class: 'sub' }, `'${mel.name}'에 어울리는 소리를 고르고 여러 겹으로 쌓아요. 멜로디 음은 바뀌지 않아요.`),
      field('소리', h('div', { class: 'grid2' }, MELODY_SOUNDS.map(m => {
        const x = soundFor(m.id, s.arrangeStyle);
        return h('button', { class: 'tile' + (o.sound === m.id ? ' on' : ''), onclick: () => { o.sound = m.id; api.refresh(); } },
          h('b', {}, m.name), h('small', {}, `${nm(x.main)} + ${nm(x.dbl)} + ${nm(x.harm)}`));
      }))),
      field('겹치기', h('div', {}, Object.entries(LAYERS).map(([k, L]) => h('button', {
        class: 'tile block' + (o.layers[k] ? ' on' : ''), onclick: () => { o.layers[k] = !o.layers[k]; api.refresh(); },
      }, h('b', {}, (o.layers[k] ? '✓ ' : '　') + L.label), h('small', {}, L.desc))))),
      h('button', {
        class: 'btn primary block', style: 'margin-top:12px',
        onclick: async e => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = '쌓고 소리 맞추는 중...';
          stopPlayback();
          try {
            store.update(x => { layerMelody(x, { sound: o.sound, layers: o.layers, setMain: true, seed: newSeed() }); });
          } catch (err) { toast(err.message); api.refresh(); return; }
          await autoMix({ history: false }).catch(() => {}); // 크기를 못 맞춰도 겹은 남긴다
          await api.close();
          engine.syncMix(song());
          toast(`멜로디를 '${nm(S.main)}' 소리로 바꾸고 겹쳤어요. ↶ 로 되돌릴 수 있어요`);
        },
      }, had ? '🎲 다르게 다시 쌓기' : '🎤 멜로디 강화하기'),
      h('p', { class: 'sub' }, '코러스, 마지막 코러스처럼 이름이 붙은 구간에 맞춰 넣어요. 구간이 하나뿐인 루프는 코러스처럼 쌓아요. 볼륨 균형도 다시 맞춰요.'),
    ]);
  });
}

// ───────── K팝 예제 ─────────
function startExample(ex, full) {
  stopPlayback();
  const s = buildExample(ex);
  store.addSong(s);
  const parts = { chords: true, pad: true, arp: true, bass: true, drums: true };
  let made = null;
  store.update(x => {
    applyGenreFeel(x, ex.genre, { tempo: false, master: true });
    const hook = x.sections[0];
    // 코드가 이미 정해져 있으므로 멜로디로 코드를 찾지 않고(melodyId 없음) 그 코드로 편곡한다
    arrangeSong(x, { style: ex.genre, win: 16, scope: 'section', sectionId: hook.id, melodyId: null, replaceDrums: true, parts });
    if (full) {
      made = expandLoop(x, hook.id, { vary: true, transitions: true, finalLift: true, genre: ex.genre }, uid).made;
      arrangeSong(x, { style: ex.genre, win: 16, scope: 'all', melodyId: null, replaceDrums: true, parts });
    }
  }, { history: false });
  ui.sectionId = made ? made['코러스'] : song().sections[0].id;
  engine.syncMix(song());
  renderMain();
  toast(full ? `'${ex.name}' 전체 곡을 만들었어요 ▶ 전체 곡 재생으로 들어 보세요` : `'${ex.name}' 훅을 만들었어요 ▶ 재생해 보고, 구간 + → 전체 곡으로 확장`);
}

function openExamplesSheet() {
  openSheet('K팝 예제로 시작', (body, api) => {
    body.append(
      h('p', { class: 'sub' }, '이 앱에서 새로 만든 4마디 훅(멜로디 + 코드)이에요. 고르면 새 노래로 만들어지고 장르에 맞춰 편곡돼요. 멜로디·코드·가사는 마음껏 바꿔서 내 곡으로 만드세요.'),
      ...EXAMPLES.map(ex => h('div', { class: 'card' },
        h('h4', {}, `${ex.name} `, h('small', { class: 'sub' }, `${ARRANGE_STYLES[ex.genre].name} · ${ex.bpm} BPM`)),
        h('p', { class: 'sub', style: 'margin:0 0 8px' }, ex.desc),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', onclick: async () => { await api.close(); startExample(ex, false); } }, '훅 루프만'),
          h('button', { class: 'btn primary', onclick: async () => { await api.close(); startExample(ex, true); } }, '✨ 전체 곡까지')))),
      h('p', { class: 'sub' }, '예제는 시작점이에요. 그대로 출시하기보다 멜로디를 내 노래로 바꾸고 가사를 붙여야 진짜 내 곡이 돼요.'));
  });
}

function openExpandSheet(srcId) {
  openSheet('전체 곡으로 확장', (body, api) => {
    const s = song();
    const src = s.sections.find(x => x.id === srcId) || section();
    const o = expandOpts;
    const roles = classifyTracks(s, src);
    const ROLE_KO = { drums: '드럼', bass: '베이스', pad: '패드', arp: '아르페지오', melody: '멜로디', harmony: '반주' };
    const used = s.tracks.filter(t => roles.has(t.id) && (src.data[t.id] || []).length);
    // 장르 편곡에 쓸 기준: 멜로디 → 없으면 음이 가장 많은 반주 → 없으면 전에 찾아 둔 코드
    const pick = r => used.filter(t => roles.get(t.id) === r).sort((x, y) => (src.data[y.id] || []).length - (src.data[x.id] || []).length)[0];
    const guide = pick('melody') || pick('harmony');
    const canGenre = !!guide || !!src.chords?.length;
    if (!canGenre) o.genre = '';
    const bpm = o.genre && o.setBpm && !hasVocalTakes(s) ? ARRANGE_STYLES[o.genre].bpm : s.bpm;
    const ST = structureFor(o.genre || null);
    const totalBars = structureBars(ST);
    const sec = 60 / bpm * 4 * totalBars;
    const kpopForm = ST !== structureFor(null);
    if (!kpopForm || hasVocalTakes(s)) o.keyUp = 0;
    const toggle = (k, label, desc) => h('button', {
      class: 'tile block' + (o[k] ? ' on' : ''), onclick: () => { o[k] = !o[k]; api.refresh(); },
    }, h('b', {}, (o[k] ? '✓ ' : '　') + label), h('small', {}, desc));
    const genreTile = (k, name, desc) => h('button', {
      class: 'tile' + (o.genre === k ? ' on' : ''), disabled: k && !canGenre, onclick: () => { o.genre = k; api.refresh(); },
    }, h('b', {}, name), h('small', {}, desc));
    body.append(...[
      h('p', { class: 'sub' }, `'${src.name}' 구간을 바탕으로 실제 음원 구성(${totalBars}마디, 약 ${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초)을 만들어요.`),
      h('div', { class: 'card', style: 'font-size:13px;line-height:1.7' },
        ST.order.map((n, i) => (ST.order.indexOf(n) === i ? `${n}(${ST.sections.find(x => x[0] === n)[1]})` : n)).join(' → ')),
      used.length ? h('p', { class: 'sub' }, '트랙 역할(자동으로 알아냄): ' + used.map(t => `${t.name}=${ROLE_KO[roles.get(t.id)]}`).join(' · ')) : null,
      field('장르', h('div', { class: 'grid2' },
        genreTile('', '내 악기 그대로', '루프에 있는 악기만으로 확장'),
        Object.entries(ARRANGE_STYLES).map(([k, g]) => genreTile(k, g.name, g.desc))),
        canGenre ? (o.genre ? h('p', { class: 'sub' }, '확장한 뒤 그 장르의 화음·패드·아르페지오·베이스·드럼을 구간마다 알맞게 채워요. 직접 친 베이스는 그대로 둬요.') : null)
          : h('p', { class: 'sub' }, '장르 편곡은 멜로디나 화음이 있는 루프에서 할 수 있어요.')),
      o.genre && !hasVocalTakes(s) ? h('button', { class: 'toggle' + (o.setBpm ? ' on' : ''), onclick: () => { o.setBpm = !o.setBpm; api.refresh(); } },
        (o.setBpm ? '✓ ' : '') + `장르 추천 빠르기로 (${s.bpm} → ${ARRANGE_STYLES[o.genre].bpm} BPM${ARRANGE_STYLES[o.genre].swing ? ', 스윙' : ''})`) : null,
      o.genre ? h('button', { class: 'toggle' + (o.replaceDrums ? ' on' : ''), onclick: () => { o.replaceDrums = !o.replaceDrums; api.refresh(); } },
        (o.replaceDrums ? '✓ ' : '') + '드럼도 장르 비트로 바꾸기') : null,
      o.genre && ARRANGE_STYLES[o.genre].master ? h('button', { class: 'toggle' + (o.master ? ' on' : ''), onclick: () => { o.master = !o.master; api.refresh(); } },
        (o.master ? '✓ ' : '') + `장르 마스터링 (밝기·저음, 내보내기 ${ARRANGE_STYLES[o.genre].master.target} LUFS)`) : null,
      kpopForm && !hasVocalTakes(s) ? field('마지막 코러스 키 올리기', h('div', { class: 'seg wide' }, [[0, '안 함'], [1, '반음 ↑'], [2, '온음 ↑']].map(([v, l]) =>
        h('button', { class: o.keyUp === v ? 'on' : '', onclick: () => { o.keyUp = v; api.refresh(); } }, l)))) : null,
      toggle('vary', '구간마다 변화 주기', '인트로는 가볍게, 벌스는 덜어내고 멜로디를 낮게, 프리코러스는 차오르게, 브릿지는 화음을 길게 깔고, 아웃트로는 서서히'),
      toggle('transitions', '자연스러운 연결', '4마디마다 작은 필인과 베이스 연결음, 구간 끝 필인, 라이저·임팩트, 터지기 직전 한 박 정지'),
      toggle('finalLift', '마지막 코러스 강조', '멜로디를 한 옥타브 위로 겹치고, 크래시·오픈햇을 더해 가장 크게'),
      h('button', {
        class: 'btn primary block', style: 'margin-top:12px',
        onclick: async () => {
          let made;
          try {
            store.update(x => {
              if (o.genre) applyGenreFeel(x, o.genre, { tempo: o.setBpm, master: o.master });
              made = expandLoop(x, src.id, { ...o, genre: o.genre || null }, uid).made;
              if (o.genre) {
                arrangeSong(x, {
                  style: o.genre, win: 16, scope: 'all', melodyId: guide?.id || null, replaceDrums: o.replaceDrums,
                  parts: { chords: true, pad: true, arp: true, bass: true, drums: true },
                });
              }
              if (o.keyUp) keyChange(x, o.keyUp);
            });
          } catch (err) { store.undo(); toast(err.message); return; } // 반쯤 바뀐 상태를 남기지 않는다
          await api.close();
          engine.syncMix(song());
          ui.sectionId = made['코러스'];
          renderMain();
          toast(`전체 곡을 만들었어요${o.genre ? ` (${ARRANGE_STYLES[o.genre].name})` : ''} ▶ 전체 곡 재생으로 들어 보세요`);
        },
      }, '✨ 확장하기'),
      h('p', { class: 'sub' }, `원래 '${src.name}' 구간은 지워지지 않고 구간 목록에 남아요. 마음에 안 들면 ↶ 로 되돌리면 돼요. 벌스·브릿지 멜로디를 새로 바꾸면 더 진짜 곡 같아져요.`),
    ].filter(Boolean));
  });
}
function hasNotesBeyond(sec, bars) {
  const end = bars * 16;
  return Object.values(sec.data).some(arr => arr.some(n => n.s >= end));
}

function trimSection(sec) {
  const end = sec.bars * 16;
  for (const k of Object.keys(sec.data)) {
    sec.data[k] = sec.data[k].filter(n => n.s < end).map(n => (n.l ? { ...n, l: Math.min(n.l, end - n.s) } : n));
  }
  if (sec.chords) sec.chords = sec.chords.filter(c => c.s < end);
}

function openSectionSheet(id) {
  openSheet('구간 설정', (body, api) => {
    const sec = song().sections.find(s => s.id === id);
    if (!sec) return;
    const setS = (fn, opts) => store.update(x => fn(x.sections.find(s => s.id === id)), opts);
    body.append(
      field('이름', h('input', {
        class: 'inp', value: sec.name, maxlength: 20,
        onchange: e => setS(s => { s.name = e.target.value.trim() || s.name; }),
      })),
      h('div', { class: 'quick' }, ['인트로', '벌스', '프리코러스', '코러스', '브릿지', '아웃트로'].map(n =>
        h('button', { class: 'mini-chip', onclick: () => { setS(s => { s.name = n; }); api.refresh(); } }, n))),
      field('길이', h('div', { class: 'seg wide' }, [1, 2, 4, 8].map(b => h('button', {
        class: sec.bars === b ? 'on' : '',
        onclick: () => {
          if (b < sec.bars && hasNotesBeyond(sec, b) && !confirm(`${b}마디 뒤에 있는 음은 지워져요. 줄일까요?`)) return;
          setS(s => { s.bars = b; trimSection(s); });
          api.refresh();
        },
      }, `${b}마디`)))),
      field('이 구간 가사', h('textarea', {
        class: 'inp area', rows: 4, placeholder: '녹음할 때 화면에 크게 보여줘요',
        oninput: e => setS(s => { s.lyrics = e.target.value; }, { render: false, coalesce: `ly:${id}` }),
      }, sec.lyrics || '')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: async () => { await api.close(); addSection(id); } }, '구간 복제'),
        h('button', {
          class: 'btn',
          onclick: () => { if (confirm('이 구간의 모든 트랙 음을 지울까요?')) setS(s => { s.data = {}; delete s.chords; }); },
        }, '모두 비우기')));
    if (song().sections.length > 1) {
      body.append(h('button', {
        class: 'btn danger block', style: 'margin-top:8px',
        onclick: async () => {
          if (!confirm(`구간 '${sec.name}'을(를) 삭제할까요?`)) return;
          await api.close();
          store.update(x => {
            x.sections = x.sections.filter(s => s.id !== id);
            x.arrangement = x.arrangement.filter(a => a !== id);
            if (!x.arrangement.length) x.arrangement = [x.sections[0].id];
          });
        },
      }, icon('trash'), ' 구간 삭제'));
    }
  });
}

function openArrangementSheet() {
  openSheet('곡 구성', (body, api) => {
    const s = song();
    const move = (i, d) => store.update(x => {
      const a = x.arrangement;
      [a[i], a[i + d]] = [a[i + d], a[i]];
    });
    body.append(h('p', { class: 'sub' }, '구간을 재생할 순서대로 쌓아요. "전체 곡" 재생, 보컬 녹음, WAV 내보내기가 이 순서를 따라요.'));
    const list = h('div');
    s.arrangement.forEach((id, i) => {
      const sec = s.sections.find(x => x.id === id);
      if (!sec) return;
      list.append(h('div', { class: 'list-item' },
        h('span', { class: 'num' }, String(i + 1)),
        h('span', { class: 'grow' }, h('b', {}, sec.name), ' ', h('small', {}, `${sec.bars}마디`)),
        h('button', { class: 'icon-btn', 'aria-label': '위로', disabled: i === 0, onclick: () => { move(i, -1); api.refresh(); } }, icon('up')),
        h('button', { class: 'icon-btn', 'aria-label': '아래로', disabled: i === s.arrangement.length - 1, onclick: () => { move(i, 1); api.refresh(); } }, icon('down')),
        h('button', { class: 'icon-btn', 'aria-label': '빼기', onclick: () => { store.update(x => { x.arrangement.splice(i, 1); }); api.refresh(); } }, icon('x'))));
    });
    if (!s.arrangement.length) list.append(h('p', { class: 'hint' }, '아직 비어 있어요. 아래에서 구간을 추가하세요.'));
    body.append(
      list,
      h('div', { class: 'label', style: 'margin-top:14px' }, h('span', {}, '맨 뒤에 추가'), h('span', {}, arrangementInfo(song()))),
      h('div', { class: 'chips wrap' }, s.sections.map(sec => h('button', {
        class: 'chip',
        onclick: () => { store.update(x => { x.arrangement.push(sec.id); }); api.refresh(); },
      }, `+ ${sec.name}`, h('small', {}, `${sec.bars}마디`)))));
  });
}

function openLyricsSheet() {
  openSheet('가사', (body) => {
    const s = song();
    const order = [];
    for (const id of s.arrangement) if (!order.includes(id)) order.push(id);
    for (const x of s.sections) if (!order.includes(x.id)) order.push(x.id);
    body.append(h('p', { class: 'sub' }, '구간마다 가사를 적어요. 같은 구간이 여러 번 나오면 가사도 반복돼요. 녹음할 때 화면에 크게 보여주고, 음반 파일에도 들어가요.'));
    for (const id of order) {
      const sec = s.sections.find(x => x.id === id);
      body.append(field(`${sec.name} · ${sec.bars}마디`, h('textarea', {
        class: 'inp area', rows: 4,
        oninput: e => store.update(x => { x.sections.find(y => y.id === id).lyrics = e.target.value; }, { render: false, coalesce: `ly:${id}` }),
      }, sec.lyrics || '')));
    }
  });
}

// ───────── 노래 ─────────
function openSongSettings() {
  openSheet('노래 설정', (body) => {
    const s = song();
    const bpmVal = h('div', { class: 'val' }, String(s.bpm));
    const range = h('input', { type: 'range', min: 50, max: 200, step: 1, value: s.bpm, oninput: e => setBpm(+e.target.value, false) });
    function setBpm(v, updRange = true) {
      v = Math.max(50, Math.min(200, Math.round(v)));
      store.update(x => { x.bpm = v; }, { coalesce: 'bpm' });
      bpmVal.textContent = v;
      if (updRange) range.value = v;
    }
    let taps = [];
    const swingLabel = h('span', { class: 'muted' }, `${s.swing}%`);
    const met = store.settings.metronome;
    body.append(
      field('노래 제목', h('input', {
        class: 'inp', value: s.name, maxlength: 40,
        onchange: e => store.update(x => { x.name = e.target.value.trim() || x.name; }),
      })),
      field('빠르기 (BPM)',
        h('div', { class: 'stepper' },
          h('button', { class: 'btn', 'aria-label': '느리게', onclick: () => setBpm(song().bpm - 1) }, '−'),
          bpmVal,
          h('button', { class: 'btn', 'aria-label': '빠르게', onclick: () => setBpm(song().bpm + 1) }, '+')),
        range,
        h('button', {
          class: 'btn block',
          onclick: () => {
            const now = performance.now();
            taps = taps.filter(t => now - t < 2500);
            taps.push(now);
            if (taps.length >= 3) setBpm(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)));
            else if (taps.length === 1) toast('원하는 박자에 맞춰 계속 눌러주세요');
          },
        }, '박자에 맞춰 누르기 (탭 템포)')),
      h('div', { class: 'opt-row' },
        h('span', {}, '메트로놈', h('small', {}, ' 재생할 때 박자 소리')),
        h('button', {
          class: 'toggle' + (met ? ' on' : ''),
          onclick: e => {
            store.updateState(st => { st.settings.metronome = !st.settings.metronome; });
            e.target.classList.toggle('on', store.settings.metronome);
            e.target.textContent = store.settings.metronome ? '켜짐' : '꺼짐';
          },
        }, met ? '켜짐' : '꺼짐')),
      field(h('span', {}, '스윙 (리듬 출렁임) · ', swingLabel), h('input', {
        type: 'range', min: 0, max: 60, step: 5, value: s.swing,
        oninput: e => { swingLabel.textContent = `${e.target.value}%`; store.update(x => { x.swing = +e.target.value; }, { render: false, coalesce: 'swing' }); },
        onchange: () => store.emit(),
      }), h('p', { class: 'sub' }, '0%는 딱딱 맞는 리듬, 올릴수록 힙합·재즈처럼 그루브가 생겨요.')),
      field('키 (으뜸음)', h('select', {
        class: 'inp', onchange: e => store.update(x => { x.key = +e.target.value; }),
      }, NOTE_NAMES.map((n, i) => h('option', { value: i, selected: i === s.key }, `${n} (${DOREMI[i]})`)))),
      field('스케일', h('select', {
        class: 'inp', onchange: e => store.update(x => { x.scale = e.target.value; }),
      }, Object.entries(SCALES).map(([k, v]) => h('option', { value: k, selected: k === s.scale }, v.name)))),
      h('p', { class: 'sub' }, '키와 스케일은 피아노롤의 "스케일 음만", 코드 진행 도우미, 그리고 목소리 음정 보정의 기준이 돼요.'));
  });
}

function switchSong(id) {
  stopPlayback();
  ui.sectionId = null;
  store.setCurrent(id);
  vocals.loadSong(song());
}

const fmtDate = t => new Date(t).toLocaleString(LANG === 'ko' ? 'ko-KR' : 'en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function downloadBlob(blob, name) {
  name = tr(name);
  if (isNative) {
    // 앱: 폰의 문서/AlbumStudio 폴더에 저장 (안 되면 공유 창)
    return saveFile(blob, name).then(where => { if (where) toast(tr('저장했어요: {0}').replace('{0}', where)); })
      .catch(e => alert(tr('저장하지 못했어요') + ': ' + e.message));
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function exportFullBackup() {
  toast('녹음까지 포함한 백업을 만드는 중...');
  const files = [{ name: 'project.json', data: store.exportJSON() }];
  for (const id of store.usedTakeIds()) {
    const r = await db.get('audio', `raw:${id}`).catch(() => null);
    if (r) files.push({ name: `audio/${id}.wav`, data: encodeWav([r.data], r.sr, { trim: false, normalize: false }) });
  }
  for (const a of store.state.albums) {
    if (!a.coverKey) continue;
    const b = await db.get('files', a.coverKey).catch(() => null);
    if (b) files.push({ name: `covers/${encodeURIComponent(a.coverKey)}.jpg`, data: b });
  }
  const zip = await makeZip(files);
  downloadBlob(zip, `음반스튜디오_전체백업_${new Date().toISOString().slice(0, 10)}.zip`);
}

async function importBackup(f) {
  if (/\.zip$/i.test(f.name)) {
    const map = readZip(await f.arrayBuffer());
    const proj = map.get('project.json');
    if (!proj) throw new Error('project.json이 없어요');
    const n = store.importData(JSON.parse(new TextDecoder().decode(proj)));
    for (const [name, bytes] of map) {
      if (name.startsWith('audio/')) {
        const id = name.slice(6, -4);
        const { sr, data } = decodeWav(bytes.slice().buffer);
        await db.put('audio', `raw:${id}`, { sr, data });
      } else if (name.startsWith('covers/')) {
        await db.put('files', decodeURIComponent(name.slice(7, -4)), new Blob([bytes.slice()], { type: 'image/jpeg' }));
      }
    }
    return n;
  }
  return store.importData(JSON.parse(await f.text()));
}

function openSongsSheet() {
  openSheet('내 노래', (body, api) => {
    const cur = store.state.currentId;
    const songs = [...store.state.songs].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const s of songs) {
      body.append(h('div', { class: 'list-item' + (s.id === cur ? ' current' : '') },
        h('button', { class: 'grow', onclick: async () => { await api.close(); switchSong(s.id); } },
          h('b', {}, s.name), h('br'), h('small', {}, `${s.bpm} BPM · ${fmtDate(s.updatedAt)} 수정`)),
        h('button', {
          class: 'icon-btn', 'aria-label': `${s.name} 삭제`,
          onclick: () => {
            if (!confirm(`'${s.name}'을(를) 삭제할까요? 되돌릴 수 없어요.`)) return;
            if (s.id === cur) { stopPlayback(); ui.sectionId = null; }
            store.deleteSong(s.id);
            api.refresh();
          },
        }, icon('trash'))));
    }
    const fileInp = h('input', {
      type: 'file', accept: '.json,.zip,application/json,application/zip', class: 'hidden',
      onchange: async e => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          const n = await importBackup(f);
          toast(`${n}곡을 불러왔어요`);
          api.refresh();
        } catch (err) {
          alert('불러오지 못했어요: ' + err.message);
        }
      },
    });
    body.append(
      h('button', {
        class: 'btn primary block', style: 'margin-top:12px',
        onclick: async () => { await api.close(); stopPlayback(); ui.sectionId = null; store.addSong(); toast('새 노래를 만들었어요'); },
      }, icon('plus'), ' 새 노래 만들기'),
      h('button', { class: 'btn block', style: 'margin-top:8px', onclick: async () => { await api.close(); openComposeSheet(); } }, '🎼 자동 작곡'),
      h('button', { class: 'btn block', style: 'margin-top:8px', onclick: async () => { await api.close(); openExamplesSheet(); } }, '🎵 K팝 예제로 시작'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: async () => { await api.close(); openLyricsSheet(); } }, icon('lyrics'), ' 가사'),
        h('button', { class: 'btn', onclick: async () => { await api.close(); openGuideSheet(store); } }, icon('book'), ' 출시 가이드')),
      h('div', { class: 'label', style: 'margin-top:18px' }, h('span', {}, '백업 (폰을 바꾸거나 앱을 지우기 전에)')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => exportFullBackup().catch(e => alert(e.message)) }, '전체 백업 (녹음 포함)'),
        h('button', {
          class: 'btn',
          onclick: () => downloadBlob(new Blob([store.exportJSON()], { type: 'application/json' }), `음반스튜디오_백업_${new Date().toISOString().slice(0, 10)}.json`),
        }, '가벼운 백업 (악보만)')),
      h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => fileInp.click() }, '백업 불러오기'),
      fileInp,
      h('div', { class: 'label', style: 'margin-top:18px' }, h('span', {}, '언어')),
      h('div', { class: 'seg', translate: 'no' }, LANGS.map(([code, label]) =>
        h('button', { class: code === LANG ? 'on' : '', onclick: () => { if (code !== LANG) setLang(code); } }, label))),
      h('div', { class: 'btn-row', style: 'margin-top:8px' },
        needsPrivacyOptions() ? h('button', { class: 'btn', onclick: () => showPrivacyOptions() }, '광고 개인정보 설정') : '',
        h('button', { class: 'btn', onclick: () => openUrl(PRIVACY_URL) }, '개인정보처리방침')));
  });
}

function openExportSheet() {
  openSheet('내보내기', (body) => {
    const s = song();
    const out = h('div');
    const stat = h('small', { class: 'muted' });
    const btn = h('button', {
      class: 'btn primary block',
      onclick: async () => {
        btn.disabled = true;
        stopPlayback();
        try {
          const r = await renderMastered(song(), vocals, (p, label) => { btn.textContent = `${label}... ${Math.round(p * 100)}%`; });
          const name = safeName(song().name) + '.wav';
          const blob = encodeWav(r.channels, r.sr, { meta: wavMeta(song(), store.album?.songIds.includes(song().id) ? store.album : null) });
          const file = new File([blob], name, { type: 'audio/wav' });
          const url = URL.createObjectURL(blob);
          const canShare = !!navigator.canShare && navigator.canShare({ files: [file] });
          const st = r.stats;
          out.replaceChildren(
            h('audio', { controls: true, src: url, class: 'player' }),
            h('div', { class: 'btn-row' },
              isNative
                ? h('button', { class: 'btn primary', onclick: () => downloadBlob(blob, name) }, icon('download'), ' 저장')
                : h('a', { class: 'btn primary', href: url, download: name }, icon('download'), ' 저장'),
              isNative ? h('button', { class: 'btn', onclick: () => shareFile(blob, name, song().name) }, icon('share'), ' 공유')
                : canShare ? h('button', {
                  class: 'btn', onclick: () => navigator.share({ files: [file], title: song().name }).catch(() => {}),
                }, icon('share'), ' 공유') : ''),
            h('p', { class: 'sub' }, `${name} · ${(blob.size / 1048576).toFixed(1)}MB · 44.1kHz 16비트 스테레오`),
            h('p', { class: 'ok' }, `마스터링: ${st.before.toFixed(1)} → ${st.after.toFixed(1)} LUFS · 트루 피크 ${st.truePeakDb.toFixed(1)} dBTP`));
          btn.textContent = '다시 만들기';
          maybeInterstitial();
        } catch (e) {
          console.error(e);
          toast('만들기에 실패했어요: ' + e.message);
          btn.textContent = 'WAV 만들기';
        }
        btn.disabled = false;
      },
    }, 'WAV 만들기 (마스터링 포함)');
    const target = s.master.target;
    stat.textContent = target == null ? '음량 맞춤: 끔 (믹서 탭에서 바꿀 수 있어요)' : `음량 맞춤: ${target} LUFS, 최대 -1dBTP (믹서 탭에서 바꿀 수 있어요)`;
    body.append(
      h('p', { class: 'sub' }, `"곡 구성" 순서대로 전체 곡을 파일 하나로 만들어요. (${arrangementInfo(s)})`),
      stat, btn, out,
      h('div', { class: 'label', style: 'margin-top:16px' }, h('span', {}, '다른 형식')),
      h('button', {
        class: 'btn block',
        onclick: () => { downloadBlob(songToMidi(song()), safeName(song().name) + '.mid'); toast('MIDI 파일을 저장했어요 (보컬은 빠져요)'); },
      }, icon('keys'), ' MIDI 파일 (다른 작곡 프로그램용)'),
      h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => showTabFromSheet('album') }, icon('disc'), ' 여러 곡을 음반으로 묶기 → 음반 탭'),
      h('button', { class: 'btn block', style: 'margin-top:8px', onclick: () => openGuideSheet(store) }, icon('book'), ' 출시하려면? 출시 가이드 보기'));
  });
}

async function showTabFromSheet(t) {
  history.back();
  await new Promise(r => setTimeout(r, 50));
  showTab(t);
}

// ───────── 시작 ─────────
function init() {
  store.onSaveError = () => alert('저장 공간이 부족해서 노래를 저장하지 못했어요. 내 노래 → 백업을 먼저 하고, 안 쓰는 노래를 지워 주세요.');
  $('#btn-songs').append(icon('menu'));
  $('#btn-export').append(icon('download'));
  $('#btn-undo').append(icon('undo'));
  $('#btn-redo').append(icon('redo'));
  $('#btn-songs').addEventListener('click', openSongsSheet);
  $('#btn-export').addEventListener('click', openExportSheet);
  $('#btn-undo').addEventListener('click', doUndo);
  $('#btn-redo').addEventListener('click', doRedo);
  $('#song-name').addEventListener('click', openSongSettings);
  $('#info-chip').addEventListener('click', openSongSettings);
  $('#btn-play').addEventListener('click', togglePlay);
  $('#arr-strip').addEventListener('click', openArrangementSheet);
  $('#btn-arrange').addEventListener('click', () => openArrangeSheet());
  $('#btn-compose').addEventListener('click', () => openComposeSheet());
  $('#btn-melody').addEventListener('click', () => openMelodySheet());
  document.querySelectorAll('#play-mode button').forEach(b => b.addEventListener('click', () => {
    ui.playMode = b.dataset.mode;
    renderMain();
  }));
  document.querySelectorAll('#tabs button').forEach(b => {
    b.prepend(icon(b.dataset.icon));
    b.addEventListener('click', () => showTab(b.dataset.tab));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      store.flush();
      if (vocalEditor.recording) vocalEditor.stopRecording();
      else stopPlayback();
    }
  });
  window.addEventListener('pagehide', () => store.flush());
  window.addEventListener('keydown', e => {
    if (e.target.matches('input, textarea, select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    else if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  });
  let rt = null;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderTracks, 150); });

  renderMain();
  showTab('compose');
  requestAnimationFrame(frame);
  vocals.onChange(() => { if (song().tracks.some(t => t.type === 'vocal')) renderTracks(); });
  vocals.loadSong(song());
  requestPersist();
  cleanupAudio(store.usedTakeIds());

  initAds();
  if ('serviceWorker' in navigator && !isNative) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();
