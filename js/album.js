import { tr } from './i18n.js';
// 음반 탭: 음반 정보, 커버 만들기, 수록곡 순서·곡 정보, 마스터링된 음반 파일 묶음 만들기
import { h, icon, openSheet, field, toast } from './dom.js';
import { db } from './db.js';
import { renderSong, songBars, stepDur, activeTake } from './engine.js';
import { encodeWav } from './wav.js';
import { makeZip } from './zip.js';
import { runJob } from './vocals.js';
import { createAlbum } from './store.js';
import { NOTE_NAMES, SCALES } from './theory.js';

export const GENRES = ['발라드', '댄스', '랩/힙합', 'R&B/소울', '인디음악', '록/메탈', '포크/블루스', '일렉트로니카', '성인가요/트로트', 'OST', '재즈', '팝', '어쿠스틱', '뉴에이지', '기타 장르'];
const PALETTES = [['#8b5cf6', '#22d3ee'], ['#f97316', '#f43f5e'], ['#0f172a', '#475569'], ['#facc15', '#f97316'], ['#10b981', '#0ea5e9'], ['#fdf2f8', '#f9a8d4'], ['#111111', '#3f3f46'], ['#1e3a8a', '#9333ea']];

export const safeName = n => (n || '노래').replace(/[\\/:*?"<>|]/g, '_').trim() || '노래';
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
export const songSeconds = song => songBars(song) * 16 * stepDur(song.bpm);
export const albumType = n => (n <= 3 ? '싱글' : n <= 6 ? 'EP (미니앨범)' : '정규 앨범');

// 곡 하나를 렌더링하고 마스터링한다 (보컬 보정이 끝날 때까지 기다림)
export async function renderMastered(song, vocals, onProgress) {
  onProgress?.(0.05, '보컬 준비 중');
  await vocals.ensureSong(song);
  onProgress?.(0.2, '곡 만드는 중');
  const buf = await renderSong(song, { mode: 'song', vocalSource: (t, k) => vocals.bufferFor(t, k) });
  const channels = [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()];
  const res = await runJob(
    { type: 'master', channels, sr: buf.sampleRate, target: song.master?.target === undefined ? -14 : song.master.target, ceiling: -1 }, // null = 맞추지 않음
    channels.map(c => c.buffer),
    p => onProgress?.(0.5 + p * 0.4, '마스터링 중'));
  onProgress?.(1, '완료');
  return { channels: res.channels, sr: buf.sampleRate, stats: res.stats };
}

export function wavMeta(song, album, index) {
  return {
    title: song.name + (song.meta?.featuring ? ` (Feat. ${song.meta.featuring})` : ''),
    artist: album?.artist || song.meta?.artist || '',
    album: album?.title || '',
    genre: album?.genre || song.meta?.genre || '',
    date: album?.releaseDate ? album.releaseDate.slice(0, 4) : String(new Date().getFullYear()),
    track: index != null ? String(index + 1) : '',
  };
}

export function lyricsText(song) {
  const seen = [];
  for (const id of song.arrangement) {
    const s = song.sections.find(x => x.id === id);
    if (s && s.lyrics?.trim()) seen.push(s.lyrics.trim());
  }
  return seen.join('\n\n');
}

export async function loadCover(album) {
  if (!album?.coverKey) return null;
  try { return await db.get('files', album.coverKey); } catch { return null; }
}

export class AlbumView {
  constructor(app) {
    this.app = app; // { store, engine, vocals, downloadBlob, stopPlayback }
    this.root = document.getElementById('view-album');
    this.coverUrl = null;
    this.coverFor = null;
  }

  get album() { return this.app.store.album; }

  setA(fn, render = true) {
    this.app.store.updateState(st => fn(st.albums.find(a => a.id === st.currentAlbumId)), { render: false });
    if (render) this.render();
  }

  async coverPreview(el) {
    const a = this.album;
    if (this.coverFor !== a.coverKey) {
      if (this.coverUrl) URL.revokeObjectURL(this.coverUrl);
      this.coverUrl = null;
      this.coverFor = a.coverKey;
      const b = await loadCover(a);
      if (b) this.coverUrl = URL.createObjectURL(b);
    }
    if (this.coverUrl) el.replaceChildren(h('img', { src: this.coverUrl, alt: '앨범 커버' }));
  }

  render() {
    const { store } = this.app;
    const a = this.album;
    const songs = a.songIds.map(id => store.state.songs.find(s => s.id === id)).filter(Boolean);
    const coverBox = h('button', { class: 'cover', 'aria-label': '커버 만들기', onclick: () => this.coverSheet() },
      h('div', { class: 'cover-empty' }, icon('image'), h('span', {}, '커버 만들기')));
    this.coverPreview(coverBox);

    const albums = store.state.albums;
    const picker = albums.length > 1 ? h('select', {
      class: 'inp sm', onchange: e => { store.updateState(st => { st.currentAlbumId = e.target.value; }, { render: false }); this.render(); },
    }, albums.map(x => h('option', { value: x.id, selected: x.id === a.id }, x.title || '제목 없음'))) : null;

    const info = h('div', { class: 'album-info' },
      field('음반 제목', h('input', { class: 'inp', value: a.title, maxlength: 60, onchange: e => this.setA(x => { x.title = e.target.value.trim(); }) })),
      field('아티스트 (활동명)', h('input', { class: 'inp', value: a.artist, maxlength: 40, placeholder: '모든 곡에 똑같이 표기돼요', onchange: e => this.setA(x => { x.artist = e.target.value.trim(); }) })),
      h('div', { class: 'grid2' },
        field('장르', h('select', { class: 'inp', onchange: e => this.setA(x => { x.genre = e.target.value; }, false) },
          h('option', { value: '' }, '선택하세요'), GENRES.map(g => h('option', { value: g, selected: a.genre === g }, g)))),
        field('발매 예정일', h('input', { class: 'inp', type: 'date', value: a.releaseDate, onchange: e => this.setA(x => { x.releaseDate = e.target.value; }) }))),
      field('레이블 / 기획사 (없으면 비워두세요)', h('input', { class: 'inp', value: a.label, maxlength: 40, onchange: e => this.setA(x => { x.label = e.target.value.trim(); }, false) })));

    const list = h('div', { class: 'card' },
      h('h4', {}, `수록곡 · ${songs.length}곡 · ${albumType(songs.length)} · ${fmtTime(songs.reduce((t, s) => t + songSeconds(s), 0))}`),
      songs.length ? null : h('p', { class: 'sub' }, '아래에서 곡을 넣어 주세요.'),
      ...songs.map((s, i) => h('div', { class: 'list-item' },
        h('span', { class: 'num' }, String(i + 1)),
        h('button', { class: 'grow', onclick: () => this.songSheet(s.id) },
          h('b', {}, s.name), h('br'),
          h('small', {}, `${fmtTime(songSeconds(s))} · ${[s.meta.composer && '작곡 ✓', lyricsText(s) && '가사 ✓'].filter(Boolean).join(' · ') || '곡 정보를 눌러 채워주세요'}`)),
        h('button', { class: 'icon-btn', 'aria-label': '위로', disabled: i === 0, onclick: () => this.setA(x => { [x.songIds[i - 1], x.songIds[i]] = [x.songIds[i], x.songIds[i - 1]]; }) }, icon('up')),
        h('button', { class: 'icon-btn', 'aria-label': '빼기', onclick: () => this.setA(x => { x.songIds.splice(i, 1); }) }, icon('x')))),
      h('div', { class: 'chips wrap', style: 'margin-top:10px' },
        store.state.songs.filter(s => !a.songIds.includes(s.id)).map(s => h('button', {
          class: 'chip', onclick: () => this.setA(x => { x.songIds.push(s.id); }),
        }, `+ ${s.name}`))));

    const checks = this.checks(a, songs);
    const checkCard = h('div', { class: 'card' },
      h('h4', {}, '출시 전 점검'),
      ...checks.map(([ok, text]) => h('div', { class: 'check-line' + (ok ? ' ok' : '') }, ok ? '✓ ' : '• ', text)),
      h('button', { class: 'btn block', style: 'margin-top:10px', onclick: () => this.app.openGuide() }, icon('book'), ' 음원 출시 가이드 보기'));

    this.exportOut = h('div');
    const exportCard = h('div', { class: 'card' },
      h('h4', {}, '음반 파일 만들기'),
      h('p', { class: 'sub' }, '곡마다 마스터링한 WAV(44.1kHz·16비트, 곡 정보 태그 포함), 3000×3000 커버, 곡 정보·가사 문서를 ZIP 하나로 묶어요. 유통사에 그대로 올릴 수 있는 형태예요.'),
      h('button', { class: 'btn primary block', disabled: !songs.length, onclick: e => this.exportAlbum(e.target, songs) }, icon('disc'), ' 음반 파일 만들기'),
      this.exportOut);

    this.root.replaceChildren(
      h('div', { class: 'album-top' }, coverBox, h('div', { class: 'grow' }, picker, h('h2', { class: 'album-title' }, a.title || '제목 없음'),
        h('div', { class: 'muted' }, `${a.artist || '아티스트 미정'} · ${albumType(songs.length)}`),
        h('button', {
          class: 'link', onclick: () => {
            const n = createAlbum('새 음반');
            store.updateState(st => { st.albums.push(n); st.currentAlbumId = n.id; }, { render: false });
            this.render();
          },
        }, '+ 다른 음반 만들기'))),
      info, list, checkCard, exportCard);
  }

  checks(a, songs) {
    const out = [];
    out.push([songs.length > 0, songs.length ? `${songs.length}곡 수록` : '수록곡이 없어요']);
    out.push([!!a.title, a.title ? '음반 제목 있음' : '음반 제목을 정해주세요']);
    out.push([!!a.artist, a.artist ? `아티스트: ${a.artist}` : '아티스트(활동명)를 적어주세요']);
    out.push([!!a.coverKey, a.coverKey ? '커버 준비됨 (3000×3000)' : '커버가 없어요']);
    out.push([!!a.genre, a.genre ? `장르: ${a.genre}` : '장르를 골라주세요']);
    const noComposer = songs.filter(s => !s.meta.composer);
    out.push([!noComposer.length, noComposer.length ? `작곡자 정보가 없는 곡: ${noComposer.map(s => s.name).join(', ')}` : '모든 곡에 작곡자 정보 있음']);
    const noLyrics = songs.filter(s => s.tracks.some(t => t.type === 'vocal' && activeTake(t)) && !lyricsText(s));
    if (noLyrics.length) out.push([false, `노래는 있는데 가사가 없는 곡: ${noLyrics.map(s => s.name).join(', ')}`]);
    if (a.releaseDate) {
      const days = Math.round((new Date(a.releaseDate) - new Date()) / 86400000);
      out.push([days >= 14, days >= 14 ? `발매일까지 ${days}일 (충분해요)` : `발매일까지 ${days}일: 유통사 심사에 2~4주 걸려요`]);
    } else out.push([false, '발매 예정일을 정해주세요 (업로드 후 2~4주 뒤 권장)']);
    return out;
  }

  songSheet(songId) {
    const { store } = this.app;
    openSheet('곡 정보', (body) => {
      const s = store.state.songs.find(x => x.id === songId);
      if (!s) return;
      const setMeta = (k, v) => {
        const cur = store.state.currentId;
        store.updateState(st => { const so = st.songs.find(x => x.id === songId); if (k === 'name') so.name = v; else so.meta[k] = v; so.updatedAt = Date.now(); }, { render: cur === songId });
        this.render();
      };
      const inp = (label, k, ph) => field(label, h('input', { class: 'inp', value: k === 'name' ? s.name : (s.meta[k] || ''), placeholder: ph || '', maxlength: 60, onchange: e => setMeta(k, e.target.value.trim()) }));
      body.append(
        inp('곡 제목', 'name'),
        inp('피처링 (함께 부른 사람)', 'featuring', '없으면 비워두세요'),
        h('div', { class: 'grid2' }, inp('작사가', 'lyricist', '실명 또는 활동명'), inp('작곡가', 'composer', '실명 또는 활동명')),
        inp('편곡가', 'arranger'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!s.meta.explicit, onchange: e => setMeta('explicit', e.target.checked) }),
          h('span', {}, '19금 (욕설·성인 내용 있음)')),
        h('p', { class: 'sub' }, `${s.bpm} BPM · ${NOTE_NAMES[s.key]} ${SCALES[s.scale].name.split(' ')[0]} · ${fmtTime(songSeconds(s))}`),
        h('div', { class: 'label' }, h('span', {}, '가사 (곡 구성 순서대로 모음)')),
        h('pre', { class: 'lyrics-pre' }, lyricsText(s) || '가사가 없어요. 작곡 탭의 ☰ 메뉴 → 가사에서 쓸 수 있어요.'));
    });
  }

  // ── 커버 ──
  coverSheet() {
    openSheet('앨범 커버 (3000×3000)', (body, api) => {
      const a = this.album;
      let pal = 0;
      let title = a.title || '';
      let artist = a.artist || '';
      let layout = 0;
      const preview = h('canvas', { class: 'cover-canvas', width: 600, height: 600 });
      const draw = (cv, size) => drawTemplate(cv, size, PALETTES[pal], title, artist, layout);
      const redraw = () => draw(preview, 600);
      body.append(
        h('button', {
          class: 'btn primary block', onclick: () => {
            const inp = h('input', { type: 'file', accept: 'image/*' });
            inp.onchange = async () => {
              const f = inp.files[0];
              if (!f) return;
              try {
                const bmp = await createImageBitmap(f);
                const cv = document.createElement('canvas');
                cv.width = cv.height = 3000;
                const g = cv.getContext('2d');
                const s = Math.min(bmp.width, bmp.height);
                g.imageSmoothingQuality = 'high';
                g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 3000, 3000);
                if (s < 1400) toast('사진이 작아서 흐릴 수 있어요. 큰 사진을 쓰는 게 좋아요');
                await this.saveCover(cv);
                api.close();
              } catch (e) { alert('사진을 읽을 수 없어요: ' + e.message); }
            };
            inp.click();
          },
        }, icon('image'), ' 내 사진으로 만들기 (가운데를 정사각형으로 잘라요)'),
        h('div', { class: 'label', style: 'margin-top:16px' }, h('span', {}, '또는 글자 커버 만들기')),
        preview,
        h('div', { class: 'chips wrap' }, PALETTES.map((p, i) => h('button', {
          class: 'swatch', style: `background:linear-gradient(135deg,${p[0]},${p[1]})`, 'aria-label': `색 ${i + 1}`,
          onclick: () => { pal = i; redraw(); },
        }))),
        h('div', { class: 'seg wide', style: 'margin:8px 0' }, ['아래 정렬', '가운데', '레코드판'].map((l, i) => h('button', {
          class: i === 0 ? 'on' : '', onclick: e => { layout = i; [...e.target.parentNode.children].forEach((b, j) => b.classList.toggle('on', j === i)); redraw(); },
        }, l))),
        field('커버 글자 (제목)', h('input', { class: 'inp', value: title, oninput: e => { title = e.target.value; redraw(); } })),
        field('아티스트', h('input', { class: 'inp', value: artist, oninput: e => { artist = e.target.value; redraw(); } })),
        h('button', {
          class: 'btn primary block', onclick: async () => {
            const cv = document.createElement('canvas');
            cv.width = cv.height = 3000;
            draw(cv, 3000);
            await this.saveCover(cv);
            api.close();
          },
        }, '이 커버로 저장'),
        h('p', { class: 'sub' }, '남이 찍은 사진, 캐릭터, 브랜드 로고, SNS 주소는 커버에 넣으면 안 돼요.'));
      requestAnimationFrame(redraw);
      if (document.fonts?.ready) document.fonts.ready.then(redraw);
    });
  }

  async saveCover(canvas) {
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.92));
    const key = `cover:${this.album.id}:${Date.now()}`;
    const old = this.album.coverKey;
    await db.put('files', key, blob);
    this.setA(x => { x.coverKey = key; });
    if (old) db.del('files', old).catch(() => {});
    toast('커버를 저장했어요 (3000×3000 JPG)');
  }

  // ── 내보내기 ──
  async exportAlbum(btn, songs) {
    const { store, vocals } = this.app;
    const a = this.album;
    if (!a.artist && !confirm('아티스트(활동명)가 비어 있어요. 그래도 만들까요?')) return;
    this.app.stopPlayback();
    btn.disabled = true;
    const rows = songs.map(s => h('div', { class: 'exp-row' }, h('span', {}, s.name), h('small', { class: 'muted' }, '대기')));
    this.exportOut.replaceChildren(...rows);
    const files = [];
    const results = [];
    try {
      for (let i = 0; i < songs.length; i++) {
        const s = songs[i];
        const lab = rows[i].lastChild;
        const r = await renderMastered(s, vocals, (p, label) => { lab.textContent = `${label} ${Math.round(p * 100)}%`; });
        const name = `${String(i + 1).padStart(2, '0')}_${safeName(s.name)}.wav`;
        const wav = encodeWav(r.channels, r.sr, { meta: wavMeta(s, a, i) });
        files.push({ name, data: wav });
        results.push({ song: s, stats: r.stats, name, wav });
        lab.textContent = `✓ ${r.stats.after.toFixed(1)} LUFS · 피크 ${r.stats.truePeakDb.toFixed(1)}dB`;
        lab.className = 'ok';
      }
      const cover = await loadCover(a);
      if (cover) files.push({ name: 'cover.jpg', data: cover });
      const sheet = this.infoSheet(a, results);
      files.push({ name: tr('곡정보.txt'), data: sheet });
      for (const [i, r] of results.entries()) {
        const ly = lyricsText(r.song);
        if (ly) files.push({ name: `${tr('가사')}/${String(i + 1).padStart(2, '0')}_${safeName(r.song.name)}.txt`, data: ly });
      }
      files.push({
        name: 'album.json',
        data: JSON.stringify({
          title: a.title, artist: a.artist, genre: a.genre, releaseDate: a.releaseDate, label: a.label, type: albumType(songs.length),
          tracks: results.map((r, i) => ({ no: i + 1, file: r.name, title: r.song.name, ...r.song.meta, bpm: r.song.bpm, key: NOTE_NAMES[r.song.key], loudnessLUFS: +r.stats.after.toFixed(1), truePeakDb: +r.stats.truePeakDb.toFixed(1) })),
        }, null, 2),
      });
      const zip = await makeZip(files);
      const zipName = `${safeName(a.artist || tr('아티스트'))}_${safeName(a.title || tr('음반'))}.zip`;
      this.exportOut.append(
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn primary', onclick: () => this.app.downloadBlob(zip, zipName) }, icon('download'), ` ZIP 저장 (${(zip.size / 1048576).toFixed(0)}MB)`)),
        h('div', { class: 'label', style: 'margin-top:10px' }, h('span', {}, '파일 하나씩 저장')),
        ...results.map(r => h('button', { class: 'btn block sm', onclick: () => this.app.downloadBlob(r.wav, r.name) }, r.name)),
        h('p', { class: 'sub' }, '유통사 업로드 화면에서 곡마다 WAV 파일을 올리고, 곡정보.txt의 내용을 그대로 옮겨 적으면 돼요.'));
      toast('음반 파일이 준비됐어요');
      this.app.afterBigTask?.();
    } catch (e) {
      console.error(e);
      this.exportOut.append(h('p', { class: 'warn' }, '만들기에 실패했어요: ' + e.message));
    }
    btn.disabled = false;
  }

  infoSheet(a, results) {
    const L = [];
    L.push('[음반 정보]');
    L.push(`음반 제목: ${a.title}`);
    L.push(`아티스트: ${a.artist}`);
    L.push(`음반 종류: ${albumType(results.length)}`);
    L.push(`장르: ${a.genre}`);
    L.push(`발매 예정일: ${a.releaseDate}`);
    if (a.label) L.push(`레이블: ${a.label}`);
    L.push(`곡 수: ${results.length}`);
    L.push('커버: cover.jpg (3000×3000)');
    L.push('');
    L.push('[수록곡]');
    results.forEach((r, i) => {
      const s = r.song;
      const m = s.meta;
      L.push(`${i + 1}. ${s.name}${m.featuring ? ` (Feat. ${m.featuring})` : ''}  [${fmtTime(songSeconds(s))}]`);
      L.push(`   파일: ${r.name}`);
      L.push(`   작사: ${m.lyricist || '-'} / 작곡: ${m.composer || '-'} / 편곡: ${m.arranger || '-'}`);
      L.push(`   19금: ${m.explicit ? '예' : '아니오'}`);
      L.push(`   BPM ${s.bpm} · 키 ${NOTE_NAMES[s.key]} ${SCALES[s.scale].name.split(' ')[0]}`);
      L.push(`   음량 ${r.stats.after.toFixed(1)} LUFS · 트루 피크 ${r.stats.truePeakDb.toFixed(1)} dBTP · WAV 44.1kHz/16bit 스테레오`);
      L.push(`   가사: ${lyricsText(s) ? `${tr('가사')}/${String(i + 1).padStart(2, '0')}_${safeName(s.name)}.txt` : '없음 (연주곡이면 "연주곡"으로 표시)'}`);
      L.push('');
    });
    L.push('* ISRC(곡 번호)와 UPC(앨범 번호)는 유통사에서 발급받아 적어주세요.');
    L.push('* 이 앱의 드럼·악기 소리는 앱이 직접 합성한 소리라서 샘플 저작권 문제가 없습니다.');
    return L.map(x => tr(x)).join('\n');
  }
}

// 글자 커버 그리기
function drawTemplate(cv, size, [c1, c2], title, artist, layout) {
  const g = cv.getContext('2d');
  const grad = g.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const light = isLight(c1) && isLight(c2);
  const ink = light ? '#111827' : '#ffffff';
  // 은은한 결
  g.globalAlpha = 0.08;
  g.fillStyle = ink;
  for (let i = 0; i < 18; i++) g.fillRect(0, (size / 18) * i, size, size * 0.004);
  g.globalAlpha = 1;
  const pad = size * 0.08;
  const font = w => `${w} ${Math.round(size * 0.1)}px system-ui, -apple-system, "Noto Sans KR", sans-serif`;
  if (layout === 2) {
    const r = size * 0.3;
    g.fillStyle = '#0b0b0f';
    g.beginPath(); g.arc(size / 2, size * 0.42, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffffff22';
    g.lineWidth = size * 0.003;
    for (const k of [0.85, 0.7, 0.55]) { g.beginPath(); g.arc(size / 2, size * 0.42, r * k, 0, Math.PI * 2); g.stroke(); }
    const lg = g.createLinearGradient(0, 0, size, size);
    lg.addColorStop(0, c1); lg.addColorStop(1, c2);
    g.fillStyle = lg;
    g.beginPath(); g.arc(size / 2, size * 0.42, r * 0.32, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = ink;
  g.textBaseline = 'alphabetic';
  const fit = (text, weight, maxW, base) => {
    let fs = base;
    g.font = `${weight} ${fs}px system-ui, -apple-system, "Noto Sans KR", sans-serif`;
    while (g.measureText(text).width > maxW && fs > size * 0.03) { fs *= 0.92; g.font = `${weight} ${fs}px system-ui, -apple-system, "Noto Sans KR", sans-serif`; }
    return fs;
  };
  const maxW = size - pad * 2;
  if (layout === 1 || layout === 2) {
    g.textAlign = 'center';
    const y = layout === 2 ? size * 0.86 : size * 0.52;
    fit(title || '제목', '800', maxW, size * 0.11);
    g.fillText(title || '제목', size / 2, y);
    const fs2 = fit(artist || '', '500', maxW, size * 0.045);
    g.globalAlpha = 0.85;
    g.fillText(artist || '', size / 2, y + fs2 * 1.6);
    g.globalAlpha = 1;
  } else {
    g.textAlign = 'left';
    const fs2 = fit(artist || '', '500', maxW, size * 0.045);
    g.globalAlpha = 0.85;
    g.fillText(artist || '', pad, size - pad);
    g.globalAlpha = 1;
    fit(title || '제목', '800', maxW, size * 0.12);
    g.fillText(title || '제목', pad, size - pad - fs2 * 1.6);
  }
  void font;
}

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  return (r * 299 + gg * 587 + b * 114) / 1000 > 160;
}
