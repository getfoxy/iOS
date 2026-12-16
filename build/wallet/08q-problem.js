  /* ---- REPORT A PROBLEM: the details bundle (Build 33; docs/PROBLEM-REPORTS.md) ---------------------------------------
   *
   * What a person sends us when something went wrong, only when they press SEND, and only what WHAT'S SENT showed them,
   * byte for byte: the page builds the bundle once (`problemBuild`), shows that exact text, and `problemSend` sends that
   * same text and nothing else (the phone's ProblemReports.swift checks it again and posts it over Tor to the beta
   * collector's onion, path /p).
   *
   * Every field is made here from an allowlist, never copied whole from a record: the app (build, iOS major, phone model,
   * the page's stamp, the language); where it came from (MENU, a payment, FIND LOST MONEY with its path and answers); the
   * person's few words; one payment's row, held to the fields below, with its proof references (the pieces' Ys, its
   * keysets, its payment hash, its quote id only once settled, else the quote's hash `qh`); what the person pasted, as
   * references only (a token's Ys, mint, unit and amount; an invoice's payment hash and amount; a transaction id); and
   * the money journal's help-safe window around it (08q-problem-journal.js, held to JOURNAL-API.md's help list again).
   *
   * Never: the words, any key, a piece's secret or signature, a token, an invoice, an unclaimed quote id, the balance,
   * contacts, notes the person typed on a payment. Held five ways: only listed fields are made (`problemRow`,
   * `problemJournalEntry`, `problemPasted`); every free text (the person's words, FIND LOST MONEY's answers) is held to
   * the recovery-words check (08q-problem-words.js `wordsHeld`, the help chat's own, run here so no screen can skip it),
   * any 64 hex characters in it that are not a transaction id or payment hash of this phone's own history are taken out
   * (`problemHexOut`: they could be a private key), and a key broken up across groups, lines or answers drops every free
   * text (`problemKeyHidden`); every string is scanned for the shapes of tokens, keys, invoices and
   * requests (`PROBLEM_NEVER`); and every string is checked against this phone's own secrets: its pieces' secrets and
   * signatures, its unclaimed quote ids, and every private key the page holds (old lock keys, NUT-20 quote keys, on-chain
   * claim keys, a till's keys: `problemForbidden`), and dropped where one is found. The keys the phone keeps in its
   * Keychain (the seed's lock keys, the Ecash ID's and Nostr keys) never reach the page, so they cannot be in a report;
   * the hex rule above is their guard if a person pastes one. `problemCheck` is the collector's own check (FoxyBeta
   * server/lib/problem.js `checkProblem`, the same reasons, held to the same test vectors), run on the exact text before
   * it is shown and again before it is sent; `problemClean` first makes every string pass it (no U+FFFD, no control
   * characters), so nothing the collector would refuse is ever shown.
   *
   * Each report gets a case code made here (FX- and six letters and digits), shown after sending and kept with its date
   * (`foxy.problems`, at most 50), so the person can quote it. A proof of work of 20 bits is made over the case code, in
   * slices, so a flood costs something (about a second on a Mac, a few on an older phone). It starts when the screen
   * opens (`problemPrepare`), so it is mostly done by the time the person has written their words.
   *
   * Replies (08r-problem-reply.js): each report gets a secret of its own (32 random bytes), kept beside its case code and
   * never sent in it; the report carries only the secret's hash `rk`, which the collector keeps with it. */
  var PROBLEM_MAX_BYTES = 65536;
  var PROBLEM_TEXT_MAX = 600;
  var PROBLEM_KEY = 'foxy.problems';
  // a case kept before its send (review L1) and never taken is dropped after this long
  var PROBLEM_PENDING_S = 86400;
  var PROBLEM_KEEP = 50;
  var PROBLEM_POW_BITS = 20;
  var PROBLEM_CODE_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  var PROBLEM_CODE_RE = /^FX-[0-9A-HJKMNP-TV-Z]{6}$/;
  var PROBLEM_FROM = { menu: 1, payment: 1, findlost: 1, chat: 1 };  // chat: ASK FOXY's "Report a problem" chip
  var PROBLEM_TOP = ['answers', 'app', 'case', 'from', 'journal', 'notes', 'pasted', 'path', 'payment', 'pow', 'rk', 'text', 'v'];
  var PROBLEM_APP = ['build', 'ios', 'lang', 'page', 'phone'];
  var PROBLEM_ROW = ['amt', 'dir', 'fail', 'fee', 'fp', 'h', 'k', 'ks', 'm', 'ph', 'pre', 'q', 'qh', 'set', 'st', 't', 'u',
    'why', 'yn', 'ys'];
  var PROBLEM_PASTED = ['amt', 'kind', 'm', 'ph', 'txid', 'u', 'yn', 'ys'];
  // JOURNAL-API.md, "Safe for a help request": the only fields a journal entry may carry here
  var PROBLEM_JOURNAL_FIELDS = ('i t k b op m u ys yn ks no rng bo q qh amt g try of ok st code det ms tries sigs state pre '
    + 'why open gap age n spent pending ver p err h dir set int fee what key jump off whole').split(' ');
  // fixed words for what the bundle had to leave out, so WHAT'S SENT can say so
  var PROBLEM_NOTES = { 'journal.none': 1, 'journal.cut': 1, 'payment.none': 1, 'text.cut': 1, 'removed': 1, 'pasted.hex': 1 };
  var PROBLEM_KINDS = { ln: 1, ecash: 1, onchain: 1, swap: 1, dng: 1, spent: 1, '': 1 };
  // `hex`: 64 hex characters pasted that are no transaction of this phone's own: their kind alone, never the characters
  var PROBLEM_PASTE_KINDS = { token: 1, invoice: 1, txid: 1, hex: 1, other: 1 };
  // what stands in a free text for 64 hex characters that are not sent (`problemHexOut`)
  var PROBLEM_HEX_OUT = '(64 hex characters, not sent)';
  // the shapes that never leave, anywhere in a bundle (the help chat's own list, 26x-help-chat.js `hcRefuse`)
  var PROBLEM_NEVER = [
    /cashu[AB][A-Za-z0-9_\-+/=]{20,}/, /creq[AB][A-Za-z0-9_\-+/=]{20,}/i, /nsec1[02-9ac-hj-np-z]{20,}/i,
    /ncryptsec1[02-9ac-hj-np-z]{20,}/i, /[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{50,}/i, /ln(bc|tb|bcrt)[0-9a-z]{30,}/i,
    /lnurl1[02-9ac-hj-np-z]{20,}/i, /lno1[02-9ac-hj-np-z]{20,}/i,
  ];
  var problemLast = null;
  // the case code and its proof of work, started when the screen opens (`problemPrepare`), used by the next build
  var problemReady = null;

  function problemOwn(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  // a word on a fixed list: a string first, so a list holding the word is not taken for it (the collector's Set.has; review L-a)
  function problemListed(o, k) { return typeof k === 'string' && problemOwn(o, k); }
  function problemInt(n) { var v = Math.round(Number(n)); return isFinite(v) ? v : null; }
  function problemHex(s, n) { return typeof s === 'string' && new RegExp('^[0-9a-f]{' + n + '}$').test(s.toLowerCase()); }
  function problemShort(s, most) {
    return typeof s === 'string' && s.length > 0 && s.length <= most && !/[\u0000-\u001f]/.test(s) ? s : null;
  }

  // keys sorted at every level, no spaces: the one text both sides make of a bundle
  function problemCanon(v) {
    if (Array.isArray(v)) return '[' + v.map(problemCanon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + problemCanon(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  // the claim quote's reference, as the journal writes it (JOURNAL-API.md `qh`): never the quote id itself
  function problemQuoteRef(id) {
    var W = typeof FoxyWallet !== 'undefined' ? FoxyWallet : null;
    if (W && typeof W.quoteRef === 'function') { try { var r = W.quoteRef(id); if (problemHex(r, 16)) return r; } catch (e) {} }
    return hexOf(sha256(Array.prototype.slice.call(new TextEncoder().encode('foxy-quote:' + String(id))))).slice(0, 16);
  }

  /* This phone's own secrets, for the last check: every piece's secret and signature in every pile and every list that
   * holds pieces, and every quote id not yet claimed. A string of the bundle holding one is dropped. */
  function problemForbidden() {
    var out = {};
    var add = function (s) { if (typeof s === 'string' && s.length >= 16) out[s] = true; };
    var problemWalk = function (v, depth) {
      if (!v || depth > 6) return;
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) problemWalk(v[i], depth + 1); return; }
      if (typeof v !== 'object') return;
      if (typeof v.secret === 'string') add(v.secret);
      if (typeof v.C === 'string') add(v.C);
      for (var k in v) if (problemOwn(v, k) && v[k] && typeof v[k] === 'object') problemWalk(v[k], depth + 1);
    };
    try { piles().forEach(function (p) { problemWalk(load(p.key, []), 0); }); } catch (e) {}
    [K.melting, K.held, K.quarantine, K.imported, K.unprovedAside, K.atRisk, K.outtok, K.move, K.carry, K.swaps].forEach(function (key) {
      try { problemWalk(load(key, null), 0); } catch (e) {}
    });
    [K.quotes, K.quotesOld].forEach(function (key) {
      var list = load(key, []);
      (Array.isArray(list) ? list : []).forEach(function (q) {
        if (typeof q === 'string') add(q);
        else if (q && typeof q === 'object') { add(q.quote); add(q.id); add(q.request); }
      });
    });
    // (Build 34 audit H8) every on-chain address's NUT-30 quote id (16a-onchain.js), claimed or not: it opens the address
    // and its deposits to whoever holds it
    (function () {
      var chain = load(K.onchain, []);
      (Array.isArray(chain) ? chain : []).forEach(function (a) { if (a && typeof a === 'object') add(a.quote); });
    })();
    /* (outside audit #2, H8) and, for defence in depth, the stores that hold a payment's secrets outside the piles: an
     * invoice made ready ahead (`foxy.cashu.prep.*`: its outputs' secrets `s` and blinding factors `r`, its signature), the
     * till's and the Ecash ID's outboxes, inboxes and offers, a bill being collected and a swap between the two units. Only
     * the values of secret-bearing fields (a proof's secret and C, a blinding factor, a witness, a signature, a private
     * key), and never one of the person's own row hashes or transaction ids (review of r2: a till sale's payment hash and
     * its journal's keyset ids stay in the report; a keyset id, a quote id or a plain id is never added). */
    var problemOwnRows = problemOwnHex();
    (load(K.log, []) || []).forEach(function (r) { if (r && typeof r.hash === 'string') problemOwnRows[r.hash.toLowerCase()] = true; });
    var PROBLEM_SECRET_FIELDS = ['secret', 'C', 'r', 'witness', 'sig', 'lsig', 'privkey', 'priv', 'sk', 'seckey', 'secretKey'];
    var problemDeep = function (v, depth, fields) {
      if (!v || depth > 8 || typeof v !== 'object') return;
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) problemDeep(v[i], depth + 1, fields); return; }
      fields.forEach(function (f) {
        var x = problemOwn(v, f) ? v[f] : null;
        if (typeof x === 'string' && !problemOwnRows[x.toLowerCase()]) add(x);
      });
      for (var k in v) if (problemOwn(v, k) && v[k] && typeof v[k] === 'object') problemDeep(v[k], depth + 1, fields);
    };
    [K.tillOutbox, K.tillInbox, K.cidOutbox, K.cidInbox, K.cidOffers, K.split, K.unitSwap].forEach(function (key) {
      try { problemDeep(load(key, null), 0, PROBLEM_SECRET_FIELDS); } catch (e) {}
    });
    try {
      for (var pi = 0; pi < FoxyStore.length; pi++) {
        var pk = FoxyStore.key(pi);
        // a prepared output's secret is `s` there
        if (pk && pk.indexOf('foxy.cashu.prep.') === 0) problemDeep(load(pk, null), 0, PROBLEM_SECRET_FIELDS.concat(['s']));
      }
    } catch (e) { /* a store that cannot be listed: the other layers still hold */ }
    // every report's reply secret (08r-problem-reply.js): never in a report, its own or another's
    problemCases().forEach(function (c) { add(c.k); });
    if (problemLast) add(problemLast.k);
    // a receive written before it was claimed is filed under its quote id
    (load(K.log, []) || []).forEach(function (r) {
      if (r && r.dir === 'in' && r.settled !== true && typeof r.hash === 'string') add(r.hash);
      if (r && r.dir === 'in' && typeof r.quote === 'string' && r.settled !== true) add(r.quote);
    });
    problemPageKeys().forEach(add);
    return out;
  }

  /* Every private key the page holds, in any record: a field named as one (`privkey`, `priv`, `sk`, `seckey`,
   * `secretKey`, `nsec`, or `key`) whose value is 64 hex characters (or an nsec). Old lock keys (`foxy.req.lockkeys`
   * rows' `key`), NUT-20 quote keys, on-chain claim keys, a till's keys. Only records whose text names such a field are
   * read. The seed's own keys, the Ecash ID's and Nostr's stay in the phone's Keychain and are never here. */
  var PROBLEM_KEY_FIELD = /"(privkey|priv|sk|seckey|secretKey|nsec|key)"\s*:\s*"/;
  function problemPageKeys() {
    var out = [];
    var problemKeyWalk = function (v, depth) {
      if (!v || depth > 8 || typeof v !== 'object') return;
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) problemKeyWalk(v[i], depth + 1); return; }
      for (var k in v) {
        if (!problemOwn(v, k)) continue;
        var x = v[k];
        if (typeof x === 'string' && /^(privkey|priv|sk|seckey|secretKey|nsec|key)$/.test(k)
          && (/^[0-9a-fA-F]{64}$/.test(x) || /^nsec1/.test(x))) { out.push(x); out.push(x.toLowerCase()); }
        else if (x && typeof x === 'object') problemKeyWalk(x, depth + 1);
      }
    };
    try {
      for (var i = 0; i < FoxyStore.length; i++) {
        var name = FoxyStore.key(i);
        var text = name ? FoxyStore.getItem(name) : null;
        if (typeof text !== 'string' || !PROBLEM_KEY_FIELD.test(text)) continue;
        try { problemKeyWalk(JSON.parse(text), 0); } catch (e) { /* not a record */ }
      }
    } catch (e) { /* a store that cannot be listed: the hex rule still holds */ }
    return out;
  }


  /* The transaction ids and payment hashes of this phone's own history, lower case: the only 64 hex characters a report
   * may carry from what a person typed or pasted. Read from the history, its notes, and the on-chain records. */
  function problemOwnHex() {
    var out = {};
    var problemHexAdd = function (v) {
      var h = typeof v === 'string' ? v.trim().toLowerCase().replace(/:\d+$/, '') : '';
      if (/^[0-9a-f]{64}$/.test(h)) out[h] = true;
    };
    var problemTxWalk = function (v, depth) {
      if (!v || depth > 6 || typeof v !== 'object') return;
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) problemTxWalk(v[i], depth + 1); return; }
      for (var k in v) {
        if (!problemOwn(v, k)) continue;
        if (k === 'txid' || k === 'outpoint') problemHexAdd(v[k]);
        else if (v[k] && typeof v[k] === 'object') problemTxWalk(v[k], depth + 1);
      }
    };
    var rows = load(K.log, []);
    (Array.isArray(rows) ? rows : []).forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      problemHexAdd(r.payHash);
      if (typeof r.bolt11 === 'string') { try { problemHexAdd(invoicePaymentHash(r.bolt11)); } catch (e) {} }
      problemTxWalk(r, 0);
    });
    [load('foxy.txmeta', {}), load(K.onchain, null), load(K.onchainOut, null)].forEach(function (v) { problemTxWalk(v, 0); });
    return out;
  }

  /* A key broken up (review R2): after the plain rule above, the free texts joined in order and made plain (NFKC, so
   * full-width digits are digits; invisible characters, spaces, line breaks, ":", "-" and "_" taken out) are searched
   * again. 'hex': 64 hex characters (or 0x and 64) that are not this phone's own transaction or payment hash, across
   * groups, lines, fields or answers; 'key': a Nostr secret, an extended private key or a WIF private key. '' when none. */
  var PROBLEM_KEY_SHAPES = [/nsec1[02-9ac-hj-np-z]{20,}/i, /ncryptsec1[02-9ac-hj-np-z]{20,}/i, /[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{50,}/i];
  var PROBLEM_WIF = /(^|[^1-9A-HJ-NP-Za-km-z])(?:5[HJK][1-9A-HJ-NP-Za-km-z]{49}|[KLc][1-9A-HJ-NP-Za-km-z]{51}|9[1-9A-HJ-NP-Za-km-z]{50})(?![1-9A-HJ-NP-Za-km-z])/;
  function problemKeyHidden(texts, own) {
    var plain = texts.map(function (x) {
      var t = String(x == null ? '' : x);
      try { t = t.normalize('NFKC'); } catch (e) { /* as it is */ }
      return t.replace(WORDS_INVISIBLE, '');
    });
    if (plain.some(function (t) { return PROBLEM_WIF.test(t); })) return 'key';
    var flat = plain.join('').replace(/[\s:\-_]+/g, '');
    if (PROBLEM_KEY_SHAPES.some(function (r) { return r.test(flat); })) return 'key';
    flat = flat.toLowerCase();
    Object.keys(own).forEach(function (h) { flat = flat.split(h).join('|'); });
    return /[0-9a-f]{64}/.test(flat) ? 'hex' : '';
  }

  // a free text with every run of 64 hex characters that is not this phone's own taken out (`PROBLEM_HEX_OUT`)
  function problemHexOut(s, own, said) {
    return String(s).replace(/[0-9a-fA-F]{64,}/g, function (h) {
      if (h.length === 64 && own[h.toLowerCase()]) return h.toLowerCase();
      said.removed = true;
      return PROBLEM_HEX_OUT;
    });
  }

  /* Every string of the bundle made to pass the collector's own rules: U+FFFD (a character that could not be read) and
   * every control character become a space, but in the person's words, where a line break and a tab stay. */
  function problemClean(v, keepLines) {
    if (typeof v === 'string') {
      return v.replace(/\uFFFD/g, ' ').replace(keepLines ? /[\u0000-\u0008\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ');
    }
    if (Array.isArray(v)) return v.map(function (x) { return problemClean(x, false); });
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { o[k] = problemClean(v[k], false); });
      return o;
    }
    return v;
  }

  function problemDirty(s, forbidden) {
    if (typeof s !== 'string') return false;
    for (var i = 0; i < PROBLEM_NEVER.length; i++) if (PROBLEM_NEVER[i].test(s)) return true;
    if (forbidden) for (var f in forbidden) if (s.indexOf(f) >= 0) return true;
    return false;
  }

  // every string in `v`, at any depth, that is dirty is taken out (a field dropped, an array's item dropped); `said` told
  function problemScrub(v, forbidden, said) {
    if (typeof v === 'string') return problemDirty(v, forbidden) ? (said.removed = true, undefined) : v;
    if (Array.isArray(v)) {
      var a = [];
      v.forEach(function (x) { var y = problemScrub(x, forbidden, said); if (y !== undefined) a.push(y); });
      return a;
    }
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) {
        if (problemDirty(k, forbidden)) { said.removed = true; return; }
        var y = problemScrub(v[k], forbidden, said);
        if (y !== undefined) o[k] = y;
      });
      return o;
    }
    return v;
  }

  function problemYs(list) {
    var ys = (Array.isArray(list) ? list : []).filter(function (y) { return problemHex(y, 66); })
      .map(function (y) { return y.toLowerCase(); });
    return ys.slice(0, 64);
  }

  // what kind of payment a history row is, in one fixed word
  function problemKind(r) {
    if (r.didNotGo === true) return 'dng';
    if (r.spentElsewhere === true) return 'spent';
    if (r.network === 'ON-CHAIN' || r.to === 'on chain') return 'onchain';
    if (problemHex(r.payHash, 64) || typeof r.bolt11 === 'string' || typeof r.preimage === 'string') return 'ln';
    if (typeof r.fp === 'string' && r.fp) return 'ecash';
    if (r.swapped === true || r.memo === 'swap') return 'swap';
    return '';
  }

  /* One history row, held to PROBLEM_ROW. The row's hash only where it cannot be an unclaimed quote id (a receive not
   * yet settled is filed under its quote id): else its reference `qh`. A quote id only once settled. */
  function problemRow(r) {
    if (!r || typeof r !== 'object') return null;
    var o = {};
    var t = problemInt(r.at);
    if (t !== null && t > 0) o.t = t > 1e11 ? Math.floor(t / 1000) : t;
    if (r.dir === 'in' || r.dir === 'out') o.dir = r.dir;
    var unit = typeof r.unit === 'string' && /^[a-z]{1,8}$/.test(r.unit) ? r.unit : 'sat';
    o.u = unit;
    var amt = problemInt(unit === 'sat' && r.sats != null ? r.sats : r.amount != null ? r.amount : r.sats);
    if (amt !== null) o.amt = Math.abs(amt);
    var fee = problemInt(unit === 'sat' ? r.feeSats : r.feeAmount != null ? r.feeAmount : r.feeSats);
    if (fee !== null && fee > 0) o.fee = fee;
    var m = problemShort(typeof r.mint === 'string' ? r.mint.replace(/\/+$/, '') : null, 200);
    if (m && /^https?:\/\/[^\s]+$/.test(m)) o.m = m;
    var st = problemShort(r.state, 24);
    if (st && /^[a-z_-]+$/i.test(st)) o.st = st.toLowerCase();
    o.set = r.settled === true;
    if (r.failed === true) o.fail = true;
    o.k = problemKind(r);
    var settledOk = r.settled === true && r.failed !== true;
    /* (Build 33 merge) An invoice's own row (NOT PAID YET, EXPIRED: b33/receive-keys, review L4) carries only its payment
     * hash: never its `inv-` hash nor a quote, not even as a reference, whatever the row holds. */
    var invRow = !!r.invoice;
    var hash = !invRow && typeof r.hash === 'string' ? r.hash : '';
    /* (Build 34 audit H8) An on-chain receive is filed under its NUT-30 quote id ('onchain-<quote>-<issued>'), and that
     * id, settled or not, lets anyone holding it ask the mint for the deposit address and every deposit to it, now and
     * later: such a row carries only its reference (`qh`), never its hash nor its quote. */
    var chainIn = r.dir === 'in' && (o.k === 'onchain' || /^onchain-/.test(hash));
    if (hash && hash.length <= 120) {
      // a receive is filed in the journal by its reference (`qh`) either way; its hash itself only once claimed
      if (r.dir === 'in') o.qh = problemQuoteRef(hash);
      if (r.dir !== 'in' || (settledOk && !chainIn)) o.h = hash;
    }
    // a melt's quote id is no bearer (JOURNAL-API.md): kept as it is; a claim's only once claimed
    var q = !invRow && typeof r.quote === 'string' ? r.quote : '';
    if (q && q.length <= 120) {
      if (r.dir === 'out' || (settledOk && !chainIn)) o.q = q;
      else if (!(chainIn && o.qh)) o.qh = problemQuoteRef(q);
    }
    var ph = typeof r.payHash === 'string' ? r.payHash.toLowerCase() : '';
    if (!problemHex(ph, 64) && typeof r.bolt11 === 'string') ph = invoicePaymentHash(r.bolt11);
    if (problemHex(ph, 64)) o.ph = ph;
    if (o.k === 'ln') o.pre = typeof r.preimage === 'string' && problemHex(r.preimage, 64);
    if (typeof r.fp === 'string' && /^[0-9a-z]{14}$/.test(r.fp)) o.fp = r.fp;
    var ys = problemYs(r.ys);
    if (ys.length) { o.ys = ys; o.yn = Array.isArray(r.ys) ? r.ys.length : ys.length; }
    var ks = (Array.isArray(r.keysets) ? r.keysets : typeof r.keyset === 'string' ? [r.keyset] : [])
      .filter(function (k) { return typeof k === 'string' && /^[0-9a-f]{16}$|^[0-9a-f]{66}$/.test(k); }).slice(0, 8);
    if (ks.length) o.ks = ks;
    var why = typeof r.whyCode === 'string' ? r.whyCode : '';
    if (/^[a-z_-]{1,24}$/.test(why)) o.why = why;
    return o;
  }

  // one journal entry, held to JOURNAL-API.md's help list; anything shaped otherwise is left out
  var PROBLEM_JOURNAL_SNAP = { i: 1, t: 1, k: 1, b: 1, m: 1, u: 1, why: 1, off: 1, whole: 1 };
  function problemJournalEntry(e) {
    if (!e || typeof e !== 'object') return null;
    var o = {};
    // a snapshot and the books check keep no balance: only whether the books add up (JOURNAL-API.md)
    var snap = e.k === 'snap' || e.k === 'books';
    PROBLEM_JOURNAL_FIELDS.forEach(function (k) {
      if (snap && !PROBLEM_JOURNAL_SNAP[k]) return;
      if (!problemOwn(e, k)) return;
      var v = e[k];
      if (typeof v === 'number') { if (isFinite(v)) o[k] = v; return; }
      if (typeof v === 'boolean') { o[k] = v; return; }
      if (typeof v === 'string') { if (v.length <= 200) o[k] = v; return; }
      if (Array.isArray(v)) {
        var a = v.slice(0, 256).filter(function (x) {
          if (typeof x === 'number') return isFinite(x);
          if (typeof x === 'string') return x.length <= 80;
          // a counter range { k, s, n }
          return !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(function (kk) {
            return (kk === 'k' || kk === 's' || kk === 'n') && (typeof x[kk] === 'number' || (typeof x[kk] === 'string' && x[kk].length <= 80));
          });
        });
        o[k] = a;
      }
    });
    return typeof o.i === 'number' || typeof o.k === 'string' ? o : null;
  }

  /* What the person pasted in FIND LOST MONEY, as references only: a token's Ys (never its secrets), mint, unit and
   * amount; an invoice's payment hash and amount (never the invoice); a transaction id. Anything else: its kind alone. */
  function problemPasted(p, own) {
    if (p == null || p === '') return null;
    own = own || {};
    var text = typeof p === 'string' ? p : (p && typeof p.text === 'string') ? p.text : '';
    var given = p && typeof p === 'object' ? p : {};
    var t = String(text || '').trim();
    var out = { kind: 'other' };
    var tok = '';
    try { tok = t ? FoxyWallet.unwrap(t) : ''; } catch (e) { tok = ''; }
    if (/^cashu[AB]/.test(tok)) {
      out.kind = 'token';
      try {
        var meta = window.CashuTS.getTokenMetadata(tok);
        var m = meta && typeof meta.mint === 'string' ? meta.mint.replace(/\/+$/, '') : '';
        if (/^https?:\/\/[^\s]{1,190}$/.test(m)) out.m = m;
        if (meta && typeof meta.unit === 'string' && /^[a-z]{1,8}$/.test(meta.unit)) out.u = meta.unit;
        var pieces = piecesOfText(tok);
        var sum = 0;
        var problemPieceWorth = function (pr) {
          var a = pr && pr.amount;
          return (a && typeof a.toNumber === 'function' ? a.toNumber() : typeof a === 'number' ? a : 0) || 0;
        };
        out.ys = pieces.slice(0, 64).map(function (pr) {
          sum += problemPieceWorth(pr);
          return String(window.CashuTS.hashToCurve(new TextEncoder().encode(String(pr.secret))).toHex(true)).toLowerCase();
        }).filter(function (y) { return problemHex(y, 66); });
        pieces.slice(64).forEach(function (pr) { sum += problemPieceWorth(pr); });
        out.yn = pieces.length;
        if (sum > 0) out.amt = sum;
      } catch (e) { /* a token we cannot read: its kind alone */ }
      return out;
    }
    var inv = t.toLowerCase().replace(/^lightning:/, '');
    if (/^ln(bc|tb|bcrt)[0-9a-z]+$/.test(inv)) {
      out.kind = 'invoice';
      var ph = invoicePaymentHash(inv);
      if (problemHex(ph, 64)) out.ph = ph;
      try {
        var a = problemInt(FoxyWallet.amountOf(inv));
        if (a !== null && a > 0) out.amt = a;
      } catch (e) {}
      return out;
    }
    // 64 hex characters: a transaction id of this phone's own history goes as itself; anything else could be a private
    // key, so only its kind goes ('hex', and WHAT'S SENT says it was not sent)
    var bare = t.toLowerCase().replace(/:\d+$/, '');
    if (problemHex(bare, 64)) {
      if (own[bare]) { out.kind = 'txid'; out.txid = bare; } else out.kind = 'hex';
      return out;
    }
    // a caller that already read it (FIND LOST MONEY): only the reference fields, each held to its shape
    if (PROBLEM_PASTE_KINDS[given.kind]) out.kind = given.kind;
    if (problemHex(given.ph, 64)) out.ph = given.ph.toLowerCase();
    var gt = typeof given.txid === 'string' ? given.txid.toLowerCase().replace(/:\d+$/, '') : '';
    var gh = typeof given.hex === 'string' ? given.hex.toLowerCase().replace(/:\d+$/, '') : '';
    if (problemHex(gt, 64) || problemHex(gh, 64)) {
      var hx = problemHex(gt, 64) ? gt : gh;
      if (own[hx]) { out.kind = 'txid'; out.txid = hx; } else { out.kind = 'hex'; delete out.ph; }
    } else if (out.kind === 'txid') out.kind = 'other';
    var gy = problemYs(given.ys);
    if (gy.length) { out.ys = gy; out.yn = gy.length; }
    return out;
  }

  // FIND LOST MONEY's path: fixed step names only
  function problemPath(path) {
    return (Array.isArray(path) ? path : []).filter(function (s) {
      return typeof s === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,59}$/.test(s);
    }).slice(0, 12);
  }
  function problemAnswers(answers) {
    var out = {};
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return out;
    Object.keys(answers).filter(function (k) { return /^[a-z0-9_.-]{1,40}$/.test(k); }).slice(0, 12).forEach(function (k) {
      var v = answers[k];
      if (typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'number' && isFinite(v)) out[k] = v;
      else if (typeof v === 'string' && v.length <= 120 && !/[\u0000-\u001f]/.test(v)) out[k] = v;
    });
    return out;
  }

  function problemApp(info) {
    var i = info && typeof info === 'object' ? info : {};
    var problemDigits = function (s, most) { s = String(s == null ? '' : s); return new RegExp('^[0-9]{1,' + most + '}$').test(s) ? s : 'other'; };
    var phone = String(i.phone || '');
    var lang = '';
    try { lang = String((window.FoxyI18n && window.FoxyI18n.lang && window.FoxyI18n.lang()) || 'en'); } catch (e) { lang = 'en'; }
    var stamp = typeof FoxyWallet !== 'undefined' && FoxyWallet && typeof FoxyWallet.buildStamp === 'string' ? FoxyWallet.buildStamp : '';
    return {
      build: problemDigits(i.build, 6), ios: problemDigits(i.ios, 2),
      phone: phone === 'simulator' || /^(iPhone|iPad|iPod)[0-9]{1,2},[0-9]{1,2}$/.test(phone) ? phone : 'other',
      page: /^[0-9a-f]{8}/.test(stamp) ? stamp.slice(0, 8) : 'other',
      lang: /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang) ? lang : 'other',
    };
  }

  function problemCode() {
    var b = new Uint8Array(6);
    window.crypto.getRandomValues(b);
    return 'FX-' + Array.prototype.map.call(b, function (x) { return PROBLEM_CODE_CHARS.charAt(x % 32); }).join('');
  }

  function problemZeroBits(bytes) {
    var bits = 0;
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0) { bits += 8; continue; }
      var x = bytes[i];
      while (!(x & 0x80)) { bits += 1; x <<= 1; }
      break;
    }
    return bits;
  }
  function problemPowHolds(code, pow) {
    if (!/^[0-9]{1,10}$/.test(String(pow))) return false;
    var h = sha256(Array.prototype.slice.call(new TextEncoder().encode('foxy-problem-1:' + code + ':' + pow)));
    return problemZeroBits(h) >= PROBLEM_POW_BITS;
  }
  /* The case code and its proof of work, started ahead: REPORT A PROBLEM calls this as it opens, so the work (about a
   * million hashes) runs while the person writes. The next `problemBuild` takes it; a report that has been sent, or
   * tried, never reuses its code. */
  function problemPrepare() {
    if (!problemReady) {
      var code = problemCode();
      problemReady = { code: code, pow: problemPow(code) };
    }
    return problemReady;
  }

  // the proof of work, in slices of a few thousand tries, so the screen keeps moving
  function problemPow(code) {
    return new Promise(function (ok) {
      var n = 0;
      var problemPowSlice = function () {
        for (var k = 0; k < 3000; k++, n++) if (problemPowHolds(code, n)) { ok(String(n)); return; }
        setTimeout(problemPowSlice, 0);
      };
      problemPowSlice();
    });
  }

  /* The exact text's own check: the collector's `checkProblem` (FoxyBeta server/lib/problem.js), rule for rule and in its
   * order, with its reasons ('size', 'bytes', 'json', 'keys', 'value', 'secret', 'pow'); '' where it holds. Both sides run
   * the same test vectors (tests/fixtures/problem-vectors.json, the collector's test/fixtures/problem-vectors.json). */
  function problemShortOk(s, most) { return typeof s === 'string' && s.length <= most && !/[\u0000-\u001f]/.test(s); }
  function problemNum(n) { return typeof n === 'number' && isFinite(n); }
  function problemIsObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function problemOnly(o, list) { return problemIsObj(o) && Object.keys(o).every(function (k) { return list.indexOf(k) >= 0; }); }
  function problemHexLc(s, n) { return typeof s === 'string' && new RegExp('^[0-9a-f]{' + n + '}$').test(s); }
  function problemRowOk(r) {
    if (!problemOnly(r, PROBLEM_ROW)) return false;
    if (problemOwn(r, 'k') && !problemListed(PROBLEM_KINDS, r.k)) return false;
    return Object.keys(r).every(function (k) {
      var v = r[k];
      if (['amt', 'fee', 't', 'yn'].indexOf(k) >= 0) return problemNum(v);
      if (['set', 'fail', 'pre'].indexOf(k) >= 0) return typeof v === 'boolean';
      if (['dir', 'u', 'st', 'why', 'k', 'fp', 'qh'].indexOf(k) >= 0) return problemShortOk(v, 24);
      if (['h', 'q', 'm'].indexOf(k) >= 0) return problemShortOk(v, 200);
      if (k === 'ph') return problemHexLc(v, 64);
      if (k === 'ys') return Array.isArray(v) && v.length <= 64 && v.every(function (y) { return problemHexLc(y, 66); });
      if (k === 'ks') return Array.isArray(v) && v.length <= 8 && v.every(function (y) { return problemShortOk(y, 66); });
      return true;
    });
  }
  function problemPastedOk(p) {
    if (!problemOnly(p, PROBLEM_PASTED) || !problemListed(PROBLEM_PASTE_KINDS, p.kind)) return false;
    if (problemOwn(p, 'ph') && !problemHexLc(p.ph, 64)) return false;
    if (problemOwn(p, 'txid') && !problemHexLc(p.txid, 64)) return false;
    if (problemOwn(p, 'ys') && !(Array.isArray(p.ys) && p.ys.length <= 64 && p.ys.every(function (y) { return problemHexLc(y, 66); }))) return false;
    if ((problemOwn(p, 'amt') && !problemNum(p.amt)) || (problemOwn(p, 'yn') && !problemNum(p.yn))) return false;
    if ((problemOwn(p, 'm') && !problemShortOk(p.m, 200)) || (problemOwn(p, 'u') && !problemShortOk(p.u, 8))) return false;
    return true;
  }
  function problemEntryValueOk(v) {
    if (problemNum(v) || typeof v === 'boolean') return true;
    if (typeof v === 'string') return v.length <= 200;
    if (Array.isArray(v)) {
      return v.length <= 256 && v.every(function (x) {
        return problemNum(x) || (typeof x === 'string' && x.length <= 80) || (problemIsObj(x) && Object.keys(x).every(function (k) {
          return ['k', 's', 'n'].indexOf(k) >= 0 && (problemNum(x[k]) || problemShortOk(x[k], 80));
        }));
      });
    }
    return false;
  }
  function problemJournalOk(j) {
    if (!problemOnly(j, ['b', 'entries', 'from', 'to', 'v']) || j.v !== 1 || !Array.isArray(j.entries)) return false;
    if (!problemNum(j.from) || !problemNum(j.to) || !problemShortOk(j.b, 16)) return false;
    return j.entries.every(function (e) {
      return problemOnly(e, PROBLEM_JOURNAL_FIELDS) && Object.keys(e).every(function (k) { return problemEntryValueOk(e[k]); });
    });
  }
  function problemCheck(body) {
    if (typeof body !== 'string') return 'size';
    var bytes = new TextEncoder().encode(body);
    if (bytes.length < 2 || bytes.length > PROBLEM_MAX_BYTES) return 'size';
    // a lone surrogate is no UTF-8 (the collector reads it back as U+FFFD); and U+FFFD itself is refused
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/.test(body) || body.indexOf('�') >= 0) return 'bytes';
    var o;
    try { o = JSON.parse(body); } catch (e) { return 'json'; }
    if (!problemIsObj(o) || problemCanon(o) !== body) return 'json';
    if (!problemOnly(o, PROBLEM_TOP) || PROBLEM_TOP.some(function (k) { return !problemOwn(o, k); })) return 'keys';
    if (o.v !== 1 || !PROBLEM_CODE_RE.test(o.case) || !problemListed(PROBLEM_FROM, o.from) || typeof o.text !== 'string'
      || !problemShortOk(o.text.replace(/[\n\t]/g, ' '), PROBLEM_TEXT_MAX)) return 'value';
    if (!problemHexLc(o.rk, 64)) return 'value';
    if (!problemOnly(o.app, PROBLEM_APP) || !Object.keys(o.app).every(function (k) {
      return typeof o.app[k] === 'string' && /^[A-Za-z0-9,.-]{1,24}$/.test(o.app[k]);
    })) return 'value';
    if (!Array.isArray(o.path) || o.path.length > 12 || !o.path.every(function (s) {
      return typeof s === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,59}$/.test(s);
    })) return 'value';
    if (!problemIsObj(o.answers) || Object.keys(o.answers).length > 12 || !Object.keys(o.answers).every(function (k) {
      var v = o.answers[k];
      return /^[a-z0-9_.-]{1,40}$/.test(k) && (typeof v === 'boolean' || problemNum(v) || problemShortOk(v, 120));
    })) return 'value';
    if (!Array.isArray(o.notes) || !o.notes.every(function (n) { return problemListed(PROBLEM_NOTES, n); })) return 'value';
    if (o.payment !== null && !problemRowOk(o.payment)) return 'value';
    if (o.pasted !== null && !problemPastedOk(o.pasted)) return 'value';
    if (o.journal !== null && !problemJournalOk(o.journal)) return 'value';
    if (PROBLEM_NEVER.some(function (r) { return r.test(body); })) return 'secret';
    if (!problemPowHolds(o.case, o.pow)) return 'pow';
    return '';
  }

  /* The bundle, built once and shown as it is. `opts`: { text, from, path, answers, pasted, historyRowId }; `info`: the
   * phone's { build, ios, phone } (`problemReport` 'info'). Resolves { body, code, notes } and remembers the body, the
   * only text `problemSend` will send. */
  function problemBuild(opts, info) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var now = Date.now();
    var notes = {};
    var rowId = typeof o.historyRowId === 'string' && o.historyRowId ? o.historyRowId : '';
    var row = null;
    if (rowId) {
      var list = load(K.log, []);
      for (var i = 0; i < (Array.isArray(list) ? list.length : 0); i++) if (list[i] && list[i].hash === rowId) { row = list[i]; break; }
      if (!row) notes['payment.none'] = true;
    }
    var from = problemListed(PROBLEM_FROM, o.from) ? o.from : rowId ? 'payment' : 'menu';
    var text = String(o.text == null ? '' : o.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
    if (text.length > PROBLEM_TEXT_MAX) { text = text.slice(0, PROBLEM_TEXT_MAX); notes['text.cut'] = true; }
    var ready = problemPrepare();
    problemReady = null;
    var code = ready.code;
    // the reply's secret, kept on SEND; the report carries only its hash
    var reply = problemReplySecret();
    var payment = row ? problemRow(row) : null;
    // the journal around the payment (its hash, and the payment's own quote where the hash is not one), or the last half hour
    /* (Build 34) `basic`: ASK FOXY's first report, more private than Build 33's: the person's words, what it is about and
     * the app line (build, iOS, model), with a payment's row only where it was made from that payment. No money journal:
     * the team asks for it later, and the person sees it and says yes or no (08s-help.js). */
    var basic = o.basic === true;
    return Promise.all([basic ? null : problemJournalWindow(row ? row.hash : '', now), ready.pow]).then(function (got) {
      var win = got[0];
      var journal = null;
      if (win) {
        journal = { v: 1, from: win.from, to: win.to, b: /^[0-9a-f]{1,16}$/.test(win.b) ? win.b : '',
          entries: /** @type {any[]} */ (win.entries.map(problemJournalEntry).filter(Boolean)) };
      } else if (!basic) notes['journal.none'] = true;
      var forbidden = problemForbidden();
      forbidden[reply.k] = true;
      var said = {};
      var own = problemOwnHex();
      /* The free texts, whatever screen made them: recovery words (08q-problem-words.js `wordsHeld`, alone or across
       * the person's words and the answers together) are never sent; 64 hex characters that are not this phone's own
       * transaction or payment hash are taken out; and a key broken up across groups, lines or answers
       * (`problemKeyHidden`) means none of the free texts is sent, and WHAT'S SENT says it could be a key. */
      var answers = problemAnswers(o.answers);
      var strings = function () { return Object.keys(answers).filter(function (k) { return typeof answers[k] === 'string'; }); };
      var dropTexts = function () { text = ''; strings().forEach(function (k) { delete answers[k]; }); };
      strings().forEach(function (k) {
        if (wordsHeld(answers[k])) { delete answers[k]; said.removed = true; return; }
        answers[k] = problemHexOut(answers[k], own, said);
      });
      if (wordsHeld(text)) { text = ''; said.removed = true; }
      if (wordsHeld([text].concat(strings().map(function (k) { return answers[k]; })).join(' '))) { dropTexts(); said.removed = true; }
      text = problemHexOut(text, own, said);
      var hidden = problemKeyHidden([text].concat(strings().map(function (k) { return answers[k]; })), own);
      if (hidden === 'hex') { dropTexts(); notes['pasted.hex'] = true; } else if (hidden === 'key') { dropTexts(); said.removed = true; }
      if (text.length > PROBLEM_TEXT_MAX) { text = text.slice(0, PROBLEM_TEXT_MAX); notes['text.cut'] = true; }
      var pasted = problemPasted(o.pasted, own);
      if (pasted && pasted.kind === 'hex') notes['pasted.hex'] = true;
      var b = {
        v: 1, case: code, pow: got[1], rk: reply.rk, app: problemApp(info), from: from, text: text,
        path: problemPath(o.path), answers: answers, pasted: pasted,
        payment: payment, journal: journal, notes: /** @type {string[]} */ ([]),
      };
      b = problemScrub(b, forbidden, said);
      // every string made to pass the collector's own rules (U+FFFD and control characters out), the words with their lines
      var keepText = b.text;
      b = problemClean(b, false);
      if (typeof keepText === 'string') b.text = problemClean(keepText, true);
      if (said.removed) notes.removed = true;
      // the scrub may have left a field out: put the bundle's own fields back as nothing
      ['payment', 'pasted', 'journal'].forEach(function (k) { if (!problemOwn(b, k)) b[k] = null; });
      if (typeof b.text !== 'string') b.text = '';
      var problemSizeNow = function () { b.notes = Object.keys(notes).sort(); return new TextEncoder().encode(problemCanon(b)).length; };
      // too large: the journal's entries farthest from the payment (or the oldest) go first
      if (problemSizeNow() > PROBLEM_MAX_BYTES && b.journal && b.journal.entries.length) {
        var mid = row && Number(row.at) ? (Number(row.at) > 1e11 ? Number(row.at) : Number(row.at) * 1000) : now;
        var es = b.journal.entries.slice().sort(function (x, y) { return Math.abs((x.t || 0) - mid) - Math.abs((y.t || 0) - mid); });
        notes['journal.cut'] = true;
        while (es.length && problemSizeNow() > PROBLEM_MAX_BYTES) {
          es = es.slice(0, Math.floor(es.length * 0.8));
          b.journal.entries = es.slice().sort(function (x, y) { return (x.i || 0) - (y.i || 0); });
        }
      }
      problemSizeNow();
      var body = problemCanon(b);
      var why = problemCheck(body);
      if (why) throw new Error('This report could not be made (' + why + ').');
      problemLast = { body: body, code: code, k: reply.k };
      return { body: body, code: code, notes: b.notes.slice(), bytes: new TextEncoder().encode(body).length };
    });
  }

  function problemCases() {
    var l = load(PROBLEM_KEY, []);
    return (Array.isArray(l) ? l : []).filter(function (c) {
      return c && PROBLEM_CODE_RE.test(c.c) && typeof c.t === 'number';
    }).slice(-PROBLEM_KEEP);
  }

  /* Sends the text WHAT'S SENT showed, and only that: a text this page did not just build is refused. The phone checks
   * it again and posts it over Tor (FoxyBridge+Problem.swift).
   *
   * The case is kept before it goes, as pending (`p`), with its reply secret (review L1): a report the collector took
   * while the phone lost the answer (the app killed, the wait ended) keeps its secret, so its reply can still be read.
   * On the collector's yes the case code is shown with its date (`p` gone); on a clear no it is dropped; with no answer
   * it stays pending, out of the list, and a pending case is dropped a day on (`problemPendingTidy`). Sent again (the
   * same text), the same case and secret are kept. */
  // (review of b33/ux1, L3) the send that is out: a second SEND of the same report while it is out is that same send,
  // never a second post
  var problemSending = null;
  /* (Build 34 audit review R1) The phone's "not yet": a beta batch left under two minutes ago (beta builds with reports on,
   * only), and a report going now could be paired with it by its time. Nothing went; this page waits the seconds it says
   * (`opts.waiting(seconds)` first, so the screen can say why), then sends the same text once more, as the same send: a
   * second SEND meanwhile is this one. */
  var PROBLEM_NOT_YET = /^Not yet: ([0-9]{1,3}) s$/;
  // the phone's own bounds are 60 s to reach the collector and send, and 30 s for its answer: this page waits longer, so
  // the phone's answer is always the one outcome
  // (the Build 34 merge) the chat's wheel for SEND REPORT reads this (`problemSendWaitMs`), so it never gives up first
  var PROBLEM_SEND_WAIT_MS = 100000;
  function problemSend(body, opts) {
    if (problemSending && problemSending.body === body) return problemSending.p;
    var p = problemSendOnce(body, opts);
    var mine = problemSending = { body: body, p: p };
    var done = function () { if (problemSending === mine) problemSending = null; };
    p.then(done, done);
    return p;
  }
  function problemSendOnce(body, opts) {
    if (!problemLast || body !== problemLast.body) return Promise.reject(new Error('That is not the report shown. Open WHAT\'S SENT again.'));
    var why = problemCheck(body);
    if (why) return Promise.reject(new Error('This report could not be sent (' + why + ').'));
    var code = problemLast.code;
    var secret = problemLast.k;
    var pending = problemPendingTidy().filter(function (c) { return c.c !== code; });
    var sent = problemSentOf(body);
    pending.push(Object.assign({ c: code, t: Math.floor(Date.now() / 1000), k: secret, p: 1 }, sent));
    save(PROBLEM_KEY, pending.slice(-PROBLEM_KEEP));
    // (Build 33) the beta report of the send (08j-diagnostics.js `diagReportProblem`): how it ended, from SEND, and the collector's
    // status where it said no; nothing of the report
    var began = Date.now();
    var waiting = opts && typeof opts.waiting === 'function' ? opts.waiting : null;
    var ask = function (again) {
      return bridgeAsk('problemReport', { op: 'send', body: body }, PROBLEM_SEND_WAIT_MS).then(null, function (e) {
        var m = PROBLEM_NOT_YET.exec(String((e && e.message) || e));
        if (!m || again) throw e;
        var s = Math.min(125, Number(m[1]) + 1);
        if (waiting) { try { waiting(s); } catch (x) { /* the screen's own */ } }
        return new Promise(function (r) { setTimeout(r, s * 1000); }).then(function () { return ask(true); });
      });
    };
    return ask(false).then(function (t) {
      var status = parseInt(String(t), 10);
      if (!(status >= 200 && status <= 204)) {
        problemDiag('failed', began, PROBLEM_DIAG_HTTP.indexOf(status) >= 0 ? 'http.' + status : 'http.other');
        // the collector said no: nothing of it was kept there, so nothing is kept here
        save(PROBLEM_KEY, problemCases().filter(function (c) { return !(c.c === code && c.p); }));
        throw new Error('Our server did not take the report. Try again later.');
      }
      var l = problemCases().filter(function (c) { return c.c !== code; });
      l.push(Object.assign({ c: code, t: Math.floor(Date.now() / 1000), k: secret }, sent));
      save(PROBLEM_KEY, l.slice(-PROBLEM_KEEP));
      problemLast = null;
      problemDiag('ok', began);
      return { code: code };
    }, function (e) {
      problemDiag('failed', began, /timed out|timeout/i.test(String((e && e.message) || e)) ? 'timeout' : '');
      throw e;
    });
  }
  /* What MY SUPPORT REPORTS shows of a case it sent (the keeper's layout, 2026-12-10): the person's own words as they
   * went (`w`, already through the report's own cleaning) and the payment's date, direction and amount (`pay`), read
   * back from the text that was sent and nothing else. Kept on this phone only, beside the case code. */
  function problemSentOf(body) {
    var b = null;
    try { b = JSON.parse(body); } catch (e) { b = null; }
    var out = {};
    if (!b || typeof b !== 'object') return out;
    if (typeof b.text === 'string' && b.text) out.w = b.text.slice(0, PROBLEM_TEXT_MAX);
    var r = b.payment;
    if (r && typeof r === 'object') {
      var pay = {};
      if (problemNum(r.t)) pay.t = r.t;
      if (r.dir === 'in' || r.dir === 'out') pay.dir = r.dir;
      if (problemNum(r.amt)) pay.amt = r.amt;
      if (typeof r.u === 'string' && /^[a-z]{1,8}$/.test(r.u)) pay.u = r.u;
      if (Object.keys(pay).length) out.pay = pay;
    }
    return out;
  }

  // the collector's answers DiagnosticsSchema.codes names (any other is http.other)
  var PROBLEM_DIAG_HTTP = [400, 401, 403, 404, 408, 409, 413, 422, 429, 500, 502, 503, 504];
  function problemDiag(outcome, began, code) {
    try { diagReportProblem(outcome, began, code); } catch (e) { /* a beta report never stops REPORT A PROBLEM */ }
  }

  // the cases kept, less any pending one a day old (its send never had a yes): written back only when one went
  function problemPendingTidy() {
    var nowS = Math.floor(Date.now() / 1000);
    var all = problemCases();
    var l = all.filter(function (c) { return !c.p || (nowS - c.t >= 0 && nowS - c.t < PROBLEM_PENDING_S); });
    if (l.length !== all.length) save(PROBLEM_KEY, l);
    return l;
  }

  // the phone's build, iOS major and model; with no phone, nothing (a browser, a test)
  function problemInfo() {
    if (!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy)) return Promise.resolve({});
    return bridgeAsk('problemReport', { op: 'info' }, 10000).then(function (t) {
      try { var v = JSON.parse(t); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
    }, function () { return {}; });
  }
