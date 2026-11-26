'use strict';
/* paste-visibility.js — the phone's check of what is drawn under NAME CARD's field of its own (B3-H12).
 *
 *     node tests/paste-visibility.js
 *
 * The phone lays its own name field over NAME CARD's only where a script it runs in a world of its own finds that field shown
 * (NameFieldRules.script in Foxy/Bridge/NameFieldRules.swift). Only the element's own opacity was read, so a field inside a
 * wrapper at opacity 0 passed. The script is lifted from the Swift and run here against a small page model that does what a
 * browser does for the few calls it makes: computed styles with inheritance, elementFromPoint (the topmost element under a
 * point, an element at opacity 0 included, pointer-events none and hidden ones not), text nodes and their boxes.
 *
 * The paste control's half (PasteAffordance.script) went with the control (the keeper, 2026-11-24): every PASTE now reads the
 * clipboard through the phone, where iOS asks "Allow Paste" each time (tests/paste-prompt.js). */
const fs = require('fs');
const path = require('path');

const ROOT = process.env.FOXY_ROOT || path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let failed = 0;
const ok = (good, what, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + what + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

/* ---- the scripts, as the phone runs them ------------------------------------------------------------------------------ */
function lift(file, signature, values) {
  const src = read(file);
  const at = src.indexOf(signature);
  if (at < 0) throw new Error('no ' + signature + ' in ' + file);
  const m = src.slice(at).match(/return """\n([\s\S]*?)\n\s*"""/);
  let js = m[1];
  for (const [k, v] of Object.entries(values)) js = js.split('\\(' + k + ')').join(String(v));
  if (/\\\(/.test(js.replace(/\\\\/g, ''))) throw new Error('an interpolation left in ' + file);
  return js.replace(/\\\\/g, '\\');
}
const nameScript = (f) => lift('Foxy/Bridge/NameFieldRules.swift', 'static func script(field: CGRect, box: CGRect) -> String {', {
  x: f.x + f.w / 2, y: f.y + f.h / 2, mark: 'data-foxy-name', boxMark: 'data-foxy-name-box', registered: '1' });

/* ---- a page model ------------------------------------------------------------------------------------------------------ */
const INHERITED = ['visibility', 'color', 'webkitTextFillColor', 'fontSize'];
const DEFAULTS = { display: 'block', opacity: '1', filter: 'none', clipPath: 'none', webkitMaskImage: 'none',
  maskImage: 'none', backgroundImage: 'none', backgroundColor: 'rgba(0, 0, 0, 0)', pointerEvents: 'auto', mixBlendMode: 'normal',
  zoom: '1' };
const ROOT_STYLE = { visibility: 'visible', color: 'rgb(0, 0, 0)', fontSize: '16px' };

function page() {
  class Text {
    constructor(value, box) { this.nodeType = 3; this.nodeValue = value; this.box = box; this.parentElement = null; }
  }
  class El {
    constructor(tag, attrs, style, box) {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.attrs = attrs || {};
      this.own = style || {};
      this.box = box || { x: 0, y: 0, w: 0, h: 0 };
      this.kids = [];
      this.parentElement = null;
      this.type = this.attrs.type || '';
      this.value = this.attrs.value || '';
      const own = this.own;
      // the inline style, as the check forces touches on and gives them back (every style here counts as inline: the
      // attribute is the whole of it, written and read back as JSON)
      this.style = {
        setProperty: (k, v) => { if (this.throwOnStyle) throw new Error('no style here'); if (k === 'pointer-events') own.pointerEvents = v; },
      };
    }
    getAttributeStyle() { return JSON.stringify(this.own); }
    setAttributeStyle(v) { const o = JSON.parse(v); for (const k of Object.keys(this.own)) delete this.own[k]; Object.assign(this.own, o); }
    querySelectorAll(sel) {
      const out = [];
      (function walk(n) { for (const k of n.kids) if (k.nodeType === 1) { if (sel === '*' || k.matches(sel)) out.push(k); walk(k); } })(this);
      return out;
    }
    add(...kids) { for (const k of kids) { k.parentElement = this; this.kids.push(k); } return this; }
    text(value, box) { return this.add(new Text(value, box || this.box)); }
    getAttribute(k) { return k === 'style' ? this.getAttributeStyle() : (k in this.attrs ? this.attrs[k] : null); }
    setAttribute(k, v) { if (k === 'style') this.setAttributeStyle(v); else this.attrs[k] = v; }
    removeAttribute(k) { if (k === 'style') this.setAttributeStyle('{}'); else delete this.attrs[k]; }
    matches(sel) {
      if (sel === '[style*="pointer-events"]') return 'pointerEvents' in this.own;
      const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(sel);
      if (m) return this.attrs[m[1]] === m[2];
      return this.tagName === sel.toUpperCase();
    }
    closest(sel) { for (let n = this; n; n = n.parentElement) if (n.matches(sel)) return n; return null; }
    getBoundingClientRect() { const b = this.box; return { left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h }; }
    get innerText() {
      if (style(this).display === 'none') return '';
      return this.kids.map((k) => (k.nodeType === 3 ? k.nodeValue : k.innerText)).join(' ');
    }
  }
  function style(el, pseudo) {
    if (pseudo === '::before' || pseudo === '::after') return { content: (el.own[pseudo] || 'none') };
    if (pseudo) return Object.assign(style(el), el.own[pseudo] || {});
    const s = Object.assign({}, DEFAULTS, el.own);
    for (const k of INHERITED) {
      if (k in el.own) continue;
      s[k] = el.parentElement ? style(el.parentElement)[k] : ROOT_STYLE[k];
    }
    if (!('webkitTextFillColor' in el.own) && !hasOwnUp(el, 'webkitTextFillColor')) s.webkitTextFillColor = s.color;
    return s;
  }
  const hasOwnUp = (el, k) => { for (let n = el; n; n = n.parentElement) if (k in n.own) return true; return false; };
  const drawn = (el) => { for (let n = el; n; n = n.parentElement) if (style(n).display === 'none') return false; return true; };
  const inside = (b, x, y) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
  const html = new El('html', {}, {}, { x: 0, y: 0, w: 390, h: 844 });
  // a style sheet the check adds while it hit-tests: every element takes touches while it is in
  const head = { sheets: [], appendChild(n) { n.parentNode = head; this.sheets.push(n); }, removeChild(n) { this.sheets = this.sheets.filter((x) => x !== n); n.parentNode = null; } };
  const forced = () => head.sheets.some((n) => /\*\{pointer-events:auto!important\}/.test(n.textContent || ''));
  const body = new El('body', {}, { backgroundColor: 'rgb(17, 18, 20)' }, { x: 0, y: 0, w: 390, h: 844 });
  html.add(body);
  const document = {
    documentElement: html,
    body,
    head,
    createElement: (tag) => ({ tagName: tag.toUpperCase(), textContent: '', parentNode: null }),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    // the last element in tree order (painted last, so on top: a child over its parent, a later sibling over an earlier
    // one) that is drawn under the point; one at opacity 0 is still hit, as in a browser; one with pointer-events none, or
    // hidden, is not
    elementFromPoint(x, y) {
      const order = [];
      (function walk(n) { order.push(n); for (const k of n.kids) if (k.nodeType === 1) walk(k); })(html);
      for (let i = order.length - 1; i >= 0; i--) {
        const el = order[i];
        const s = style(el);
        if (!drawn(el) || s.pointerEvents === 'none' || s.visibility !== 'visible') continue;
        if (inside(el.box, x, y)) return el;
      }
      return null;
    },
    createTreeWalker(root, what) {
      if (what !== 4) throw new Error('only text');
      const list = [];
      (function walk(n) { for (const k of n.kids) { if (k.nodeType === 3) list.push(k); else walk(k); } })(root);
      let i = 0;
      return { nextNode: () => (i < list.length ? list[i++] : null) };
    },
    createRange() {
      let t = null;
      return {
        selectNodeContents(n) { t = n; },
        getBoundingClientRect() {
          const b = t && drawn(t.parentElement) ? t.box : { x: 0, y: 0, w: 0, h: 0 };
          return { left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h };
        },
      };
    },
  };
  const window = { getComputedStyle: (el, pseudo) => style(el, pseudo) };
  return { El, body, document, window, el: (...a) => new El(...a) };
}

const run = (p, js) => new Function('document', 'window', 'return ' + js.trim())(p.document, p.window); // eslint-disable-line no-new-func

/* ---- NAME CARD's field --------------------------------------------------------------------------------------------------- */
const field = { x: 49.5, y: 217, w: 291, h: 24 };
function nameCard(build) {
  const p = page();
  const screen = p.el('div', {}, { backgroundColor: 'rgb(17, 18, 20)' }, { x: 0, y: 0, w: 390, h: 844 });
  const box = p.el('div', { 'data-foxy-name-box': '1' }, { backgroundColor: 'rgb(22, 22, 22)' }, { x: 30, y: 196, w: 330, h: 66 });
  const input = p.el('input', { 'data-foxy-name': '1', type: 'text', placeholder: 'My card' },
    { color: 'rgb(255, 255, 255)', fontSize: '18px' }, Object.assign({}, field));
  box.add(input);
  const top = (build && build(p, screen, box, input)) || screen.add(box);
  p.body.add(top);
  return run(p, nameScript(field));
}
{
  const a = nameCard();
  ok(a.found && a.shown, "NAME CARD's own field is taken", JSON.stringify({ shown: a.shown }));
}
{
  const a = nameCard((p, screen, box) => screen.add(p.el('div', {}, { opacity: '0' }, { x: 0, y: 0, w: 390, h: 844 }).add(box)));
  ok(a.found && !a.shown, 'B3-H12: a name field inside a wrapper at opacity 0 is refused');
}
{
  const a = nameCard((p, screen, box) => { screen.add(box); return screen.add(p.el('div', {}, {}, { x: 250, y: 196, w: 110, h: 66 })); });
  ok(a.found && !a.shown, 'B3-H12: a name field partly covered by another element is refused');
}
{
  const a = nameCard((p, screen, box) => screen.add(p.el('div', {}, { clipPath: 'inset(0px 0px 100%)' }, { x: 0, y: 0, w: 390, h: 844 }).add(box)));
  ok(a.found && !a.shown, 'B3-H12: a clipped name field is refused');
}

{
  // R2: NAME CARD's field under an overlay that lets touches through
  const a = nameCard((p, screen, box) => screen.add(box, p.el('div', {}, { pointerEvents: 'none', backgroundColor: 'rgb(255, 242, 4)' }, { x: 30, y: 196, w: 330, h: 66 })));
  ok(a.found && !a.shown, 'R2-2: a name field under an overlay that lets touches through is refused');
}

if (failed) { console.log(failed + ' paste-visibility check(s) FAILED'); process.exit(1); }
console.log('all paste-visibility checks pass');
