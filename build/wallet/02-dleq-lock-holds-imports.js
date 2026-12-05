  /* ---- DLEQ (NUT-12) ----------------------------------------------------
   *
   * A mint signs every proof. A DLEQ proves the signature was made with the
   * key the mint publishes for that amount — not a key it keeps for one
   * wallet. Without checking it, a mint could sign each wallet's proofs with
   * keys of its own and recognise that wallet's ecash wherever it turns up,
   * which is exactly the linking Tor is here to prevent. Nutshell checks it;
   * cashu-ts carries the check; Foxy stripped it and never looked.
   *
   * What the mint issues is checked first by cashu-ts: a signature whose DLEQ
   * fails throws before anything is stored (OutputData.toProof), as Nutshell's
   * wallet raises "DLEQ proof invalid." So a failing proof from a mint response
   * never reaches this file. The check here, as proofs are stored, is a
   * tripwire for proofs that did not come through that path; one that fails is
   * reported, not deleted. A token from someone else is checked before it is
   * swapped, and refused if a DLEQ it carries fails. A proof with no DLEQ is
   * accepted, as in Nutshell and cashu.me: many mints do not include one. */
  /* The pieces checked here this session, by everything the verdict is of (`dleqSeenKey`: keyset, amount, secret and C): 'ok' where
   * the DLEQ held, '!' where it failed. A piece that differs in any of them is checked again; two pieces with one secret are two. */
  var dleqSeen = /** @type {Object<string, string>} */ (Object.create(null));
  var dleqQuiet = {};

  function keysetFor(w, id) {
    try {
      var ks = w && w.keyChain && w.keyChain.getKeyset(id);
      return ks && ks.hasKeys ? ks : null;
    } catch (e) { return null; }
  }

  /* The keyset ids of `list` that the wallet `w` lists with no keys: a keyset the mint has retired is listed by `/v1/keysets` and
   * given no keys by `/v1/keys` (the active keysets' alone), so a wallet made after the mint retired it cannot check a signature
   * in it. A delivery in it was refused as "the mint's signature does not check out" and dropped for good (outside red team 2,
   * RT-JS2). Each id once. */
  function keysMissingIds(w, list) {
    var out = [];
    (list || []).forEach(function (p) {
      var id = p && typeof p.id === 'string' ? p.id : '';
      if (id && out.indexOf(id) < 0 && !keysetFor(w, id)) out.push(id);
    });
    return out;
  }

  /* Whether every piece of `list` names a keyset the mint lists under that very id, in `unit` (`sets`: `keysetsOf`). Only such an id
   * is fetched by id (`keysFetchMissing`): a 16-hex prefix of a long (01…) id is read by `keysetUnit` as the keyset, has no keys of its
   * own, and its fetch never brings any; another unit's keyset is never fetched by this unit's wallet. Kept as "unchecked" for want of
   * keys that could never come, a made-up delivery held Seed Replace at a healthy mint (review of the RT-JS2 fix, finding 1). */
  function keysetsExact(sets, list, unit) {
    return !!sets && (list || []).every(function (p) {
      var id = p && typeof p.id === 'string' ? p.id : '';
      return !!id && Object.prototype.hasOwnProperty.call(sets, id) && !!sets[id] && sets[id].unit === unit;
    });
  }

  /* Those keysets' keys asked of the mint one by one (`ensureOperableKeysets`, cashu-ts's `/v1/keys/{id}`, the only call that
   * gives a retired keyset's keys). Resolves 'had' (every one is here now), 'no' (the mint answered, and its answer was a no) or
   * 'unanswered' (anything else); never rejects. Only 'no' may refuse a delivery; 'unanswered' keeps it unchecked. Only the keysets
   * of the wallet's own unit are fetched, so `w` is the wallet of the delivery's unit. */
  var KEYS_MISSING_WAIT_MS = 20000;
  /* The mint's no, and only on what shows it: an HTTP 4xx other than 408, 425 and 429 whose body is a mint's own error (a numeric
   * `code`, as Nutshell and cdk always send, read by `nativeRequest` into `e.body`): a 403, 404 or 421 page from a proxy or CDN in
   * front of the mint (a challenge to a Tor exit), or a front end's `{"detail":"Forbidden"}`, is no answer (review rounds 3 and 4,
   * R3-1, R4-1). Or keys this phone refused as they came
   * (`foxyMintAnswered`), or cashu-ts's own verdict on what the mint sent (no keys for the id, keys that do not make the id,
   * another unit or expiry, the id not the mint's after a reload that worked, a keyset of a version it cannot use: cashu-ts's
   * fixed words, never the phone's). Anything else, a failed connection in whatever language the phone speaks, an answer too
   * large, a cancel, is no answer. Read the other way round (an English list of no-answers), "Could not connect to the
   * server." was the mint's no, and a real payment was dropped (review round 2, R2-1). */
  function keysMintSaidNo(e) {
    if (!e || typeof e !== 'object') return false;
    var status = Number(e.status) || 0;
    if (status >= 400 && status < 500) {
      if (status === 408 || status === 425 || status === 429) return false;
      var body = e.body;
      return !!body && typeof body === 'object' && typeof body.code === 'number';
    }
    if (status) return false;
    if (e.foxyMintAnswered === true) return true;
    var why = typeof e.message === 'string' ? e.message : '';
    return /^Mint returned no keys for keyset '/.test(why) || /^Keyset verification failed for ID /.test(why)
      || /^Mismatched keyset (ids|units|expiry)/.test(why) || /^Keyset '[^']*' not found$/.test(why)
      || /^Keyset '[^']*' is not a keyset of this mint$/.test(why) || /^Keyset '[^']*' is a .*Upgrade to use this keyset\.$/.test(why);
  }
  /* (resolved with the keys still missing is no verdict: cashu-ts throws the keys it fetched away when the key chain was rebuilt
   * during the fetch, a reload of the same mint at the same moment. Asked once more, then no answer, never the mint's no; review
   * round 3, R3-2) */
  function keysFetchMissing(w, ids) {
    if (!ids || !ids.length) return Promise.resolve('had');
    if (!w || typeof w.ensureOperableKeysets !== 'function') return Promise.resolve('unanswered');
    var hadAll = function () { return ids.every(function (id) { return !!keysetFor(w, id); }); };
    var ask = function () { return withTimeout(Promise.resolve().then(function () { return w.ensureOperableKeysets(ids); }), KEYS_MISSING_WAIT_MS, 'the keys of a keyset'); };
    var verdict = function (e) { return keysMintSaidNo(e) ? 'no' : 'unanswered'; };
    return ask().then(function () {
      if (hadAll()) return 'had';
      return ask().then(function () { return hadAll() ? 'had' : 'unanswered'; }, verdict);
    }, verdict);
  }

  /* Whether every piece's amount is one its mint signs: a whole number of at least one and, where its keyset's keys are
   * here, one of that keyset's own amounts (a mint has a key for each amount it signs and none for any other). Where they
   * are not, no more than AMOUNT_UNKEYED_MOST, which no real piece passes. Asked before anything is kept or any counter
   * reserved: a forged 2^33 froze the page and came back at every launch, and a size the keyset has no key for burned
   * counters at the mint (neon audit CRIT-01, CRIT-02). `w` may be null. */
  var AMOUNT_UNKEYED_MOST = 2147483648;
  function amountsIssued(w, list) {
    if (!Array.isArray(list)) return false;
    return list.every(function (pr) {
      var a = pr && typeof pr === 'object' ? satsOf(pr.amount) : NaN;
      if (!(Number.isSafeInteger(a) && a > 0)) return false;
      var ks = keysetFor(w, pr.id);
      if (ks && ks.keys) return Object.prototype.hasOwnProperty.call(ks.keys, String(a));
      return a <= AMOUNT_UNKEYED_MOST;
    });
  }

  /* Verdicts already reached, by everything a verdict is made of (PERF-APP-12): the amount, the mint's key for it, the
   * secret, C and the DLEQ's e, s and r, exactly as `hasValidDleq` reads them. The same piece checked by the till or the
   * Ecash ID and then by the receive that takes it, or by a restore's walk and its row, is worked out once. Only a
   * verdict from a key in hand is kept; held in memory, never written, the oldest going past DLEQ_SEEN_MAX. */
  var DLEQ_SEEN_MAX = 2048;
  var dleqVerdicts = new Map();
  function dleqVerdictKey(p, ks) {
    var d = p.dleq, k = ks && ks.keys ? ks.keys[String(p.amount)] : null;
    if (typeof k !== 'string' || !d || typeof d.e !== 'string' || typeof d.s !== 'string' || typeof d.r !== 'string'
        || typeof p.secret !== 'string' || typeof p.C !== 'string') return '';
    /* (JSON, so no field's text can run into the next: a secret holding a separator makes another key, never this one;
     * kept as its SHA-256, so a stranger's pieces with long secrets cannot fill the page's memory with them, and no
     * secret is held here: review of b4/pay, L3) */
    var text = JSON.stringify([String(p.amount), k, p.secret, p.C, d.e, d.s, d.r]);
    return hexOf(sha256(Array.prototype.slice.call(new TextEncoder().encode(text))));
  }

  // `bad`, if given, collects the secrets of the proofs whose DLEQ fails
  /** @param {Array<string>=} bad */
  function dleqAudit(w, list, bad) {
    var r = { valid: 0, missing: 0, invalid: 0, unknown: 0 };
    var CT = window.CashuTS;
    if (!CT || !CT.hasValidDleq) return r;
    (list || []).forEach(function (p) {
      if (!p || !p.secret) return;
      if (!p.dleq) { r.missing++; return; }
      var ks = keysetFor(w, p.id);
      if (!ks) { r.unknown++; return; }
      var key = dleqVerdictKey(p, ks);
      var ok = key ? dleqVerdicts.get(key) : undefined;
      if (typeof ok !== 'boolean') {
        ok = false;
        try { ok = CT.hasValidDleq(p, ks, { require: true }) === true; } catch (e) { ok = false; }
        if (key) {
          dleqVerdicts.set(key, ok);
          if (dleqVerdicts.size > DLEQ_SEEN_MAX) dleqVerdicts.delete(dleqVerdicts.keys().next().value);
        }
      }
      if (ok) r.valid++; else { r.invalid++; if (bad) bad.push(p.secret); }
    });
    return r;
  }

  /* Whether the mint signed every one of these, by its own published keys.
   *
   * A lock says who may spend a proof. It says nothing about whether the proof
   * is money: anybody can write a secret that names this phone's key and put
   * any point beside it. Only the mint's signature makes it ecash, and the
   * DLEQ (NUT-12) is what shows that signature without asking the mint. So
   * ecash is "already ours" only when every piece carries one that verifies
   * against a keyset this wallet holds; one missing, or from a keyset not
   * loaded, and the answer is no (audit N1: 5,000 forged sats
   * were announced as paid). */
  /* `audit`: this list's `dleqAudit` by these keys, where the caller has just made it (one check a piece: PERF-APP-12). */
  function mintSigned(w, list, audit) {
    var l = list || [];
    if (!w || !l.length) return false;
    return (audit || dleqAudit(w, l)).valid === l.length;
  }

  /* Stored proofs whose DLEQ does not verify, said once per call: the console,
   * and the app through onMintTrouble. Kept, not deleted. */
  function reportInvalidDleq(host, n, where) {
    console.error('[foxy] DLEQ: ' + n + ' proof(s) from ' + host + ' do not verify (' + where + ')');
    if (typeof FoxyWallet._onMintTrouble === 'function') {
      try { FoxyWallet._onMintTrouble({ mint: host, invalid: n, where: where }); } catch (e) {}
    }
  }

  /* Proofs about to be stored, checked once each per session. Only a DLEQ
   * that is present and wrong raises anything: a keyset this wallet has not
   * loaded is skipped, not blamed. `mint`: the mint the pieces are of (the
   * pile's), which is the one said to issue pieces without a DLEQ; where not
   * given, the wallet's. */
  function checkIssued(list, where, w, mint) {
    var ww = w || wallet;
    if (!ww) return;
    var fresh = (list || []).filter(function (p) { return p && p.secret && !dleqSeenNow(p); });
    if (!fresh.length) return;
    var bad = /** @type {Array<string>} */ ([]);
    var r = dleqAudit(ww, fresh, bad);
    var failed = /** @type {Object<string, boolean>} */ (Object.create(null));
    bad.forEach(function (s) { failed[s] = true; });
    fresh.forEach(function (p) {
      if (p.dleq && keysetFor(ww, p.id)) dleqSeen[dleqSeenKey(p)] = failed[p.secret] ? '!' : 'ok';
    });
    var host = hostOf(mint || mintOf(ww) || mintUrl || '');
    if (r.invalid) {
      reportInvalidDleq(host, r.invalid, where);
    } else if (r.missing && !dleqQuiet[host]) {
      dleqQuiet[host] = 1;
      console.warn('[foxy] DLEQ: ' + host + ' issues proofs without a DLEQ; its signatures cannot be checked');
    }
  }

  // this piece, as it is now, was checked this session (`checkIssued`), whatever the verdict
  function dleqSeenNow(p) {
    return typeof dleqSeen[dleqSeenKey(p)] === 'string';
  }
  // what a verdict is of: the piece's keyset, amount, secret and C (as JSON, so no field runs into the next)
  function dleqSeenKey(p) { return JSON.stringify([String(p.id), String(p.amount), String(p.secret), String(p.C)]); }

  /* ---- which stored pieces have had their DLEQ checked (review of b30/speed5, M1) ----------------------------------------------
   *
   * A write to a pile checks the pieces it has not checked before, not the whole pile again after every launch (SPD-02: about half
   * a second on the first payment). What "checked before" means is written down, beside each pile, so it holds across launches:
   * the pieces whose DLEQ held against the mint's keys. Every piece not marked is checked at the next write, as before: one stored
   * while its keyset's keys were not loaded (`unknown`), the old single pile moved (`migrateProofs`), what a restore found at a mint
   * the phone was not on, anything written by a path that checks nothing. And once a launch, off the payment path, every pile's
   * unmarked pieces are checked by the keys this phone has for that mint (`dleqSweepSoon`). A piece whose DLEQ failed is never
   * marked: it is reported again at the next launch, as it always was.
   *
   * Not money and not a record anything is recovered from: a list lost costs one more check of each piece, never a check skipped. So
   * it never takes room money needs (a full store once cost a phone a payment, 2026-11-28): each piece is 14 characters (`dleqMarkOf`,
   * ten bytes of a SHA-256), the list holds the pile's pieces of now and no others, it is written with `save` (refused quietly, never
   * thrown) and only where the store keeps room for a swap after it (`dleqListRoom`), and it is the first thing let go when the store
   * is short (`dleqListsDrop`: a must-write refused, `mustSave`, and a tight trim, `trimStore`). */
  var DLEQ_OK = 'foxy.cashu.dleqok';
  var DLEQ_MARK_LEN = 14;
  // the list of the pile `pileKey`: foxy.cashu.dleqok followed by what follows foxy.cashu.proofs in the pile's key
  function dleqOkKey(pileKey) {
    var k = String(pileKey || '');
    return DLEQ_OK + (k.indexOf(K.proofs) === 0 ? k.slice(K.proofs.length) : '.' + k);
  }
  /* A piece's mark: the first ten bytes of the SHA-256 of [keyset, amount, secret, C] (as JSON, so no field runs into the next:
   * everything the verdict is of but the proof's own e, s and r; review 2 of b30/speed5-fix, F2), in base64 without its padding.
   * 80 bits: no other piece is made to match one. Worked out once a piece while the page is up (`dleqMarkMemo`, at most
   * DLEQ_MARK_MEMO_MAX, more than the largest pile a till holds, so a write never works out the whole pile again; none for a
   * piece longer than DLEQ_MARK_MEMO_TEXT), not once a write. '' for a piece with no secret or C. */
  var DLEQ_MARK_MEMO_MAX = 16384;
  var DLEQ_MARK_MEMO_TEXT = 400;
  var dleqMarkMemo = new Map();
  function dleqMarkOf(p) {
    if (!p || typeof p.secret !== 'string' || typeof p.C !== 'string' || !p.secret || !p.C) return '';
    var text = JSON.stringify([String(p.id), String(p.amount), p.secret, p.C]);
    var hit = dleqMarkMemo.get(text);
    if (hit) return hit;
    var b = sha256(Array.prototype.slice.call(new TextEncoder().encode(text))).slice(0, 10);
    var mark = btoa(String.fromCharCode.apply(null, b)).replace(/=+$/, '');
    if (text.length <= DLEQ_MARK_MEMO_TEXT) {
      dleqMarkMemo.set(text, mark);
      if (dleqMarkMemo.size > DLEQ_MARK_MEMO_MAX) dleqMarkMemo.delete(dleqMarkMemo.keys().next().value);
    }
    return mark;
  }
  // the marks of the pile `pileKey`, as a set; none where the list is missing or not one
  function dleqMarks(pileKey) {
    var m = load(dleqOkKey(pileKey), null);
    var out = /** @type {Object<string, boolean>} */ (Object.create(null));
    if (typeof m !== 'string') return out;
    for (var i = 0; i + DLEQ_MARK_LEN <= m.length; i += DLEQ_MARK_LEN) out[m.substr(i, DLEQ_MARK_LEN)] = true;
    return out;
  }
  function dleqMarked(marks, p) {
    var k = dleqMarkOf(p);
    return !!k && marks[k] === true;
  }
  // whether the store keeps room for a swap (and its reserve) once `text` is written under `key`
  function dleqListRoom(key, text) {
    try {
      var had = FoxyStore.getItem(key);
      var grow = webkitBytes(text) - (had === null ? -webkitBytes(key) : webkitBytes(had));
      return storeBytes() - reserveBytes() + Math.max(0, grow) + STORE_ROOM.swap <= storeCap();
    } catch (e) { return false; }
  }
  // every pile's list let go; how many
  function dleqListsDrop() {
    var keys = [];
    try {
      for (var i = 0; i < FoxyStore.length; i++) {
        var k = FoxyStore.key(i);
        if (k && (k === DLEQ_OK || k.indexOf(DLEQ_OK + '.') === 0)) keys.push(k);
      }
    } catch (e) {}
    keys.forEach(function (k) { try { FoxyStore.removeItem(k); } catch (e) {} });
    if (keys.length) console.warn('[foxy] storage: ' + keys.length + ' list(s) of pieces already checked let go to make room; their pieces are checked again');
    return keys.length;
  }
  /* The pile `pileKey` holds `list` now: its list is the pieces of it marked before (`had`) and those checked this session and found
   * good, and nothing else (a piece spent leaves it at this write). Written only where it changed, and only where the store has room
   * to spare (`dleqListRoom`); otherwise, and with nothing marked, taken away. Never throws. */
  function dleqMarksKeep(pileKey, list, had) {
    try {
      if (storageNewer) return;
      var marks = had || dleqMarks(pileKey);
      var out = /** @type {Object<string, boolean>} */ (Object.create(null)), text = '', changed = false, n = 0;
      (list || []).forEach(function (p) {
        var k = dleqMarkOf(p);
        if (!k || out[k]) return;
        var was = marks[k] === true;
        if (!was && dleqSeen[dleqSeenKey(p)] !== 'ok') return;
        out[k] = true;
        text += k;
        n += 1;
        if (!was) changed = true;
      });
      if (!changed && Object.keys(marks).length === n) return;
      var key = dleqOkKey(pileKey);
      if (!n || !dleqListRoom(key, JSON.stringify(text))) { FoxyStore.removeItem(key); return; }
      save(key, text);
    } catch (e) { /* a list not written costs a check, nothing more */ }
  }

  /* Once a launch, some time after the first connect and never while a payment holds the pieces or a card is held: the pieces of
   * every pile not marked as checked, checked by the keys this phone has for that pile's mint (the wallet it is on, or the keys kept
   * for a mint it is not on, `tillKeysAt`), a few at a time with a pause between, and marked. A piece whose keys are not here is
   * left for a later write or launch. `FoxyWallet._dleqSweepDelay` sets the wait (tests); without the phone, none runs. */
  var DLEQ_SWEEP_MS = 15000;
  var DLEQ_SWEEP_STEP = 8;
  var dleqSwept = /** @type {?Promise<number>} */ (null);
  function dleqSweepSoon() {
    if (dleqSwept) return dleqSwept;
    var said = FoxyWallet._dleqSweepDelay;
    var ms = (typeof said === 'number') ? said : (bridged() ? DLEQ_SWEEP_MS : -1);
    if (!(ms >= 0)) return Promise.resolve(0);
    dleqSwept = new Promise(function (ok) { setTimeout(ok, ms); }).then(dleqSweep).then(null, function (e) {
      console.warn('[foxy] DLEQ: the check of the stored pieces stopped:', (e && e.message) || e);
      return 0;
    });
    return dleqSwept;
  }
  // resolves once no payment holds the pieces and no card is held
  function dleqIdle() {
    var busy = proofDepth > 0;
    try { busy = busy || !cardIsFree(); } catch (e) {}
    return busy ? new Promise(function (ok) { setTimeout(ok, 500); }).then(dleqIdle) : Promise.resolve();
  }
  /* Resolves how many pieces were checked. Each pile's pieces to check are worked out once (review 2 of b30/speed5-fix, F1 and F3):
   * a piece is tried at most once a pass, whatever its verdict, so a pass always ends (two pieces of one secret that fail, a piece
   * with an empty secret, a list that cannot be written: each tried once, never picked again); each step checks DLEQ_SWEEP_STEP of
   * them and reads nothing else; and the pile's list is written once, at the end, from the pile as it is then. */
  function dleqSweep() {
    var checked = 0;
    var began = Date.now();
    return piles().reduce(function (chain, pl) {
      return chain.then(function () {
        var w = null;
        try { w = tillKeysAt(pl.mint, pl.unit); } catch (e) { w = null; }
        if (!w) return undefined;
        var todo = null, at = 0;
        var step = function () {
          return dleqIdle().then(function () {
            if (!todo) {
              var list = load(pl.key, []);
              if (!Array.isArray(list)) return undefined;
              var marks = dleqMarks(pl.key);
              // (the pieces `checkIssued` takes: a secret that is not empty, as it reads it)
              todo = list.filter(function (p) {
                return p && p.secret && typeof p.secret === 'string' && p.dleq && !dleqMarked(marks, p) && !dleqSeenNow(p) && keysetFor(w, p.id);
              });
            }
            var part = todo.slice(at, at + DLEQ_SWEEP_STEP);
            at += part.length;
            if (part.length) { checkIssued(part, 'stored', w, pl.mint); checked += part.length; }
            if (at < todo.length) return new Promise(function (ok) { setTimeout(ok, 20); }).then(step);
            // the list, once, from the pile as it is now (a write in between has kept it already, from what it wrote)
            var now = load(pl.key, []);
            if (Array.isArray(now)) dleqMarksKeep(pl.key, now, null);
            return undefined;
          });
        };
        return step();
      });
    }, Promise.resolve()).then(function () {
      if (checked) console.log('[foxy] DLEQ: ' + checked + ' stored piece(s) not checked before, checked now (' + (Date.now() - began) + ' ms)');
      return checked;
    });
  }

  /* One at a time through the proof list.
   *
   * Every routine below that reads the proofs, talks to the mint, and writes
   * the proofs back runs inside this. Two of them at once — reconcile on
   * resume alongside the invoice sweep, say — meant the second write was
   * built from a snapshot the first had already made stale, and the result
   * was either change deleted or spent proofs resurrected. There was no lock
   * anywhere in this file.
   *
   * A promise chain, in call order. A caller that arrives while another is
   * mid-melt waits for the melt, then reads the list the melt wrote. Nothing
   * is dropped; everything is late by at most one operation. */
  var proofChain = Promise.resolve();
  var proofDepth = 0;
  /* Who holds it and since when, for the diary. "A payment is in progress"
   * was all a refusal could say, and the payment turned out to be a claim
   * waiting ninety seconds on a mint that was not answering. A name and a
   * number of seconds, nobody's money. */
  var proofHolder = '', proofSince = 0;
  var PROOF_LOCK_SLOW_MS = 10000;
  function proofLet() {
    proofDepth--;
    var held = Date.now() - proofSince;
    if (held >= PROOF_LOCK_SLOW_MS) {
      console.log('[foxy] proof lock: ' + proofHolder + ' held it for ' + Math.round(held / 1000) + 's');
    }
    if (proofDepth <= 0) { proofHolder = ''; proofSince = 0; }
  }
  /* A payment that was still waiting its turn when the person stopped waiting
   * is not made. Nothing of it has left the phone — it had not begun — so
   * dropping it is safe, and making it half a minute after they gave up, to a
   * phone that has since put its invoice away, is not what they asked for.
   * Only sends, and only ones queued before the stop. */
  var proofGaveUpAt = 0;
  function giveUpWaiting() { proofGaveUpAt = Date.now(); }
  function withProofs(label, fn) {
    var asked = Date.now();
    var run = proofChain.then(function () {
      if (proofGaveUpAt >= asked && /^(sendToken|pay|payLnurl)$/.test(String(label || ''))) {
        var stopped = /** @type {any} */ (new Error('You stopped waiting, so the payment was not made.'));
        stopped.foxyStopped = true;
        console.log('[foxy] proof lock: ' + label + ' was still waiting when the person stopped; not made');
        return Promise.reject(stopped);
      }
      proofDepth++;
      if (proofDepth > 1) console.warn('[foxy] proof lock: depth', proofDepth, 'in', label);
      proofHolder = String(label || 'something unnamed'); proofSince = Date.now();
      return Promise.resolve().then(fn);
    });
    // the chain must survive a rejection, or every later call waits forever
    proofChain = run.then(proofLet, proofLet);
    return run;
  }

  /* One-time move of the original single pile onto the mint that was connected
   * when it was written — which is whichever mint is connecting right now the
   * first time this runs. */
  function migrateProofs() {
    var legacy = load(K.proofs, null);
    if (!legacy || !legacy.length) return;
    if (load(proofKey(), []).length) return;
    /* mustSave, and the removal only after it.
     *
     * This is a one-way move of the whole pre-multi-mint balance, and `save`
     * returns false on a refused write rather than throwing. Ignoring that and
     * then removing the source unconditionally does not lose the money until a
     * restore — it destroys it, because the legacy key held the only copy of
     * those secrets. A storage-full phone now fails the connect instead, which
     * is recoverable: the pile is still under the old key and the move runs
     * again next time there is room. */
    mustSave(proofKey(), legacy);
    try { FoxyStore.removeItem(K.proofs); } catch (e) {}
    console.log('[foxy] moved', legacy.length, 'proofs under', mintUrl);
  }

  /* Every mint that has ever connected, in the order they were first used.
   *
   * Without this a mint reached by scanning a QR is unreachable the moment you
   * switch away: it is on no list, so nothing offers it and no restore scan
   * looks there. The proofs stay filed under it and stay yours — but nothing
   * in the app can find them. */
  /* Why a mint URL is unacceptable, or null if it is fine.
   *
   * https only. Over plain http a network attacker is the mint: they see every
   * proof offered, can redeem it at the real mint while returning errors, and
   * can feed crafted answers to every parser in this file — including "all
   * your proofs are spent", which reconcile acts on by deleting them.
   *
   * .onion is the exception. A hidden service is authenticated and encrypted
   * by the circuit itself, so http to an .onion is not cleartext in the sense
   * that matters, and for this app it is a real use case. */
  function mintUrlProblem(u) {
    var s = String(u || '').trim();
    if (!s) return 'Give the mint\u2019s full address, starting with https://';
    if (!/^https?:\/\//i.test(s)) {
      return 'Give the mint\u2019s full address, starting with https://';
    }
    /* Read the way a URL parser reads it. The host used to be cut out with a
     * pattern, which read some addresses differently from the platform: text
     * after a space, a backslash or an escaped slash could end in .onion while
     * the parser saw another host, or no address at all (tests/fuzz-parsers.js).
     * The native side refuses such requests anyway (Route.swift); the answer
     * here should not depend on that. */
    /* Only what an address is made of, and no sign-in, query or fragment: a mint address is a place the wallet adds
     * /v1/... to. A cashier code carried <style>, <div> and <meta> in its mint's path, which `new URL` takes, and the
     * page showed it as markup (red team 2026-11-12, bridge F1); and a mint chosen was saved as it came. The host may be
     * written in any script, as people write it ("mint.bücher.example"): `canonicalMint` keeps it as the URL parser
     * spells it (punycode). Sign-in ("user@", even an empty "@"), a query and a fragment are more than an address. */
    var parts = /^(https?:\/\/)([^\/]*)(.*)$/i.exec(s);
    if (!parts) return 'Give the mint\u2019s full address, starting with https://';
    var authority = parts[2], path = parts[3];
    if (authority.indexOf('@') >= 0 || /[?#]/.test(authority + path)) {
      return 'That\u2019s more than a mint address. Check it and try again.';
    }
    if (!authority || /[\s<>"'`{}|\\^%]/.test(authority) || /[^A-Za-z0-9\-._~:\/@!$&()*+,;=%\[\]]/.test(path)) {
      return 'That mint address has characters a mint address can\u2019t have. Check it and try again.';
    }
    var url;
    try { url = new URL(s); } catch (e) { return 'That mint address could not be read. Check it and try again.'; }
    if (url.username || url.password || url.search || url.hash) {
      return 'That\u2019s more than a mint address. Check it and try again.';
    }
    if (url.protocol === 'https:') return null;
    if (url.protocol === 'http:' && /\.onion$/i.test(url.hostname)) return null;
    return 'That mint address is not secure. Foxy needs https:// (or a .onion address over Tor).';
  }

  /* The mint lists as `canonicalMint` writes them now, each name once: run as the page opens. A host in another script
   * was kept as typed ("https://mint.bücher.example") until `canonicalMint` wrote it in punycode; the list then held the
   * mint twice, under both names, and the person's choices under the old one (review 2 of b19/till, R4). The saved mint
   * too. Nothing else is touched; a list that is already so is not written. */
  function mintListTidy() {
    [K.mints, K.mintsUsed, K.mintsChosen, K.mintsHidden, K.mintsReturned].forEach(function (key) {
      var l = load(key, null);
      if (!Array.isArray(l)) return;
      var out = [];
      l.forEach(function (u) { var c = typeof u === 'string' ? canonicalMint(u) : ''; if (c && out.indexOf(c) < 0) out.push(c); });
      if (out.length !== l.length || out.some(function (u, i) { return u !== l[i]; })) {
        save(key, out);
        console.log('[foxy] a mint list was written in its own spelling, each mint once');
      }
    });
    var at = load(K.mint, '');
    if (typeof at === 'string' && at && canonicalMint(at) !== at && /[^\x00-\x7f]/.test(at)) save(K.mint, canonicalMint(at));
  }

  /* The mints the person chose, as `canonicalMint` writes them: every mint the phone was saved on (a connect with
   * `remember` not false, which is where `K.mint` is written) and every one passed through the lock's gate for adding a
   * mint (the page's `mintGate`). A visit (a crossing, PAY FROM, MOVE TO YOUR MINT, a card's load at another mint) puts a
   * mint on the list (`rememberMint`) so the money left there shows, and does not choose it: adding it is asked. Seeded
   * once, from the list and the saved mint as they were before this record existed, so no mint already there starts to ask;
   * seeded before any write to the list (`rememberMint`), so a visit made after the upgrade is not seeded as chosen. */
  function mintsChosen() {
    var l = load(K.mintsChosen, null);
    if (Array.isArray(l)) return l;
    var seed = [];
    var seen = load(K.mints, []);
    (Array.isArray(seen) ? seen : []).concat([load(K.mint, '')]).forEach(function (u) {
      var c = canonicalMint(String(u || ''));
      if (c && seed.indexOf(c) < 0) seed.push(c);
    });
    save(K.mintsChosen, seed);
    return seed;
  }
  function chooseMint(url) {
    // never saved as chosen unless it is a mint address the wallet would use (`mintUrlProblem`)
    if (mintUrlProblem(url)) { console.warn('[foxy] a mint address that is not one was not saved as chosen'); return; }
    var c = canonicalMint(String(url || ''));
    if (!c) return;
    var l = mintsChosen();
    if (l.indexOf(c) < 0) save(K.mintsChosen, l.concat([c]));
    // chosen again (the gate, a switch, a transfer to it): a mint the keeper had removed is on the list again, the phone's own
    unhideMint(c);
    var back = mintsReturned();
    if (back.indexOf(c) >= 0) save(K.mintsReturned, back.filter(function (u) { return u !== c; }));
  }

  /* The removed mints money came back to (`K.mintsReturned`): shown, not chosen. */
  function mintsReturned() {
    var l = load(K.mintsReturned, []);
    return Array.isArray(l) ? l.filter(function (u) { return typeof u === 'string' && u; }) : [];
  }

  /* The mints the keeper removed (`K.mintsHidden`), as `canonicalMint` writes them. */
  function mintsHidden() {
    var l = load(K.mintsHidden, []);
    return Array.isArray(l) ? l.filter(function (u) { return typeof u === 'string' && u; }) : [];
  }
  function mintHidden(url) {
    var c = canonicalMint(String(url || ''));
    return !!c && mintsHidden().indexOf(c) >= 0;
  }
  /* Off the hidden record. `money`: because money landed in its pile, not because it was chosen: it shows as a mint
   * visited does (on the list, `K.mintsReturned`), and is the phone's own only once chosen through the gate. */
  function unhideMint(url, money) {
    var c = canonicalMint(String(url || ''));
    if (!c) return;
    var l = mintsHidden();
    if (l.indexOf(c) < 0) return;
    save(K.mintsHidden, l.filter(function (u) { return u !== c; }));
    if (money) {
      var back = mintsReturned();
      if (back.indexOf(c) < 0) save(K.mintsReturned, back.concat([c]));
      var seen = load(K.mints, []);
      if (!Array.isArray(seen)) seen = [];
      if (!seen.some(function (u) { return canonicalMint(String(u || '')) === c; })) save(K.mints, seen.concat([c]));
    }
    console.log('[foxy] ' + hostOf(c) + ' is on the mint list again' + (money ? ': money landed there' : ''));
  }

  function rememberMint(url) {
    mintsChosen();
    /* A mint the keeper removed stays hidden through a visit (a quote, a payment, PAY FROM): only choosing it or money landing
     * in its pile shows it again (`chooseMint`, `addProofs`). */
    var used = load(K.mintsUsed, []);
    if (!Array.isArray(used)) used = [];
    // whether this wallet has ever been on it, which is what the answer says
    var fresh = used.indexOf(canonicalMint(url)) < 0;
    if (fresh) save(K.mintsUsed, used.concat([canonicalMint(url)]));
    var seen = load(K.mints, []);
    if (!Array.isArray(seen)) seen = [];
    if (seen.indexOf(url) >= 0) return fresh;
    seen.push(url);
    save(K.mints, seen);
    console.log('[foxy] first time on', url, '\u2014 added to the mint list');
    return fresh;
  }

  /* Add only what is not already held.
   *
   * Import concatenated blindly, so the same backup imported twice doubled
   * the displayed balance — and the mint reports proofs it has never seen as
   * unspent, so the phantoms survived reconcile until a send failed on them.
   * Matched on secret, which is what the mint uses. Returns what was added. */
  /* Park the proofs a melt is holding, keyed by its quote.
   *
   * They are neither spent nor ours until the mint says which. Keeping them
   * here means the balance does not count them — the payment may go through —
   * and the sweep can give them back if it does not. */
  /* `unit`: the unit the melt is paid in, which is the unit of its pieces,
   * its amount, its reserve and its change (hard rule 3: a usd melt cut off
   * mid-flight must come back into the usd pile, never the sat one). `extra`:
   * more for the hold to carry. A swap between units writes { swap, mintRate }
   * beside it. A card's payment out of this phone names the card's hold its
   * pieces came from (`cardOut`, `card`, `cardHold`: 08a-flashcard.js), so that
   * a melt that did not go gives them back there, for the card, and one that
   * did says on its entry that it was paid from the card. */
  function holdMelt(quote, sent, bolt11, at, payee, splitFee, unit, extra) {
    var list = load(K.melting, []).filter(function (e) { return e.quote !== quote.quote; });
    var held = {
      quote: quote.quote,
      unit: unitOf(unit) || 'sat',
      amount: satsOf(quote.amount) || 0,
      feeReserve: satsOf(quote.fee_reserve) || 0,
      proofs: sent || [],
      // what the split before the melt cost in input fees, so the fee a later
      // settle logs is everything the payment cost beyond its amount
      splitFee: Number(splitFee) || 0,
      bolt11: bolt11 || '',
      // the lightning address it was fetched for, if any, lowercased for matching
      payee: payee ? String(payee).trim().toLowerCase() : undefined,
      at: Math.floor(Date.now() / 1000),
      mint: at || mintUrl,
      // the counter ranges the melt reserves for its change, filled in by
      // noteMeltOutputs as cashu-ts reserves them
      outputs: [],
    };
    var more = Object.assign({}, extra || {});
    if (more.swap) { held.swap = String(more.swap); held.mintRate = Number(more.mintRate) || undefined; }
    delete more.swap; delete more.mintRate;
    // what a card's payment carries (cardOut, card, cardHold), as it came; the fields above are not overwritten
    Object.keys(more).forEach(function (k) { if (!(k in held)) held[k] = more[k]; });
    list.push(held);
    /* A hold that could not be written throws, and the melt is not sent: a
     * payment in flight with no hold on disk is money a killed app forgets
     * (audit W6). pay gives the proofs back to the pile. */
    // (after the split that cut these pieces, which cannot be undone: the store's reserve answers a refusal, `mustSave`)
    mustSave(K.melting, list, true, true);
    console.log('[foxy] holding', formatAmount(sumProofs(sent || []), held.unit), 'against melt', quote.quote);
  }

  /* Counter reservations as cashu-ts reports them ({ keysetId, start, count }),
   * for as long as the returned function is not called. A wallet without the
   * event gives nothing, and the melt's change is then left for a restore. */
  function watchReserved(w, fn) {
    // a record is open on `w` from here until it is let go: its money requests may leave (`moneyGuarded`, 03-seed-counters-logs.js)
    var opened = recordOpen(w);
    try {
      if (w && w.on && typeof w.on.countersReserved === 'function') {
        var off = w.on.countersReserved(function (r) {
          if (r && r.keysetId && Number(r.count) > 0) {
            fn({ keysetId: String(r.keysetId), start: Number(r.start) || 0, count: Number(r.count) });
          }
        });
        return function () { opened(); if (typeof off === 'function') off(); };
      }
    } catch (e) {}
    return opened;
  }

  /* The change outputs a held melt reserved, written to its hold at once, so
   * a process that dies before the melt answers still knows them.
   *
   * Before the melt leaves, so a refusal is the melt's: answered with the
   * error (`unsent`), which the caller puts on the view the melt goes by
   * (`foxyRefuse`), and the melt is not sent. It is called from cashu-ts's
   * `countersReserved`, which swallows a throw, so the error is handed back
   * rather than thrown. It was `save`, and a refusal sent the melt with its
   * change named nowhere but the seed. Null when written. */
  function noteMeltOutputs(quoteId, ranges) {
    var list = load(K.melting, []);
    var found = false;
    list.forEach(function (e) {
      if (e && e.quote === quoteId) {
        e.outputs = ranges.map(function (r) { return { keysetId: r.keysetId, start: r.start, count: r.count }; });
        found = true;
      }
    });
    if (!found) return null;
    // (after the split, as the hold is: the reserve answers a refusal)
    try { mustSave(K.melting, list, true, true); } catch (e) { return e; }
    return null;
  }

  /* A write the request on `w` needed, refused: that request is not sent
   * (03-seed-counters-logs.js, `onLabel`). A wallet not on a circuit of its
   * own has no gate, and is told nothing. */
  function refuseOn(w, e) {
    if (!e) return;
    console.error('[foxy] a write needed before a request was refused; the request is not sent:', (e && e.message) || e);
    try { if (w && w.foxyCircuit) w.foxyRefuse = e; } catch (x) {}
  }

  /* Could a seed restore bring this proof back?
   *
   * Proofs this wallet minted use secrets derived from the seed and a
   * counter, and a restore re-derives them. A proof that arrived in an import
   * carries whatever secret its original wallet chose. There is no flag for
   * this, so it is inferred from shape: a derived secret is the hex of a
   * 32-byte hash, and a P2PK secret is a JSON array. Anything else is treated
   * as unrecoverable, which is the safe direction to be wrong in. */
  /* Could a seed restore bring this proof back?
   *
   * Answered from what was recorded when the proof arrived, not from what its
   * secret looks like. The shape test this replaced classified a proof
   * imported from another NUT-13 wallet as recoverable — its secret is 64 hex
   * characters like any other — when it was derived from a different seed and
   * could never be re-derived here.
   *
   * Anything not on the imported list was minted by this wallet against this
   * seed, and a restore rebuilds it. */
  function seedDerived(p, imported) {
    var sec = p && p.secret;
    if (typeof sec !== 'string') return false;
    var set = imported || importedSet();
    return !set[sec];
  }

  /* The change of a melt whose answer was lost, back from the seed.
   *
   * A melt that settles PAID on a later check returns its change as blind
   * signatures, and those cannot be unblinded without the outputs the lost
   * request made. They were deterministic, though, and the hold records the
   * counter ranges cashu-ts reserved for them (noteMeltOutputs). A restore of
   * just those ranges (NUT-09) gives the change back as proofs. Only what the
   * mint calls UNSPENT and this wallet does not already hold is returned.
   *
   * The recorded ranges, not "from the hold to now". That span also covered
   * every token sent after the hold, and a token not yet claimed restored as
   * UNSPENT "change": the balance grew by ecash already handed to someone, and
   * spending it broke their token. A hold with no recorded ranges — written
   * before they were kept — recovers nothing here; a seed restore finds its
   * change. */
  /* The ranges are restored by restoreRanges and filtered by liveUnheld
   * (04-lost-answers.js), which a lost claim and a lost swap use the same way. */
  function recoverMeltChange(w, outputs, at) {
    return restoreRanges(w, outputs, 'the change restore', 64).then(function (rows) {
      var found = [];
      rows.forEach(function (r) { found = found.concat(r.proofs); });
      if (!found.length) return [];
      return liveUnheld(w, found).then(function (live) {
        console.log('[foxy] melt change: restored', sumProofs(live), 'sats from counters',
          JSON.stringify(rows.map(function (r) { return r.range; })));
        return live;
      });
    });
  }

  /* The change of a held payment written before `outputs` was recorded.
   *
   * Such a hold has `counters`: the snapshot holdMelt took right after the
   * payment's split, immediately before meltProofsBolt11. Its change restored
   * nothing — the span "from the snapshot to now" it once used also covered
   * every token sent since. The range itself can be worked out, though, from
   * what cashu-ts does in prepareMelt (checked at 4.10.1 and again at 4.10.2,
   * whose prepareMelt diff touches no blank-count maths): when the inputs
   * exceed the quote
   * amount it makes NUT-08 blank outputs, max(bitlength(over - 1), 1) of them
   * (ceil(log2(over)), at least one), where `over` is the inputs less the
   * amount; on the wallet's bound keyset, since pay passes no keysetId; with
   * counters reserved right after the snapshot. So exactly that many, from
   * snap[keyset], on that keyset alone.
   *
   * Accepted only when the hold's inputs are all on that keyset (the split
   * made them there; one on another means the keyset has changed since and
   * the melt's cannot be told), the snapshot has a counter for it, and what is
   * restored — UNSPENT and held nowhere here — adds up to no more than the fee
   * reserve. Anything else is left for a seed restore and said so. */
  function legacyChangeCount(over) {
    var n = Math.floor(Number(over) || 0);
    if (n <= 0) return 0;
    return Math.max(n <= 1 ? 0 : (n - 1).toString(2).length, 1);
  }

  function recoverLegacyChange(w, entry) {
    var short = String(entry && entry.quote).slice(0, 12) + '…';
    var leave = function (why) {
      console.warn('[foxy] held payment', short, 'predates recorded change outputs: ' + why + '; a seed restore finds its change');
      return [];
    };
    if (!w || typeof w.restore !== 'function') return Promise.resolve(leave('this wallet cannot restore'));
    var ins = (entry.proofs || []).filter(function (p) { return p && p.secret; });
    var reserve = satsOf(entry.feeReserve) || 0;
    var count = legacyChangeCount(sumProofs(ins) - (satsOf(entry.amount) || 0));
    // inputs no more than the amount: the melt made no change outputs, and there is no change
    if (!count) return Promise.resolve([]);
    var id = null;
    try { id = w.keysetId; } catch (e) {}
    if (!id) return Promise.resolve(leave('no keyset is bound to tell which one the melt used'));
    if (!ins.length || ins.some(function (p) { return p.id !== id; })) {
      return Promise.resolve(leave('its inputs are not all on keyset ' + id + ', so the keyset its change went to cannot be told'));
    }
    var snap = entry.counters || {};
    var start = Number(snap[id]);
    if (snap[id] == null || !isFinite(start) || start < 0) {
      return Promise.resolve(leave('its counter snapshot has nothing for keyset ' + id));
    }
    var range = { keysetId: id, start: start, count: count };
    return restoreRanges(w, [range], 'the change restore', 64).then(function (rows) {
      var found = [];
      rows.forEach(function (r) { found = found.concat(r.proofs); });
      if (!found.length) return leave('nothing is signed at counters ' + start + '+' + count);
      return liveUnheld(w, found).then(function (live) {
        var got = sumProofs(live);
        if (!live.length) return [];
        if (got > reserve) {
          return leave('counters ' + start + '+' + count + ' hold ' + got + ' sats unspent, more than its ' + reserve + ' sat fee reserve');
        }
        console.log('[foxy] melt change: restored', got, 'sats from counters', JSON.stringify([range]), '(from the hold’s snapshot)');
        return live;
      });
    });
  }

  /* Proofs this wallet made, added once each: change, and anything restored
   * from this seed's counters.
   *
   * addNewProofs is for proofs from elsewhere and marks them imported, and
   * reconcile sets an imported proof aside when the mint calls it spent rather
   * than removing it. Change went in that way, so this wallet's own change,
   * spent later, sat in the quarantine as if nothing could rebuild it.
   * `restored` says the proofs came from a NUT-09 restore, which only a seeded
   * wallet can do; otherwise the wallet says whether it has the seed
   * (newWallet), and change from one without is marked, as before. */
  function addOwnProofs(list, url, w, unit, restored) {
    var held = {};
    proofs(url, unit).forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
    var fresh = [];
    (Array.isArray(list) ? list : []).forEach(function (p) {
      if (!p || !p.secret || held[p.secret]) return;
      held[p.secret] = true;
      fresh.push(p);
    });
    if (!fresh.length) return 0;
    addProofs(fresh, url, w, unit);
    if (!restored && !(w && w.foxySeeded)) markImported(fresh);
    return sumProofs(fresh);
  }

  function dropMelt(quoteId) {
    save(K.melting, load(K.melting, []).filter(function (e) { return e.quote !== quoteId; }));
    // (a swap into the seed's own that waited for this melt goes now, 08a-flashcard.js `cardReseedWake`)
    cardReseedWake();
  }
  /* Whether a hold really went. `save` can be refused, and anything that is
   * done once per hold — charging what its split cost — must not be done
   * again by the sweep that finds it still there. */
  function meltGone(quoteId) {
    return !load(K.melting, []).some(function (e) { return e && e.quote === quoteId; });
  }

  /* A proof, as the audit trail keeps it.
   *
   * The fields the mint needs and nothing else — no witness, no dleq. Those
   * are large, and none of them helps work out where money went. */
  function scrub(p) {
    if (!p) return null;
    return { amount: satsOf(p.amount) || 0, secret: p.secret, C: p.C, id: p.id };
  }

  function addNewProofs(list, url, w, unit) {
    var incoming = Array.isArray(list) ? list : [];
    var held = {};
    proofs(url, unit).forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
    var fresh = [];
    var seen = {};
    incoming.forEach(function (p) {
      if (!p || !p.secret || held[p.secret] || seen[p.secret]) return;
      seen[p.secret] = true;
      fresh.push(p);
    });
    var skipped = incoming.length - fresh.length;
    if (skipped > 0) console.log('[foxy] import: skipped', skipped, 'proof(s) already held');
    if (fresh.length) {
      addProofs(fresh, url, w, unit);
      /* These did not come from this seed.
       *
       * A proof minted here is recoverable — restore re-derives it — so
       * reconcile may delete it. One that arrived in an import was derived
       * from somebody else's seed, and no restore here will ever bring it
       * back, whatever its secret looks like. Recorded now, while it is a
       * fact rather than something to infer later. */
      markImported(fresh);
    }
    return sumProofs(fresh);
  }

  /* Secrets that arrived from elsewhere. */
  function importedSet() {
    var list = load(K.imported, []);
    var set = {};
    if (Array.isArray(list)) list.forEach(function (s) { set[s] = true; });
    // and a card's payment taken with no route, made from outputs with no counter until swapped into the seed's own (08a `cardFreeNote`)
    try { cardFreeHeld().forEach(function (s) { set[s] = true; }); } catch (e) {}
    return set;
  }

  function markImported(list) {
    var have = load(K.imported, []);
    if (!Array.isArray(have)) have = [];
    var seen = {};
    have.forEach(function (s) { seen[s] = true; });
    (list || []).forEach(function (p) {
      if (p && p.secret && !seen[p.secret]) { seen[p.secret] = true; have.push(p.secret); }
    });
    /* The list only needs to cover what is still held, so it cannot grow
     * forever — but held anywhere: every mint's pile, held melts and the
     * quarantine. Pruned against the connected mint alone, an import at one
     * mint forgot the imports held at every other, and a later reconcile there
     * deleted them as if the seed could bring them back. */
    var alive = {};
    everyHeldProof().forEach(function (p) { if (p && p.secret) alive[p.secret] = true; });
    save(K.imported, have.filter(function (s) { return alive[s]; }));
  }

  /* Every pile's key starts foxy.cashu.proofs. — the other units' piles
   * (<mint>@<unit>) included — so an import held in usd at one mint is still
   * "held" when an import at another prunes the list. */
  function everyHeldProof() {
    var out = [];
    try {
      for (var i = 0; i < FoxyStore.length; i++) {
        var key = FoxyStore.key(i);
        if (key && (key === K.proofs || key.indexOf(K.proofs + '.') === 0)) out = out.concat(load(key, []));
      }
    } catch (e) {}
    load(K.melting, []).forEach(function (m) { out = out.concat((m && m.proofs) || []); });
    // an on-chain payout keeps its proofs on its own record (16a-onchain.js)
    load(K.onchainOut, []).forEach(function (m) { out = out.concat((m && m.proofs) || []); });
    quarantineEntries().forEach(function (q) { out.push(q.proof); });
    // every piece held in K.held: a swap's, held until its lost answer is known (04-lost-answers.js), and a card's for its payment out of this phone
    heldRowProofs().forEach(function (p) { out.push(p); });
    // and an offline card payment's tail, held for its card out of the pile (08a2-offline-tail.js)
    cardTailHeldProofs().forEach(function (p) { out.push(p); });
    return out;
  }

  /* The pieces of every row of K.held, whatever it is held for: a swap whose answer was lost (`holdUnanswered`,
   * 04-lost-answers.js) and a card's payment out of this phone ('card out', 08a-flashcard.js). They are out of the pile and
   * not to be filed again, and their "imported" mark is kept while they are held.
   *
   * Only the card's rows were read here once (BKP-H2): a PUT IT BACK or a seed replaced while a swap's pieces were held
   * dropped their mark, and when the swap was let go and they were back in the pile, a later RESTORE that replaced the
   * words threw them out with the old seed's money. */
  function heldRowProofs() {
    var all = load(K.held, {}) || {}, out = [];
    Object.keys(all).forEach(function (id) {
      var h = all[id];
      if (h && Array.isArray(h.proofs)) out = out.concat(h.proofs);
    });
    return out;
  }

  /* Quarantine entries are { mint, proof }, with a unit when it is not sats.
   * Older ones were bare proofs, with no record of their mint. */
  function quarantineEntries() {
    return load(K.quarantine, []).map(function (e) {
      if (e && e.proof) return { mint: e.mint || '', proof: e.proof, unit: unitOf(e.unit) || 'sat' };
      return { mint: '', proof: e, unit: 'sat' };
    }).filter(function (e) { return e.proof && e.proof.secret; });
  }

  /* Imported proofs are checked by the mint before they count.
   *
   * Filed as they arrived, a crafted backup showed any balance it liked: a
   * mint reports a secret it has never seen as unspent, so reconcile never
   * caught it. With a mint connected they are swapped there first — the mint
   * verifies every signature, the proofs that come back are this wallet's own
   * and recoverable from its seed, and a forged backup is refused whole. A
   * DLEQ that does not verify is refused before asking. With no mint connected
   * the import is refused. */
  function importChecked(list) {
    var incoming = Array.isArray(list) ? list : [];
    var w = wallet && onCircuit(wallet);
    if (!w) return Promise.reject(new Error('Connect to the mint first, so it can check that ecash.'));
    // only a stand-in wallet without a swap (the tests) files them unchecked
    if (typeof w.receive !== 'function') return addNewProofs(incoming);
    assertRoute();
    // room for what the swaps write, or nothing is sent (`roomFor`)
    roomFor('small');
    var at = mintOf(w);
    var held = {};
    proofs(at).forEach(function (p) { if (p && p.secret) held[p.secret] = true; });
    var seen = {};
    var fresh = incoming.filter(function (p) {
      if (!p || !p.secret || held[p.secret] || seen[p.secret]) return false;
      seen[p.secret] = true;
      return true;
    });
    if (!fresh.length) return Promise.resolve(0);
    var audit = dleqAudit(w, fresh);
    if (audit.invalid) {
      return Promise.reject(new Error('That ecash\u2019s signatures do not match the keys ' + hostOf(at) +
        ' publishes, so none of it was imported.'));
    }
    /* Spent proofs are left out rather than sinking the whole import.
     *
     * One spent proof made the mint refuse the swap outright, so a backup that
     * was partly spent could not be imported at all. Asked first, only what the
     * mint calls UNSPENT is swapped, a hundred at a time. Locked proofs (a
     * NUT-10 spending condition) are left out too: this wallet holds no key
     * that could unlock them. */
    var locked = lockedProofs(fresh);
    if (locked.length) {
      fresh = fresh.filter(function (p) { return locked.indexOf(p) < 0; });
      console.log('[foxy] import: left out', sumProofs(locked), 'sats locked to a key or condition');
      if (!fresh.length) return Promise.reject(new Error(LOCKED));
    }
    return statesOf(w, fresh).then(function (states) {
      var live = fresh.filter(function (p, k) { return states[k] === 'UNSPENT'; });
      var skipped = sumProofs(fresh) - sumProofs(live);
      if (!live.length) throw new Error('The mint says that ecash has already been spent, so there was nothing to import.');
      var got = 0;
      var batches = [];
      for (var b = 0; b < live.length; b += 100) batches.push(live.slice(b, b + 100));
      return batches.reduce(function (chain, batch) {
        return chain.then(function () {
          var token = encodeToken(at, batch, 'sat');
          // its outputs on disk until the answer is in (swapGuard), and what they add up to
          // (`theirs`: the batch's pieces, asked about only after "outputs already signed" or "pending", `signedCheck`)
          var guard = swapGuard(w, 'import', { amount: sumProofs(batch), expect: sumProofs(batch) - swapFeeFor(w, batch), theirs: batch });
          return guard.run('import', function () {
            return w.receive(token);
          }).then(function (swapped) {
            addProofs(swapped, at, w);
            guard.done();
            got += sumProofs(swapped);
          }, function (e) {
            var why = FoxyWallet.reason(e);
            /* A swap never sent (a store too full for its record, `neverSent`) is said as that, and carries its marks: nothing
             * was asked of the mint, and it did not refuse anything. */
            if (e && e.unsent) {
              var none = /** @type {any} */ (new Error(got ? 'Imported ' + got + ' sats; the rest was not sent: ' + why : why));
              if (!got) none.unsent = true;
              if (e.storageFull) none.storageFull = true;
              throw none;
            }
            throw new Error(got
              ? 'Imported ' + got + ' sats; the mint would not accept the rest: ' + why
              : 'The mint would not accept that ecash, so none of it was imported: ' + why);
          });
        });
      }, Promise.resolve()).then(function () {
        console.log('[foxy] import: swapped', sumProofs(live), 'sats at the mint, received', got,
          skipped ? '(' + skipped + ' sats already spent, left out)' : '');
        return got;
      });
    });
  }

  function addProofs(list, url, w, unit) {
    if (!list || !list.length) return;
    setProofs(proofs(url, unit).concat(list), url, w, unit);
    // money landing at a mint the keeper removed (a take-back, a receive there): it shows again, not chosen (`unhideMint`)
    if (mintHidden(url)) unhideMint(url, true);
  }

  function sumProofs(list) {
    return (list || []).reduce(function (n, p) { return n + satsOf(p.amount); }, 0);
  }

  /* Where traffic goes.
   *
   * Foxy reaches the network through its own Tor. The native side owns that
   * state, pushes it here on every change, and routes every request by it: a
   * request it cannot send through Tor it refuses, unless the person using the
   * app chose to continue unprotected this session. Tor connecting clears that
   * choice, so the app moves onto Tor as soon as it can.
   *
   * This copy decides only whether to try. It is never what keeps a request
   * off the open internet — the native side does that, per request — so a copy
   * a moment out of date costs an error message, not a leak.
   *
   * It replaces vpnOk, pathOk, vpnRequired and FOXY_EMBEDDED_TOR: four answers
   * to one question, set in different places, which repeatedly disagreed. */
  var privacy = { tor: 'connecting', progress: 0, everUp: false, unprotected: false, transport: 'direct', orbot: 'none', firstSetup: false, offline: false, network: 'unknown' };

  function bridged() {
    return !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy);
  }

  function applyPrivacy(text) {
    var p = null;
    try { p = JSON.parse(String(text)); } catch (e) {}
    return FoxyWallet._privacy(p);
  }

  /* May a request be attempted right now? A boolean for the pollers, which
   * run on a timer and cannot let an exception propagate. */
  /* `offline` is deliberately not here.
   *
   * Working offline is the person saying "carry on without a network", which is
   * the opposite of `unprotected` — that one says "send my traffic in the
   * clear". Nothing may be sent while offline, so the route stays shut and every
   * request is refused exactly as it is now. What the flag changes is the gate,
   * which comes down, and the copy below, which stops blaming Tor for a state
   * the person chose. The two questions are independent and stay that way. */
  function routeOpen() {
    // a desktop browser or the tests: no native side, nothing to route through
    if (!bridged()) return true;
    /* No interface, no route, whatever Tor still believes.
     *
     * `tor === 'up'` is a circuit Foxy built, and it outlives the interface for
     * as long as Tor's own deadline takes to notice — up to forty-five seconds,
     * and longer if it never does. For that whole window this said the route was
     * open and every offline protection was off: `connect` reached for the
     * network instead of the keysets on file, a send tried to swap instead of
     * using pieces on hand, a payer kept a lock it could not make, and a
     * receiver recorded the net of an over-payment whose change it then could
     * not make — history saying it had been paid 2 while it held 4.
     *
     * The gate and `setOffline` already stopped believing that stale answer;
     * this is the third of the three, and the one that decides
     * whether money moves. Only a definite 'none' counts: 'unknown', before the
     * path monitor's first word, is not an accusation that the phone is off the
     * air. */
    if (privacy.network === 'none') return false;
    /* Working offline by the holder's choice is no route, even over a Tor that
     * is up: the wallet acts on what it holds until they say otherwise.
     * Going unprotected is the louder, deliberate act and wins over it. */
    if (privacy.offline && privacy.offlineChosen && !privacy.unprotected) return false;
    return privacy.tor === 'up' || privacy.unprotected;
  }

  /* When the route last opened, for the connection diary: a line as it opens or
   * shuts (`_privacy`), and one for how long after it the first request was
   * handed to the phone (`noteRequestLeft`), which is where a payment's seconds start once Foxy is
   * back. Times only: no mint, no path, nothing about a payment. */
  var routeOpenedAt = 0;
  var firstRequestSaid = true;

  function noteRouteChange(wasOpen) {
    var open = routeOpen();
    if (open === wasOpen || !bridged()) return;
    if (open) {
      routeOpenedAt = Date.now();
      firstRequestSaid = false;
      console.log('[foxy] tor gate: the route is open, ' + (privacy.tor === 'up' ? 'through Tor' : 'unprotected'));
    } else {
      routeOpenedAt = 0;
      firstRequestSaid = true;
      console.log('[foxy] tor gate: the route is shut, tor ' + privacy.tor + (privacy.network === 'none' ? ', no network' : ''));
    }
  }

  /* `circuit`: the request's circuit label, to say whether it rides the spare
   * (`spareRode`). `warm`: the spare's own opening, which is nobody's first
   * request and is not counted as one. */
  function noteRequestLeft(circuit, warm) {
    if (warm || firstRequestSaid || !routeOpenedAt) return;
    firstRequestSaid = true;
    var rode = spareRode(circuit);
    // handed to the phone, which may still hold it back (its own "[foxy] net:" line says whether it went out)
    console.log('[foxy] tor gate: the first request since the route opened was handed to the phone ' + (Date.now() - routeOpenedAt)
      + ' ms after it, on the warmed circuit: ' + (rode === 'ready' ? 'yes' : rode === 'opening' ? 'yes (still being opened)' : rode === 'failed' ? 'yes (taken being opened, and it failed)' : 'no'));
  }

  /* ---- a route that is on its way ------------------------------------------
   *
   * Foxy opens on the home screen and works offline until Tor is up, so for
   * the first seconds of a session the route is neither open nor absent: it
   * is coming. Every money step reads `routeOpen()` once and takes a branch,
   * and the branch for no route is a worse one where a route was two seconds
   * off: a payer drops the lock it was asked for, a receiver refuses plain
   * ecash or keeps an over-payment it could have made change for, a scanned
   * token gets the HIGH RISK card. The connection screen used to make people
   * sit those seconds out. Now the step itself does, for a few seconds at
   * most, and only while a connection really is being made.
   *
   * Coming means: a network under it, Tor at work on a circuit, and nobody
   * having chosen to go without Tor. No network is not coming, and neither is
   * a Tor that has stopped or given up: those take the offline branch at
   * once, as before. */
  var ROUTE_WAIT_MS = 6000;
  var routeWaiters = [];

  function routeComing() {
    if (!bridged() || routeOpen()) return false;
    if (privacy.network === 'none' || privacy.unprotected) return false;
    // the holder chose to wait for nothing: no connection is "on its way" for them
    if (privacy.offlineChosen) return false;
    return privacy.tor === 'connecting' || privacy.tor === 'stuck';
  }

  /* Resolves true the moment the route is open, false when it is not coming
   * or `ms` have gone by. Never rejects: what follows goes on either way, by
   * whatever the route then is. */
  function routeSoon(ms) {
    var wait = ms === undefined ? ROUTE_WAIT_MS : Math.max(0, Number(ms) || 0);
    /* A route, and a mint switched to that has not answered yet (`mintPendingNow`): the wait is for that mint, the
     * same few seconds, and true only once it has answered. */
    if (routeOpen() && mintPendingNow()) return mintPendingSoon(wait);
    if (routeOpen()) return Promise.resolve(true);
    if (!(wait > 0) || !routeComing()) return Promise.resolve(false);
    console.log('[foxy] a connection is on its way; waiting for it, ' + Math.round(wait / 1000) + 's at most');
    return new Promise(function (done) {
      var settled = false;
      var timer = null;
      var answer = function (open) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        routeWaiters = routeWaiters.filter(function (fn) { return fn !== answer; });
        done(!!open);
      };
      timer = setTimeout(function () { answer(false); }, wait);
      routeWaiters.push(answer);
    });
  }

  /* Every change of the route, from `_privacy` and `setOffline`. */
  function routeChanged() {
    if (!routeWaiters.length) return;
    var open = routeOpen();
    if (!open && routeComing()) return;
    routeWaiters.slice().forEach(function (fn) { fn(open); });
  }

  function assertRoute() {
    // storage from a newer Foxy: nothing that could change it runs (see the header)
    if (storageNewer) throw new Error(STORAGE_NEWER);
    if (routeOpen()) return;
    throw new Error(privacy.offline
      ? (routeComing() ? SECURING_REFUSAL : OFFLINE_REFUSAL)
      : privacy.everUp
        ? 'Tor is reconnecting. Try again in a moment.'
        : 'Foxy is still connecting to Tor.');
  }

  /* ---- a mint switched to and not heard from yet -----------------------------
   *
   * A switch took as long as the mint took to answer: its info and keysets over
   * Tor, a second or two from this session's answers and longer from none, with
   * the row saying CONNECTING… and the drawer open the whole while. Everything
   * the home screen shows of a mint is on this phone already: its pile, its
   * history, and its keysets from the last time (`mintCacheFor`), which is all a
   * wallet needs to be built (the offline launch builds one from nothing else).
   *
   * So a person's switch lands at once, on a wallet built from the keysets on
   * file, and the mint is asked behind it (11-routing.js, `connect` with
   * `lazy`). Until it answers this is the record of that, and what needs the
   * live mint waits for it or is refused in its words (`need`), as it would be
   * offline: nothing is asked of a mint on keysets it may have rotated away
   * from. What is local (the balance, history, pieces already on hand, ecash
   * locked to this phone checked by the keys on file) goes on as offline.
   *
   * Pending is a wallet, not a mint: the record holds the very wallet object
   * it was built as, and stops being true the moment anything else is
   * connected (a later switch, a visit), so a mint that answers after the
   * phone has gone elsewhere is let go rather than adopted over it. With no
   * keysets on file there is no wallet at all (`w` null): nothing is made at
   * that mint until its keys have come.
   *
   * { url, gen, w, since, noKeys, before, beforeUrl } */
  var mintPending = /** @type {any} */ (null);
  var mintPendingGen = 0;
  var mintPendingWaiters = /** @type {Function[]} */ ([]);
  // the last switch whose mint did not answer, for the shield's card: { url, why, at }
  var mintPendingLast = /** @type {any} */ (null);

  function mintPendingNow() {
    var c = mintPending;
    if (!c) return null;
    if (canonicalMint(mintUrl || '') !== c.url) return null;
    if (c.w ? wallet !== c.w : !!wallet) return null;
    return c;
  }

  /* The refusal, marked, so a screen can wait for the mint rather than spend a try (12-receive.js); and as one that
   * asked the mint nothing (`neverSent`), which it is, so whatever it stops puts back what it had set aside. */
  function mintPendingRefusal(c) {
    var e = /** @type {any} */ (new Error(c.failed
      ? hostOf(c.url) + ' is not answering yet, so this has to wait. Foxy keeps trying.'
      : 'Foxy is still connecting to ' + hostOf(c.url) + '. Try again in a moment.'));
    e.foxyConnecting = true;
    e.unsent = true;
    return e;
  }

  /* Resolves true the moment the mint pending answers, false if it does not within `ms` or will not. Never rejects. */
  function mintPendingSoon(ms) {
    var c = mintPendingNow();
    if (!c) return Promise.resolve(routeOpen());
    if (!(ms > 0) || c.failed) return Promise.resolve(false);
    return new Promise(function (done) {
      var settled = false;
      var answer = function (ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        mintPendingWaiters = mintPendingWaiters.filter(function (fn) { return fn !== answer; });
        done(!!ok);
      };
      var timer = setTimeout(function () { answer(false); }, ms);
      mintPendingWaiters.push(answer);
    });
  }

  /* The pending switch is over: its mint answered (`ok`), or the phone went elsewhere first (`superseded`, said to
   * nobody but the waiters), or a switch with no keys on file went back where it was (`back`). Once for each. */
  function mintPendingSettle(c, ok, why, extra) {
    if (!c || mintPending !== c) return;
    mintPending = null;
    var gone = !!(extra && extra.superseded);
    if (!gone) mintPendingLast = ok ? null : { url: c.url, why: String(why || ''), at: Date.now() };
    console.log('[foxy] switch: ' + hostOf(c.url) + (ok ? ' answered, ' + (Date.now() - c.since) + ' ms after the switch'
      : gone ? ' was left before it answered' : ' did not answer (' + (why || 'no reason given') + '); back on ' + hostOf(mintUrl)));
    mintPendingWaiters.slice().forEach(function (fn) { fn(!!ok); });
    if (!gone) mintPendingTell(c, !!ok, why, !!(extra && extra.back));
  }

  /* Its mint did not answer, and the phone stays on it, on the wallet from the keys on file, which is the offline
   * state: what needs the live mint is still refused, now in the words of why (`mintPendingRefusal`), until a connect
   * for real lands (the app's `connectForRealOnceOnline` tries again) or the phone goes elsewhere. `w`: the wallet
   * from the file in hand now, where a confirmation rebuilt it. */
  function mintPendingFail(c, why, w) {
    if (!c || mintPending !== c) return;
    if (w) c.w = w;
    c.failed = String(why || 'the mint did not answer');
    mintPendingLast = { url: c.url, why: c.failed, at: Date.now() };
    console.log('[foxy] switch: ' + hostOf(c.url) + ' did not answer (' + c.failed + '); still on it, from the keys on file');
    mintPendingWaiters.slice().forEach(function (fn) { fn(false); });
    mintPendingTell(c, false, c.failed, false);
  }

  function mintPendingTell(c, ok, why, back) {
    if (typeof FoxyWallet._onMintConnected !== 'function') return;
    try {
      FoxyWallet._onMintConnected({ url: c.url, ok: ok, why: ok ? '' : String(why || ''), back: back,
                                    noKeys: !!c.noKeys, ms: Date.now() - c.since, gen: c.gen });
    } catch (e) { console.warn('[foxy] the connected watcher:', e && e.message); }
  }

  /* A connect has just put `w` in hand at `u` (11-routing.js), built from the keys on file where `fromFile`: a switch
   * pending for another wallet is over. Answered, if this is its mint for real; not, if this is its mint from the
   * file again (the route went while it was asked); and left, if this is another mint. */
  function mintPendingReplaced(w, u, fromFile) {
    var c = mintPending;
    if (!c || c.w === w) return;
    if (canonicalMint(u || '') !== c.url) { mintPendingSettle(c, false, '', { superseded: true }); return; }
    if (!fromFile) { mintPendingSettle(c, true, ''); return; }
    /* From the file again with a route: a switch to this same mint made again, which has not been asked yet and is
     * pending in its own right, not a mint that did not answer (review p5). */
    if (routeOpen()) { mintPendingSettle(c, false, '', { superseded: true }); return; }
    var off = '';
    try { assertRoute(); } catch (eR) { off = (eR && eR.message) || String(eR); }
    mintPendingFail(c, off || 'the mint did not answer', w);
  }

  /* Is a step that would ask the mint to wait for one switched to (`routeSoon` waits for it)? Beside `routeComing`,
   * which is Tor on its way. */
  function mintComing() {
    return !!(routeOpen() && mintPendingNow());
  }

