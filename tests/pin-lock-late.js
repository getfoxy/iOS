'use strict';
/* pin-lock-late.js — nothing raised by an answer that comes late takes the place of FOXY IS LOCKED.
 *
 *     node tests/pin-lock-late.js
 *
 * A face asked before Foxy locked (to change the PIN, to open the till), or the PIN set-up's "start again" timer, answered
 * while the lock was up and raised its own pad in the lock's place; that pad's CANCEL took it down and the wallet was open
 * with no PIN given. While locked the lock's pad is the one pad, it comes down only by being unlocked, a late answer waits
 * for the unlock, and the timer is stopped. Also: the edge swipe does nothing under a pad, and the card PIN pad's 0 key
 * counts toward its four digits as every other key does. */
const fs = require('fs');
const path = require('path');
const { funded } = require('./flashcard-kit');
const { appOn, settle } = require('./flashcard-ui-kit');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + detail));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cancelOf = (el) => el && Array.from(el.querySelectorAll('div')).find((b) => (b.textContent || '').trim() === 'CANCEL');
const titleOf = (el) => { const t = el && el.querySelector('[data-pin-title]'); return t ? t.textContent : ''; };
const keyOf = (el, d) => el && Array.from(el.querySelectorAll('div')).filter((b) => (b.textContent || '').trim() === d && !b.querySelector('div')).pop();

(async () => {
  const H = await funded({ feePpk: 0 }, 10000);
  const W = H.W;
  const tillSrc = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '26m-till.js'), 'utf8');
  const Till = H.window.eval('(class TillMix {\n' + tillSrc + '\n})');
  const make = () => { const a = appOn(H); a.lockAsk = Till.prototype.lockAsk.bind(a); return a; };
  await W.pinSet('1234');
  W.faceLock = () => true;
  const faces = [];
  W.biometric = () => new Promise((r) => faces.push(r));

  {
    // a face asked to change the PIN; Foxy locks; the face answers no
    const a = make();
    faces.length = 0;
    a.pinSetup(() => {});
    await settle();
    a.pinLock();
    await settle();
    faces[0]('no');
    await settle();
    await wait(20);
    check('a face answered late raises no pad over the lock', a._pinLocked && titleOf(a._pinEl) === 'FOXY IS LOCKED' && !cancelOf(a._pinEl),
      titleOf(a._pinEl));
    a.pinDismiss();
    check('and nothing takes the lock down but the PIN', a._pinLocked && !!a._pinEl && !!a._pinEl.parentNode);
    a.pinOverlay({ title: 'ENTER YOUR PIN', cta: 'CONTINUE', onCancel: () => {}, onSubmit: () => {} });
    check('no other pad is drawn while locked', titleOf(a._pinEl) === 'FOXY IS LOCKED');
    // unlocked with the PIN: the PIN pad the face fell to comes up then
    for (const d of '1234') keyOf(a._pinEl, d).click();
    Array.from(a._pinEl.querySelectorAll('div')).find((b) => (b.textContent || '').trim() === 'UNLOCK').click();
    await settle();
    await wait(20);
    check('unlocked, the question that waited is asked', !a._pinLocked && titleOf(a._pinEl) === 'ENTER YOUR PIN', titleOf(a._pinEl));
    a.pinDismiss();
  }
  {
    // the till's lock: a face answered yes while locked opens nothing until the lock is unlocked
    const a = make();
    faces.length = 0;
    let went = 0;
    a.lockAsk(() => { went++; }, 'To open the till.');
    await settle();
    a.pinLock();
    await settle();
    faces[0]('yes');
    await settle();
    await wait(20);
    check('a face answered yes under the lock opens nothing yet', went === 0 && a._pinLocked && titleOf(a._pinEl) === 'FOXY IS LOCKED');
  }
  {
    // the set-up's "start again" timer, with the lock coming up in its 700 ms
    const a = make();
    W.pinClear();
    W.faceLock = () => false;
    let done = null;
    a.pinSetupPads((v) => { done = v; });
    for (const d of '1111') keyOf(a._pinEl, d).click();
    Array.from(a._pinEl.querySelectorAll('div')).find((b) => (b.textContent || '').trim() === 'NEXT').click();
    for (const d of '2222') keyOf(a._pinEl, d).click();
    Array.from(a._pinEl.querySelectorAll('div')).find((b) => (b.textContent || '').trim() === 'NEXT').click();
    await W.pinSet('1234');
    a.pinLock();
    await wait(900);
    check('the set-up’s timer raises no pad over the lock', a._pinLocked && titleOf(a._pinEl) === 'FOXY IS LOCKED', titleOf(a._pinEl));
    check('and the set-up is given up', done === false, String(done));
  }
  {
    // the card PIN pad: 0 counts toward its four digits
    const a = make();
    const el = a.pinOverlay({ title: 'CARD PIN', cta: 'PAY', gate: true, back: () => {}, onSubmit: () => {} });
    for (const d of '1230') keyOf(el, d).click();
    const cta = el.querySelector('[data-pin-cta]');
    check('a card PIN ending in 0 is ready to press', cta && cta.getAttribute('data-pin-ready') === '1', cta && cta.getAttribute('data-pin-ready'));
    a.pinDismiss();
  }
  {
    // the edge swipe goes back on no screen while a pad is up
    const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'app', '14-reconcile-seed-restore.js'), 'utf8');
    check('the edge swipe does nothing under the lock or a pad', /if \(this\._pinLocked \|\| this\._pinEl\) return;/.test(src));
  }

  console.log(failed ? failed + ' failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
