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
  /* (the scheme and the host case-blind, as URLs are: a host in capitals is read in small letters; the path is kept as printed) */
  var QRP_PAGE = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[0-9]{1,5})?)(\/[A-Za-z0-9._~\/-]{0,32})?#([A-Za-z2-7]{104})$/i;
  // the most pieces one P note holds (4.2): a deposit of more is made as several, each its own e, row and note (`qrpParts`)
  var QRP_NOTE_MOST = 32;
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
  function qrpLOf(day) { return (Number(day) + 15) * QRP_DAY; }

  /* ---- the mint's clock (2.2, 3.1): L and "late" go by the mint's time, never by this phone's alone ----
   *
   * Each answer from a mint carries its `Date` header back (22-screen-lock.js `clock`, FoxyBridge.swift `httpDate`), noted here by
   * origin with this page's monotonic clock beside it. A reading is good for QRP_CLOCK_FRESH_MS, and only while the phone's own clock
   * has moved as much as the monotonic one since (no jump, no sleep between): a phone clock moved a month ahead reads nothing new from
   * an old note of the mint's time. */
  var QRP_CLOCK_FRESH_MS = 10 * 60 * 1000;
  var qrpClocks = /** @type {Object<string, any>} */ (Object.create(null));
  function qrpOrigin(u) { try { return new URL(String(u || '')).origin.toLowerCase(); } catch (e) { return ''; } }
  function qrpMono() { try { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0; } catch (e) { return 0; } }
  /* A reading is noted only from a good answer (2xx: 22-screen-lock.js), and only where it is within QRP_CLOCK_NEAR_MS of this phone's
   * clock; one further off is noted once a second good answer from the same mint, a moment later, says the same time (within
   * QRP_CLOCK_AGREE_MS). One stray Date (an error page's, a front end's) marked a payer's refund 'late' and gave the money to the card
   * (outside review of Build 31, M11); a phone whose clock is days off still goes by the mint's, from its second answer. */
  var QRP_CLOCK_NEAR_MS = 2 * 86400000, QRP_CLOCK_AGREE_MS = 120000;
  var qrpClockFar = /** @type {Object<string, any>} */ (Object.create(null));
  function mintClockNote(endpoint, secs) {
    var s = Number(secs);
    if (!(s > 1.5e9 && s < 1e11)) return;
    var at = qrpOrigin(endpoint);
    if (!at) return;
    var reading = { ms: s * 1000, mono: qrpMono(), wall: Date.now() };
    if (Math.abs(reading.ms - reading.wall) <= QRP_CLOCK_NEAR_MS) { delete qrpClockFar[at]; qrpClocks[at] = reading; return; }
    var was = qrpClockFar[at];
    qrpClockFar[at] = reading;
    if (!was) return;
    var gone = reading.mono - was.mono;
    if (gone >= 0 && gone <= QRP_CLOCK_FRESH_MS && Math.abs((reading.ms - was.ms) - gone) <= QRP_CLOCK_AGREE_MS) qrpClocks[at] = reading;
  }
  // the mint's time now, in ms, from a fresh reading of it, or null
  function qrpMintNowMs(mint) {
    var c = qrpClocks[qrpOrigin(mint)];
    if (!c) return null;
    var mono = qrpMono() - c.mono, wall = Date.now() - c.wall;
    if (!(mono >= 0) || mono > QRP_CLOCK_FRESH_MS || Math.abs(wall - mono) > 60000) return null;
    return c.ms + mono;
  }
  /* The mint's time asked for now (its `/v1/info`, never from the cache, `foxyFresh`), in ms; this phone's where it did not say
   * (logged). More than an hour apart, the mint's is used, and said in the log (3.1). */
  function qrpClockOf(mint) {
    var had = qrpMintNowMs(mint);
    if (had !== null) return Promise.resolve(had);
    var ask = function () {
      return FoxyWallet.nativeRequest({ endpoint: String(mint).replace(/\/+$/, '') + '/v1/info', method: 'GET', foxyFresh: true }).then(null, function () { return null; });
    };
    // (a mint's time far from this phone's is taken from a second answer only, `mintClockNote`: asked once more then, and only then)
    return ask().then(function () { return qrpMintNowMs(mint) === null && qrpClockFar[qrpOrigin(mint)] ? ask() : null; })
      .then(function () {
        var t = qrpMintNowMs(mint);
        if (t === null) { console.warn('[foxy] card code: ' + hostOf(mint) + ' gave no time; this phone’s clock is used'); return Date.now(); }
        if (Math.abs(t - Date.now()) > 3600000) console.warn('[foxy] card code: this phone’s clock is ' + Math.round((Date.now() - t) / 60000) + ' minutes off the mint’s; the mint’s is used');
        return t;
      });
  }
  /* The fee of claiming n pieces of `unit` at this phone's mint: the unit's own keyset's (a dollar deposit's reserve is the dollar
   * keyset's fee, review finding 7), or null where it is not known. */
  function qrpFeeFn(unit, w0) {
    if (!w0) return null;
    if ((unitOf(unit) || 'sat') === 'sat') return function (n) { return feeForInputs(w0, n); };
    var fw = null;
    try { fw = feeWalletFor('usd', w0); } catch (e) { fw = null; }
    return fw ? function (n) { return feeForInputs(fw, n); } : null;
  }
  /* The deposit cut into parts of at most QRP_NOTE_MOST pieces each, the fee reserve of each in it (review finding 1: one P note
   * of more than 32 proofs is dropped by every reader). Each part is a deposit of its own: its own e, receipt and note. Whole parts
   * of 24 caps leave room for a reserve's pieces; the rest after them, and where that is too many pieces, its caps and its tail apart. */
  function qrpParts(A, cap, feeOf) {
    var whole = qrpTotal(A, cap, feeOf);
    if (whole.pieces.length <= QRP_NOTE_MOST) return [Object.assign({ amount: A }, whole)];
    var out = [], left = A, step = 24 * cap;
    while (left > 0) {
      var a = Math.min(left, step);
      var t = qrpTotal(a, cap, feeOf);
      // (a rest of many small pieces: its whole caps first, and its tail as a part of its own)
      if (t.pieces.length > QRP_NOTE_MOST && a > cap && a % cap) {
        a -= a % cap;
        t = qrpTotal(a, cap, feeOf);
      }
      if (t.pieces.length > QRP_NOTE_MOST) throw new Error('Foxy could not cut that payment for the card. Nothing was sent.');
      out.push(Object.assign({ amount: a }, t));
      left -= a;
    }
    return out;
  }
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
  /* The deposit's total for an amount A (2.7 item 9, the keeper 2026-12-04): the smallest T at or above A whose pieces, all claimed,
   * leave at least A, T - fee(split(T)) >= A, counted up from A one at a time (the vectors' ref.py `with_reserve`). It was "exactly A",
   * which had no answer for about 5% of amounts at 100 ppk (2,046 bounced between 2,047 and 2,048) and for large ones at 1,000 ppk: those
   * were refused. The card may get a unit or so more than A; the payer pays T and sees it before paying. `feeOf(n)`: the mint's fee for n
   * inputs. */
  /* Fast where a mint is hostile (outside review of Build 32, M1): a fee of a whole piece or more for one input has no answer and is
   * refused at once; otherwise the count to A + 10^7 counts pieces (whole caps and the rest's set bits, as `qrSplit` cuts) and asks the
   * fee once for each number of pieces, splitting only the answer. It split every T, and a hostile mint's fee held the page about a
   * minute before the same refusal. The totals are the same wherever one input's fee is under the top piece (a 333,680-case grid, review of
   * b32/ext2-qrpay R8); at or above it this refuses, where the old count found absurd totals (16,384 paid to deliver 1 at cap 8,192).
   * `r &= r - 1` is 32-bit: right while the top piece is under 2^31. */
  function qrpTotal(A, cap, feeOf) {
    var fees = [];
    var feeFor = function (n) {
      if (fees[n] === undefined) fees[n] = Math.max(0, Math.round(Number(feeOf(n)) || 0));
      return fees[n];
    };
    var top = 1, c = Math.max(1, Math.floor(Number(cap) || 1));
    while (top * 2 <= c) top *= 2;
    if (!(feeFor(1) < top)) throw new Error('Foxy could not cut that payment for the card. Nothing was sent.');
    for (var T = A; T <= A + 1e7; T++) {
      var r = T % top, n = (T - r) / top;
      while (r) { r &= r - 1; n++; }
      var fee = feeFor(n);
      if (T - fee >= A) return { total: T, pieces: qrSplit(T, cap), reserve: fee };
    }
    throw new Error('Foxy could not cut that payment for the card. Nothing was sent.');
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
      throw new Error('Foxy could not cut that payment for the card. Nothing was sent.');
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
   * wraps and stamps it and posts it to the four relays over Tor. Resolves how many took it. Today is the mint's (`qrpClockOf`: the
   * reading the payment itself just took, so nothing more is asked then), never this phone's alone (outside review of Build 31, H7: a
   * phone days ahead posted to a box the card would not read until that day, past L). */
  function qrpPost(row) {
    return qrpClockOf(row.mint).then(function (nowMs) { return qrpPostOn(row, qrpDayOf(nowMs)); });
  }
  function qrpPostOn(row, day) {
    var inner = qrpSeal(row.kEnc, row.E, day, row.plain);
    var box = qrBoxOf(row.V, day).box;
    return nativeJson('qrNotePost', { box: box, inner: inner }, 90000).then(function (j) {
      var took = Math.max(0, Math.round(Number(j && j.took) || 0));
      var fields = /** @type {any} */ ({ tries: (Number(row.tries) || 0) + 1, triedAt: Date.now() });
      if (took > 0) { fields.posted = Math.max(Number(row.posted) || 0, took); fields.postedAt = Date.now(); }
      // (Build 32) when a relay first took it: where the beta reports' `deliver.qr` begins (`qrpBetaDone`)
      if (took > 0 && !(Number(row.firstPostedAt) > 0)) fields.firstPostedAt = Date.now();
      qrpAmend(row.id, fields);
      console.log('[foxy] card code: the note went to ' + took + ' relay(s)');
      return took;
    });
  }
  // a row whose note at least two relays have not taken yet (4.1)
  // (by the mint's time where a reading of it is fresh, H7)
  function qrpNowS(mint) { var t = qrpMintNowMs(mint); return Math.floor((t !== null ? t : Date.now()) / 1000); }
  function qrpPostDue(r) { return r.state === 'out' && r.plain && !(Number(r.posted) >= 2) && Number(r.L) > qrpNowS(r.mint); }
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
   * here, parts }. `here` false: the card's money is at another mint than this phone's (the app crosses first, by Lightning). `parts`:
   * how many deposits it is made as (more than 32 pieces is more than one, `qrpParts`). */
  function qrpQuote(link, amount, unit) {
    var read = qrpRead(link);
    if (!read) throw new Error('That is not a Foxy Card’s code.');
    var u = unitOf(unit) || 'sat';
    var A = Math.round(Number(amount) || 0);
    if (!(A > 0)) throw new Error('Type an amount first.');
    var here = canonicalMint(String(mintUrl || '')) === canonicalMint(read.mint);
    var w = null;
    try { w = needLocal(); } catch (e) { w = null; }
    var zero = function () { return 0; };
    var parts = qrpParts(A, qrpCap(u), (here && qrpFeeFn(u, w)) || zero);
    var total = parts.reduce(function (n, p) { return n + p.total; }, 0);
    var lack = null;
    try { lack = here && FoxyWallet.sendShortfall ? FoxyWallet.sendShortfall(total, { unit: u, locked: true }) : null; } catch (e) { lack = null; }
    var fee = Math.max(0, Math.round(Number(lack && lack.fee) || 0));
    // (each part is a swap of its own: the fee of each, as the pile is now)
    if (here && parts.length > 1 && FoxyWallet.sendShortfall) {
      try {
        fee = parts.reduce(function (n, p) { var l = FoxyWallet.sendShortfall(p.total, { unit: u, locked: true }); return n + Math.max(0, Math.round(Number(l && l.fee) || 0)); }, 0);
      } catch (e) {}
    }
    return { total: total, pieces: parts.reduce(function (l, p) { return l.concat(p.pieces); }, /** @type {number[]} */ ([])), reserve: parts.reduce(function (n, p) { return n + p.reserve; }, 0),
             fee: fee, short: !!(lack && lack.short), why: lack ? lack.why : '', here: here, mint: read.mint, unit: u, amount: A, parts: parts.length };
  }

  /* The card's mint asked before any money moves (spec 3.1 step 2; review finding 9): NUT-07, 09, 11 and 12 said, and an active keyset
   * of `unit`. A hostile code can name any https host as the card's mint, and the crossing would strand the sats there. Resolves
   * { mint, host, used } (`used`: this phone has used that mint before); refuses as the deposit itself would. With `amount` (cents for
   * dollars), and the card's mint not this phone's: `need`, what must land there for the payment to go, priced with that mint's own fee
   * (the wallet just loaded for the check: nothing more is asked), each part's reserve and each part's swap (outside review of Build 31,
   * H6: the crossing was priced with no fee at all, and a payment of several parts ran short at the card's mint), and `parts`. */
  function qrpMintCheck(link, unit, amount) {
    var read = qrpRead(link);
    if (!read) return Promise.reject(new Error('That is not a Foxy Card’s code.'));
    var u = unitOf(unit) || 'sat';
    try { assertRoute(); } catch (e) { return Promise.reject(e); }
    var m = canonicalMint(read.mint);
    var here = canonicalMint(String(mintUrl || '')) === m;
    var got = here ? Promise.resolve(needLocal()) : Promise.resolve().then(function () {
      var w = newWallet(m, {});
      return withTimeout(w.loadMint(), 25000, hostOf(m)).then(function () { return w; });
    });
    return got.then(function (w) {
      var info = null, sets = [];
      try { info = w.getMintInfo(); } catch (e) { info = null; }
      try { sets = (w.keyChain && w.keyChain.getKeysets) ? w.keyChain.getKeysets() : []; } catch (e2) { sets = []; }
      var nuts = (info && (info.nuts || (info.cache && info.cache.nuts))) || {};
      var said = function (n) { var x = nuts[n] || nuts[String(n)]; return !!x && (x.supported === undefined || x.supported === true || Array.isArray(x.supported)); };
      var unitOk = (sets || []).some(function (k) { return k && (k.unit || 'sat') === u && k.active !== false; });
      if (![7, 9, 11, 12].every(said) || !unitOk) {
        console.warn('[foxy] card code: ' + hostOf(m) + ' is not a mint a card’s money can be sent to (' + [7, 9, 11, 12].filter(function (n) { return !said(n); }).join(',') + (unitOk ? '' : ' no ' + u + ' keyset') + ')');
        throw new Error('This card can’t hold that.');
      }
      var used = false;
      try { used = !!FoxyWallet.mintUsedBefore(m); } catch (e3) { used = false; }
      var out = /** @type {any} */ ({ mint: m, host: hostOf(m), used: used });
      var A = Math.round(Number(amount) || 0);
      if (!here && A > 0) {
        var feeOf = qrpFeeFn(u, w) || function () { return 0; };
        var parts = qrpParts(A, qrpCap(u), feeOf);
        // each part is a swap of its own there, from what landed: the crossing's own landing pad (feeForInputs(dest, 32) + 1,
        // `transferQuote`'s `land`) covers one; the others are added here
        var pad = 0;
        try { pad = feeForInputs(w, 32) + 1; } catch (e4) { pad = 1; }
        out.need = parts.reduce(function (n, p) { return n + p.total; }, 0) + Math.max(0, parts.length - 1) * pad;
        out.parts = parts.length;
      }
      return out;
    }, function (e) {
      if (e && /can’t hold/.test(String(e.message))) throw e;
      throw new Error('This card can’t hold that.');
    });
  }

  /* The deposit: `amount` in `unit` (cents for dollars) to the card whose printed code is `link`, from this phone's own pile at the
   * card's mint, which must be the mint this phone is on (the app crosses first where it is not). More than 32 pieces is made as
   * several deposits, one after the other, each with its own e, receipt and note (`qrpParts`). The day and L are the mint's (its
   * clock, `qrpClockOf`). Resolves { id, ids, hash, hashes, amount, total, unit, L, back, posted, parts, partial, error }: `amount` what
   * went, `partial` where a later part did not (its `error`); the parts made are out. */
  function qrpPay(link, amount, opts) {
    var o = opts || {};
    var read = qrpRead(link);
    if (!read) return Promise.reject(new Error('That is not a Foxy Card’s code.'));
    var unit = unitOf(o.unit) || 'sat';
    if (unit !== 'sat' && unit !== 'usd') return Promise.reject(new Error('This card can’t hold that.'));
    var A = Math.round(Number(amount) || 0);
    if (!(A > 0)) return Promise.reject(new Error('Type an amount first.'));
    if (!routeOpen()) return Promise.reject(new Error('There is no connection to the mint. Nothing was sent.'));
    if (canonicalMint(String(mintUrl || '')) !== canonicalMint(read.mint)) {
      return Promise.reject(new Error('That card’s money is at ' + hostOf(read.mint) + '. Switch to it first.'));
    }
    // a mint that does not honour a lock (NUT-11) would let anyone spend the card's money
    if (!tillMintLocks(mintUrl)) return Promise.reject(new Error('This card can’t hold that.'));
    if (qrpPaying) return Promise.reject(new Error('Money for this card is still being sent. Nothing more was sent.'));
    var w0;
    try { w0 = needLocal(); } catch (e) { return Promise.reject(e); }
    var feeOf = qrpFeeFn(unit, w0);
    if (!feeOf) return Promise.reject(new Error('Foxy could not cut that payment for the card. Nothing was sent.'));
    var parts;
    try { parts = qrpParts(A, qrpCap(unit), feeOf); } catch (e) { return Promise.reject(e); }
    var group = parts.length > 1 ? 'qrg' + Date.now().toString(36) + hexOf(window.CashuTS.createRandomSecretKey()).slice(0, 6) : '';
    var run = qrpClockOf(read.mint).then(function (nowMs) {
      var day = (QRP_TESTS && Number.isInteger(FoxyWallet._qrPayDay)) ? FoxyWallet._qrPayDay : qrpDayOf(nowMs);
      var L = qrpLOf(day);
      var done = [];
      return parts.reduce(function (chain, part, i) {
        return chain.then(function () {
          return qrpPayOne(read, part, unit, day, L, w0, group, i, parts.length).then(function (r) { done.push(r); });
        });
      }, Promise.resolve()).then(function () { return null; }, function (err) {
        // the first part not made: nothing went, and that is the refusal; a later one: the parts made are out, and said
        if (!done.length) throw err;
        console.warn('[foxy] card code: ' + done.length + ' of ' + parts.length + ' parts went; the rest did not:', (err && err.message) || err);
        return err;
      }).then(function (err) {
        var first = done[0];
        return { id: first.id, ids: done.map(function (d) { return d.id; }), hash: first.hash, hashes: done.map(function (d) { return d.hash; }),
                 amount: done.reduce(function (n, d) { return n + d.amount; }, 0), total: done.reduce(function (n, d) { return n + d.total; }, 0),
                 unit: unit, L: L, back: L + QRP_BACK_FOR, posted: done.reduce(function (n, d) { return Math.min(n, d.posted); }, Infinity),
                 parts: done.length, partial: !!err, error: err || null };
      });
    });
    var over = function () { if (qrpPaying === run) qrpPaying = null; };
    qrpPaying = run;
    run.then(over, over);
    return run;
  }

  /* One deposit of `part` ({ amount, total, pieces }): the receipt first, then the money, then its note. Resolves { id, hash, amount,
   * total, posted }. */
  function qrpPayOne(read, part, unit, day, L, w0, group, i, of) {
    var e = qrpDrawE();
    var k = qrpKeys(e, read.W, read.V);
    var id = 'qrp' + Date.now().toString(36) + hexOf(window.CashuTS.createRandomSecretKey()).slice(0, 8);
    var hash = 'token-' + id;
    /* The receipt first (e, the day, the unit: everything the refund needs), then the money. A row that cannot be written spends
     * nothing; a kill after it is finished at the next launch from the swap's own record (`qrpMakingFinish`). */
    var row = /** @type {any} */ ({ id: id, state: 'making', mint: canonicalMint(read.mint), unit: unit, amount: part.amount, total: part.total, pieces: part.pieces,
                W: read.W, V: read.V, e: e, E: k.E, s: k.s, kEnc: k.kEnc, Kp: k.Kp, R: k.R, day: day, L: L,
                hash: hash, at: Date.now(), posted: 0, tries: 0 });
    if (group) { row.group = group; row.part = i + 1; row.of = of; }
    try { qrpPut(row); } catch (x) {
      return Promise.reject(new Error('This phone could not write the payment down, so nothing was sent. ' + ((x && x.storageFull) ? storeFullWay() : 'Try again in a moment.')));
    }
    qrpSources[k.Kp] = { s: k.s, Kp: k.Kp, L: L, R: k.R, pieces: part.pieces };
    qrpMakingNow = id;
    return FoxyWallet.sendToken(part.total, { unit: unit, lockTo: k.Kp, lockUntil: L, refundTo: k.R, sigAll: true, exactOut: true,
                                              denominations: part.pieces, purpose: 'card', hash: hash }).then(function (made) {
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
      if (filled.state !== 'out') throw new Error('That money was made but is not as the card writes it, so it was not sent. It comes back to this phone after ' + 'its date.');
      return qrpPost(filled).then(function (n) { return n; }, function (x) {
        console.warn('[foxy] card code: the note was not posted yet:', (x && x.message) || x);
        return 0;
      }).then(function (n) {
        return { id: id, hash: filled.hash, amount: part.amount, total: part.total, posted: n };
      });
    });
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

  /* A take-back that did not go is tried again at a later catch-up: at the next one first, then after these waits (by the number of
   * tries; the last for every one after it). `_qrpBackWaits` in the suites. */
  var QRP_BACK_WAITS_MS = [0, 2 * 60000, 10 * 60000, 3600000, 6 * 3600000];
  function qrpBackWait(tries) {
    var waits = (QRP_TESTS && Array.isArray(FoxyWallet._qrpBackWaits)) ? FoxyWallet._qrpBackWaits : QRP_BACK_WAITS_MS;
    return Number(waits[Math.min(Math.max(0, tries - 1), waits.length - 1)]) || 0;
  }

  /* Each row out, kept or being taken back at this phone's mint, looked at with the mint (its pieces' states, which carry the mint's
   * clock back, `qrpMintNowMs`):
   *   - every piece spent: picked up, or, for a take-back, back once its money has arrived here (its history entry, `txSeen`);
   *   - a take-back with a piece still unspent and no row of it left (refused, or let go): out again, and tried again after a wait
   *     (review finding 2: a refusal struck the row, and the receipt was marked back with the money still at the mint);
   *   - from L to L + 14 days by the mint's time, the pieces still unspent come back by the refund key, in a swap signed by r_pay over
   *     every input and output (SIG_ALL), written down before it goes (`cardSwapWrite`, CARD_TAKEN) as a card's money not picked up
   *     comes back (08j `cdTakeBack`);
   *   - past L + 14 days by the mint's time, what is left is the card's ("late"). Never by this phone's clock alone (finding 4): with no
   *     reading of the mint's time, a take-back may be tried by the phone's (the mint refuses one too early, and it is tried again), and
   *     nothing is ever marked late.
   * Resolves { picked, back }. */
  /* (Build 32) The beta reports' `deliver.qr`: from a relay first taking the note (`firstPostedAt`) to the card picking it up ('ok') or
   * it coming back ('cut'), with how many relays took the note (`posted`). A wait past an hour is said as the hour. */
  function qrpBetaDone(r, how) {
    if (!(Number(r.firstPostedAt) > 0)) return;
    var began = Math.max(Number(r.firstPostedAt), Date.now() - 3600000);
    var relays = Number(r.posted) || 0;
    if (how === 'ok') betaStep('deliver.qr', began, 'ok', { counts: { relays: relays } });
    else betaStep('deliver.qr', began, 'cut', { counts: { relays: relays } });
  }

  function qrpWatchAll() {
    if (qrpWatching) return qrpWatching;
    var out = { picked: 0, back: 0 };
    var w0;
    try { w0 = need(); } catch (e) { return Promise.resolve(out); }
    if (!routeOpen()) return Promise.resolve(out);
    var here = mintOf(w0);
    var rows = qrpRows().filter(function (r) { return (r.state === 'out' || r.state === 'kept' || r.state === 'backing') && r.token && r.mint === here; });
    if (!rows.length) return Promise.resolve(out);
    var CT = window.CashuTS;
    var run = rows.reduce(function (chain, r) {
      return chain.then(function () {
        // (a take-back still on file is the settling's: `cardSettle` finishes it, and this row after it)
        if (r.state === 'backing' && cardStore(CARD_TAKEN).some(function (x) { return x && x.id === r.backId; })) return null;
        var ps = ((FoxyWallet.tokenInfo(r.token) || {}).proofs) || [];
        if (!ps.length) return null;
        return cardWalletFor(r.unit, w0, false).then(function (uw) {
          return statesOf(uw, ps).then(function (states) {
            if (states.some(function (x) { return !x || x === 'PENDING'; })) return null;
            var live = ps.filter(function (p, i) { return states[i] === 'UNSPENT'; });
            if (r.state === 'backing') {
              if (live.length) {
                var tries = (Number(r.backTries) || 0) + 1;
                qrpAmend(r.id, { state: 'out', backId: '', backTries: tries, backNext: Date.now() + qrpBackWait(tries) });
                console.warn('[foxy] card code: a take-back did not go and its money is still at the mint; tried again later (' + tries + ')');
                return null;
              }
              if (FoxyWallet.txSeen(r.backId)) {
                qrpAmend(r.id, { state: 'back', doneAt: Date.now() });
                try { amendTx(r.hash, { qrBack: true }); } catch (x0) {}
                out.back += 1;
                return null;
              }
              // (spent, and nothing here yet: a swap's record still waiting is the recovery's; none, and the card took it)
              if (loadSwaps().some(function (x) { return x && x.into === r.backId; })) return null;
              qrpAmend(r.id, { state: 'picked', doneAt: Date.now() });
              try { amendTx(r.hash, { qrPicked: true }); FoxyWallet.settleTx(r.hash); } catch (x1) {}
              out.picked += 1;
              return null;
            }
            if (!live.length) {
              qrpAmend(r.id, { state: 'picked', doneAt: Date.now() });
              qrpBetaDone(r, 'ok');
              try { amendTx(r.hash, { qrPicked: true }); FoxyWallet.settleTx(r.hash); } catch (x) {}
              out.picked += 1;
              return null;
            }
            // the payer's two weeks, by the mint's time: from L, until L + 14 days, when what is left is the card's
            var mintMs = qrpMintNowMs(here);
            var now = Math.floor((mintMs !== null ? mintMs : Date.now()) / 1000);
            if (now >= Number(r.L) + QRP_BACK_FOR) {
              if (mintMs !== null) qrpAmend(r.id, { state: 'late', doneAt: Date.now() });
              return null;
            }
            if (now < Number(r.L)) return null;
            if (Number(r.backNext) > Date.now()) return null;
            var key = qrpKeys(r.e, r.W, r.V);
            if (key.R !== r.R) { console.warn('[foxy] card code: a receipt does not give the key its payment comes back to'); return null; }
            /* Room in the one budget every take-back asks BEFORE its swap reserves counters (08a-flashcard.js `cardRunClaim`, as 08j's
             * money not picked up): a refused take-back's counters stay on the ledger of counters reserved until a landing after them.
             * With no room the row waits for a later look. A set worth no more than the fee asks none: its plan is refused first. */
            var feeL = swapFeeFor(uw, live);
            var claim = null;
            if (sumProofs(live) - (isFinite(feeL) && feeL > 0 ? feeL : 0) > 0) {
              claim = cardRunClaim(uw, r.unit, 'take-back', cardGroupOuts(uw, live), CARD_REFUSED_OUTS_MOST);
              if (!claim) { console.warn('[foxy] card code: money not picked up waits to come back: the run of counters the mint signed nothing for is at its budget'); return null; }
            }
            var planned = cardSwapPlan(uw, live);
            planned.then(function () { runClaimEnd(claim); }, function () { runClaimEnd(claim); });
            return planned.then(function (plan) {
              var by = CT.signP2PKProofs([plan.inputs[0]], key.rPay, undefined, plan.message)[0];
              var one = /** @type {any} */ ({ id: plan.inputs[0].id, amount: plan.inputs[0].amount, secret: plan.inputs[0].secret, C: plan.inputs[0].C,
                                              witness: typeof by.witness === 'string' ? by.witness : JSON.stringify(by.witness) });
              var good = false;
              try { good = CT.isP2PKSpendAuthorised(one, undefined, plan.message) === true; } catch (e2) { good = false; }
              if (!good) { console.warn('[foxy] card code: the refund key does not sign for that money yet'); return null; }
              cardSwapWrite(plan, null);
              var pieces = [one].concat(plan.inputs.slice(1));
              var taken = Object.assign({ id: 'qrpback-' + plan.id, token: encodeToken(mintOf(uw), pieces, r.unit), worth: sumProofs(pieces), over: 0, all: true,
                                          card: '', memo: 'not picked up', lost: true, at: Date.now() }, cardFig(r.unit, 0));
              mustSave(CARD_TAKEN, cardStore(CARD_TAKEN).concat([taken]));
              qrpAmend(r.id, { state: 'backing', backId: taken.id });
              return cardSwapTaken(taken).then(function (got) {
                qrpAmend(r.id, { state: 'back', doneAt: Date.now(), backAmount: (got && got.amount) || 0 });
                qrpBetaDone(r, 'cut');
                try { amendTx(r.hash, { qrBack: true }); } catch (x) {}
                out.back += 1;
                console.log('[foxy] card code: money the card did not pick up came back');
              }, function (e3) {
                // (left `backing`: the next look asks the mint again, and only the money arriving makes it back)
                console.warn('[foxy] card code: a take-back did not go yet:', (e3 && e3.message) || e3);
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

  /* Rows at other mints than this phone's that are due a look (review finding 3: the cross-mint flow always takes the phone home, so
   * its rows were never looked at): from a day before L by the mint's clock (this phone's where it has no fresh reading) to two days after L + 14 days, or a take-back on its
   * way; not one waiting out a retry. Each such mint is visited (`cardVisit`: never saved as this phone's mint, home after), its rows
   * looked at there, at most once in QRP_AWAY_GAP_MS a mint. Resolves the mints visited. */
  var QRP_AWAY_GAP_MS = 30 * 60000;
  var qrpAwayAsked = /** @type {Object<string, number>} */ (Object.create(null));
  function qrpAwayDue(here) {
    var at = {};
    qrpRows().forEach(function (r) {
      if (!r || !r.token || !r.mint || r.mint === here) return;
      // (by that mint's time where a reading of it is fresh, H7)
      var now = qrpNowS(r.mint);
      var due = r.state === 'backing' || ((r.state === 'out' || r.state === 'kept') && now >= Number(r.L) - QRP_DAY
        && now < Number(r.L) + QRP_BACK_FOR + 2 * QRP_DAY && !(Number(r.backNext) > Date.now()));
      if (due) at[r.mint] = true;
    });
    return Object.keys(at);
  }
  function qrpWatchAway() {
    var here = '';
    try { here = mintOf(need()); } catch (e) { return Promise.resolve([]); }
    if (!routeOpen() || cardAway) return Promise.resolve([]);
    var gap = (QRP_TESTS && Number(FoxyWallet._qrpAwayGapMs) >= 0 && FoxyWallet._qrpAwayGapMs !== undefined) ? Number(FoxyWallet._qrpAwayGapMs) : QRP_AWAY_GAP_MS;
    var mints = qrpAwayDue(here).filter(function (m) { return !(Date.now() - (qrpAwayAsked[m] || 0) < gap); });
    var seen = /** @type {string[]} */ ([]);
    return mints.reduce(function (chain, m) {
      return chain.then(function () {
        qrpAwayAsked[m] = Date.now();
        console.log('[foxy] card code: a payment at ' + hostOf(m) + ' is due a look there');
        return cardVisit(m).then(function (v) {
          return qrpWatchAll().then(null, function () { return null; }).then(function () { seen.push(m); return v.end(); }, function () { return v.end(); });
        }, function (e) {
          console.warn('[foxy] card code: ' + hostOf(m) + ' could not be visited yet:', (e && e.message) || e);
        });
      });
    }, Promise.resolve()).then(function () { return seen; });
  }

  // the catch-up on a connect and a return: rows a kill left finished, notes not yet held posted, rows looked at here and at their mints
  function qrpCatchUp() {
    try {
      qrpMakingFinish();
      if (!qrpRows().length) return;
      qrpPostAll().then(function () { return qrpWatchAll(); }).then(function () { return qrpWatchAway(); }).then(null, function () {});
    } catch (e) {
      console.warn('[foxy] card code: catching up failed:', (e && e.message) || e);
    }
  }
