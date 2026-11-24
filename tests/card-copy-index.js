'use strict';
/* card-copy-index.js — a recovery copy (a send for pickup's, `foxy-card-drop-copy`; a card's Drop Off ID list's, `foxy-dropoff-grants`)
 * goes only with the refund key's index on file. A card put on file with no index (08a-flashcard.js keeps -1 when the lock key had none)
 * used to send `index: -1` or `null`, which the reader refuses (`cdCopyOne`) and the phone's rule refuses (DeliveryRules.swift, review of
 * b40/delivery-rules F6), so the row was tried again and again. Now it is not sent and not tried again; the row is never marked copied
 * (a copy that was never made is not money held safe, `doAckAll`).
 *
 *     node tests/card-copy-index.js
 */
const { funded, newCard, mineHeader, CHEAP } = require('./flashcard-kit');
const { nativePhone, PHONE_WORDS } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const J = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
const posted = [];
const phone = (() => {
  const p = nativePhone({ words: PHONE_WORDS });
  const answer = p.answer.bind(p);
  p.answer = (w, m) => {
    if (m.action === 'nostrSend') { posted.push(J(m.body) || {}); return Promise.resolve(['3', null]); }
    if (m.action === 'cardMailLook') return Promise.resolve(['1', null]);
    return answer(w, m);
  };
  return p;
})();
const CARDS = 'foxy.flashcard.cards';
const OUT = 'foxy.card.deliveries';
const COPY_DUE = 'foxy.card.dropoff.copy';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const tip = Math.floor(Date.now() / 1000) - 600;
  const H = await funded({ feePpk: 0, phone }, 20000);
  H.storage.setItem('foxy.flashcard.header', JSON.stringify({ hex: mineHeader(tip, CHEAP), at: Date.now(), height: 800001 }));
  H.window.__foxyTestHooks = true;
  H.W._cardProofMs = 0;
  H.W._cashuIdCopyMs = 1;
  const card = newCard(H, undefined, { floorBits: CHEAP });
  await H.W.cardSetUp(card, { pin: '1234', recoverable: true });
  card.tap();
  H.W.cardSeenNote(await H.W.cardLook(card, { mine: true }));
  H.W._cardDelivery(true);
  const setIndex = (v) => { const f = J(H.storage.getItem(CARDS)); f[card.key].refundIndex = v; H.storage.setItem(CARDS, JSON.stringify(f)); };
  const copies = (type) => posted.filter((m) => m.type === type);
  const warns = [];
  const warn = H.window.console.warn.bind(H.window.console);
  H.window.console.warn = (...a) => { if (/no copy to the recovery key/.test(String(a[0]))) warns.push(a[0]); return warn(...a); };

  // a valid index: the copy goes, as before
  const first = await H.W.cardDropSend(card.key, 256);
  await H.W.cardDropPost();
  await wait(20);
  await H.W.cardDropPost();
  ok(copies('foxy-card-drop-copy').some((m) => m.id === first.id && Number.isInteger(m.index) && m.index >= 0),
     'a send’s copy goes with its index on file', JSON.stringify(copies('foxy-card-drop-copy').map((m) => m.index)));

  for (const bad of [-1, null]) {
    // (a row whose copy is due, its card on file with no index: the send is refused with no index, so the file loses it after)
    setIndex(0);
    const s = await H.W.cardDropSend(card.key, 128);
    for (let i = 0; i < 2; i++) { await H.W.cardDropPost(); await wait(20); }
    H.storage.setItem(OUT, JSON.stringify((J(H.storage.getItem(OUT)) || []).map((r) => {
      if (r.id !== s.id) return r;
      const o = Object.assign({}, r, { copyAt: Date.now() - 1 });
      delete o.copiedAt;
      return o;
    })));
    setIndex(bad);
    const was = copies('foxy-card-drop-copy').length;
    for (let i = 0; i < 3; i++) { await H.W.cardDropPost(); await wait(20); }
    const sent = copies('foxy-card-drop-copy').slice(was);
    const row = (J(H.storage.getItem(OUT)) || []).filter((r) => r.id === s.id)[0] || {};
    ok(sent.length === 0, 'index ' + bad + ': no copy is sent', JSON.stringify(sent.map((m) => m.index)));
    ok(!(Number(row.copyAt) > 0) && !(Number(row.copiedAt) > 0), 'index ' + bad + ': the row is not tried again, and is not marked copied',
       JSON.stringify({ copyAt: row.copyAt, copiedAt: row.copiedAt }));
    // (review round 2: and its next posts, a week on, do not set its copy due again, to be skipped and said again every cycle)
    const said = warns.length;
    for (let i = 0; i < 3; i++) {
      H.storage.setItem(OUT, JSON.stringify((J(H.storage.getItem(OUT)) || []).map((x) => (x.id === s.id ? Object.assign({}, x, { posted: {} }) : x))));
      await H.W.cardDropPost();
      await wait(20);
    }
    const reposted = (J(H.storage.getItem(OUT)) || []).filter((r) => r.id === s.id)[0] || {};
    ok(warns.length === said && copies('foxy-card-drop-copy').length === was && !(Number(reposted.copyAt) > 0),
       'index ' + bad + ': its next posts do not set its copy due again', JSON.stringify({ skippedAgain: warns.length - said, copyAt: reposted.copyAt }));
  }

  // the Drop Off ID list's copy
  setIndex(0);
  await H.W.dropOffShare(card.key, 'Grandma');
  setIndex(-1);
  H.storage.setItem(COPY_DUE, JSON.stringify({ [card.key]: Date.now() - 1 }));
  const wasG = copies('foxy-dropoff-grants').length;
  await H.W.dropOffCopy();
  ok(copies('foxy-dropoff-grants').length === wasG, 'index -1: the Drop Off ID list’s copy is not sent', JSON.stringify(copies('foxy-dropoff-grants').slice(wasG).map((m) => m.index)));
  ok(!((J(H.storage.getItem(COPY_DUE)) || {})[card.key] > 0), 'and it is not due again', H.storage.getItem(COPY_DUE));
  setIndex(0);
  H.storage.setItem(COPY_DUE, JSON.stringify({ [card.key]: Date.now() - 1 }));
  await H.W.dropOffCopy();
  ok(copies('foxy-dropoff-grants').length === wasG + 1 && copies('foxy-dropoff-grants').slice(-1)[0].index === 0, 'with its index, it goes');

  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nall card copy index checks pass');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
