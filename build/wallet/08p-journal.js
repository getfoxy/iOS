  /* ---- the money journal (Build 33) -------------------------------------------------------------------------------------
   *
   * The keeper's rule (2026-12-07): never answer a money question with "we don't know what happened". The history says what
   * a payment was; the log in memory (FieldLog) dies with the app. This is the saved record of each money step on the way:
   * written BEFORE a swap, a melt or a claim leaves (at the one door every request to a mint goes by, `nativeRequest`), in
   * the same batch the request waits on, so it is on disk before the mint can act; marked done when the mint answers. A
   * kill between the two leaves the step open, and the next launch says so (`killed`). Beside the steps: the mint's raw
   * answer (status, code, detail), the input Ys, the outputs' keysets and counter ranges (or their blinded messages), each
   * retry numbered in its group, the balance at that mint before and after, every history row and each fee as its own line,
   * pieces dropped and why, quotes made and their states, the mint's version, failed writes, clock jumps, the books check.
   *
   * Never in it: the words, a key, a piece's secret or signature, a token, an unclaimed quote's id (`qh`, a hash, instead),
   * a receive invoice, a person's notes or contacts. It never leaves the phone; a help request the person sends takes a
   * window of it through `journalHelp`, which also drops the balances (JOURNAL-API.md in the Build 33 reports).
   *
   * Kept in chunks of the store (`foxy.journal.<n>`, about 4 KB each) under a head (`foxy.journal`), to a cap, oldest
   * chunk first, an open step carried forward rather than dropped. Written with `save`, never the reserve: a journal write
   * refused never stops a payment, and is counted and said at the next one that lands. docs/STORAGE.md. */
  var J_HEAD = 'foxy.journal';
  var J_CHUNK = 'foxy.journal.';
  var A_HEAD = 'foxy.archive';
  var A_CHUNK = 'foxy.archive.';
  /* 4 KB a chunk: each entry rewrites the chunk it joins, and that whole value is what the step's batch carries to the phone, so
   * the smaller the chunk the less each money step writes (16 KB chunks ran the store-kill suite, which keeps every batch, out of
   * memory). */
  var J_CHUNK_CHARS = 4 * 1024;
  var A_CHUNK_CHARS = 64 * 1024;
  /* The most kept, counted in characters as each chunk is stored: 2 MB of journal in a store whose cap is 16 MB or more (the
   * native store's 32 MB), 256 KB in a small one (a browser, a test page at WebKit's 4.5 MB). By size, not by chunks: a chunk
   * ends once it passes 4 KB, and one step of 128 Ys and 64 blinded outputs is about 13 KB, so 512 chunks could hold several
   * times the cap. The archive: 4 MB (64 chunks of at most 64 KB) and 256 KB (4). */
  function jBytesMost() { return storeCap() >= 16 * 1024 * 1024 ? 2 * 1024 * 1024 : 256 * 1024; }
  function aChunksMost() { return storeCap() >= 16 * 1024 * 1024 ? 64 : 4; }
  var J_YS_MOST = 128, J_BO_MOST = 64;

  var jHead = /** @type {any} */ (null);
  var jCur = /** @type {any} */ (null);         // the chunk being written, as an array
  var jCurChars = 0;
  var jFaults = 0;                               // journal writes refused since the last that landed
  var jFaultKeys = /** @type {Object<string, number>} */ ({});
  /* The wall clock of the last entry this page wrote. A clock that goes back by more than `J_CLOCK_BACK_MS` is said (`clock`). Wall
   * clock against wall clock only: the time since the page began (`performance.now`) stops while the phone sleeps, so set against
   * it every wake read as the clock jumping forward. A clock set forward shows in the entries' own times. */
  var jLastWall = 0;
  var J_CLOCK_BACK_MS = 10000;
  // what writing costs, and what the whole entry before a money step costs (its Ys and balances too), for `journalStats`
  var jMeasure = { writes: 0, ms: 0, most: 0, steps: 0, stepMs: 0, stepMost: 0, ysMs: 0 };

  function jMono() {
    try { if (typeof performance !== 'undefined' && performance.now) return performance.now(); } catch (e) {}
    return Date.now();
  }
  function jBuild() {
    var s = String((FoxyWallet && FoxyWallet.buildStamp) || '');
    return s ? s.slice(0, 8) : '';
  }
  function jHex(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
  function jHash16(text) {
    var s = String(text || '');
    var bytes = [];
    try { bytes = Array.prototype.slice.call(new TextEncoder().encode(s)); }
    catch (e) { for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 255); }
    return jHex(sha256(bytes)).slice(0, 16);
  }
  /* A claim's quote id is a bearer key until the quote is issued: the journal keeps this instead, and a lookup hashes the
   * id it is given the same way. */
  function quoteRef(id) { return id ? jHash16('foxy-quote:' + String(id)) : ''; }

  /* On disk: the head (`foxy.journal`) is only `{v, n, first}`, written when a chunk is begun or let go; the chunk being written
   * carries the rest, `{o: the open steps, s: the last id, l: the last time, e: the entries}`, so each write is one key (two keys a
   * write made the card kill suite's rounds, one per write, 40% more). A chunk let go is read for its `e` alone. */
  function jEntriesOf(c) { return Array.isArray(c) ? c : (c && Array.isArray(c.e) ? c.e : []); }
  function jLoadHead() {
    if (jHead) return jHead;
    var hd = load(J_HEAD, null);
    var h = /** @type {any} */ ({ v: 1, n: 0, first: 0, seq: 0, open: {}, last: 0, tot: 0 });
    if (hd && typeof hd === 'object' && hd.v === 1) { h.n = Number(hd.n) || 0; h.first = Number(hd.first) || 0; }
    // (`tot`: the characters of the chunks let go and still kept, first to n - 1; counted once where a head has none)
    if (hd && typeof hd === 'object' && Number(hd.tot) >= 0 && hd.tot !== undefined) h.tot = Number(hd.tot);
    else for (var cn = h.first; cn < h.n; cn++) { try { h.tot += String(FoxyStore.getItem(J_CHUNK + cn) || '').length; } catch (e0) {} }
    jHead = h;
    var c = load(J_CHUNK + h.n, null);
    jCur = jEntriesOf(c).slice();
    if (c && typeof c === 'object' && !Array.isArray(c)) {
      if (c.o && typeof c.o === 'object') h.open = c.o;
      h.seq = Number(c.s) || 0;
      h.last = Number(c.l) || 0;
    }
    if (!h.seq && jCur.length) h.seq = Number(jCur[jCur.length - 1].i) || 0;
    try { jCurChars = JSON.stringify(jCur).length; } catch (e) { jCurChars = 0; }
    return jHead;
  }
  function jSaveCur(h) { return jWrite(J_CHUNK + h.n, { o: h.open, s: h.seq, l: h.last, e: jCur }); }
  function jSaveHead(h) { return jWrite(J_HEAD, { v: 1, n: h.n, first: h.first, tot: h.tot }); }
  function jWrite(key, value) {
    if (save(key, value)) return true;
    jFaults += 1;
    jFaultKeys[key.indexOf(J_CHUNK) === 0 ? J_CHUNK + '*' : key] = (jFaultKeys[key] || 0) + 1;
    return false;
  }

  /* Past the cap: the oldest chunk goes, its open steps first copied into the newest (`carried`), so an open entry is never
   * dropped (open steps alone past the cap stay, in the chunk being written). */
  function jRotate(h) {
    var most = jBytesMost();
    while (h.first < h.n && h.tot + jCurChars > most) {
      var raw = null;
      try { raw = FoxyStore.getItem(J_CHUNK + h.first); } catch (x1) { raw = null; }
      h.tot = Math.max(0, h.tot - String(raw || '').length);
      var gone = null;
      try { gone = raw ? JSON.parse(raw) : null; } catch (x2) { gone = null; }
      jEntriesOf(gone).forEach(function (e) {
        if (e && e.k === 'step' && h.open[e.i] !== undefined) {
          var c = Object.assign({}, e, { carried: true });
          jCur.push(c);
          try { jCurChars += JSON.stringify(c).length + 1; } catch (x0) {}
          h.open[e.i] = h.n;
        }
      });
      try { FoxyStore.removeItem(J_CHUNK + h.first); } catch (x) {}
      h.first += 1;
    }
  }

  /* Written at once, in the batch of the moment: a step (before it leaves: the one write that must be on disk before the
   * mint can act). Every other kind (a step's done, quotes, checks, timings, snapshots, the launch) waits in
   * memory and rides with the next of those, or goes on its own within 2 s (`jFlushSoon`): written apart, each was a batch of
   * its own, an fsync on the phone, and the store-kill suite's batches doubled. A kill can lose what waits, so a step answered
   * just before a kill may read as open at the next launch, said as killed: never the other way round. */
  var J_NOW = { step: 1, sall: 1 };   // (`sall`: a SEND ALL leg said going is on disk before it goes, 08s-send-all.js)
  var J_WAIT_MS = 2000;
  var jPend = /** @type {Array<any>} */ ([]);
  var jPendT = /** @type {any} */ (null);
  function jPlace(h, e) {
    var text = JSON.stringify(e);
    if (jCur.length && jCurChars + text.length + 1 > J_CHUNK_CHARS) {
      // the chunk ends whole (what this write placed in it so far too), and the head names the next
      jSaveCur(h);
      try { h.tot += String(FoxyStore.getItem(J_CHUNK + h.n) || '').length; } catch (x3) {}
      h.n += 1;
      jCur = [];
      jCurChars = 2;
      jRotate(h);
      jSaveHead(h);
    }
    jCur.push(e);
    jCurChars += text.length + 1;
    if (e.k === 'step') h.open[e.i] = h.n;
  }
  function jFlush() {
    if (jPendT) { clearTimeout(jPendT); jPendT = null; }
    if (!jPend.length || storageNewer) return;
    try {
      var h = jLoadHead();
      var all = jPend;
      jPend = [];
      all.forEach(function (e) { jPlace(h, e); });
      jSaveCur(h);
    } catch (x) { jFaults += 1; }
  }
  function jFlushSoon() {
    if (jPendT) return;
    jPendT = setTimeout(function () { jPendT = null; jFlush(); }, J_WAIT_MS);
  }

  /* One entry. Answers its id (0 where nothing could be written). Never throws. */
  function journal(kind, fields) {
    if (storageNewer) return 0;
    var began = jMono();
    try {
      var h = jLoadHead();
      var now = Date.now();
      /* The phone's clock went back (set by hand, a network time fix, a dead battery's reset): said once, so the times either
       * side of it are read for what they are. */
      if (kind !== 'clock' && jLastWall > 0 && now < jLastWall - J_CLOCK_BACK_MS) {
        var from = jLastWall;
        jLastWall = now;
        journal('clock', { jump: now - from, from: from, to: now });
      }
      jLastWall = now;
      /* Writes refused since the last that landed: said before this one. */
      if (jFaults > 0 && kind !== 'fault') {
        var n = jFaults, keys = Object.keys(jFaultKeys);
        jFaults = 0; jFaultKeys = {};
        journal('fault', { what: 'journal-write-refused', n: n, key: keys.slice(0, 4).join(',') });
      }
      h.seq = (Number(h.seq) || 0) + 1;
      var e = /** @type {any} */ (Object.assign({ i: h.seq, t: now, k: kind }, fields || {}));
      var b = jBuild();
      if (b) e.b = b;
      h.last = now;
      // (in memory at once, so the reads and the next launch's view agree with what waits)
      if (kind === 'done' && e.of !== undefined) delete h.open[e.of];
      if (!J_NOW[kind]) {
        jPend.push(e);
        jFlushSoon();
        return e.i;
      }
      // what waits goes first, in order, in this same write
      var waiting = jPend;
      jPend = [];
      if (jPendT) { clearTimeout(jPendT); jPendT = null; }
      waiting.forEach(function (x) { jPlace(h, x); });
      jPlace(h, e);
      jSaveCur(h);
      return e.i;
    } catch (x) {
      jFaults += 1;
      return 0;
    } finally {
      var ms = jMono() - began;
      jMeasure.writes += 1; jMeasure.ms += ms;
      if (ms > jMeasure.most) jMeasure.most = ms;
    }
  }

  /* Every entry kept, oldest first. */
  function journalAll() {
    var h = jLoadHead();
    var out = [];
    for (var n = h.first; n <= h.n; n++) {
      var c = n === h.n ? jCur : jEntriesOf(load(J_CHUNK + n, null));
      for (var i = 0; i < c.length; i++) if (c[i] && typeof c[i] === 'object') out.push(c[i]);
    }
    // and what waits to be written (`jPend`)
    out = out.concat(jPend);
    // each step with its Ys, from its `ys` line (written once the request had left): a copy, never the entry kept
    var ysOf = /** @type {Object<string, any>} */ ({});
    out.forEach(function (e) { if (e && e.k === 'ys' && e.of !== undefined && Array.isArray(e.ys)) ysOf[e.of] = e.ys; });
    if (!Object.keys(ysOf).length) return out;
    return out.map(function (e) { return e && e.k === 'step' && !e.ys && ysOf[e.i] ? Object.assign({}, e, { ys: ysOf[e.i] }) : e; });
  }

  /* ---- balances: what a pile holds, per mint and unit ---- */
  function jBalancesAt(mint) {
    var out = /** @type {Object<string, number>} */ ({});
    var at = canonicalMint(String(mint || ''));
    try {
      piles().forEach(function (p) {
        if (at && canonicalMint(p.mint) !== at) return;
        var n = sumProofs(pileAt(p.key));
        out[p.unit] = (out[p.unit] || 0) + Math.round(Number(n) || 0);
      });
    } catch (e) {}
    return out;
  }
  function jBalancesAll() {
    var out = /** @type {Object<string, Object<string, number>>} */ ({});
    try {
      piles().forEach(function (p) {
        var m = canonicalMint(p.mint);
        var n = Math.round(Number(sumProofs(pileAt(p.key))) || 0);
        if (!out[m]) out[m] = {};
        out[m][p.unit] = (out[m][p.unit] || 0) + n;
      });
    } catch (e) {}
    return out;
  }

  /* The "after" snapshot: once a mint's steps have been quiet for a moment, so the pile it shows is the one the step's
   * caller wrote (cashu-ts answers first; the pile is written after). */
  var jAfterDue = /** @type {Object<string, any>} */ ({});
  function jSnapAfter(mint) {
    var m = canonicalMint(String(mint || ''));
    if (!m) return;
    if (jAfterDue[m]) clearTimeout(jAfterDue[m]);
    jAfterDue[m] = setTimeout(function () {
      delete jAfterDue[m];
      var f = /** @type {any} */ ({ m: m, bal: jBalancesAt(m), why: 'after' });
      if (rateNow()) f.rate = rateNow();
      journal('snap', f);
    }, 1500);
  }

  /* ---- counter ranges, as the phone reserves them (`nativeReserve`) ---- */
  var jRanges = /** @type {Array<{k: string, s: number, n: number, at: number}>} */ ([]);
  function jNoteRange(keysetId, start, count) {
    if (!(Number(count) > 0)) return;
    jRanges.push({ k: String(keysetId), s: Number(start) || 0, n: Number(count), at: Date.now() });
    if (jRanges.length > 64) jRanges = jRanges.slice(-64);
  }
  // a range that is no request's (an invoice made ready for the wake, 08t-prepared-collect.js): not named on the next step
  function jDropRange(keysetId, start, count) {
    var k = String(keysetId), s0 = Number(start) || 0, n0 = Number(count);
    jRanges = jRanges.filter(function (r) { return !(r.k === k && r.s === s0 && r.n === n0); });
  }
  /* The ranges reserved in the last minute for the outputs' keysets, taken (each is a request's once). */
  function jTakeRanges(ks) {
    var now = Date.now(), out = [], keep = [];
    jRanges.forEach(function (r) {
      if (ks.indexOf(r.k) >= 0 && now - r.at < 60000) out.push({ k: r.k, s: r.s, n: r.n });
      else if (now - r.at < 60000) keep.push(r);
    });
    jRanges = keep;
    return out;
  }

  /* ---- the door: a request to a mint, journalled ---- */
  var J_QUOTE_PATH = /\/v1\/(mint|melt)\/quote\/([a-z0-9_]+)(?:\/([^/?#]+))?$/;
  var jQuoteSeen = /** @type {Object<string, string>} */ ({});
  var jInfoSeen = /** @type {Object<string, boolean>} */ ({});
  var jGroups = /** @type {Object<string, number>} */ ({});

  function jNum(v) {
    try {
      if (v && typeof v === 'object' && typeof v.toNumber === 'function') return v.toNumber();
    } catch (e) {}
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }
  function jPathClass(path) {
    if (path === 'not-mint') return path;
    var p = String(path || '').replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0];
    var i = p.indexOf('/v1/');
    p = i >= 0 ? p.slice(i) : p;
    return p.replace(/\/v1\/(mint|melt)\/quote\/([a-z0-9_]+)\/[^/]+$/, '/v1/$1/quote/$2/:q').slice(0, 60);
  }
  /* `ids`: the claim quote ids the request named, taken out of the mint's words before anything is kept (a mint's detail can
   * repeat the quote it was asked about: "quote <id> not paid"). */
  function jDetail(e, parsed, ids) {
    var d = (parsed && (typeof parsed.detail === 'string' ? parsed.detail : typeof parsed.error === 'string' ? parsed.error : ''))
      || (e && e.body && typeof e.body.detail === 'string' ? e.body.detail : '') || (e && e.message) || '';
    return jScrub(jNoQuotes(String(d), ids)).slice(0, 160);
  }
  function jNoQuotes(s, ids) {
    var out = String(s || '');
    (ids || []).forEach(function (q) { if (typeof q === 'string' && q.length >= 4) out = out.split(q).join('[quote]'); });
    return out;
  }
  /* Anything that looks like a token or a long secret, out of free text (a mint's detail can repeat what it was sent). */
  function jScrub(s) {
    return String(s || '').replace(/cashu[AB][A-Za-z0-9_\-+/=]{8,}/g, '[token]').replace(/\b[0-9a-f]{64,}\b/gi, '[hex]');
  }

  /* Before a request leaves: a money step's entry (written now, so it is in the batch the request waits on), or for anything
   * else what to say once it is answered. Never throws.
   *
   * Only what costs next to nothing, before the request: the inputs' count, the outputs' keysets and counter ranges, the quote,
   * the balance. Each input's Y (a hash to the curve, about 0.2 ms a piece in Node, 25 ms for 128) is worked out after the
   * request has left (`journalLeft`) and written on a line of its own (`ys`, `of` the step), which the reads put back on the
   * step. A kill before that line lands leaves the step with its count (`yn`) and no Ys. */
  function journalBefore(o) {
    try {
      var url = String((o && o.endpoint) || '');
      var path = url.split(/[?#]/)[0].replace(/\/+$/, '');
      // not a mint (a block explorer, a Lightning address's server, the help chat): no host and no path, which can name a person
      if (o && (o.foxyText || o.foxyNoPace)) return { kind: 'other', at: Date.now(), path: 'not-mint', m: '' };
      var m = mintOfEndpoint(url);
      var method = String((o && o.method) || 'GET').toUpperCase();
      var body = (o && o.requestBody) || null;
      var money = moneyRequestKind(o);
      var at = Date.now();
      if (money) {
        var stepBegan = jMono();
        var op = /\/v1\/swap$/.test(path) ? 'swap' : /\/v1\/melt\//.test(path) ? 'melt' : 'mint';
        var ins = body && Array.isArray(body.inputs) ? body.inputs : [];
        var outs = body && Array.isArray(body.outputs) ? body.outputs : [];
        var ks = [];
        outs.forEach(function (x) { var id = x && x.id ? String(x.id) : ''; if (id && ks.indexOf(id) < 0) ks.push(id); });
        var f = /** @type {any} */ ({ op: op, m: m, yn: ins.length, ks: ks, no: outs.length });
        var rng = jTakeRanges(ks);
        if (rng.length) f.rng = rng;
        else if (outs.length) f.bo = outs.slice(0, J_BO_MOST).map(function (x) { return String((x && x.B_) || ''); });
        var qid = body && typeof body.quote === 'string' ? body.quote : '';
        var qids = body && Array.isArray(body.quotes) ? body.quotes : [];
        if (op === 'melt' && qid) f.q = qid;
        if (op === 'mint') {
          if (qid) f.qh = quoteRef(qid);
          else if (qids.length) f.qh = qids.map(function (q) { return quoteRef(q); }).join(',');
        }
        var firstOut = outs.length ? String((outs[0] && outs[0].B_) || '') : '';
        // (what fixes the request: a swap's and a claim's first output, a melt's quote; and the count of its inputs)
        f.g = jHash16(op + '|' + (qid || qids.join(',')) + '|' + firstOut + '|' + ins.length);
        jGroups[f.g] = (jGroups[f.g] || 0) + 1;
        f['try'] = jGroups[f.g];
        f.bal = jBalancesAt(m);
        if (rateNow()) f.rate = rateNow();
        var id = journal('step', f);
        var took = jMono() - stepBegan;
        jMeasure.steps += 1; jMeasure.stepMs += took;
        if (took > jMeasure.stepMost) jMeasure.stepMost = took;
        // (`qs`: a claim's quote ids, in memory only, so its answer's words are kept without them: `jDetail`)
        // (`ins`: the inputs, in memory only, for their Ys once the request has left: `journalLeft`)
        return { kind: 'step', id: id, at: at, m: m, op: op, path: path, g: f.g, ins: ins, qs: op === 'mint' ? (qid ? [qid] : qids.map(String)) : [] };
      }
      var qm = J_QUOTE_PATH.exec(path);
      if (qm) {
        var mintSide = qm[1] === 'mint';
        var qidIn = qm[3] ? decodeURIComponent(qm[3]) : '';
        return { kind: 'quote', at: at, m: m, op: mintSide ? 'mintq' : 'meltq', qid: qidIn, made: method === 'POST' && !qidIn,
                 path: path, unit: body && body.unit ? String(body.unit) : '' };
      }
      if (/\/v1\/checkstate$/.test(path)) return { kind: 'check', at: at, m: m, n: body && Array.isArray(body.Ys) ? body.Ys.length : 0, path: path };
      if (/\/v1\/restore$/.test(path)) return { kind: 'restore', at: at, m: m, n: body && Array.isArray(body.outputs) ? body.outputs.length : 0, path: path };
      if (/\/v1\/info$/.test(path)) return { kind: 'info', at: at, m: m, path: path };
      return { kind: 'other', at: at, m: m, path: path };
    } catch (e) { return null; }
  }

  /* Once the request has left (`nativeRequest`, right after it is posted): the inputs' Ys, worked out a tick later, 16 at a time so
   * the screen is not held, once for every copy of one request (a race's two copies, the same `g`), and written as each step's
   * `ys` line. Rides the next write, as every line but a step does. */
  var jYsByG = /** @type {Object<string, any>} */ ({});
  var jYsOrder = /** @type {Array<string>} */ ([]);
  function journalLeft(j) {
    try {
      if (!j || j.kind !== 'step' || !j.id) return;
      var ins = Array.isArray(j.ins) ? j.ins : [];
      j.ins = null;
      if (!ins.length) return;
      var known = jYsByG[j.g];
      if (known && known.ys) { jYsLine(j, known.ys, ins.length); return; }
      if (known) { known.wait.push(j); return; }
      var w = { ys: /** @type {any} */ (null), wait: [j] };
      jYsByG[j.g] = w;
      jYsOrder.push(j.g);
      if (jYsOrder.length > 32) delete jYsByG[/** @type {string} */ (jYsOrder.shift())];
      var list = ins.slice(0, J_YS_MOST), out = /** @type {Array<string>} */ ([]), at = 0;
      var jYsMore = function () {
        try {
          var began = jMono();
          for (var end = Math.min(list.length, at + 16); at < end; at++) { var y = lookupOf(list[at]); if (y) out.push(y); }
          jMeasure.ysMs += jMono() - began;
          if (at < list.length) { setTimeout(jYsMore, 0); return; }
          w.ys = out;
          var all = w.wait;
          w.wait = [];
          all.forEach(function (x) { jYsLine(x, out, ins.length); });
        } catch (x0) {}
      };
      setTimeout(jYsMore, 0);
    } catch (x) {}
  }
  function jYsLine(j, ys, yn) {
    if (ys.length) journal('ys', { of: j.id, m: j.m, g: j.g, ys: ys, yn: yn });
  }

  /* Once a request is answered (`parsed`) or failed (`err`). `tries`: how many times the door asked it again itself. */
  function journalAfter(j, parsed, err, tries) {
    if (!j) return;
    try {
      var ms = Date.now() - j.at;
      var st = err ? (Number(err.status) || 0) : 200;
      if (j.kind === 'step') {
        var f = /** @type {any} */ ({ of: j.id, ok: !err, st: st, ms: ms });
        if (tries) f.tries = tries;
        if (err) {
          var code = Number(err.code || (err.body && err.body.code)) || 0;
          if (code) f.code = code;
          f.det = jDetail(err, err.body, j.qs);
          if (err.unsent) f.unsent = true;
        } else if (parsed && typeof parsed === 'object') {
          var sigs = Array.isArray(parsed.signatures) ? parsed.signatures.length : Array.isArray(parsed.change) ? parsed.change.length : 0;
          if (sigs) f.sigs = sigs;
          if (typeof parsed.state === 'string') f.state = parsed.state;
          if (j.op === 'melt') f.pre = !!(parsed.payment_preimage || parsed.preimage);
        }
        journal('done', f);
        jSnapAfter(j.m);
        return;
      }
      if (j.kind === 'quote') {
        var p = parsed && typeof parsed === 'object' ? parsed : null;
        var qid = (p && typeof p.quote === 'string' && p.quote) || j.qid || '';
        var state = p && typeof p.state === 'string' ? p.state : (p && p.paid === true ? 'PAID' : '');
        var ref = j.op === 'mintq' ? quoteRef(qid) : qid;
        var seenKey = j.op + '|' + ref;
        if (!err && !j.made && jQuoteSeen[seenKey] === state) return;
        if (!err) jQuoteSeen[seenKey] = state;
        var q = /** @type {any} */ ({ op: j.op, m: j.m, st: st, ms: ms });
        if (j.op === 'mintq') q.qh = ref; else if (ref) q.q = ref;
        if (state) q.state = state;
        if (j.made) q.made = true;
        if (p && p.amount !== undefined) q.amt = jNum(p.amount);
        var u = (p && typeof p.unit === 'string' && p.unit) || j.unit;
        if (u && u !== 'sat') q.u = u;
        if (err) { q.det = jDetail(err, err.body, j.op === 'mintq' ? [j.qid] : []); var c = Number(err.code || (err.body && err.body.code)) || 0; if (c) q.code = c; }
        journal('quote', q);
        return;
      }
      if (j.kind === 'check') {
        if (err) { journal('check', { m: j.m, n: j.n, st: st, ms: ms, det: jDetail(err, err.body) }); return; }
        var states = parsed && Array.isArray(parsed.states) ? parsed.states : [];
        var spent = 0, pending = 0;
        states.forEach(function (s) { var v = String((s && s.state) || '').toUpperCase(); if (v === 'SPENT') spent++; else if (v === 'PENDING') pending++; });
        journal('check', { m: j.m, n: j.n, spent: spent, pending: pending, st: st, ms: ms });
        return;
      }
      if (j.kind === 'restore') {
        var found = parsed && Array.isArray(parsed.signatures) ? parsed.signatures.length : 0;
        journal('restore', err ? { m: j.m, n: j.n, st: st, ms: ms, det: jDetail(err, err.body) } : { m: j.m, n: j.n, sigs: found, st: st, ms: ms });
        return;
      }
      if (j.kind === 'info' && !err && parsed && typeof parsed === 'object' && !jInfoSeen[j.m]) {
        jInfoSeen[j.m] = true;
        journal('info', { m: j.m, ver: String(parsed.version || '').slice(0, 40) });
        return;
      }
      // the connection: a request with no answer, or a slow one (never a money step's: its `done` says it)
      if ((err && !(st > 0)) || ms > 10000) {
        var n = /** @type {any} */ ({ m: j.m, p: jPathClass(j.path), st: st, ms: ms });
        if (err) n.err = jScrub(String((err && err.message) || err)).slice(0, 80);
        journal('net', n);
      }
    } catch (x) {}
  }

  /* A relay or onion delivery through the phone (`bridgeAsk`): how long it took and whether it went. */
  function journalRelay(action, began, ok, err) {
    try {
      var f = /** @type {any} */ ({ p: String(action), ms: Date.now() - began, ok: !!ok });
      if (err) f.err = jScrub(String((err && err.message) || err)).slice(0, 80);
      journal('net', f);
    } catch (x) {}
  }

  /* ---- history rows, fees, pieces dropped ---- */
  var J_INTERNAL_MEMO = /^(swap|opening|change|moved|transfer)$/;
  /* `settling`: the row changed (`amendTx`); `feeBefore`, its fee before the change. A fee set or changed later (an on-chain send's
   * chain fee, a top-up's fee charged to the row before it) gets a `fee` line of its own then, the row's whole fee as it now is,
   * marked `amend`: a reader takes the newest `fee` line of each row. */
  function journalTx(row, settling, feeBefore) {
    try {
      if (!row || typeof row !== 'object') return;
      var u = unitOf(row.unit) || 'sat';
      var amt = Math.round(jNum(u === 'sat' ? row.sats : row.amount));
      var fee = Math.round(jNum(u === 'sat' ? row.feeSats : row.feeAmount));
      var f = /** @type {any} */ ({ dir: row.dir || '', amt: amt, m: canonicalMint(String(row.mint || '')) });
      /* A receive's row is named by its quote's id, a bearer key until the quote is issued: hashed (`qh`) for every row that
       * came in, whatever its kind, and `journalFor` hashes what it is asked the same way. */
      if (row.dir === 'in') f.qh = quoteRef(String(row.hash || '')); else f.h = String(row.hash || '').slice(0, 80);
      if (u !== 'sat') f.u = u;
      if (row.state) f.st = String(row.state);
      if (row.settled !== undefined) f.set = !!row.settled;
      if (row.leg || row.swap || row.changeRow || row.cidHome || J_INTERNAL_MEMO.test(String(row.memo || ''))) f.int = true;
      if (row.didNotGo) f.dng = true;
      if (row.spentElsewhere) f.spent = true;
      if (settling) f.amend = true;
      journal('tx', f);
      var feeLine = function () {
        var x = /** @type {any} */ (f.h ? { h: f.h } : { qh: f.qh });
        x.amt = fee; x.m = f.m;
        if (u !== 'sat') x.u = u;
        if (settling) x.amend = true;
        journal('fee', x);
      };
      if (!settling && fee > 0) feeLine();
      else if (settling && fee !== Math.round(jNum(feeBefore))) feeLine();
    } catch (x) {}
  }

  function journalDrop(mint, unit, list, why) {
    try {
      var u = unitOf(unit) || 'sat';
      var l = Array.isArray(list) ? list : [];
      var f = /** @type {any} */ ({ m: canonicalMint(String(mint || '')), amt: Math.round(jNum(sumProofs(l))), n: l.length,
        ys: l.slice(0, J_YS_MOST).map(lookupOf).filter(Boolean), why: String(why || '') });
      if (u !== 'sat') f.u = u;
      journal('drop', f);
    } catch (x) {}
  }

  /* Pieces of this wallet the mint says somebody else spent: a history row for them, so the balance's drop is on a row the
   * person can open and the books add up (the keeper's rule: every balance change gets a record), and the journal's `drop`. */
  var jSpentN = 0;
  function noteSpentElsewhere(mint, unit, list) {
    var l = Array.isArray(list) ? list : [];
    var amt = Math.round(jNum(sumProofs(l)));
    if (!(amt > 0)) return;
    journalDrop(mint, unit, l, 'spent elsewhere');
    var u = unitOf(unit) || 'sat';
    jSpentN += 1;
    try {
      logTx(unitRow(u, { dir: 'out', sats: amt, feeSats: 0, settled: true, state: 'success', spentElsewhere: true,
        hash: 'spent-' + Date.now() + '-' + jSpentN, mint: canonicalMint(String(mint || '')),
        ys: l.slice(0, 64).map(lookupOf).filter(Boolean) }));
    } catch (e) { console.warn('[foxy] the row for ecash spent elsewhere could not be written:', e && e.message); }
  }

  /* A Lightning payment that did not go: the mint refused it after it left, or gave it back later (UNPAID, FAILED, or
   * PENDING with every input unspent). Its pieces are back in the balance; this row says it happened. Never in the books
   * (`state: 'failed'`). Phone payments only: a card's, a unit swap's and a transfer leg's have rows of their own. */
  var DNG_WHY = {
    refused: 'The mint refused the payment. Your money stayed in Foxy.',
    returned: 'The payment did not go through, and the mint gave the money back.',
    failed: 'The Lightning payment failed, and the mint gave the money back.',
  };
  function noteDidNotGo(o) {
    try {
      var quote = String((o && o.quote) || '');
      if (!quote) return;
      var hash = 'dng-' + quote;
      if (txSeen(hash)) return;
      var u = unitOf(o.unit) || 'sat';
      var code = DNG_WHY[o.why] ? o.why : 'refused';
      var pieces = Array.isArray(o.proofs) ? o.proofs : [];
      var ys = pieces.slice(0, 64).map(lookupOf).filter(Boolean);
      var amt = Math.round(jNum(o.amount));
      logTx(unitRow(u, { dir: 'out', sats: amt, feeSats: 0, settled: false, state: 'failed', failed: true, didNotGo: true,
        hash: hash, quote: quote, ys: ys, why: DNG_WHY[code], whyCode: code, mint: canonicalMint(String(o.mint || '')),
        bolt11: o.bolt11 || undefined, det: o.det ? jScrub(String(o.det)).slice(0, 160) : undefined }));
      var f = /** @type {any} */ ({ h: hash, q: quote, m: canonicalMint(String(o.mint || '')), amt: amt, ys: ys, why: code });
      if (u !== 'sat') f.u = u;
      journal('dng', f);
    } catch (e) { console.warn('[foxy] the "did not go" row could not be written:', e && e.message); }
  }

  /* ---- the archive: history past its cap, and what CLEAR HISTORY takes, kept ---- */
  var aHead = /** @type {any} */ (null);
  var aCur = /** @type {any} */ (null);
  var aCurChars = 0;
  function aLoadHead() {
    if (aHead) return aHead;
    var h = load(A_HEAD, null);
    if (!h || typeof h !== 'object' || h.v !== 1) h = { v: 1, n: 0, first: 0, count: 0 };
    aHead = h;
    var c = load(A_CHUNK + h.n, []);
    aCur = Array.isArray(c) ? c : [];
    try { aCurChars = JSON.stringify(aCur).length; } catch (e) { aCurChars = 0; }
    return aHead;
  }
  function archiveRow(e, why, ysOf) {
    var u = unitOf(e.unit) || 'sat';
    var r = /** @type {any} */ ({ t: Number(e.at) || 0, dir: e.dir || '',
      a: Math.round(jNum(u === 'sat' ? e.sats : e.amount)), m: canonicalMint(String(e.mint || '')), why: why });
    // (a row that came in is named by its quote's id: hashed, as the journal's `tx` is)
    if (e.dir === 'in') r.qh = quoteRef(String(e.hash || '')); else r.h = String(e.hash || '').slice(0, 80);
    var fee = Math.round(jNum(u === 'sat' ? e.feeSats : e.feeAmount));
    if (fee > 0) r.f = fee;
    if (u !== 'sat') r.u = u;
    r.s = (e.state === 'failed' || e.failed) ? 'fail' : (e.settled === false || e.state === 'pending') ? 'pend' : 'ok';
    r.k = e.didNotGo ? 'dng' : e.spentElsewhere ? 'spent' : (e.bolt11 || e.payHash || e.preimage) ? 'ln'
      : (e.network === 'ON-CHAIN' || /^onchain-/.test(String(e.hash || ''))) ? 'onchain' : e.swap ? 'swap' : e.memo === 'opening' ? 'open' : 'ecash';
    if (e.payHash) r.ph = String(e.payHash).slice(0, 64);
    if (e.preimage) r.pi = String(e.preimage).slice(0, 64);
    // (a melt's quote; never a claim's, which a row that came in may carry by name: it is kept as `qh` above)
    if (e.quote && e.dir !== 'in') r.q = String(e.quote).slice(0, 80);
    if (typeof e.fp === 'string' && e.fp) r.fp = e.fp.slice(0, 32);
    var ys = Array.isArray(e.ys) && e.ys.length ? e.ys : (ysOf && ysOf[e.hash]) || [];
    if (ys.length) { r.ys = ys.slice(0, 4); r.yn = ys.length; }
    if (Number(e.rate) > 0) r.r = Math.round(Number(e.rate));
    return r;
  }
  /* Rows into the archive, append only. `ysOf`: hash -> Ys, from the audit trail, for rows that carry none of their own. */
  function archiveAdd(rows, why, ysOf) {
    if (storageNewer || !Array.isArray(rows) || !rows.length) return 0;
    try {
      var h = aLoadHead();
      var n = 0;
      rows.forEach(function (e) {
        if (!e || typeof e !== 'object' || !e.hash) return;
        var r = archiveRow(e, why, ysOf);
        var text = JSON.stringify(r);
        if (aCur.length && aCurChars + text.length + 1 > A_CHUNK_CHARS) {
          save(A_CHUNK + h.n, aCur);
          h.n += 1; aCur = []; aCurChars = 2;
          while (h.n - h.first + 1 > aChunksMost()) {
            try { FoxyStore.removeItem(A_CHUNK + h.first); } catch (x) {}
            h.first += 1;
          }
        }
        aCur.push(r); aCurChars += text.length + 1; n += 1;
      });
      if (!n) return 0;
      h.count = (Number(h.count) || 0) + n;
      if (!save(A_CHUNK + h.n, aCur) || !save(A_HEAD, h)) { jFaults += 1; jFaultKeys[A_CHUNK + '*'] = (jFaultKeys[A_CHUNK + '*'] || 0) + 1; }
      return n;
    } catch (e) { return 0; }
  }
  /* The rows CLEAR HISTORY takes into the archive: those of `log` that `after` (`_historyAfterClear`) does not keep,
   * less an invoice's own row (NOT PAID YET, EXPIRED: `invoiceOwnRow`), which is no money (review of the merge). */
  function clearArchived(log, after) {
    var stays = /** @type {Object<string, boolean>} */ ({});
    ((after && after.log) || []).forEach(function (e) { if (e && e.hash) stays[e.hash] = true; });
    return (Array.isArray(log) ? log : []).filter(function (e) { return e && e.hash && !stays[e.hash] && !invoiceOwnRow(e); });
  }
  /* What `archiveAdd(rows, why, ysOf)` would add to the store, in the store's own bytes (`webkitBytes` of each key and
   * value it would write, less what those keys hold now and less the oldest chunks it would let go), worked out the same
   * way and written nowhere: the storage card's figure for what CLEAR HISTORY frees takes it off (`storageReport`), so
   * the card does not promise the room the archive takes back. */
  function archiveGrowth(rows, why, ysOf) {
    if (storageNewer || !Array.isArray(rows) || !rows.length) return 0;
    try {
      var h0 = aLoadHead();
      var h = { v: h0.v, n: h0.n, first: h0.first, count: h0.count };
      var cur = aCur.slice(), chars = aCurChars, n = 0;
      var writes = /** @type {Object<string, string>} */ ({}), gone = /** @type {Object<string, boolean>} */ ({});
      rows.forEach(function (e) {
        if (!e || typeof e !== 'object' || !e.hash) return;
        var text = JSON.stringify(archiveRow(e, why, ysOf));
        if (cur.length && chars + text.length + 1 > A_CHUNK_CHARS) {
          writes[A_CHUNK + h.n] = JSON.stringify(cur);
          h.n += 1; cur = []; chars = 2;
          while (h.n - h.first + 1 > aChunksMost()) { gone[A_CHUNK + h.first] = true; h.first += 1; }
        }
        cur.push(JSON.parse(text)); chars += text.length + 1; n += 1;
      });
      if (!n) return 0;
      h.count = (Number(h.count) || 0) + n;
      writes[A_CHUNK + h.n] = JSON.stringify(cur);
      writes[A_HEAD] = JSON.stringify(h);
      var held = function (k) { var v = null; try { v = FoxyStore.getItem(k); } catch (x) { v = null; } return v == null ? 0 : webkitBytes(k) + webkitBytes(String(v)); };
      var grow = 0;
      Object.keys(gone).forEach(function (k) { if (!writes[k]) grow -= held(k); });
      Object.keys(writes).forEach(function (k) { grow += webkitBytes(k) + webkitBytes(writes[k]) - held(k); });
      return grow;
    } catch (e) { return 0; }
  }
  /* The Ys the audit trail holds for each payment, by hash: what CLEAR HISTORY and the cap would lose. */
  function auditYs() {
    var out = /** @type {Object<string, Array<string>>} */ ({});
    try {
      (load(K.audit, []) || []).forEach(function (a) {
        if (a && a.hash && Array.isArray(a.ys) && a.ys.length && !out[a.hash]) out[a.hash] = a.ys;
      });
    } catch (e) {}
    return out;
  }
  function archiveAll() {
    var h = aLoadHead();
    var out = [];
    for (var n = h.first; n <= h.n; n++) {
      var c = n === h.n ? aCur : load(A_CHUNK + n, []);
      if (Array.isArray(c)) c.forEach(function (r) { if (r && typeof r === 'object') out.push(r); });
    }
    return out;
  }

  /* Under storage pressure (`trimStore(tight)`): the oldest journal chunks that hold no open step, down to a quarter of
   * the cap. Never the archive. Answers whether anything went. */
  function journalTrim() {
    try {
      var h = jLoadHead();
      var keep = Math.floor(jBytesMost() / 4);
      var gone = false;
      var openIn = {};
      Object.keys(h.open).forEach(function (id) { openIn[h.open[id]] = true; });
      while (h.first < h.n && h.tot + jCurChars > keep && !openIn[h.first]) {
        try { h.tot = Math.max(0, h.tot - String(FoxyStore.getItem(J_CHUNK + h.first) || '').length); } catch (x0) {}
        try { FoxyStore.removeItem(J_CHUNK + h.first); } catch (x) {}
        h.first += 1;
        gone = true;
      }
      if (gone) jSaveHead(h);
      return gone;
    } catch (e) { return false; }
  }

  /* ---- launch ---- */
  var jLaunched = false;
  function journalLaunch() {
    if (jLaunched || storageNewer) return;
    jLaunched = true;
    try {
      var h = jLoadHead();
      var now = Date.now();
      var open = Object.keys(h.open).map(Number).filter(function (x) { return x > 0; });
      var steps = {};
      /* Only the chunks the open steps are in (`h.open` names each one's), never the whole journal: up to 2 MB to parse at a launch
       * for a line or two. */
      var inChunk = {};
      open.forEach(function (id) { inChunk[h.open[id]] = true; });
      Object.keys(inChunk).forEach(function (cn) {
        var n = Number(cn);
        var list = n === h.n ? jCur : jEntriesOf(load(J_CHUNK + n, null));
        list.forEach(function (e) { if (e && e.k === 'step' && h.open[e.i] !== undefined) steps[e.i] = e; });
      });
      // (the last entry's time, read before the launch's own line takes its place)
      var lastBefore = Number(h.last) || 0;
      var f = /** @type {any} */ ({ gap: lastBefore ? now - lastBefore : 0, open: open });
      if (rateNow()) f.rate = rateNow();
      jLastWall = now;
      journal('launch', f);
      // the clock behind the last entry: it went back while the app was closed
      if (lastBefore && now < lastBefore - J_CLOCK_BACK_MS) journal('clock', { jump: now - lastBefore, from: lastBefore, to: now });
      open.forEach(function (id) {
        var s = steps[id] || {};
        journal('killed', { of: id, op: s.op || '', m: s.m || '', age: s.t ? now - Number(s.t) : 0 });
        // reported once: the next launch does not say it again
        delete h.open[id];
      });
      if (open.length) {
        // (the head goes with the killed lines, when they are written: `jFlush`)
        console.warn('[foxy] journal: ' + open.length + ' money step(s) were under way when Foxy last stopped');
      }
      var all = jBalancesAll();
      Object.keys(all).forEach(function (m) {
        var s = /** @type {any} */ ({ m: m, bal: all[m], why: 'launch' });
        if (rateNow()) s.rate = rateNow();
        journal('snap', s);
      });
    } catch (e) {}
  }

  /* ---- reading ---- */
  function jMatch(e, o) {
    if (!e) return false;
    if (o.from && e.t < o.from) return false;
    if (o.to && e.t > o.to) return false;
    if (o.mint && e.m && canonicalMint(String(o.mint)) !== e.m) return false;
    if (o.mint && !e.m && e.k !== 'launch' && e.k !== 'clock' && e.k !== 'fault' && e.k !== 'killed') return false;
    if (o.unit && (e.u || 'sat') !== o.unit && e.k !== 'snap' && e.k !== 'step') return false;
    if (Array.isArray(o.kinds) && o.kinds.length && o.kinds.indexOf(e.k) < 0) return false;
    return true;
  }
  function journalRead(opts) {
    var o = opts || {};
    var out = journalAll().filter(function (e) { return jMatch(e, o); });
    var lim = Number(o.limit) > 0 ? Math.floor(Number(o.limit)) : 0;
    return lim ? out.slice(-lim) : out;
  }
  function journalFor(ref, opts) {
    var r = String(ref || '');
    if (!r) return [];
    var qh = quoteRef(r);
    var around = Math.max(0, Number(opts && opts.around) || 0);
    var all = journalAll();
    var hits = all.filter(function (e) {
      return e && (e.h === r || e.q === r || e.qh === qh || (typeof e.qh === 'string' && e.qh.split(',').indexOf(qh) >= 0)
        || e.h === 'dng-' + r);
    });
    // and the done of each step found, and each step of each done
    var ids = {};
    hits.forEach(function (e) { if (e.k === 'step') ids[e.i] = true; });
    all.forEach(function (e) { if (e && (e.k === 'done' || e.k === 'ys') && ids[e.of]) hits.push(e); });
    if (around && hits.length) {
      var lo = Infinity, hi = -Infinity;
      hits.forEach(function (e) { lo = Math.min(lo, e.t); hi = Math.max(hi, e.t); });
      all.forEach(function (e) { if (e && e.t >= lo - around && e.t <= hi + around && hits.indexOf(e) < 0) hits.push(e); });
    }
    return hits.sort(function (a, b) { return a.i - b.i; });
  }
  function journalSnapshots(opts) {
    var o = opts || {};
    var out = [];
    journalAll().forEach(function (e) {
      if (!e || !e.bal || typeof e.bal !== 'object') return;
      if (o.from && e.t < o.from) return;
      if (o.to && e.t > o.to) return;
      if (o.mint && canonicalMint(String(o.mint)) !== e.m) return;
      Object.keys(e.bal).forEach(function (u) {
        if (o.unit && o.unit !== u) return;
        out.push({ t: e.t, m: e.m, u: u, n: Number(e.bal[u]) || 0, why: e.k === 'step' ? 'before' : (e.why || e.k) });
      });
    });
    return out;
  }
  function journalOpen() {
    var h = jLoadHead();
    return journalAll().filter(function (e) { return e && e.k === 'step' && h.open[e.i] !== undefined; });
  }
  /* The fields a help request may carry (JOURNAL-API.md, "Safe for a help request"): no balance, no rate. */
  var J_HELP_FIELDS = ('i t k b op m u ys yn ks no rng bo q qh amt g try of ok st code det ms tries sigs state pre why open gap age '
    + 'n spent pending ver p err h dir set int fee what key jump off whole made amend dng unsent carried').split(' ');
  function jHelpEntry(e) {
    var out = /** @type {any} */ ({});
    J_HELP_FIELDS.forEach(function (f) { if (e[f] !== undefined) out[f] = e[f]; });
    return out;
  }
  function journalHelp(opts) {
    var o = opts || {};
    var list = o.ref ? journalFor(o.ref, { around: o.around }) : journalRead({ from: o.from, to: o.to, mint: o.mint });
    var entries = list.map(jHelpEntry);
    return { v: 1, b: jBuild(), from: entries.length ? entries[0].t : 0, to: entries.length ? entries[entries.length - 1].t : 0, entries: entries };
  }
  function journalStats() {
    var h = jLoadHead();
    var bytes = 0, entries = 0, chunks = 0;
    for (var n = h.first; n <= h.n; n++) {
      var raw = null;
      try { raw = n === h.n ? JSON.stringify(jCur) : FoxyStore.getItem(J_CHUNK + n); } catch (e) { raw = null; }
      if (!raw) continue;
      chunks += 1; bytes += raw.length;
      try { entries += jEntriesOf(JSON.parse(raw)).length; } catch (e) {}
    }
    return { bytes: bytes, entries: entries, chunks: chunks, first: h.first, last: h.n, seq: h.seq, faults: jFaults,
             open: Object.keys(h.open).length, waiting: jPend.length, writes: jMeasure.writes, msAll: Math.round(jMeasure.ms * 100) / 100,
             msMost: Math.round(jMeasure.most * 100) / 100, steps: jMeasure.steps,
             stepMsAll: Math.round(jMeasure.stepMs * 100) / 100, stepMsMost: Math.round(jMeasure.stepMost * 100) / 100,
             ysMsAll: Math.round(jMeasure.ysMs * 100) / 100 };
  }
  function archiveRead(opts) {
    var o = opts || {};
    var out = archiveAll().filter(function (r) {
      if (o.from && r.t * 1000 < o.from) return false;
      if (o.to && r.t * 1000 > o.to) return false;
      if (o.mint && canonicalMint(String(o.mint)) !== r.m) return false;
      if (o.unit && (r.u || 'sat') !== o.unit) return false;
      return true;
    });
    var lim = Number(o.limit) > 0 ? Math.floor(Number(o.limit)) : 0;
    return lim ? out.slice(-lim) : out;
  }
  function archiveFind(ref) {
    var r = String(ref || '');
    if (!r) return [];
    var qh = quoteRef(r);
    return archiveAll().filter(function (x) { return x.h === r || x.qh === qh || x.qh === r || x.fp === r || x.ph === r || x.q === r; });
  }
  var A_HELP_FIELDS = 't h qh dir a u f m s k ph q fp ys yn why'.split(' ');
  function archiveHelp(row) {
    var out = /** @type {any} */ ({});
    if (!row || typeof row !== 'object') return out;
    A_HELP_FIELDS.forEach(function (f) { if (row[f] !== undefined) out[f] = row[f]; });
    return out;
  }
