'use strict';
/* lock-inert.js — nothing under FOXY IS LOCKED is in reach of VoiceOver or a keyboard (LOCK-C2).
 *
 *     node tests/lock-inert.js
 *
 * The lock is a pad drawn over the home screen, which stays drawn under it. VoiceOver reads what is in the page, not what
 * is on top, so swiping on from the lock read the balance behind it and a double tap pressed SEND. While locked, every
 * other child of the body is inert and hidden from assistive technology, what is put in the body then is too, the field
 * that had the focus gives it up, and the lock is a modal dialog. All of it is undone by the unlock, for what the lock
 * put there only. And the scan screen's live camera, a native pane above the page, is off while locked: a code read then is
 * not acted on, and the camera comes back with the unlock. */
const { funded } = require('./flashcard-kit');
const { appOn, settle } = require('./flashcard-ui-kit');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : '\n      ' + detail));
};
const keyOf = (el, d) => el && Array.from(el.querySelectorAll('div')).filter((b) => (b.textContent || '').trim() === d && !b.querySelector('div')).pop();
const shut = (n) => n.hasAttribute('inert') && n.getAttribute('aria-hidden') === 'true';

(async () => {
  const H = await funded({ feePpk: 0 }, 10000);
  const W = H.W;
  const doc = H.window.document;
  await W.pinSet('1234');
  W.faceLock = () => false;

  // the home screen as the app draws it: its root, a SEND button and a field with the focus, and a sheet that was hidden already
  const home = doc.createElement('div'); home.id = 'dc-root';
  home.innerHTML = '<div role="button" tabindex="0">SEND</div><input id="memo">';
  doc.body.appendChild(home);
  const hidden = doc.createElement('div'); hidden.setAttribute('aria-hidden', 'true'); hidden.id = 'was-hidden';
  doc.body.appendChild(hidden);
  doc.getElementById('memo').focus();
  check('(the field has the focus before the lock)', doc.activeElement && doc.activeElement.id === 'memo');

  const a = appOn(H);
  a.pinLock();
  await settle();
  const lock = a._pinEl;
  check('the lock is up', a._pinLocked && !!lock && !!lock.parentNode);
  check('the lock is a modal dialog', lock && lock.getAttribute('role') === 'dialog' && lock.getAttribute('aria-modal') === 'true',
    lock && (lock.getAttribute('role') + ' / ' + lock.getAttribute('aria-modal')));
  check('the home screen under the lock is inert and hidden', shut(home),
    'inert ' + home.hasAttribute('inert') + ', aria-hidden ' + home.getAttribute('aria-hidden'));
  check('the lock itself is neither', !lock.hasAttribute('inert') && lock.getAttribute('aria-hidden') !== 'true');
  check('every other child of the body is out of reach', Array.from(doc.body.children)
    .filter((n) => n !== lock && n.tagName !== 'SCRIPT' && n.tagName !== 'STYLE').every(shut),
    Array.from(doc.body.children).filter((n) => n !== lock && !shut(n)).map((n) => n.tagName + '#' + n.id).join(', '));
  check('the focused field gave up the focus', !doc.activeElement || doc.activeElement.id !== 'memo',
    doc.activeElement && doc.activeElement.id);

  // something put in the body while locked (a toast, a sheet) is out of reach too
  const late = doc.createElement('div'); late.id = 'late-sheet';
  doc.body.appendChild(late);
  await settle();
  check('what is put in the body while locked is out of reach', shut(late));

  // unlocked with the PIN
  for (const d of '1234') keyOf(a._pinEl, d).click();
  Array.from(a._pinEl.querySelectorAll('div')).find((b) => (b.textContent || '').trim() === 'UNLOCK').click();
  await settle();
  check('unlocked', !a._pinLocked);
  check('the home screen is in reach again', !home.hasAttribute('inert') && !home.hasAttribute('aria-hidden'));
  check('and so is what came while locked', !late.hasAttribute('inert') && !late.hasAttribute('aria-hidden'));
  check('what was hidden before the lock stays hidden', hidden.getAttribute('aria-hidden') === 'true' && !hidden.hasAttribute('inert'));
  check('nothing marked is left', !doc.querySelector('[data-lock-inert]'));
  const after = doc.createElement('div'); doc.body.appendChild(after); await settle();
  check('and what comes after the unlock is left alone', !after.hasAttribute('inert') && !after.hasAttribute('aria-hidden'));

  /* The scan screen's live camera is a native pane above the page, and so above the lock: it is off while the lock is up,
   * a code it read then is not acted on, and it comes back once the lock is down (QR-H1, LOCK-H3). */
  {
    const calls = [];
    let onCode = null;
    const keep = { start: W.startPreview, stop: W.stopPreview, paste: W.startPasteButton, unpaste: W.stopPasteButton };
    W.startPreview = (el, cb) => { calls.push('start'); onCode = cb; return true; };
    W.stopPreview = () => { calls.push('stop'); };
    W.startPasteButton = () => { calls.push('paste'); return true; };
    W.stopPasteButton = () => { calls.push('unpaste'); };
    const pane = doc.createElement('div'); pane.setAttribute('data-qr-vignette', '1');
    doc.body.appendChild(pane);
    const b = appOn(H, { screen: 'sendScan' }, { send: true });
    let taken = 0;
    b.tillAccept = null;
    const realAccept = b.acceptTarget.bind(b);
    b.acceptTarget = (t) => { const r = realAccept(t); if (r !== false) taken++; return r; };
    b.syncPreview();
    check('(the scan screen has its camera)', calls.join(',') === 'start' && b._previewOn, calls.join(','));
    calls.length = 0;
    b.pinLock();
    await settle();
    check('the lock takes the camera down', calls.indexOf('stop') >= 0 && !b._previewOn, calls.join(','));
    calls.length = 0;
    b.syncPreview();
    check('and nothing puts it back while the lock is up', calls.indexOf('start') < 0, calls.join(','));
    if (onCode) onCode('cashuBforged');
    check('a code the camera read under the lock is not acted on', taken === 0);
    check('nor is one handed to acceptTarget while locked (a Lightning address goes nowhere)',
      realAccept('user@example.com') === false && b.state.screen === 'sendScan', b.state.screen);
    for (const d of '1234') keyOf(b._pinEl, d).click();
    Array.from(b._pinEl.querySelectorAll('div')).find((x) => (x.textContent || '').trim() === 'UNLOCK').click();
    await settle();
    check('unlocked, the camera is back', !b._pinLocked && calls.indexOf('start') >= 0 && b._previewOn, calls.join(','));
    pane.remove();
    Object.assign(W, { startPreview: keep.start, stopPreview: keep.stop, startPasteButton: keep.paste, stopPasteButton: keep.unpaste });
  }

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall lock-inert checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
