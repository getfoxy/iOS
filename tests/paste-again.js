'use strict';
/* paste-again.js — a paste control the phone refused comes back (REVIEW-b4-paste F1).
 *
 *     node tests/paste-again.js
 *
 * The phone lays Apple's paste control over the page's PASTE only with Foxy in front and only over a button it can see
 * (PasteAffordance, FoxyBridge.startPasteControl). The page posted its ask and took it as laid: refused, it never asked
 * again while the button stayed where it was, so after a Face ID unlock (its answer comes before Foxy is active again), the
 * card's sheet, or a fade-in measured early, home had no one-tap paste for the rest of the visit. Now the page hears the
 * refusal, forgets the control and asks again a few times; and once Foxy is in front again the phone says so
 * (`FoxyWallet._pasteAgain`) and the page asks afresh. This drives the page's half (the wallet's `startPasteButton` and the
 * app's `syncPreview`) against a stand-in for the phone. The phone's half, the hold and the ask on didBecomeActive, is
 * FoxyTests/PasteNameBridgeSourceTests.swift and FrontAgainTests. */
const { load } = require('./harness');
const { appOn } = require('./flashcard-ui-kit');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));

(async () => {
  const asked = [];
  let answer = 'Foxy is not in front.';
  const ctx = load({
    bridge: (w, m) => {
      if (m.action !== 'pasteStart' && m.action !== 'pasteStop') return;
      asked.push(m);
      if (m.action !== 'pasteStart') return;
      const err = answer === 'ok' ? null : answer;
      setTimeout(() => w.FoxyWallet._scanResult(m.id, err ? null : 'ok', err), 0);
    },
  });
  const W = ctx.W;
  const doc = ctx.window.document;
  const starts = () => asked.filter((m) => m.action === 'pasteStart').length;

  // home's PASTE, where a phone has it (jsdom lays nothing out)
  const button = doc.createElement('div');
  button.setAttribute('data-foxy-paste', '1');
  button.textContent = 'PASTE';
  button.getBoundingClientRect = () => ({ left: 109, top: 420, width: 82, height: 82, right: 191, bottom: 502 });
  doc.body.appendChild(button);

  const a = appOn(ctx, { screen: 'home', stack: [] }, { send: true });
  a.pasteUncovered = () => true;
  a.PASTE_AGAIN_MS = 60;
  a.syncPreview();
  await tick(15);
  ok(starts() === 1 && asked[0].x === 109 && asked[0].y === 420, 'home asks the phone for its paste control over PASTE', JSON.stringify(asked[0]));

  // Face ID's answer came before Foxy was active: refused, and the page asks again, a few times, then stops
  await tick(60 * (a.PASTE_TRIES + 2) + 200);
  const tried = starts();
  ok(tried === 1 + a.PASTE_TRIES, 'refused, the page asks again ' + a.PASTE_TRIES + ' times (not once, as before, and not without end)', String(tried));
  ok(!a._pasteOn, 'and does not believe the control laid');
  await tick(300);
  ok(starts() === tried, 'then waits');
  // R2-1: and a render after that (a balance counting up, the snow) asks nothing either: only a move or Foxy in front does
  a.syncPreview(); a.syncPreview(); a.syncPreview(); a.syncPreview();
  await tick(300);
  ok(starts() === tried, 'R2-1: once the tries are spent, renders ask nothing more at the same place', String(starts() - tried));

  // Foxy in front: the phone says so (it held the refusal), and the page asks afresh, now laid
  answer = 'ok';
  W._pasteAgain();
  await tick(20);
  ok(starts() === tried + 1 && a._pasteOn, 'Foxy in front again, the page asks once more and the control is laid', String(starts() - tried));
  a.syncPreview(); a.syncPreview();
  await tick(20);
  ok(starts() === tried + 1, 'and every render after asks nothing more while it stays where it is');

  // a fade measured early: refused once for the button not being seen, laid on the next ask
  answer = 'That is not a place a paste button goes.';
  button.getBoundingClientRect = () => ({ left: 20, top: 600, width: 350, height: 54, right: 370, bottom: 654 });
  a.syncPreview();
  await tick(15);
  answer = 'ok';
  await tick(150);
  const moved = asked.filter((m) => m.action === 'pasteStart' && m.y === 600);
  ok(moved.length === 2 && a._pasteOn, 'a button refused as it fades in is asked for again and laid once it is seen', String(moved.length));

  // a refusal of an older ask, after the screen let the control go, is not this screen's
  a.setState({ screen: 'sendType', stack: [] });
  a.syncPreview();
  await tick(20);
  ok(asked.slice(-1)[0].action === 'pasteStop' && !a._pasteOn, '(leaving the screen lets the control go)');
  const n = starts();
  W._pasteAgain();
  await tick(20);
  ok(starts() === n, 'and Foxy coming back to the front after that asks for nothing');

  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
