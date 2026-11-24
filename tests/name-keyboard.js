'use strict';
/* name-keyboard.js — NAME CARD's field with the keyboard up and no tap (the keeper, 2026-11-23).
 *
 *     node tests/name-keyboard.js
 *
 * A web view raises its keyboard only for a field focused inside a person's touch, and NAME CARD comes up after the touch has
 * ended, so the page's field took the focus and no keyboard came. On a phone the page now asks for a field of the phone's own,
 * laid over its own and drawn as it is (the wallet's `startNameField`, Foxy/Bridge/NameFieldHost.swift), whose keyboard comes up
 * at once. This drives the page's half against a stand-in for the phone's: what it asks for and where, what it does with what is
 * typed, RETURN, the screen leaving, a lock over it, the phone taking it down for the background, a refusal, and a page with no
 * phone at all, which focuses its own field as before. Where the phone may lay it, and how, is FoxyTests/NameFieldRulesTests.swift. */
const fs = require('fs');
const path = require('path');
const { load } = require('./harness');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
// (the page's store hands a message to the phone a moment after it is posted, as the phone's does)
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const lift = (src, sig) => {
  const from = src.indexOf('\n  ' + sig) + 3;
  if (from < 3) throw new Error('no method ' + sig);
  let i = src.indexOf('{', from + sig.length - 1), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(from, i + 1);
};

/* The screen's box and field, from build/markup.html, laid out where a phone has them (jsdom lays nothing out). */
function screen(w, at) {
  const doc = w.document;
  const box = doc.createElement('div');
  box.setAttribute('data-foxy-name-box', '1');
  const field = doc.createElement('input');
  field.type = 'text';
  field.setAttribute('data-foxy-name', '1');
  box.appendChild(field);
  doc.body.appendChild(box);
  const place = at || { x: 49.5, y: 217, w: 291, h: 24, bx: 30, by: 196, bw: 330, bh: 66 };
  field.getBoundingClientRect = () => ({ left: place.x, top: place.y, width: place.w, height: place.h, right: place.x + place.w, bottom: place.y + place.h });
  box.getBoundingClientRect = () => ({ left: place.bx, top: place.by, width: place.bw, height: place.bh, right: place.bx + place.bw, bottom: place.by + place.bh });
  return { box, field, place };
}

/* The app's NAME CARD (26j-card-wheel.js, in flashcard-ui-kit's parts) with the app's own `autoFocus`, `kbTyping` and
 * `syncPreview`'s first lines, lifted out of their files. */
function app(ctx) {
  const a = appOn(ctx, { screen: 'home', stack: [] });
  const keypad = read('build/app/19-update-keypad-balance.js'), wake = read('build/app/15-paid-wake-keyboard.js');
  const Lifted = new Function('document', 'setTimeout', 'clearTimeout', 'window',
    'return class {\n' + lift(keypad, 'autoFocus(key, el) {') + '\n' + lift(wake, 'kbTyping() {') + '\n};')(
    ctx.window.document, ctx.window.setTimeout.bind(ctx.window), ctx.window.clearTimeout.bind(ctx.window), ctx.window);
  const l = new Lifted();
  a.autoFocus = (k, el) => l.autoFocus.call(a, k, el);
  a.kbTyping = () => l.kbTyping.call(a);
  a.props = {};
  a.measured = 0;
  a.kbMeasure = () => { a.measured += 1; };
  return a;
}

(async () => {
  // the source: the screen's field is marked for the phone, and the phone is asked with the camera and the paste control
  {
    const markup = read('build/markup.html');
    const at = markup.indexOf('<sc-if value="{{ isFcName }}">');
    const block = markup.slice(at, markup.indexOf('\n</sc-if>', at));
    ok(/<div data-foxy-name-box="1" [^>]*>/.test(block) && /<input type="text" data-foxy-name="1" ref="\{\{ fnFocusRef \}\}"/.test(block)
       && markup.split('data-foxy-name="1"').length === 2,
       'NAME CARD’s field and its box carry the marks the phone looks for, and no other field does');
    const wake = read('build/app/15-paid-wake-keyboard.js');
    ok(/syncPreview\(\) \{\n[^]*?if \(this\.syncNameField\) this\.syncNameField\(\);\n    const W = window\.FoxyWallet;/.test(wake),
       'it is asked for before anything else in syncPreview, which everything that draws over the page calls (the lock, a card, a stage)');
  }

  // ---- a phone under the page --------------------------------------------------------------------------------------------
  const asked = [];
  let answer = 'ok';
  const ctx = load({
    bridge: (w, m) => {
      if (m.action !== 'nameFieldStart' && m.action !== 'nameFieldStop') return;
      asked.push(m);
      const err = m.action === 'nameFieldStart' && answer !== 'ok' ? answer : null;
      setTimeout(() => w.FoxyWallet._scanResult(m.id, err ? null : 'ok', err), 0);
    },
  });
  const W = ctx.W;
  ok(W.nameFieldAvailable() === true, 'with a phone under the page, the phone’s field is there to ask for');

  {
    const a = app(ctx);
    let went = 0;
    a.fcNameOpen('su', 'k1', () => { went += 1; });
    const { field, box } = screen(ctx.window);
    const v = a.renderCardName({ s: a.state, sc: a.state.screen });
    v.fnFocusRef(field);
    ok(ctx.window.document.activeElement !== field, 'the page does not focus its own field (no keyboard would come for it)');
    await tick(40);
    const start = asked.filter((m) => m.action === 'nameFieldStart');
    ok(start.length === 1, 'NAME CARD asks the phone for its field once', JSON.stringify(asked));
    const m = start[0] || {};
    ok(m.x === 50 && m.y === 217 && m.w === 291 && m.h === 24 && m.bx === 30 && m.by === 196 && m.bw === 330 && m.bh === 66,
       'over the page’s field, at its place, inside its box at the box’s place', JSON.stringify(m));
    ok(m.max === 24 && m.max === a.FC_NAME_MAX, 'taking the page’s number of characters (FC_NAME_MAX)', String(m.max));
    ok(field.getAttribute('aria-hidden') === 'true' && field.tabIndex === -1,
       'the page’s own field is left out of VoiceOver while the phone’s is read in its place');
    ok(a.kbTyping() === true, 'and the page counts itself typed into, so NEXT is lifted above the phone’s keyboard as for its own field');

    // what is typed in the phone's field is the page's draft, cut as the page cuts it
    W._nameTyped('Gym');
    ok(a.state.fcNameDraft === 'Gym' && a.renderCardName({ s: a.state, sc: a.state.screen }).fnBg === 'var(--acc)',
       'what is typed comes back to the page’s field: the draft, and NEXT lit', a.state.fcNameDraft);
    W._nameTyped('A name much longer than twenty-four letters');
    ok(Array.from(a.state.fcNameDraft).length === 24, 'cut at 24 by the page, whatever the phone sends', a.state.fcNameDraft);
    W._nameTyped('Gym');

    // the same place asks nothing again; a field that moved is laid again
    a.syncNameField(); a.syncNameField();
    ok(asked.filter((x) => x.action === 'nameFieldStart').length === 1, 'every render asks nothing more while the field stays where it is');
    field.getBoundingClientRect = () => ({ left: 49.5, top: 180, width: 291, height: 24 });
    box.getBoundingClientRect = () => ({ left: 30, top: 159, width: 330, height: 66 });
    ctx.window.dispatchEvent(new ctx.window.Event('resize'));
    await tick(40);
    const moved = asked.filter((x) => x.action === 'nameFieldStart');
    ok(moved.length === 2 && moved[1].y === 180 && moved[1].by === 159, 'a page sized again (a turn of the phone) lays it again where the field now is', JSON.stringify(moved[1]));

    // a lock over the screen: nothing of the phone's over FOXY IS LOCKED
    a._pinLocked = true;
    a.syncNameField();
    await tick(40);
    ok(asked.slice(-1)[0].action === 'nameFieldStop' && a.kbTyping() === false && field.getAttribute('aria-hidden') === null,
       'the lock up over NAME CARD takes the phone’s field away, and the page’s own is back');
    a._pinLocked = false;
    a.syncNameField();
    await tick(40);
    ok(asked.slice(-1)[0].action === 'nameFieldStart', 'and the lock down lays it again');

    // the phone took it away for the background: laid again as Foxy comes back
    W._nameGone();
    ok(!a._fnOn && a.kbTyping() === false, 'the phone taking it down as Foxy goes is heard by the page');
    W._nameTyped('lost');
    ok(a.state.fcNameDraft === 'Gym', 'and nothing more from a field that has gone reaches the draft');
    const before = asked.length;
    a.syncNameField();
    await tick(40);
    ok(asked.length === before + 1 && asked.slice(-1)[0].action === 'nameFieldStart', 'laid again when the page is shown again');
    const wakeSrc = read('build/app/15-paid-wake-keyboard.js');
    ok(/if \(this\.syncNameField && this\.state\.screen === 'fcName'\) setTimeout\(\(\) => this\.syncNameField\(\), 0\);/.test(wakeSrc),
       'which the way back from the background asks for (`watchWake`)');

    // RETURN is NEXT: on with the name
    W._nameDone();
    ok(went === 1 && a._fcNameSu && a._fcNameSu.name === 'Gym', 'RETURN on the phone’s keyboard is the screen’s NEXT: on to the set-up with the name');
    a.syncNameField();
    await tick(40);
    ok(asked.slice(-1)[0].action === 'nameFieldStop' && !a._fnOn, 'and the screen gone takes the phone’s field and its keyboard away');
    W._nameDone();
    ok(went === 1, 'a RETURN after the field has gone does nothing');

    // RETURN with nothing typed: the page says so, and the field stays
    a.setState({ screen: 'home', stack: [] });
    a.fcNameOpen('su', 'k2', () => { went += 1; });
    a.syncNameField();
    await tick(40);
    W._nameDone();
    ok(went === 1 && a.state.screen === 'fcName' && a.toasts.slice(-1)[0] === 'Type a name first.' && a._fnOn,
       'RETURN with no name is NEXT with no name: the page says so and the field stays up', a.toasts.slice(-1)[0]);
    a.fcNameLeave();
    a.syncNameField();
    await tick(40);

    // the phone would not lay it: the page's own field, focused as before
    answer = 'No name field of the page\'s is there.';
    a.FC_NAME_AGAIN_MS = 60;
    a.fcNameOpen('rename', 'k3', null, 'Lunch');
    a.syncNameField();
    await tick(40);
    ok(ctx.window.document.activeElement === field && field.getAttribute('aria-hidden') === null && a._fnNative === false,
       'refused by the phone: the page’s own field is focused, in reach of VoiceOver, as it was before', String(ctx.window.document.activeElement && ctx.window.document.activeElement.tagName));
    // review 2026-11-23 (3): a refusal (Foxy away as it was laid, a screen of the phone's up) is not the end of it on this screen
    ok(!a._fnOn && a._fnKey === '', 'a refusal leaves nothing believed laid', String(a._fnOn));
    answer = 'ok';
    const tried = asked.length;
    await tick(a.FC_NAME_AGAIN_MS + 120);
    ok(asked.length > tried && asked.slice(-1)[0].action === 'nameFieldStart' && a._fnOn && a.kbTyping() === true,
       'and the phone is asked again in a moment: the keyboard comes back on the same screen once it may', JSON.stringify(asked.slice(-1)[0]));
    a.fcNameLeave();
    a.syncNameField();
    a._af_fn = false;
    field.blur();
    await tick(800);

    // a screen still sliding in is measured where it lands
    a.fcNameOpen('su', 'k4', () => {});
    a._slideUntil = Date.now() + 80;
    const n0 = asked.length;
    a.syncNameField();
    await tick(10);
    ok(asked.length === n0, 'nothing is asked while the screen slides in');
    await tick(150);
    ok(asked.length === n0 + 1 && asked.slice(-1)[0].action === 'nameFieldStart', 'and it is laid once it has landed');
    a.fcNameLeave();
    a.syncNameField();
    await tick(40);

    /* REVIEW-b4-paste F3: refused while Foxy is not in front (the card's sheet, Face ID) for longer than the page's tries
     * last, the screen kept the page's own field and no keyboard. The phone says when Foxy is in front again, and the page
     * asks afresh, its tries counted from none. */
    answer = 'Foxy is not in front.';
    a.FC_NAME_AGAIN_MS = 5;
    a.fcNameOpen('su', 'k6', () => {});
    a.syncNameField();
    await tick(a.FC_NAME_TRIES * 25 + 200);
    const spent = asked.filter((x) => x.action === 'nameFieldStart').length;
    await tick(100);
    ok(a._fnTries >= a.FC_NAME_TRIES && asked.filter((x) => x.action === 'nameFieldStart').length === spent && !a._fnOn,
       '(refused while not in front until the page’s tries are spent)', String(a._fnTries));
    answer = 'ok';
    W._nameAgain();
    await tick(40);
    ok(asked.slice(-1)[0].action === 'nameFieldStart' && a._fnOn && a._fnTries === 0,
       'F3: Foxy in front again, the phone says so and the page asks afresh, its tries counted from none', String(a._fnTries));
    a.fcNameLeave();
    a.syncNameField();
    await tick(40);
    W._nameAgain();
    await tick(40);
    ok(asked.slice(-1)[0].action === 'nameFieldStop', 'F3: after a stop, Foxy coming back to the front asks for nothing');
    box.remove();
  }

  // ---- no phone: a browser, the suites with no bridge --------------------------------------------------------------------
  {
    const bare = load({ phone: false });
    ok(bare.W.nameFieldAvailable() === false, 'with no phone under the page there is no field of the phone’s to ask for');
    const fake = bare.window.document.createElement('input');
    ok(bare.W.startNameField(fake, { max: 24 }) === false, 'and asking for one says no, with nothing sent');
    const a = app(bare);
    a.fcNameOpen('su', 'k5', () => {});
    const { field } = screen(bare.window);
    a.renderCardName({ s: a.state, sc: a.state.screen }).fnFocusRef(field);
    ok(bare.window.document.activeElement === field && field.getAttribute('aria-hidden') === null,
       'NAME CARD focuses the page’s own field, as it always did', String(bare.window.document.activeElement && bare.window.document.activeElement.tagName));
    a.syncNameField();
    ok(!a._fnOn, 'and asks for nothing');
    a.fcNameLeave();
    await tick(800);
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
