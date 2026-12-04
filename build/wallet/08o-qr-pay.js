  /* ---- paying a card's printed code from this phone (Cashu Card 3.3; card33-qr SPEC.md 3.2, 3.3, 3.5) -----------------------------
   *
   * The QR on a 3.3 card's back is the mint's page with the card's claim key W and viewing key V after the `#` (1.1). A payer without
   * Foxy pays it on that page; a Foxy phone that scans it pays it here, natively, and fetches no page (3.5): every mint call and every
   * relay post goes over Tor, as everything this phone sends does.
   *
   * The deposit is the page's ecash deposit (3.3), byte for byte:
   *   - a fresh e; E = e·G, Zv = x(e·V), Zw = x(e·W); s, k_enc, r_p, K_p = W + r_p·G (08m-qr-claim.js `qrFromS`), z, r_pay, R_pay (2.2);
   *   - day = today (UTC), L = (day + 15) × 86400 (2.2);
   *   - pieces of powers of two, largest first, none above the unit's cap (1024 cents, or the sat cap at the price, 2.7 item 8), with the
   *     fee reserve so a claim of all of them leaves exactly the amount (2.7 item 9);
   *   - each piece j in the deposit form (2.3) with nonce_j and the blinding ρ_j from s (`qrpOutputsFor`, the swap's own outputs), made
   *     by the wallet's locked send from this phone's own pile, written down before the request leaves (`swapGuard`, `writeLockedSend`);
   *   - note P (4.2), sealed under k_enc with AAD E ‖ u32(the day it is posted), handed to the phone (`qrNotePost`), which wraps it to
   *     that day's box, stamps its work and posts it to the four relays over Tor (FoxyBridge+QrBox.swift `QrNote`). No random wait.
   *
   * The receipt (e, the day, the unit) is this phone's own row (`QRP_ROWS`), written before anything is spent. From L the pieces the
   * card has not claimed come back by the refund key r_pay (`qrpWatchAll`), as a card's money not picked up comes back (08j); after
   * L + 14 days what is left is the card's (2.2, F-H1) and is not touched. */

  var QRP_ROWS = 'foxy.qrpay';
  var QRP_DAY = 86400;
  var QRP_BACK_FOR = 14 * QRP_DAY;
  /* The printed prefix: https, a host, a path of at most 32 characters (the whole prefix with `#` is 33 or fewer, 1.2, plus room for a
   * port), then the 104 base32 characters of 0x33 ‖ x(W) ‖ x(V). A receipt (`#R…`, 3.4) is not this. */
  var QRP_PAGE = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?)(\/[A-Za-z0-9._~\/-]{0,32})?#([A-Za-z2-7]{104})$/;
  var QRP_HEX33 = /^0[23][0-9a-f]{64}$/;
  // the deposit being made, by its lock key: the swap's outputs are made from it (`qrpOutputsFor`)
  var qrpSources = /** @type {Object<string, any>} */ (Object.create(null));
  var qrpPaying = null;
  var qrpMakingNow = '';
  var qrpWatching = null;
  var QRP_TESTS = !!(typeof window !== 'undefined' && window.__foxyTestHooks === true);

  /* ---- the code ---- */

  // { mint, W, V } of a card's printed code, or null: anything else, a receipt, an x with no point, another version byte
  function qrpRead(text) {
    var t = String(text || '').trim();
    var m = QRP_PAGE.exec(t);
    if (!m) return null;
    var keys = qrFragment(m[3]);
    if (!keys) return null;
    return { mint: 'https://' + m[1].toLowerCase(), W: keys.W, V: keys.V, page: 'https://' + m[1].toLowerCase() + (m[2] || '') };
  }
  function qrpShape(text) { return !!qrpRead(text); }

  /* ---- the receipts ---- */

  function qrpRows() { var l = load(QRP_ROWS, []); return Array.isArray(l) ? l.filter(function (r) { return r && typeof r === 'object' && r.id; }) : []; }
  function qrpPut(row) { mustSave(QRP_ROWS, qrpRows().filter(function (r) { return r.id !== row.id; }).concat([row])); }
  function qrpAmend(id, fields) {
    mustSave(QRP_ROWS, qrpRows().map(function (r) { return r.id === id ? Object.assign({}, r, fields) : r; }));
  }
  // finished rows are kept a month after they end (the history keeps the payment itself)
  function qrpTidy() {
    var old = Date.now() - 30 * QRP_DAY * 1000;
    var rows = qrpRows();
    var keep = rows.filter(function (r) { return !((r.state === 'picked' || r.state === 'back' || r.state === 'dropped' || r.state === 'late') && Number(r.doneAt) < old); });
    if (keep.length !== rows.length) mustSave(QRP_ROWS, keep);
  }

  /* ---- the deposit's keys (2.2) ---- */

  function qrpDrawE() {
    for (;;) {
      var k = qrBig(Array.prototype.slice.call(window.CashuTS.createRandomSecretKey()));
      if (k > BigInt(0) && k < qrN) return qr64(k);
    }
  }
  // every key the payer works out from e, W and V
  function qrpKeys(eHex, Wx, Vx) {
    var e = BigInt('0x' + eHex);
    var Wp = qrLift(Wx), Vp = qrLift(Vx);
    if (!Wp || !Vp) throw new Error('That is not a Foxy Card’s code.');
    var E = qrC(qrMulG(e));
    var Zv = qrX(Vp.multiply(e)), Zw = qrX(Wp.multiply(e));
    var sHex = qrHex(qrH(qrText(QR_L.note), qrBytes(Zv)));
    var f = qrFromS(sHex, Wx);
    var z = qrH(qrText(QR_L.spend), qrBytes(Zw));
    var rPay = qrScalar(qrText(QR_L.refund).concat(z));
    return { E: E, s: f.s, kEnc: f.kEnc, rp: f.rp, Kp: f.Kp, rPay: qr64(rPay), R: qrC(qrMulG(rPay)) };
  }
  function qrpDayOf(ms) { return Math.floor((ms == null ? Date.now() : Number(ms)) / 1000 / QRP_DAY); }
  // the day a deposit is dated: today; in the suites, `_qrPayDay` (a deposit made weeks ago, to see it come back)
  function qrpDepositDay() { return (QRP_TESTS && Number.isInteger(FoxyWallet._qrPayDay)) ? FoxyWallet._qrPayDay : qrpDayOf(); }
  function qrpLOf(day) { return (Number(day) + 15) * QRP_DAY; }
  /* The sat piece cap at a price in dollars a bitcoin (2.7 item 8): the largest power of two x with x × cents ≤ 1,024 × 10^8; 4096
   * with no price. */
  function qrpSatCap(dollars) {
    var cents = Math.round((Number(dollars) || 0) * 100);
    if (!(cents > 0)) return 4096;
    var x = 1;
    while ((x * 2) * cents <= 1024 * 1e8) x *= 2;
    return x;
  }
  function qrpCap(unit) { return unit === 'usd' ? QR_PIECE_CAP.usd : qrpSatCap(cardPriceFor(0)); }
  /* The deposit's total for an amount A (2.7 item 9): T from A up, until T less the fee of claiming split(T) is A; at most 64 rounds.
   * `feeOf(n)`: the mint's fee for n inputs. */
  function qrpTotal(A, cap, feeOf) {
    var T = A;
    for (var i = 0; i < 64; i++) {
      var pieces = qrSplit(T, cap);
      var fee = Math.max(0, Math.round(Number(feeOf(pieces.length)) || 0));
      if (T - fee === A) return { total: T, pieces: pieces, reserve: fee };
      T = A + fee;
    }
    throw new Error('Foxy could not work out the pieces for that card. Nothing was sent.');
  }

  /* ---- the swap's outputs: each piece j in the deposit form, blinded by ρ_j (03-seed-counters-logs.js `p2bkOutputs` asks here) ---- */

  function qrpOutputsFor(C, p2pk, amount, keyset, customSplit) {
    if (!p2pk || p2pk.sigFlag !== 'SIG_ALL') return null;
    var key = String(Array.isArray(p2pk.pubkey) ? p2pk.pubkey[0] : p2pk.pubkey || '').toLowerCase();
    var src = qrpSources[key];
    if (!src) return null;
    var amounts = C.splitAmount(amount, keyset.keys, customSplit).map(function (a) { return Number(String(a)); })
      .sort(function (a, b) { return b - a; });
    // exactly the pieces worked out for the card, or nothing is made (the card's claim takes these and no others)
    if (amounts.join(',') !== src.pieces.join(',')) {
      throw new Error('That payment could not be cut the way the card takes it. Nothing was sent.');
    }
    return amounts.map(function (a, j) {
      var secret = qrDepSecret(qrNonceJ(src.s, j), src.Kp, src.L, src.R);
      var enc = new TextEncoder().encode(secret);
      var bytes = new window.Uint8Array(enc.length);
      for (var i = 0; i < enc.length; i++) bytes[i] = enc[i];
      var rho = qrRhoJ(src.s, j);
      var B = String(C.blindMessage(bytes, rho).B_.toHex(true)).toLowerCase();
      return new C.OutputData({ amount: C.Amount.from(a), B_: B, id: keyset.id }, rho, bytes);
    });
  }

  /* ---- note P (4.2) ---- */

  function qrpB64url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // ChaCha20-Poly1305 sealed: ciphertext ‖ tag
  function qrpAeadSeal(key, nonce, aad, pt) {
    var otk = qrChachaBlock(key, 0, nonce).slice(0, 32);
    var ct = qrChacha(key, 1, nonce, pt);
    var tag = qrPoly(otk, aad.concat(qrPad16(aad), ct, qrPad16(ct), qrLe64(aad.length), qrLe64(ct.length)));
    return ct.concat(tag);
  }
  // the inner layer {v, E, n, c}, compact, keys in that order (2.7 item 5); `nHex` only for the vectors
  function qrpSeal(kEnc, Ehex, day, plain, nHex) {
    var n = nHex ? qrBytes(nHex) : Array.prototype.slice.call(window.CashuTS.createRandomSecretKey()).slice(0, 12);
    var sealed = qrpAeadSeal(qrBytes(kEnc), n, qrBytes(Ehex).concat(qrU32(day)), qrText(plain));
    return JSON.stringify({ v: 1, E: Ehex, n: qrHex(n), c: qrpB64url(sealed) });
  }
  // the P note's plaintext: k, mint, unit, L, R, quote only where there is one, proofs {j, id, a, C, e, s} (2.7 item 5)
  function qrpPlainP(mint, unit, L, R, quote, proofs) {
    var o = /** @type {any} */ ({ k: 'p', mint: mint, unit: unit, L: L, R: R });
    if (quote) o.quote = quote;
    o.proofs = proofs.map(function (p) { return { j: p.j, id: p.id, a: p.a, C: p.C, e: p.e, s: p.s }; });
    return JSON.stringify(o);
  }

  /* The note posted: sealed for today's box (a note posted a later day goes to that day's box, 2.7 item 1), handed to the phone, which
   * wraps and stamps it and posts it to the four relays over Tor. Resolves how many took it. */
  function qrpPost(row) {
    var day = qrpDayOf();
    var inner = qrpSeal(row.kEnc, row.E, day, row.plain);
    var box = qrBoxOf(row.V, day).box;
    return nativeJson('qrNotePost', { box: box, inner: inner }, 90000).then(function (j) {
      var took = Math.max(0, Math.round(Number(j && j.took) || 0));
      var fields = /** @type {any} */ ({ tries: (Number(row.tries) || 0) + 1, triedAt: Date.now() });
      if (took > 0) { fields.posted = Math.max(Number(row.posted) || 0, took); fields.postedAt = Date.now(); }
      qrpAmend(row.id, fields);
      console.log('[foxy] card code: the note went to ' + took + ' relay(s)');
      return took;
    });
  }
  // a row whose note at least two relays have not taken yet (4.1)
  function qrpPostDue(r) { return r.state === 'out' && r.plain && !(Number(r.posted) >= 2) && Number(r.L) > Math.floor(Date.now() / 1000); }
  function qrpPostAll() {
    var rows = qrpRows().filter(qrpPostDue);
    if (!rows.length || !routeOpen()) return Promise.resolve(0);
    return rows.reduce(function (chain, r) {
      return chain.then(function (n) { return qrpPost(r).then(function (t) { return n + (t > 0 ? 1 : 0); }, function () { return n; }); });
    }, Promise.resolve(0));
  }

  /* ---- what was made, checked ---- */

  /* The made token's pieces as the note lists them, or a reason: every secret the deposit form of its j, the pieces the ones planned,
   * and the mint's proof on each (the viewer checks it, 6.3). */
  function qrpPiecesOf(w, token, row) {
    var info = null;
    try { info = FoxyWallet.tokenInfo(token); } catch (e) { info = null; }
    var ps = (info && info.proofs) || [];
    if (!ps.length || ps.length !== row.pieces.length) return { why: 'pieces' };
    var byNonce = {};
    row.pieces.forEach(function (a, j) { byNonce[qrNonceJ(row.s, j)] = j; });
    var out = [];
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i];
      var nonce = '';
      try { nonce = String(JSON.parse(p.secret)[1].nonce || ''); } catch (e) { nonce = ''; }
      var j = byNonce[nonce];
      if (j === undefined || p.secret !== qrDepSecret(nonce, row.Kp, row.L, row.R) || satsOf(p.amount) !== row.pieces[j]) return { why: 'secret' };
      if (!p.dleq || !/^[0-9a-f]{64}$/.test(String(p.dleq.e || '')) || !/^[0-9a-f]{64}$/.test(String(p.dleq.s || ''))) return { why: 'proof' };
      out.push({ j: j, id: String(p.id), a: satsOf(p.amount), C: String(p.C).toLowerCase(), e: String(p.dleq.e), s: String(p.dleq.s) });
    }
    if (w && !mintSigned(w, ps)) return { why: 'proof' };
    out.sort(function (a, b) { return a.j - b.j; });
    return { proofs: out };
  }

  /* ---- paying ---- */

  /* What paying `amount` (cents for dollars) to the code would take, at this phone's mint: { total, pieces, reserve, fee, short, why,
   * here }. `here` false: the card's money is at another mint than this phone's (the app crosses first, by Lightning). */
  function qrpQuote(link, amount, unit) {
    var read = qrpRead(link);
    if (!read) throw new Error('That is not a Foxy Card’s code.');
    var u = unitOf(unit) || 'sat';
    var A = Math.round(Number(amount) || 0);
    if (!(A > 0)) throw new Error('Type an amount first.');
    var here = canonicalMint(String(mintUrl || '')) === canonicalMint(read.mint);
    var w = null;
    try { w = needLocal(); } catch (e) { w = null; }
    var feeOf = function (n) { return w ? feeForInputs(w, n) : 0; };
    var t = qrpTotal(A, qrpCap(u), here ? feeOf : function () { return 0; });
    var lack = null;
    try { lack = here && FoxyWallet.sendShortfall ? FoxyWallet.sendShortfall(t.total, { unit: u, locked: true }) : null; } catch (e) { lack = null; }
    var fee = Math.max(0, Math.round(Number(lack && lack.fee) || 0));
    return { total: t.total, pieces: t.pieces, reserve: t.reserve, fee: fee, short: !!(lack && lack.short), why: lack ? lack.why : '',
             here: here, mint: read.mint, unit: u, amount: A };
  }

  /* The deposit: `amount` in `unit` (cents for dollars) to the card whose printed code is `link`, from this phone's own pile at the
   * card's mint, which must be the mint this phone is on (the app crosses first where it is not). Resolves { id, hash, amount, total,
   * unit, L, back, posted }. The receipt row is written before anything is spent; the note is posted after the money is made, and
   * again at each catch-up until two relays hold it. */
  function qrpPay(link, amount, opts) {
    var o = opts || {};
    var read = qrpRead(link);
    if (!read) return Promise.reject(new Error('That is not a Foxy Card’s code.'));
    var unit = unitOf(o.unit) || 'sat';
    if (unit !== 'sat' && unit !== 'usd') return Promise.reject(new Error('A Foxy Card takes dollars or sats.'));
    var A = Math.round(Number(amount) || 0);
    if (!(A > 0)) return Promise.reject(new Error('Type an amount first.'));
    if (!routeOpen()) return Promise.reject(new Error('Paying a Foxy Card needs a connection. Nothing was sent.'));
    if (canonicalMint(String(mintUrl || '')) !== canonicalMint(read.mint)) {
      return Promise.reject(new Error('That card’s money is at ' + hostOf(read.mint) + '. Nothing was sent.'));
    }
    // a mint that does not honour a lock (NUT-11) would let anyone spend the card's money
    if (!tillMintLocks(mintUrl)) return Promise.reject(new Error(hostOf(canonicalMint(mintUrl)) + ' does not say it honours a lock (NUT-11), so a card cannot be paid from it. Nothing was sent.'));
    if (qrpPaying) return Promise.reject(new Error('A payment to a card is being made. Try again in a moment.'));
    var w0;
    try { w0 = needLocal(); } catch (e) { return Promise.reject(e); }
    var t;
    try { t = qrpTotal(A, qrpCap(unit), function (n) { return feeForInputs(w0, n); }); } catch (e) { return Promise.reject(e); }
    var e = qrpDrawE();
    var k = qrpKeys(e, read.W, read.V);
    var day = qrpDepositDay();
    var L = qrpLOf(day);
    var id = 'qrp' + Date.now().toString(36) + hexOf(window.CashuTS.createRandomSecretKey()).slice(0, 8);
    var hash = 'token-' + id;
    /* The receipt first (e, the day, the unit: everything the refund needs), then the money. A row that cannot be written spends
     * nothing; a kill after it is finished at the next launch from the swap's own record (`qrpMakingFinish`). */
    var row = { id: id, state: 'making', mint: canonicalMint(read.mint), unit: unit, amount: A, total: t.total, pieces: t.pieces,
                W: read.W, V: read.V, e: e, E: k.E, s: k.s, kEnc: k.kEnc, Kp: k.Kp, R: k.R, day: day, L: L,
                hash: hash, at: Date.now(), posted: 0, tries: 0 };
    try { qrpPut(row); } catch (x) {
      return Promise.reject(new Error('This phone could not write the payment down, so nothing was sent. ' + ((x && x.storageFull) ? storeFullWay() : 'Try again in a moment.')));
    }
    qrpSources[k.Kp] = { s: k.s, Kp: k.Kp, L: L, R: k.R, pieces: t.pieces };
    qrpMakingNow = id;
    var run = FoxyWallet.sendToken(t.total, { unit: unit, lockTo: k.Kp, lockUntil: L, refundTo: k.R, sigAll: true, exactOut: true,
                                              denominations: t.pieces, purpose: 'card', hash: hash }).then(function (made) {
      delete qrpSources[k.Kp];
      qrpMakingNow = '';
      return qrpFill(row, made.token, made.hash || hash, w0);
    }, function (err) {
      delete qrpSources[k.Kp];
      qrpMakingNow = '';
      // nothing made, and no swap's record left that could still make it: the row goes
      if (!(err && (err.storageFull || err.definite))) qrpMakingDrop(row);
      throw err;
    }).then(function (filled) {
      if (filled.state !== 'out') throw new Error('That money was made but is not as the card reads it, so it was not sent. It comes back to you after ' + 'its date.');
      return qrpPost(filled).then(function (n) { return n; }, function (x) {
        console.warn('[foxy] card code: the note was not posted yet:', (x && x.message) || x);
        return 0;
      }).then(function (n) {
        return { id: id, hash: filled.hash, amount: A, total: t.total, unit: unit, L: L, back: L + QRP_BACK_FOR, posted: n };
      });
    });
    var done = function () { if (qrpPaying === run) qrpPaying = null; };
    qrpPaying = run;
    run.then(done, done);
    return run;
  }

  /* A making row with its token: checked piece by piece, its note's plaintext kept, out. Its history entry says it went to a Foxy Card. */
  function qrpFill(row, token, hash, w) {
    var got = qrpPiecesOf(w, token, row);
    var fields = /** @type {any} */ ({ token: token, hash: hash || row.hash });
    if (got.why) {
      fields.state = 'kept';
      fields.why = got.why;
      console.error('[foxy] card code: the money made is not as the card reads it (' + got.why + '); kept, to come back after its date');
    } else {
      fields.state = 'out';
      fields.plain = qrpPlainP(row.mint, row.unit, row.L, row.R, '', got.proofs);
    }
    qrpAmend(row.id, fields);
    try { amendTx(fields.hash, { memo: 'to a Foxy Card', qrCard: row.id }); } catch (x) {}
    return Object.assign({}, row, fields);
  }

  // the token a send filed under `hash`, from its note or the last-token slot, or ''
  function qrpMadeToken(hash) {
    if (!hash) return '';
    var note = (load('foxy.txmeta', {}) || {})[hash] || {};
    if (typeof note.token === 'string' && note.token) return note.token;
    var last = load(K.outtok, null);
    return last && last.hash === hash && typeof last.token === 'string' ? last.token : '';
  }
  // a making row whose send made nothing: dropped, but never while a swap's record names it or its token is on file
  function qrpMakingDrop(row) {
    try {
      if (loadSwaps().some(function (s) { return s && s.hash === row.hash; })) return false;
      if (qrpMadeToken(row.hash)) return false;
      mustSave(QRP_ROWS, qrpRows().filter(function (r) { return r.id !== row.id; }));
      return true;
    } catch (e) {
      console.warn('[foxy] card code: a payment that was not made could not be let go yet:', (e && e.message) || e);
      return false;
    }
  }
  /* At launch and each catch-up, after the swaps a kill left are rebuilt (`recoverSwaps`): a row still making gets its token and goes
   * out, its note posted with the rest; one whose send never happened goes. */
  function qrpMakingFinish() {
    var n = 0;
    qrpRows().filter(function (r) { return r.state === 'making' && r.id !== qrpMakingNow; }).forEach(function (r) {
      try {
        var token = qrpMadeToken(r.hash);
        if (token) {
          var w = null;
          try { w = needLocal(); } catch (x) { w = null; }
          qrpFill(r, token, r.hash, w && canonicalMint(mintOf(w)) === r.mint ? w : null);
          n += 1;
          console.log('[foxy] card code: a payment being made when Foxy closed is out again');
          return;
        }
        if (qrpMakingDrop(r)) console.log('[foxy] card code: a payment that was never made is let go; nothing was spent');
      } catch (e) {
        console.warn('[foxy] card code: a payment being made when Foxy closed could not be finished yet:', (e && e.message) || e);
      }
    });
    return n;
  }

  /* ---- picked up, or back (3.4) ---- */

  /* Each row out (or kept) at this phone's mint: all of its pieces spent, picked up; from L to L + 14 days the pieces still unspent come
   * back by the refund key, in a swap signed by r_pay over every input and output (SIG_ALL), written down before it goes
   * (`cardSwapWrite`, CARD_TAKEN) as a card's money not picked up comes back (08j `cdTakeBack`). Resolves { picked, back }. */
  function qrpWatchAll() {
    if (qrpWatching) return qrpWatching;
    var out = { picked: 0, back: 0 };
    var w0;
    try { w0 = need(); } catch (e) { return Promise.resolve(out); }
    if (!routeOpen()) return Promise.resolve(out);
    var here = mintOf(w0);
    // a take-back a kill left half way: its swap's row is settled by the card's own catch-up (`cardSettle`); once it has gone, it is back
    qrpRows().forEach(function (r) {
      if (r.state === 'backing' && !cardStore(CARD_TAKEN).some(function (x) { return x && x.id === r.backId; })) qrpAmend(r.id, { state: 'back', doneAt: Date.now() });
    });
    var rows = qrpRows().filter(function (r) { return (r.state === 'out' || r.state === 'kept') && r.token && r.mint === here; });
    if (!rows.length) return Promise.resolve(out);
    var CT = window.CashuTS;
    var run = rows.reduce(function (chain, r) {
      return chain.then(function () {
        var now = Math.floor(Date.now() / 1000);
        var ps = ((FoxyWallet.tokenInfo(r.token) || {}).proofs) || [];
        if (!ps.length) return null;
        return cardWalletFor(r.unit, w0, false).then(function (uw) {
          return statesOf(uw, ps).then(function (states) {
            if (states.some(function (x) { return !x || x === 'PENDING'; })) return null;
            var live = ps.filter(function (p, i) { return states[i] === 'UNSPENT'; });
            if (!live.length) {
              qrpAmend(r.id, { state: 'picked', doneAt: Date.now() });
              try { amendTx(r.hash, { qrPicked: true }); FoxyWallet.settleTx(r.hash); } catch (x) {}
              out.picked += 1;
              return null;
            }
            // the payer's two weeks: from L, until L + 14 days, when what is left is the card's
            if (now < Number(r.L) || now >= Number(r.L) + QRP_BACK_FOR) {
              if (now >= Number(r.L) + QRP_BACK_FOR) qrpAmend(r.id, { state: 'late', doneAt: Date.now() });
              return null;
            }
            var key = qrpKeys(r.e, r.W, r.V);
            if (key.R !== r.R) throw new Error('the receipt does not give the key that payment comes back to');
            return cardSwapPlan(uw, live).then(function (plan) {
              var by = CT.signP2PKProofs([plan.inputs[0]], key.rPay, undefined, plan.message)[0];
              var one = /** @type {any} */ ({ id: plan.inputs[0].id, amount: plan.inputs[0].amount, secret: plan.inputs[0].secret, C: plan.inputs[0].C,
                                              witness: typeof by.witness === 'string' ? by.witness : JSON.stringify(by.witness) });
              var good = false;
              try { good = CT.isP2PKSpendAuthorised(one, undefined, plan.message) === true; } catch (e2) { good = false; }
              if (!good) throw new Error('the mint would not take the refund key yet');
              cardSwapWrite(plan, null);
              var pieces = [one].concat(plan.inputs.slice(1));
              var taken = Object.assign({ id: 'qrpback-' + plan.id, token: encodeToken(mintOf(uw), pieces, r.unit), worth: sumProofs(pieces), over: 0, all: true,
                                          card: '', memo: 'not picked up', lost: true, at: Date.now() }, cardFig(r.unit, 0));
              mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).concat([taken]));
              qrpAmend(r.id, { state: 'backing', backId: taken.id });
              return cardSwapTaken(taken).then(function (got) {
                qrpAmend(r.id, { state: 'back', doneAt: Date.now(), backAmount: (got && got.amount) || 0 });
                try { amendTx(r.hash, { qrBack: true }); } catch (x) {}
                out.back += 1;
                console.log('[foxy] card code: money the card did not pick up came back');
              });
            }, function (e) {
              if (!(e && e.card === 'not-enough')) throw e;
              qrpAmend(r.id, { state: 'dropped', why: 'dust', doneAt: Date.now() });
              return null;
            });
          });
        }).then(null, function (e) {
          console.warn('[foxy] card code: a payment to a card could not be looked at yet:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(function () { qrpTidy(); return out; });
    qrpWatching = run;
    var done = function () { if (qrpWatching === run) qrpWatching = null; };
    run.then(done, done);
    return run;
  }

  // the catch-up on a connect and a return: rows a kill left finished, notes not yet held posted, rows looked at
  function qrpCatchUp() {
    try {
      qrpMakingFinish();
      if (!qrpRows().length) return;
      qrpPostAll().then(function () { return qrpWatchAll(); }).then(null, function () {});
    } catch (e) {
      console.warn('[foxy] card code: catching up failed:', (e && e.message) || e);
    }
  }
