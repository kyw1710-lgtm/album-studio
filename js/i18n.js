// 화면 언어: 한국어 폰이면 한국어, 그 밖의 나라는 영어.
// 화면에 나오는 한국어 글자를 사전으로 바꿔 보여준다 (코드 곳곳을 고치지 않아도 되게).
import EN from './i18n-en.js';

const HANGUL = /[가-힣]/;
const saved = (() => { try { return localStorage.getItem('lang'); } catch { return null; } })();
export const LANG = saved || ((navigator.language || 'ko').toLowerCase().startsWith('ko') ? 'ko' : 'en');
export const LANGS = [['ko', '한국어'], ['en', 'English']];

export function setLang(l) {
  try { localStorage.setItem('lang', l); } catch {}
  location.reload();
}

const exact = new Map();
const patterns = [];
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const [k, v] of Object.entries(EN)) {
  exact.set(k, v);
  if (/[:：]$/.test(k)) exact.set(k.slice(0, -1), v.replace(/:$/, ''));
  if (/\{\d\}/.test(k)) {
    const parts = k.split(/\{(\d)\}/);
    let re = '^', order = [];
    parts.forEach((p, i) => { if (i % 2) { re += '([\\s\\S]*?)'; order.push(+p); } else re += esc(p); });
    patterns.push({ re: new RegExp(re + '$'), v, order, lit: k.replace(/\{\d\}/g, '').length });
  }
}
patterns.sort((a, b) => b.lit - a.lit);

const cache = new Map();
function lookup(s, depth) {
  if (exact.has(s)) return exact.get(s);
  const noColon = s.replace(/[:：]$/, '');
  if (noColon !== s && exact.has(noColon)) return exact.get(noColon) + ':';
  for (const p of patterns) {
    const m = p.re.exec(s);
    if (!m) continue;
    const vals = [];
    p.order.forEach((n, i) => { vals[n] = m[i + 1]; });
    if (vals.some(x => HANGUL.test(x) && trCore(x, depth + 1) == null)) continue;
    return p.v.replace(/\{(\d)\}/g, (_, n) => (HANGUL.test(vals[n]) ? trCore(vals[n], depth + 1) : vals[n]) ?? '');
  }
  return null;
}
const SEPS = /( · |, | — | \/ |\n|: | → | \+ )/;
function trCore(s, depth = 0) {
  if (!HANGUL.test(s)) return s;
  if (depth > 4) return null;
  let r = lookup(s, depth);
  if (r != null) return r;
  // 앞뒤 기호·숫자를 떼고 다시
  const m = /^([^가-힣A-Za-z]*)([\s\S]*?)([^가-힣A-Za-z]*)$/.exec(s);
  if (m && (m[1] || m[3]) && m[2]) { r = lookup(m[2], depth); if (r != null) return m[1] + r + m[3]; }
  // 구분자로 나눠 조각마다
  const parts = s.split(SEPS);
  if (parts.length > 1) {
    const out = parts.map((p, i) => (i % 2 ? p : trCore(p, depth + 1)));
    if (out.every(x => x != null)) return out.join('');
  }
  // 괄호 안팎
  const pm = /^([\s\S]*?) \(([\s\S]*)\)$/.exec(s);
  if (pm) { const a = trCore(pm[1], depth + 1), b = trCore(pm[2], depth + 1); if (a != null && b != null) return `${a} (${b})`; }
  return null;
}

/** 한국어 문구 → 지금 언어 (영어면 번역, 모르면 그대로) */
export function tr(s) {
  if (LANG === 'ko' || s == null || !HANGUL.test(s)) return s;
  if (cache.has(s)) return cache.get(s);
  const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0];
  const core = s.trim();
  const r = trCore(core);
  const out = r == null ? s : lead + r + tail;
  if (cache.size > 5000) cache.clear();
  cache.set(s, out);
  return out;
}

/** 곡 뼈대 같은 [이름, 마디] 목록의 이름을 번역 */
export const trStructure = st => LANG === 'ko' ? st : {
  sections: st.sections.map(([n, b]) => [tr(n), b]),
  order: st.order.map(tr),
};

// ── 화면 자동 번역 ──
const ATTRS = ['aria-label', 'placeholder', 'title'];
function skip(node) {
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el) return true;
  if (node.nodeType === 3 && el.closest('textarea, script, style')) return true; // 사용자가 쓰는 글은 그대로
  return !!el.closest('[translate="no"]');
}
function trText(n) {
  if (!HANGUL.test(n.data) || skip(n)) return;
  const t = tr(n.data);
  if (t !== n.data) n.data = t;
}
function trEl(el) {
  if (skip(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v && HANGUL.test(v)) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
  }
  if (el.tagName === 'OPTION' && HANGUL.test(el.label)) el.label = tr(el.label);
}
function walk(root) {
  if (root.nodeType === 3) return trText(root);
  if (root.nodeType !== 1) return;
  trEl(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? trText(n) : trEl(n);
}

if (LANG !== 'ko') {
  document.documentElement.lang = LANG;
  document.title = tr(document.title);
  const start = () => {
    walk(document.body);
    new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'characterData') trText(m.target);
        else if (m.type === 'attributes') trEl(m.target);
        else m.addedNodes.forEach(walk);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  const wrap = f => (msg, ...a) => f.call(window, typeof msg === 'string' ? tr(msg) : msg, ...a);
  window.alert = wrap(window.alert);
  window.confirm = wrap(window.confirm);
  window.prompt = wrap(window.prompt);
  const ft = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { return ft.call(this, typeof t === 'string' ? tr(t) : t, ...a); };
}
