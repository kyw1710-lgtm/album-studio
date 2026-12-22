// 믹서 탭: 트랙별 볼륨·좌우·리버브·딜레이·톤, 마스터 EQ와 음량 목표
import { h, icon, toast } from './dom.js';
import { VOCAL_PRESETS } from './fx.js';
import { INSTRUMENTS } from './instruments.js';

const TARGETS = [[-14, '-14 표준', '스트리밍 사이트 기준'], [-11, '-11 크게', '댄스·힙합처럼 크게'], [-9, '-9 아주 크게', '요즘 K-팝 음원 수준'], [-16, '-16 여유', '어쿠스틱·발라드'], [null, '맞추지 않음', '']];

export class Mixer {
  constructor(app) {
    this.app = app; // { store, engine, root }
    this.root = document.getElementById('view-mixer');
    this.meterFill = null;
  }

  slider(label, value, min, max, step, onInput, fmt, color) {
    const val = h('span', { class: 'mx-val' }, fmt(value));
    return h('label', { class: 'mx-row' },
      h('span', { class: 'mx-label' }, label),
      h('input', {
        type: 'range', min, max, step, value, style: color ? `--c:${color}` : null,
        oninput: e => { val.textContent = fmt(+e.target.value); onInput(+e.target.value); },
      }),
      val);
  }

  render() {
    const { store, engine } = this.app;
    const song = store.song;
    const set = (id, k, v) => {
      store.update(s => { const t = s.tracks.find(x => x.id === id); if (t) t[k] = v; }, { render: false, coalesce: `mx:${id}:${k}` });
      engine.syncMix(store.song);
    };
    const setM = (k, v, render = false) => {
      store.update(s => { s.master[k] = v; }, { render, coalesce: render ? null : `mx:master:${k}` });
      engine.syncMix(store.song);
    };
    const pct = v => `${Math.round(v * 100)}`;
    const panFmt = v => (Math.abs(v) < 0.05 ? '가운데' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`);
    const anySolo = song.tracks.some(t => t.solo);

    const strips = song.tracks.map(t => {
      const silent = t.mute || (anySolo && !t.solo);
      return h('div', { class: 'mx-strip' + (silent ? ' muted' : ''), style: `--c:${t.color}` },
        h('div', { class: 'mx-head' },
          h('span', { class: 'track-icon sm' }, icon(t.type === 'drum' ? 'drum' : t.type === 'vocal' ? 'mic' : 'note')),
          h('b', {}, t.name),
          h('small', {}, t.type === 'drum' ? '드럼' : t.type === 'vocal' ? VOCAL_PRESETS[t.vocal.preset]?.name : INSTRUMENTS[t.instrument]?.name),
          h('span', { class: 'grow' }),
          h('button', { class: 'ms m' + (t.mute ? ' on' : ''), onclick: () => store.update(s => { const x = s.tracks.find(y => y.id === t.id); x.mute = !x.mute; }) }, 'M'),
          h('button', { class: 'ms s' + (t.solo ? ' on' : ''), onclick: () => store.update(s => { const x = s.tracks.find(y => y.id === t.id); x.solo = !x.solo; }) }, 'S')),
        this.slider('볼륨', t.volume, 0, 1, 0.01, v => set(t.id, 'volume', v), pct, t.color),
        this.slider('좌우', t.pan, -1, 1, 0.05, v => set(t.id, 'pan', v), panFmt, t.color),
        this.slider('리버브', t.reverb, 0, 1, 0.01, v => set(t.id, 'reverb', v), pct, t.color),
        this.slider('딜레이', t.delay, 0, 1, 0.01, v => set(t.id, 'delay', v), pct, t.color),
        this.slider('밝기', t.tone, 0, 1, 0.01, v => set(t.id, 'tone', v), v => (v > 0.97 ? '원음' : pct(v)), t.color),
        t.type === 'inst' ? this.slider('펌핑', t.pump || 0, 0, 1, 0.01, v => set(t.id, 'pump', v), v => (v < 0.01 ? '끔' : pct(v)), t.color) : null);
    });

    const m = song.master;
    this.meterFill = h('span');
    const master = h('div', { class: 'mx-strip master' },
      h('div', { class: 'mx-head' }, h('b', {}, '마스터'), h('small', {}, '곡 전체'), h('span', { class: 'grow' })),
      h('div', { class: 'meter big' }, this.meterFill),
      this.slider('저음', m.bass, -6, 6, 0.5, v => setM('bass', v), v => `${v > 0 ? '+' : ''}${v}dB`),
      this.slider('고음', m.treble, -6, 6, 0.5, v => setM('treble', v), v => `${v > 0 ? '+' : ''}${v}dB`),
      h('div', { class: 'opt-row' },
        h('span', {}, '폰 스피커 저음 보강', h('small', {}, ' 작은 스피커에서도 베이스가 들리게')),
        h('button', {
          class: 'toggle' + (m.enhance !== false ? ' on' : ''),
          onclick: () => { setM('enhance', m.enhance === false, true); this.render(); },
        }, m.enhance !== false ? '켜짐' : '꺼짐')),
      h('div', { class: 'label', style: 'margin-top:10px' }, h('span', {}, '내보낼 때 음량 맞추기 (마스터링)')),
      h('div', { class: 'grid2' }, TARGETS.map(([v, name, desc]) => h('button', {
        class: 'tile' + (m.target === v ? ' on' : ''),
        onclick: () => { setM('target', v, true); this.render(); toast(v == null ? '음량을 맞추지 않고 그대로 내보내요' : `내보낼 때 ${v} LUFS로 맞춰요`); },
      }, h('b', {}, name), desc ? h('small', {}, desc) : null))),
      h('p', { class: 'sub' }, '마스터링은 WAV를 만들 때 적용돼요: 목표 음량으로 맞추고, 리미터로 최대 크기를 -1dB 아래로 막아요. 음원 사이트 제출 기준에 맞는 설정이에요.'));

    this.root.replaceChildren(
      h('p', { class: 'hint left' }, '슬라이더는 재생하면서 바로 들어볼 수 있어요. 리버브는 공간감, 딜레이는 메아리, 밝기를 낮추면 소리가 뒤로 물러나요.'),
      h('button', {
        class: 'btn primary block', style: 'margin-bottom:12px',
        onclick: async e => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = '트랙마다 크기 재는 중...';
          try {
            await this.app.autoMix();
            toast('볼륨 균형을 맞췄어요. 마음에 안 들면 ↶ 로 되돌리세요');
          } catch (err) { toast(err.message); }
          this.render();
        },
      }, '🎚️ 자동 믹싱 (볼륨 균형 맞추기)'),
      ...strips,
      master);
  }

  tick() {
    const meter = this.app.engine.master?.meter;
    if (!meter || !this.meterFill || this.root.classList.contains('hidden')) return;
    const buf = this.buf || (this.buf = new Float32Array(meter.fftSize));
    meter.getFloatTimeDomainData(buf);
    let p = 0;
    for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > p) p = a; }
    const db = 20 * Math.log10(p || 1e-6);
    this.meterFill.style.width = `${Math.max(0, Math.min(100, ((db + 48) / 48) * 100))}%`;
    this.meterFill.classList.toggle('hot', db > -1);
  }
}
