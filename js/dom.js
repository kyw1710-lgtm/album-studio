// 화면 만들기 도우미: 요소 생성, 아이콘, 아래에서 올라오는 시트, 뒤로가기 처리

const PROPS = new Set(['value', 'checked', 'selected', 'disabled']);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

const S = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2z" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/></svg>',
  menu: S('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  back: S('<path d="M15 5l-7 7 7 7"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>'),
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  download: S('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  share: S('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.3 10.8l7.4-4.3M8.3 13.2l7.4 4.3"/>'),
  trash: S('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  up: S('<path d="M6 15l6-6 6 6"/>'),
  down: S('<path d="M6 9l6 6 6-6"/>'),
  x: S('<path d="M6 6l12 12M18 6L6 18"/>'),
  drum: S('<ellipse cx="12" cy="9" rx="8" ry="3"/><path d="M4 9v6c0 1.7 3.6 3 8 3s8-1.3 8-3V9"/><path d="M15 3l-3 6M9 3l3 6"/>'),
  note: S('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
  wand: S('<path d="M4 20L15 9"/><path d="M15 3v3M18.5 4.5l-2 2M21 9h-3M13 5l1 1"/>'),
  book: S('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5M9 7h6"/>'),
  disc: S('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>'),
  undo: S('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: S('<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  keys: S('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v8M12 5v8M16 5v8M8 13v6M12 13v6M16 13v6"/>'),
  mic: S('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  sliders: S('<path d="M6 4v16M12 4v16M18 4v16"/><rect x="4" y="13" width="4" height="3" rx="1" fill="currentColor"/><rect x="10" y="7" width="4" height="3" rx="1" fill="currentColor"/><rect x="16" y="15" width="4" height="3" rx="1" fill="currentColor"/>'),
  compose: S('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
  lyrics: S('<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  image: S('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  metronome: S('<path d="M8 3h8l3 18H5z"/><path d="M12 15l5-8"/>'),
};

export function icon(name) {
  const s = document.createElement('span');
  s.className = 'ic';
  s.innerHTML = ICONS[name] || '';
  return s;
}

// ── 레이어 (시트·편집 화면) 와 안드로이드 뒤로가기 ──
const layers = [];
const popResolvers = [];
let pending = null;

window.addEventListener('popstate', () => {
  const layer = layers.pop();
  if (layer) layer.close();
  const r = popResolvers.shift();
  if (r) r();
});

export function pushLayer(close) {
  layers.push({ close });
  history.pushState({ layer: layers.length }, '');
}

export function closeTop() {
  if (!layers.length) return Promise.resolve();
  if (pending) return pending;
  pending = new Promise(res => {
    popResolvers.push(res);
    history.back();
  }).then(() => { pending = null; });
  return pending;
}

export function openSheet(title, build) {
  const root = document.getElementById('sheet-root');
  const backdrop = h('div', { class: 'backdrop', onclick: () => closeTop() });
  const body = h('div', { class: 'sheet-body' });
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-label': title || '' },
    h('div', { class: 'sheet-grab' }),
    title ? h('h3', {}, title) : null,
    body);
  const api = {
    body,
    close: () => closeTop(),
    refresh: () => { const top = panel.scrollTop; body.replaceChildren(); build(body, api); panel.scrollTop = top; },
  };
  root.append(backdrop, panel);
  pushLayer(() => { backdrop.remove(); panel.remove(); });
  build(body, api);
  return api;
}

export function field(label, ...controls) {
  return h('div', { class: 'field' }, h('label', {}, label), ...controls);
}

let toastTimer = null;
export function toast(msg) {
  let el = document.querySelector('.toast');
  if (!el) { el = h('div', { class: 'toast' }); document.body.append(el); }
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1900);
}
