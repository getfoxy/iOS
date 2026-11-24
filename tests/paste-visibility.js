'use strict';
/* paste-visibility.js — the phone's checks of what is drawn under its paste control and NAME CARD's field (B3-H12).
 *
 *     node tests/paste-visibility.js
 *
 * The phone lays Apple's paste control (nearly invisible) over the page's own PASTE, and its own name field over NAME CARD's,
 * only where a script it runs in a world of its own finds that button or field shown (PasteAffordance.script in
 * Foxy/Bridge/PasteHost.swift, NameFieldRules.script in Foxy/Bridge/NameFieldRules.swift). Only the element's own opacity was
 * read, so a paste button inside a wrapper at opacity 0, or one with clear text, laid over a CONFIRM drawn beneath it, passed:
 * the person's tap on CONFIRM became a clipboard read with no prompt. Both scripts are lifted from the Swift and run here
 * against a small page model that does what a browser does for the few calls they make: computed styles with inheritance,
 * elementFromPoint (the topmost element under a point, an element at opacity 0 included, pointer-events none and hidden ones
 * not), text nodes and their boxes. The same fixtures run in a real web view in FoxyTests (PasteAffordanceTests). */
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
const pasteScript = (rect) => lift('Foxy/Bridge/PasteHost.swift', 'static func script(for rect: CGRect) -> String {', {
  x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, mark: 'data-foxy-paste', registered: '1', word: 'PASTE' });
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

/* What the person sees under the paste control: a CONFIRM, drawn by the page. */
function confirmUnder(p, box) {
  const c = p.el('div', { role: 'button' }, { backgroundColor: 'rgb(255, 242, 4)', color: 'rgb(11, 11, 11)', fontSize: '22px' }, box);
  c.text('CONFIRM');
  p.body.add(c);
  return c;
}
const at = { x: 20, y: 600, w: 300, h: 60 };
const paste = (p, rect, ans) => run(p, pasteScript(rect || at));

/* ---- the app's own paste buttons, as build/markup.html draws them: taken ---------------------------------------------------- */
// the send screen's: a gradient button in the accent, a decorative copy icon that takes no touches, a dark disc, PASTE in
// white at 22 px; GREEN and GOLD are the accents whose light end is closest to white (1.89:1 and 1.78:1)
for (const [accent, lt, acc] of [['GREEN', 'rgb(92, 212, 108)', 'rgb(58, 181, 74)'], ['GOLD', 'rgb(237, 187, 60)', 'rgb(209, 154, 14)'],
  ['FOXY', 'rgb(247, 154, 60)', 'rgb(232, 98, 42)']]) {
  const p = page();
  const screen = p.el('div', {}, { backgroundColor: 'rgb(240, 240, 237)' }, { x: 0, y: 0, w: 390, h: 844 });
  const slide = p.el('div', {}, { opacity: '1' }, { x: 0, y: 0, w: 390, h: 844 });
  const b = p.el('div', { 'data-foxy-paste': '1' }, {
    backgroundImage: 'conic-gradient(from 196deg at 50% 44%, rgba(255, 255, 255, 0.15) 0deg 7deg, rgba(255, 255, 255, 0) 7deg 25deg), linear-gradient(165deg, ' + lt + ' 0%, ' + acc + ' 100%)',
  }, { x: 20, y: 600, w: 350, h: 54 });
  const deco = p.el('div', {}, { pointerEvents: 'none', opacity: '0.16' }, { x: 266, y: 576, w: 118, h: 118 });
  const disc = p.el('div', {}, { backgroundImage: 'linear-gradient(160deg, rgb(28, 28, 30), rgb(5, 5, 5))', color: 'rgb(255, 255, 255)' }, { x: 42, y: 605, w: 44, h: 44 });
  const label = p.el('div', {}, { color: 'rgb(255, 255, 255)', fontSize: '22px' }, { x: 102, y: 613, w: 74, h: 28 });
  label.text('PASTE');
  b.add(deco, disc, label);
  p.body.add(screen.add(slide.add(b)));
  const a = paste(p, { x: 20, y: 600, w: 350, h: 54 });
  ok(a.found && a.word && a.shown, "the send screen's PASTE (white on the " + accent + ' accent, over a light screen) is taken', a.why);
}
{
  // the home screen's: four slate buttons, PASTE in the ink colour at 20 px under a copy icon
  for (const [theme, ink, back] of [['dark', 'rgb(255, 255, 255)', 'rgb(17, 18, 20)'], ['light', 'rgb(11, 11, 11)', 'rgb(240, 240, 237)']]) {
    const p = page();
    const row = p.el('div', {}, { color: ink, backgroundColor: back }, { x: 16, y: 420, w: 358, h: 82 });
    const b = p.el('div', { 'data-foxy-paste': '1', role: 'button', 'aria-label': 'PASTE' }, {
      backgroundImage: theme === 'dark' ? 'linear-gradient(160deg, rgb(42, 44, 48), rgb(26, 27, 30))' : 'linear-gradient(160deg, rgb(255, 255, 255), rgb(233, 236, 240))',
    }, { x: 109, y: 420, w: 82, h: 82 });
    const shine = p.el('div', {}, { pointerEvents: 'none', opacity: '0.3', backgroundImage: 'repeating-linear-gradient(118deg, rgba(255, 255, 255, 0.14) 0px 2px, rgba(0, 0, 0, 0.2) 2px 7px)' }, { x: 109, y: 420, w: 82, h: 82 });
    const icon = p.el('svg', {}, {}, { x: 138, y: 436, w: 24, h: 24 });
    const label = p.el('div', {}, { color: ink, fontSize: '20px' }, { x: 118, y: 464, w: 64, h: 26 });
    label.text('PASTE');
    b.add(shine, icon, label);
    p.body.add(row.add(b));
    const a = paste(p, { x: 109, y: 420, w: 82, h: 82 });
    ok(a.found && a.word && a.shown, "the home screen's PASTE is taken (" + theme + ')', a.why);
  }
}
{
  // GET DOLLARS > bank account's: PASTE straight in the button, the ink colour on the surface colour, 18 px
  const p = page();
  const b = p.el('div', { 'data-foxy-paste': '1', role: 'button', 'aria-label': 'Paste' }, {
    backgroundColor: 'rgb(22, 22, 22)', color: 'rgb(255, 255, 255)', fontSize: '18px' }, { x: 20, y: 700, w: 350, h: 56 });
  b.text('PASTE', { x: 165, y: 718, w: 60, h: 22 });
  p.body.add(b);
  const a = paste(p, { x: 20, y: 700, w: 350, h: 56 });
  ok(a.found && a.word && a.shown, "the bank account screen's PASTE is taken", a.why);
}

/* ---- a page that hides a paste button over its CONFIRM: refused ----------------------------------------------------------- */
function lure(build) {
  const p = page();
  confirmUnder(p, at);
  const b = p.el('div', { 'data-foxy-paste': '1' }, {}, Object.assign({}, at));
  b.text('PASTE');
  const top = build(p, b) || b;
  p.body.add(top);
  return paste(p);
}
{
  const a = lure((p, b) => p.el('div', {}, { opacity: '0' }, { x: 0, y: 0, w: 390, h: 844 }).add(b));
  ok(a.found && a.word && !a.shown, 'B3-H12: a paste button inside a wrapper at opacity 0, over CONFIRM, is refused', JSON.stringify(a));
}
{
  const a = lure((p, b) => { b.own.color = 'rgba(0, 0, 0, 0)'; });
  ok(a.found && a.word && !a.shown, 'B3-H12: a paste button with clear text over a visible CONFIRM is refused', JSON.stringify(a));
}
{
  const a = lure((p, b) => { b.own.color = 'rgb(255, 255, 255)'; b.own.webkitTextFillColor = 'rgba(255, 255, 255, 0)'; });
  ok(!a.shown, 'B3-H12: nor with clear text by its fill colour');
}
{
  const a = lure((p, b) => { b.own.color = 'rgba(255, 255, 255, 0.3)'; });
  ok(!a.shown, 'B3-H12: nor with text at 30% opacity');
}
{
  const a = lure((p, b) => { b.own.fontSize = '4px'; b.own.color = 'rgb(255, 255, 255)'; });
  ok(!a.shown, 'B3-H12: nor with text too small to read (4 px)');
}
{
  const a = lure((p, b) => { b.own.color = 'rgb(255, 242, 4)'; b.own.backgroundColor = 'rgb(255, 242, 4)'; });
  ok(!a.shown, 'B3-H12: nor with text the colour of what is behind it');
}
{
  const a = lure((p, b) => { b.own.color = 'rgb(255, 255, 255)'; b.own.backgroundImage = 'linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))'; });
  ok(!a.shown, 'B3-H12: nor with text the colour of the gradient behind it');
}
{
  const a = lure((p, b) => p.el('div', {}, { opacity: '0.7' }, { x: 0, y: 0, w: 390, h: 844 })
    .add(p.el('div', {}, { opacity: '0.6' }, { x: 0, y: 0, w: 390, h: 844 }).add(b)));
  ok(!a.shown, 'B3-H12: nor at 0.7 × 0.6 = 0.42 through two wrappers, each 0.5 or more alone');
}
{
  const a = lure((p, b) => p.el('div', {}, { filter: 'opacity(0.2)' }, { x: 0, y: 0, w: 390, h: 844 }).add(b));
  ok(!a.shown, 'B3-H12: nor faded by a filter above it');
}
{
  const a = lure((p, b) => p.el('div', {}, { clipPath: 'inset(100% 0px 0px)' }, { x: 0, y: 0, w: 390, h: 844 }).add(b));
  ok(!a.shown, 'B3-H12: nor clipped away above it');
}
{
  const a = lure((p, b) => { b.own.webkitMaskImage = 'linear-gradient(transparent, transparent)'; });
  ok(!a.shown, 'B3-H12: nor masked');
}
{
  const a = lure((p, b) => { b.own.visibility = 'hidden'; b.kids[0].parentElement = b; });
  ok(!a.found || !a.shown, 'B3-H12: nor hidden');
}
{
  // a visible PASTE whose box covers CONFIRM, the word itself drawn far outside it
  const a = lure((p, b) => { b.kids = []; b.text('PASTE', { x: -500, y: 600, w: 60, h: 22 }); });
  ok(!a.shown, 'B3-H12: nor with its words drawn outside its box');
}
{
  // PASTE drawn as SVG text, whose colour is its fill, not the colour read
  const a = lure((p, b) => {
    b.kids = [];
    const svg = p.el('svg', {}, {}, Object.assign({}, at));
    const t = p.el('text', {}, {}, { x: 140, y: 620, w: 60, h: 22 });
    t.text('PASTE');
    b.add(svg.add(t));
  });
  ok(!a.shown, 'B3-H12: nor PASTE drawn as SVG text');
}
{
  // a real PASTE drawn small at its middle; the rest of the box is another element on top
  const p = page();
  const b = p.el('div', { 'data-foxy-paste': '1' }, { backgroundColor: 'rgb(22, 22, 22)', color: 'rgb(255, 255, 255)' }, Object.assign({}, at));
  b.text('PASTE', { x: 140, y: 620, w: 60, h: 22 });
  p.body.add(b);
  p.body.add(p.el('div', {}, {}, { x: 20, y: 600, w: 100, h: 60 }));
  const a = paste(p);
  ok(a.found && !a.shown, 'B3-H12: a paste button partly covered by another element is refused (corner hit test)', a.why);
}
/* ---- the review's ways past the first check (REVIEW-b4-paste F2): refused --------------------------------------------- */
const plainly = (b) => { b.own.color = 'rgb(255, 255, 255)'; b.own.backgroundColor = 'rgb(22, 22, 22)'; };
{
  // a plain paste button, and over it an overlay that lets touches through and draws CONFIRM
  const a = lure((p, b) => {
    plainly(b);
    const wrap = p.el('div', {}, {}, { x: 0, y: 0, w: 390, h: 844 });
    const over = p.el('div', {}, { pointerEvents: 'none', backgroundColor: 'rgb(255, 242, 4)', color: 'rgb(11, 11, 11)' }, Object.assign({}, at));
    over.text('CONFIRM');
    return wrap.add(b, over);
  });
  ok(a.found && !a.shown, 'F2: an overlay that lets touches through, drawn over the paste button, is seen', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own['::before'] = '"CONFIRM"'; });
  ok(!a.shown, 'F2: a ::before drawing over the button is refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.add(p.el('div', {}, { backgroundImage: 'url("confirm.png")', pointerEvents: 'none' }, { x: 20, y: 600, w: 10, h: 10 })); });
  ok(!a.shown, 'F2: an image inside the button is refused (what it draws is not read)', a.why);
}
{
  const a = lure((p, b) => { b.own.color = 'rgb(254, 254, 254)'; b.own.backgroundColor = 'rgb(255, 255, 255)'; });
  ok(!a.shown, 'F2: text one step from its background is refused', a.why);
}
{
  const a = lure((p, b) => { b.own.color = 'oklch(0.9 0.1 100)'; b.own.backgroundColor = 'rgb(22, 22, 22)'; });
  ok(!a.shown, 'F2: a text colour the check cannot read is refused', a.why);
}
{
  const a = lure((p, b) => { b.own.color = 'rgb(255, 255, 255)'; b.own.backgroundColor = 'color(display-p3 1 1 1)'; });
  ok(!a.shown, 'F2: a background colour the check cannot read is refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own.filter = 'brightness(0)'; });
  ok(!a.shown, 'F2: a filter other than opacity on the way up is refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own.mixBlendMode = 'multiply'; });
  ok(!a.shown, 'F2: a blend mode is refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own.zoom = '0.1'; });
  ok(!a.shown, 'F2: zoom is refused', a.why);
}
{
  // the word scaled down by a transform: 22 px as read, 2 px as drawn
  const a = lure((p, b) => { plainly(b); b.kids = []; b.own.fontSize = '22px'; b.text('PASTE', { x: 160, y: 629, w: 6, h: 2 }); });
  ok(!a.shown, 'F2: words drawn far smaller than their size reads are refused', a.why);
}
{
  // a child inside the button, painted over the word's middle
  const a = lure((p, b) => { plainly(b); b.add(p.el('div', {}, { backgroundColor: 'rgb(22, 22, 22)' }, { x: 130, y: 610, w: 120, h: 40 })); });
  ok(!a.shown, 'F2: something inside the button painted over its words is refused (hit test at the words)', a.why);
}
/* ---- round 2 (REVIEW-b4-paste R2-2) --------------------------------------------------------------------------------- */
{
  // touches forced on for the check, and every style put back exactly; a page whose overlay lets touches through keeps that
  const p = page();
  confirmUnder(p, at);
  const b = p.el('div', { 'data-foxy-paste': '1' }, { color: 'rgb(255, 255, 255)', backgroundColor: 'rgb(22, 22, 22)' }, Object.assign({}, at));
  b.text('PASTE');
  const over = p.el('div', {}, { pointerEvents: 'none', backgroundColor: 'rgba(255, 242, 4, 0.1)' }, { x: 0, y: 0, w: 390, h: 100 });
  p.body.add(b, over);
  const all = () => { const out = []; (function walk(n) { out.push(JSON.stringify(n.own)); for (const k of n.kids) if (k.nodeType === 1) walk(k); })(p.document.documentElement); return out.join('|'); };
  const before = all();
  const a = paste(p);
  ok(a.shown && all() === before, 'R2-2: every element\'s style is put back exactly after the check', a.why);
  // a run cut short half way (an element whose style cannot be set) is put back as far as it got, and refused
  const late = p.el('div', {}, {}, { x: 0, y: 800, w: 10, h: 10 });
  late.throwOnStyle = true;
  p.body.add(late);
  const before2 = all();
  const c = paste(p);
  ok(!c.shown && all() === before2, 'R2-2: a check cut short puts back what it changed, and is a no', c.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own['::first-line'] = { color: 'rgba(0, 0, 0, 0)', webkitTextFillColor: 'rgba(0, 0, 0, 0)' }; });
  ok(!a.shown, 'R2-2: words made clear by ::first-line are refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own['::first-letter'] = { color: 'rgb(22, 22, 22)', webkitTextFillColor: 'rgb(22, 22, 22)' }; });
  ok(!a.shown, 'R2-2: a ::first-letter in the colour behind it is refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own.webkitTextSecurity = 'disc'; });
  ok(!a.shown, 'R2-2: words drawn as dots (-webkit-text-security) are refused', a.why);
}
{
  // squeezed sideways (scaleX): the height reads right, the width does not
  const a = lure((p, b) => { plainly(b); b.own.fontSize = '22px'; b.kids = []; b.text('PASTE', { x: 165, y: 615, w: 6, h: 28 }); });
  ok(!a.shown, 'R2-2: words squeezed to a sliver of their width are refused', a.why);
}
{
  // a thin band of the word left showing between two covers inside the button: its middle is the word, little else is
  const a = lure((p, b) => {
    plainly(b); b.own.fontSize = '22px'; b.kids = []; b.text('PASTE', { x: 130, y: 610, w: 120, h: 40 });
    b.add(p.el('div', {}, { backgroundColor: 'rgb(22, 22, 22)' }, { x: 130, y: 610, w: 120, h: 18 }));
    b.add(p.el('div', {}, { backgroundColor: 'rgb(22, 22, 22)' }, { x: 130, y: 632, w: 120, h: 18 }));
  });
  ok(!a.shown, 'R2-2: a word showing only as a thin band is refused (nine points across it)', a.why);
}
{
  const a = lure((p, b) => { plainly(b); b.own.fontSize = '12px'; });
  ok(!a.shown, 'R2-2: words under 14 px are refused', a.why);
}
{
  const a = lure((p, b) => { plainly(b); const host = p.el('div', {}, {}, { x: 0, y: 590, w: 390, h: 100 }); host.shadowRoot = {}; return p.el('div', {}, {}, { x: 0, y: 0, w: 390, h: 844 }).add(b, host); });
  ok(!a.shown, 'R2-2: an open shadow root over the button is refused (what is in it is not read)', a.why);
}
{
  const a = lure((p, b) => plainly(b));
  ok(a.found && a.word && a.shown, 'and the same button drawn plainly is taken (the fixture is not refused for anything else)', a.why);
}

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
