  /* ---- ASK FOXY's help threads, the team's signed messages and their requests (Build 34; docs/HELP-CHAT.md) ----------
   *
   * Help happens inside ASK FOXY from Build 34 (Local/designs/chat-help-2026-12-10/PLAN.md). What the chat keeps of it, on
   * this phone only:
   *
   *   threads   one per report sent (`foxy.help`, the native store: never in a backup, never sent to the chat server or
   *             the AI): its case code, what it is about (one of HELP_KINDS), open or closed, and its lines (what the
   *             person wrote, Foxy's fixed answers, the team's messages and what the person did with a request). At most
   *             HELP_THREADS_MAX threads of HELP_LINES_MAX lines, each line at most HELP_LINE_MAX characters; a thread is
   *             dropped a year after it was closed, or a year after its last line if it never was (HELP_KEEP_S), and past
   *             the cap the oldest closed thread goes first. DELETE ALL DATA takes it all.
   *
   *   cases     beside the threads, one small record per case that outlives its thread (`cs`, at most HELP_CASES_MAX):
   *             the highest team message number taken, when the case was closed and when it was last asked about, and
   *             the ids of the newest HELP_CASE_IDS_MAX requests taken (team re-review N-L1), nothing else. A thread
   *             dropped by the cap or by age so never takes an old message, or a request it already had, as new again.
   *
   *   team      a message from the Foxy team, read from a reply's lookup (08r-problem-reply.js). The phone checks its
   *             signature against the team keys pinned in the app (Foxy/Debug/HelpTeam.swift) and hands the page the
   *             message only when it holds; the page takes it only for its own case, only when its number is higher
   *             than the last one taken (`helpTeamTake`), so an old message sent again changes nothing. A signed
   *             message may close the case, open it again, and may carry one REQUEST. A closed case is still asked
   *             about, at most once a day, for 30 days after it closed (`helpAskable`). A plain reply (Build 33's, not
   *             signed) is shown under "Reply (not verified)", never as the team's: it can neither close a case nor
   *             ask for anything. A reply the phone said was forged is dropped whole, words and all.
   *
   *   request   what the team asks this phone for: a preset by the kind of problem (HELP_PRESETS) and/or single items
   *             from one fixed list (HELP_SINGLE). A request naming anything else is refused whole and shown as refused.
   *             The answer is built only from the builders below (`helpAnswerBuild`), held to the report's own guards
   *             (`problemScrub` against this phone's secrets and the shapes of tokens, keys and invoices) and then to
   *             `helpAnswerCheck`, which refuses to send at all if a word, key, token, balance or contact's name is in it.
   *             The person sees that exact text, and APPROVE sends that text and nothing else (`helpAnswerSend`): the
   *             phone seals it to the team's pinned inbox keys before it leaves. DENY sends only "declined". One
   *             answer per request, ever: one send at a time, marked "sending" before it leaves, and a send that may
   *             have arrived is never made again. A money journal too large for one answer loses its oldest entries
   *             until it fits, and the answer says how many (`cut`).
   *
   * Never in any answer, whatever a request says: the recovery words, any key, spendable ecash, the balance, contacts'
   * names or keys, Ecash IDs, addresses, message text. */
  var HELP_KEY = 'foxy.help';
  var HELP_THREADS_MAX = 50;
  var HELP_LINES_MAX = 60;
  var HELP_LINE_MAX = 1000;
  var HELP_KEEP_S = 365 * 86400;
  var HELP_CASES_MAX = 200;
  var HELP_CASE_IDS_MAX = 32;
  // a closed case: asked about at most once a day, for 30 days after it closed
  var HELP_CLOSED_ASK_S = 30 * 86400;
  var HELP_CLOSED_EVERY_S = 86400;
  var HELP_KINDS = { screen: 1, frozen: 1, slow: 1, contacts: 1, money: 1, other: 1 };
  var HELP_WHO = { you: 1, foxy: 1, team: 1, pay: 1, sys: 1 };
  // the fields of one preset, by the kind of problem (PLAN.md's table); `basics` is in every answer
  var HELP_PRESETS = {
    screen: ['basics', 'screen', 'screenshot'],
    frozen: ['basics', 'device', 'startup', 'crash'],
    slow: ['basics', 'network', 'connection'],
    contacts: ['basics', 'contacts'],
    money: ['basics', 'journal'],
    other: ['basics'],
  };
  // what the team may ask for one at a time
  var HELP_SINGLE = { journal: 1, payment: 1, beta: 1, connection: 1, settings: 1 };
  // every field a builder below can make; nothing else is ever asked for or sent
  var HELP_FIELDS = { basics: 1, screen: 1, screenshot: 1, device: 1, startup: 1, crash: 1, network: 1, connection: 1,
    contacts: 1, journal: 1, payment: 1, beta: 1, settings: 1 };
  // fields this build cannot make yet: listed as "not in this build" in the answer, never guessed
  var HELP_NOT_YET = { screenshot: 1, crash: 1 };
  var HELP_WINDOW_MAX_S = 7 * 86400;
  var HELP_ANSWER_MAX = 65536;
  // the keys an answer may never hold, at any depth (a builder that went wrong is refused, not trusted)
  var HELP_NEVER_KEYS = /^(words?|mnemonic|seed|phrase|secrets?|secretKey|blindingFactor|witness|r|priv|privkey|private|keys|nsec|xprv|quote|sk|seckey|wif|cashuId|proofs?|tokens?|ecash|balance|bal|rate|contacts?|names?|npub|pubkey|address(es)?|messages?|memo|notes?|invoice|bolt11|preimage)$/i;
  var helpAnswers = {};
  // the answers out now, by case and request: one at a time (`helpAnswerSend`)
  var helpSending = {};
  // `helpThreads()` as last read, with the stored text it was read from (the chat draws it on every render)
  var helpCache = null;

  function helpNowS() { return Math.floor(Date.now() / 1000); }

  function helpText(s, most) {
    var t = problemClean(String(s == null ? '' : s), true);
    return problemReplyCut(problemReplyPlain(t), most || HELP_LINE_MAX);
  }

  // one stored line, held to its fields; anything else in it is dropped
  function helpLine(l) {
    if (!l || typeof l !== 'object' || !problemListed(HELP_WHO, l.w)) return null;
    var o = { t: Number.isSafeInteger(l.t) && l.t > 0 ? l.t : helpNowS(), w: l.w, x: helpText(l.x) };
    if (typeof l.h === 'string' && l.h) o.h = helpText(l.h, 60);
    if (l.wr === true) o.wr = true;
    if (l.w === 'team') {
      if (l.u === true) o.u = true;
      if (typeof l.d === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(l.d)) o.d = l.d;
      o.sg = l.sg === true;
      if (Number.isSafeInteger(l.n) && l.n > 0) o.n = l.n;
      var q = helpRequestKept(l.q);
      if (q) o.q = q;
    }
    return o;
  }

  // a request as a thread keeps it (`helpRequestRead`'s `rq` and its state), held to its fields again; or null
  function helpRequestKept(q) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
    if (q.s === 'refused') return { s: 'refused' };
    if (typeof q.id !== 'string' || !/^[a-z0-9]{4,16}$/.test(q.id) || !Array.isArray(q.f) || !q.f.length || q.f.length > 16
      || !q.f.every(function (f) { return problemListed(HELP_FIELDS, f); })) return null;
    var o = { id: q.id, f: q.f.slice(), s: problemListed({ asked: 1, sending: 1, sent: 1, declined: 1 }, q.s) ? q.s : 'asked' };
    if (problemListed(HELP_PRESETS, q.kind)) o.kind = q.kind;
    if (Number.isSafeInteger(q.from) && Number.isSafeInteger(q.to)) { o.from = q.from; o.to = q.to; }
    if (typeof q.pay === 'string' && /^[0-9A-Za-z_:.-]{8,120}$/.test(q.pay)) o.pay = q.pay;
    return o;
  }

  function helpThreadOk(th) {
    return !!th && PROBLEM_CODE_RE.test(th.c) && Number.isSafeInteger(th.t) && Array.isArray(th.l);
  }

  function helpThreadClean(th) {
    var o = { c: th.c, t: th.t, k: problemListed(HELP_KINDS, th.k) ? th.k : 'other', st: th.st === 'closed' ? 'closed' : 'open',
      l: th.l.map(helpLine).filter(Boolean).slice(-HELP_LINES_MAX) };
    if (Number.isSafeInteger(th.cd) && th.cd > 0) o.cd = th.cd;
    if (Number.isSafeInteger(th.n) && th.n > 0) o.n = th.n;
    o.a = o.l.length ? o.l[o.l.length - 1].t : th.t;
    return o;
  }

  function helpRead() {
    var v = load(HELP_KEY, null);
    var list = v && typeof v === 'object' && Array.isArray(v.th) ? v.th : [];
    return list.filter(helpThreadOk).map(helpThreadClean);
  }

  // one case's record, held to its fields: { c, n, cd?, q? } (numbers only besides the code), or null
  function helpCaseClean(e) {
    if (!e || typeof e !== 'object' || !PROBLEM_CODE_RE.test(e.c)) return null;
    var o = { c: e.c, n: Number.isSafeInteger(e.n) && e.n > 0 ? e.n : 0 };
    if (Number.isSafeInteger(e.cd) && e.cd > 0) o.cd = e.cd;
    if (Number.isSafeInteger(e.q) && e.q > 0) o.q = e.q;
    // (team re-review N-L1) the request ids this phone has taken in the case, the newest HELP_CASE_IDS_MAX: a request the
    // Mac carries again is known after its card has been cut from the thread, or the thread dropped
    if (Array.isArray(e.r)) {
      var ids = e.r.filter(function (x) { return typeof x === 'string' && /^[a-z0-9]{4,16}$/.test(x); }).slice(-HELP_CASE_IDS_MAX);
      if (ids.length) o.r = ids;
    }
    return o;
  }

  function helpCasesRead() {
    var v = load(HELP_KEY, null);
    var list = v && typeof v === 'object' && Array.isArray(v.cs) ? v.cs : [];
    return list.map(helpCaseClean).filter(Boolean);
  }

  /* The case records as the threads now say: a thread's number and closed state go into its case's record (the number
   * never goes down); a case with no thread keeps its record. At most HELP_CASES_MAX, the least recent dropped first. */
  function helpCasesWith(cases, threads) {
    var by = {};
    cases.forEach(function (e) { by[e.c] = e; });
    threads.forEach(function (th) {
      var e = by[th.c] || (by[th.c] = { c: th.c, n: 0 });
      if (Number(th.n || 0) > e.n) e.n = th.n;
      if (th.st === 'closed') e.cd = th.cd || e.cd || helpNowS(); else delete e.cd;
    });
    var out = Object.keys(by).map(function (c) { return by[c]; }).filter(function (e) { return e.n > 0 || e.cd || e.q; });
    var when = function (e) { return Math.max(e.cd || 0, e.q || 0); };
    out.sort(function (a, b) { return when(a) - when(b); });
    return out.slice(-HELP_CASES_MAX);
  }

  function helpCaseOf(code) {
    var th = helpRead().filter(function (x) { return x.c === code; })[0];
    return helpCasesWith(helpCasesRead(), th ? [th] : []).filter(function (e) { return e.c === code; })[0] || null;
  }

  /* Kept by the retention rules: gone a year after closing (or after its last line, never closed); past the cap, the oldest
   * closed first, then the oldest. */
  function helpTidy(list, nowS) {
    var now = nowS || helpNowS();
    var kept = list.filter(function (th) {
      var since = th.st === 'closed' && th.cd ? th.cd : th.a;
      return !(now - since >= HELP_KEEP_S);
    });
    while (kept.length > HELP_THREADS_MAX) {
      var closed = kept.filter(function (th) { return th.st === 'closed'; });
      var pool = closed.length ? closed : kept;
      var oldest = pool.reduce(function (a, b) { return (b.a < a.a ? b : a); });
      kept = kept.filter(function (th) { return th !== oldest; });
    }
    return kept;
  }

  // the threads written, and their cases' records with them (`cases`: records changed beside the threads)
  function helpWrite(list, cases) {
    var th = helpTidy(list.map(helpThreadClean));
    var cs = helpCasesWith((cases || helpCasesRead()).map(helpCaseClean).filter(Boolean), list.map(helpThreadClean));
    helpCache = null;
    return save(HELP_KEY, { v: 1, th: th, cs: cs });
  }

  // (review L5) read again only when the stored text changed: the chat draws the threads on every render
  function helpThreads() {
    var raw = null;
    try { raw = FoxyStore.getItem(HELP_KEY); } catch (e) { raw = null; }
    if (helpCache && helpCache.raw === raw && helpNowS() - helpCache.at < 3600) return helpCache.list;
    var list = helpRead();
    var kept = helpTidy(list);
    if (kept.length !== list.length) {
      helpWrite(kept);
      try { raw = FoxyStore.getItem(HELP_KEY); } catch (e) { raw = null; }
    }
    helpCache = { raw: raw, at: helpNowS(), list: kept };
    return kept;
  }

  // one thread changed, read again from the store first so nothing written meanwhile is lost
  function helpThreadChange(code, change) {
    var list = helpRead();
    var th = list.filter(function (x) { return x.c === code; })[0];
    if (!th) return null;
    change(th);
    helpWrite(list);
    return helpRead().filter(function (x) { return x.c === code; })[0] || null;
  }

  /* A report just sent: its thread, with the lines that led to it (the find-lost answers, the person's words, the send). */
  function helpThreadOpen(code, kind, lines) {
    if (!PROBLEM_CODE_RE.test(String(code))) return null;
    var list = helpRead().filter(function (x) { return x.c !== code; });
    list.push({ c: code, t: helpNowS(), k: problemListed(HELP_KINDS, kind) ? kind : 'other', st: 'open',
      l: (Array.isArray(lines) ? lines : []).map(helpLine).filter(Boolean) });
    helpWrite(list);
    return helpRead().filter(function (x) { return x.c === code; })[0] || null;
  }

  /* Is this case asked about now (08r-problem-reply.js): an open case, yes; a closed one at most once a day, for 30 days
   * after it closed, so a message that opens it again is still heard (review L7). */
  function helpAskable(code, nowS) {
    var e = helpCaseOf(code);
    if (!e || !e.cd) return true;
    if (nowS - e.cd >= HELP_CLOSED_ASK_S) return false;
    return !(e.q && nowS - e.q < HELP_CLOSED_EVERY_S && e.q <= nowS);
  }

  // this case was just asked about
  function helpAsked(code, nowS) {
    var cases = helpCasesRead();
    var e = cases.filter(function (x) { return x.c === code; })[0];
    if (!e) { e = { c: code, n: 0 }; cases.push(e); }
    e.q = nowS;
    helpWrite(helpRead(), cases);
  }

  function helpThreadAdd(code, line) {
    var l = helpLine(line);
    if (!l) return null;
    return helpThreadChange(code, function (th) { th.l.push(l); });
  }

  // the team's lines not yet seen, newest last: [{ c, i }]
  function helpUnseen() {
    var out = [];
    helpThreads().forEach(function (th) { th.l.forEach(function (l, i) { if (l.w === 'team' && l.u) out.push({ c: th.c, i: i, t: l.t }); }); });
    return out.sort(function (a, b) { return a.t - b.t; });
  }

  function helpSeen(code) {
    var list = helpRead();
    var hit = false;
    list.forEach(function (th) {
      if (code && th.c !== code) return;
      th.l.forEach(function (l) { if (l.u) { delete l.u; hit = true; } });
    });
    if (hit) helpWrite(list);
    // Build 33's mark on the case itself (MY SUPPORT REPORTS' NEW REPLY), kept in step
    problemCases().forEach(function (c) { if (c.n && (!code || c.c === code)) problemCaseUpdate(c.c, { n: false }); });
    return hit;
  }

  /* ---- requests ---- */

  /* A request as the team wrote it, held to the fixed lists: { rq } or { why } (refused whole). `kind` picks a preset,
   * `items` adds single items; a time window for the journal (`from`, `to`, seconds, at most 7 days, within the last 90);
   * `pay` names one payment of this phone's history by its hash. */
  function helpRequestRead(q) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) return { why: 'shape' };
    // (review L7) the fields of HELP-CHAT.md's request, and no other
    var allowed = { id: 1, kind: 1, items: 1, from: 1, to: 1, pay: 1 };
    for (var k in q) if (problemOwn(q, k) && !allowed[k]) return { why: 'field' };
    if (typeof q.id !== 'string' || !/^[a-z0-9]{4,16}$/.test(q.id)) return { why: 'id' };
    var fields = ['basics'];
    if (q.kind != null) {
      if (!problemListed(HELP_PRESETS, q.kind)) return { why: 'kind' };
      HELP_PRESETS[q.kind].forEach(function (f) { if (fields.indexOf(f) < 0) fields.push(f); });
    }
    if (q.items != null) {
      if (!Array.isArray(q.items) || q.items.length > 8) return { why: 'items' };
      for (var i = 0; i < q.items.length; i++) {
        var it = q.items[i];
        if (!problemListed(HELP_SINGLE, it) && !(problemListed(HELP_FIELDS, it))) return { why: 'item' };
        if (fields.indexOf(it) < 0) fields.push(it);
      }
    }
    if (q.kind == null && q.items == null) return { why: 'empty' };
    var rq = { id: q.id, f: fields };
    if (q.kind != null) rq.kind = q.kind;
    var now = helpNowS();
    if (q.from != null || q.to != null) {
      var from = Number(q.from), to = Number(q.to);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from || to - from > HELP_WINDOW_MAX_S
        || now - from > 90 * 86400 || to > now + 86400) return { why: 'window' };
      rq.from = from; rq.to = to;
    }
    if (q.pay != null) {
      if (typeof q.pay !== 'string' || !/^[0-9A-Za-z_:.-]{8,120}$/.test(q.pay)) return { why: 'pay' };
      rq.pay = q.pay;
      if (fields.indexOf('payment') < 0) fields.push('payment');
    }
    return { rq: rq };
  }

  /* (team review L2) whether two requests ask for the same: the same id, fields, kind, window and payment */
  function helpRequestSame(a, b) {
    if (!a || !b || a.s === 'refused' || !a.f) return false;
    var asksOf = function (q) { return JSON.stringify([q.id, q.f, q.kind || null, q.from || null, q.to || null, q.pay || null]); };
    return asksOf(a) === asksOf(b);
  }

  /* A team message the phone verified (HelpTeam.swift `readAnswer`), for the case it was asked about: taken once, by its
   * number. Resolves the line added, or null (not taken: another case, an old number, a shape off the list). */
  function helpTeamTake(code, msg) {
    var m = msg && typeof msg === 'object' ? msg : null;
    if (!m || m.v !== 1 || m.case !== code || !Number.isSafeInteger(m.n) || m.n < 1 || typeof m.text !== 'string') return null;
    var list = helpRead();
    var th = list.filter(function (x) { return x.c === code; })[0];
    if (!th) {
      th = { c: code, t: helpNowS(), k: 'other', st: 'open', l: [] };
      list.push(th);
    }
    // (review L2) the highest number taken for this case, even when its thread was dropped since
    var cases = helpCasesRead();
    var rec = cases.filter(function (x) { return x.c === code; })[0];
    if (Math.max(Number(th.n || 0), rec ? rec.n : 0) >= m.n) return null;
    th.n = m.n;
    var line = { t: helpNowS(), w: 'team', x: helpText(m.text), sg: true, u: true, n: m.n,
      d: typeof m.d === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(m.d) ? m.d : '' };
    var carried = false;
    if (m.q != null) {
      var got = helpRequestRead(m.q);
      // (review L3) a request id is used once in a case: a second request under it is refused
      var rqId = got.rq ? got.rq.id : '';
      var had = rqId && th.l.filter(function (l) { return l.w === 'team' && l.q && l.q.id === rqId; })[0];
      // (team review L2) the Mac carries an unanswered request forward, the same id and the same asks, into its next
      // message, in case the earlier message was replaced before this phone looked: where this phone already holds it,
      // the earlier card stands (asked, sent or declined) and this message adds none
      carried = !!(had && got.rq && helpRequestSame(had.q, got.rq));
      // (team re-review N-L1) its card cut from the thread (60 lines) or the thread dropped: the case record still knows
      // the id, so it is not asked again
      if (!had && rqId && rec && (rec.r || []).indexOf(rqId) >= 0) carried = true;
      if (!carried) line.q = got.rq && !had ? Object.assign(got.rq, { s: 'asked' }) : { s: 'refused' };
      if (line.q && line.q.s === 'asked') {
        if (!rec) { rec = { c: code, n: 0 }; cases.push(rec); }
        rec.r = (rec.r || []).concat([rqId]).slice(-HELP_CASE_IDS_MAX);
      }
    }
    var adds = !!(line.x || line.q);
    // (team re-review N-L4) a carried request with no words adds no line, but its number and its open or closed still count
    if (!adds && !carried) return null;
    if (adds) th.l.push(line);
    if (m.st === 'closed') { th.st = 'closed'; th.cd = helpNowS(); } else if (m.st === 'open') { th.st = 'open'; delete th.cd; }
    helpWrite(list, cases);
    return adds ? line : null;
  }

  /* (Build 34 audit H6) whether the team has sent this case a signed message the phone took (its number, in the case's
   * record or its thread): from then on no plain reply is taken for it. */
  function helpSigned(code) {
    var rec = helpCasesRead().filter(function (x) { return x.c === code; })[0];
    var th = helpRead().filter(function (x) { return x.c === code; })[0];
    return !!((rec && rec.n > 0) || (th && Number(th.n) > 0));
  }

  /* Build 33's plain reply (not signed): its words in the thread, once each, and nothing else; drawn under "Reply (not
   * verified)", never as the team's (26x-help-flows.js `hxRow`). */
  function helpPlainReply(code, text, day) {
    var x = helpText(text);
    if (!x) return null;
    var list = helpRead();
    var th = list.filter(function (t) { return t.c === code; })[0];
    if (!th) { th = { c: code, t: helpNowS(), k: 'other', st: 'open', l: [] }; list.push(th); }
    // (Build 34 audit H6) once each: the same words as any earlier plain reply in the thread add nothing (A, B, A is two)
    if (th.l.some(function (l) { return l.w === 'team' && !l.sg && l.x === x; })) return null;
    var line = { t: helpNowS(), w: 'team', x: x, sg: false, u: true, d: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(day)) ? day : '' };
    th.l.push(line);
    helpWrite(list);
    return line;
  }

  /* ---- the answer to a request ---- */

  function helpRound(n, step) { var v = Number(n); return isFinite(v) && v >= 0 ? Math.round(v / step) * step : null; }

  // the phone's own facts (FoxyBridge+Problem.swift op `facts`), each on its list; with no phone, none
  function helpFacts() {
    if (!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.foxy)) return Promise.resolve({});
    return bridgeAsk('problemReport', { op: 'facts' }, 10000).then(function (t) {
      try { var v = JSON.parse(t); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
    }, function () { return {}; });
  }

  // beta events the phone still holds (fixed codes only, as beta reports send them), by step
  function helpBetaEvents(f, test) {
    var list = Array.isArray(f.beta) ? f.beta : [];
    return list.filter(function (e) { return e && typeof e.step === 'string' && test(e); }).slice(-60).map(function (e) {
      var o = { step: e.step };
      ['ms'].forEach(function (k) { if (Number.isSafeInteger(e[k]) && e[k] >= 0) o[k] = e[k]; });
      ['outcome', 'code', 'mint', 'net', 'hour'].forEach(function (k) {
        if (typeof e[k] === 'string' && /^[a-z0-9._:T-]{1,24}$/i.test(e[k])) o[k] = e[k];
      });
      return o;
    });
  }

  function helpPick(o, keys) {
    var out = {};
    keys.forEach(function (k) {
      var v = o[k];
      if (typeof v === 'boolean' || (typeof v === 'number' && isFinite(v))) out[k] = v;
      else if (typeof v === 'string' && /^[A-Za-z0-9 ,.×x:_-]{1,32}$/.test(v)) out[k] = v;
    });
    return out;
  }

  /* Each field, from its own source only. `f` is the phone's facts; `ctx` what the screen knows (its language, light or dark,
   * the settings it shows). */
  function helpField(name, rq, f, ctx, own) {
    var c = ctx || {};
    if (name === 'basics') return Promise.resolve(helpPick(problemApp(f), ['build', 'ios', 'phone', 'lang']));
    if (name === 'screen') {
      return Promise.resolve(Object.assign(helpPick(f, ['screenW', 'screenH', 'scale', 'zoomed', 'textSize']),
        helpPick(c, ['lang', 'dark'])));
    }
    if (name === 'device') {
      // (no free storage: disk space is a required-reason API whose reasons do not cover sending it; HELP-CHAT.md)
      return Promise.resolve(helpPick({ memMB: helpRound(f.memMB, 50), battery: helpRound(f.battery, 10),
        lowPower: f.lowPower, heat: f.heat }, ['memMB', 'battery', 'lowPower', 'heat']));
    }
    if (name === 'startup') return Promise.resolve({ steps: helpBetaEvents(f, function (e) { return /^app\./.test(e.step); }) });
    if (name === 'network') return Promise.resolve(helpPick(f, ['net', 'gen', 'lowData', 'lowPower']));
    if (name === 'connection') {
      return Promise.resolve({
        tor: helpBetaEvents(f, function (e) { return /^tor\./.test(e.step); }),
        mints: helpBetaEvents(f, function (e) { return /^mint\./.test(e.step); }),
        failed: helpBetaEvents(f, function (e) { return e.outcome && e.outcome !== 'ok'; }),
      });
    }
    if (name === 'beta') return Promise.resolve({ events: helpBetaEvents(f, function () { return true; }) });
    if (name === 'contacts') {
      var n = 0;
      try { var book = load('foxy.contacts', []); n = Array.isArray(book) ? book.length : 0; } catch (e) { n = 0; }
      return Promise.resolve({ count: n });
    }
    if (name === 'settings') {
      return Promise.resolve(helpPick(c.settings && typeof c.settings === 'object' ? c.settings : {},
        ['lang', 'currency', 'dark', 'hidden', 'workOffline', 'twoUnits', 'bridge', 'beta']));
    }
    if (name === 'journal') {
      var nowMs = Date.now();
      var from = rq.from ? rq.from * 1000 : nowMs - 86400000;
      var to = rq.to ? rq.to * 1000 : nowMs;
      var W = typeof FoxyWallet !== 'undefined' ? FoxyWallet : null;
      if (!W || typeof W.journalHelp !== 'function') return Promise.resolve(null);
      var J = W;
      return Promise.resolve().then(function () { return J.journalHelp({ from: from, to: to }); }).then(function (j) {
        if (!j || !Array.isArray(j.entries)) return null;
        return { from: Math.floor(from / 1000), to: Math.floor(to / 1000), entries: j.entries.map(problemJournalEntry).filter(Boolean) };
      }, function () { return null; });
    }
    if (name === 'payment') {
      var rows = load(K.log, []);
      var row = (Array.isArray(rows) ? rows : []).filter(function (r) { return !!r && !!rq.pay && r.hash === rq.pay; }).pop() || null;
      if (!row) return Promise.resolve(null);
      return problemJournalWindow(row.hash, Date.now()).then(function (win) {
        return { row: problemRow(row), journal: win ? win.entries.map(problemJournalEntry).filter(Boolean) : [] };
      });
    }
    return Promise.resolve(null);
  }

  // the never-list, held over the whole answer: a key on it at any depth, a token's or a key's shape, this phone's secrets,
  // recovery words. '' when it holds; else why not
  function helpAnswerCheck(body, forbidden) {
    if (typeof body !== 'string' || !body) return 'empty';
    if (new TextEncoder().encode(body).length > HELP_ANSWER_MAX) return 'size';
    var o;
    try { o = JSON.parse(body); } catch (e) { return 'json'; }
    var bad = '';
    var walk = function (v, depth, under) {
      if (bad) return;
      // (Build 34 audit M2) deeper than any builder makes: refused, never passed over unread
      if (depth > 8) { bad = 'depth'; return; }
      if (typeof v === 'string') {
        if (problemDirty(v, forbidden)) bad = 'secret';
        // a phrase in one string, however it is joined (spaces, commas, hyphens, underscores or nothing: audit M2)
        else if (v.length >= 9 && wordsHeld(v)) bad = 'words';
        return;
      }
      if (Array.isArray(v)) {
        var strs = v.filter(function (x) { return typeof x === 'string'; });
        if (strs.length >= 10 && wordsHeld(strs.join(' '))) { bad = 'words'; return; }
        v.forEach(function (x) { walk(x, depth + 1, ''); });
        return;
      }
      if (v && typeof v === 'object') {
        Object.keys(v).forEach(function (k) {
          // (a field's own name under `items`, such as `contacts`, is the field, made by its builder)
          if ((HELP_NEVER_KEYS.test(k) || k === 'C') && !(under === 'items' && problemListed(HELP_FIELDS, k))) bad = bad || 'field ' + k;
          walk(v[k], depth + 1, depth === 0 ? k : '');
        });
      }
    };
    walk(o, 0, '');
    return bad;
  }

  /* (review M1) Too large for one answer: the money journal's oldest entries go first (the request's journal, then a
   * payment's), then the oldest beta steps, until it fits, as Build 33's report cuts its journal (08q-problem.js
   * `problemBuild`). Each journal cut says how many entries were left out (`cut`). Resolves how many journal entries
   * were left out in all. */
  function helpCutToFit(b) {
    var size = function () { return new TextEncoder().encode(problemCanon(b)).length; };
    if (size() <= HELP_ANSWER_MAX) return 0;
    var it = b.items || {};
    var lists = [];
    var byAge = function (x, y) { return ((x && x.t) || 0) - ((y && y.t) || 0) || ((x && x.i) || 0) - ((y && y.i) || 0); };
    if (it.journal && Array.isArray(it.journal.entries)) lists.push({ o: it.journal, k: 'entries', j: true });
    if (it.payment && Array.isArray(it.payment.journal)) lists.push({ o: it.payment, k: 'journal', j: true });
    [['startup', 'steps'], ['beta', 'events'], ['connection', 'tor'], ['connection', 'mints'], ['connection', 'failed']].forEach(function (p) {
      if (it[p[0]] && Array.isArray(it[p[0]][p[1]])) lists.push({ o: it[p[0]], k: p[1], j: false });
    });
    var cut = 0;
    for (var n = 0; n < lists.length && size() > HELP_ANSWER_MAX; n++) {
      var L = lists[n];
      var all = L.o[L.k].slice().sort(byAge);
      // the fewest of the oldest to leave out, found by halves
      var lo = 1, hi = all.length;
      var at = function (k) { L.o[L.k] = all.slice(k); if (L.j && k) L.o.cut = k; else if (L.j) delete L.o.cut; };
      at(hi);
      if (size() > HELP_ANSWER_MAX) { if (L.j) cut += hi; continue; }
      while (lo < hi) {
        var mid = Math.floor((lo + hi) / 2);
        at(mid);
        if (size() <= HELP_ANSWER_MAX) hi = mid; else lo = mid + 1;
      }
      at(lo);
      if (L.j) cut += lo;
    }
    return cut;
  }

  /* The answer to one request of one case: { body, fields, none, bytes, cut }. `body` is the exact text APPROVE sends;
   * built once per request (a second call gives the same text) until it is sent or the request is declined. `cut`: how
   * many of the money journal's oldest entries were left out so it fits. */
  function helpAnswerBuild(code, id, ctx) {
    var key = code + ':' + id;
    if (helpAnswers[key]) return Promise.resolve(helpAnswers[key]);
    var th = helpRead().filter(function (x) { return x.c === code; })[0];
    var line = th && th.l.filter(function (l) { return l.w === 'team' && l.q && l.q.id === id; })[0];
    if (!line || !line.q.f) return Promise.reject(new Error('That request is not on this phone.'));
    var rq = line.q;
    return helpFacts().then(function (f) {
      var fields = rq.f.slice();
      var none = fields.filter(function (n) { return HELP_NOT_YET[n]; });
      var makes = fields.filter(function (n) { return !HELP_NOT_YET[n]; });
      return Promise.all(makes.map(function (n) { return helpField(n, rq, f, ctx); })).then(function (vals) {
        var items = {};
        makes.forEach(function (n, i) { if (vals[i] == null) none.push(n); else items[n] = vals[i]; });
        var said = {};
        var forbidden = problemForbidden();
        var b = problemClean(problemScrub({ v: 1, case: code, req: id, ok: true, items: items, none: none.sort() }, forbidden, said), false);
        var cut = helpCutToFit(b);
        var body = problemCanon(b);
        var why = helpAnswerCheck(body, forbidden);
        if (why) throw new Error('This answer could not be made safely (' + why + '). Nothing was sent.');
        var out = { body: body, fields: Object.keys(items).sort(), none: none.sort(), bytes: new TextEncoder().encode(body).length, cut: cut };
        helpAnswers[key] = out;
        return out;
      });
    });
  }

  function helpRequestState(code, id, s) {
    return helpThreadChange(code, function (th) {
      th.l.forEach(function (l) { if (l.w === 'team' && l.q && l.q.id === id) l.q.s = s; });
    });
  }

  /* the phone's words for a post that may have reached the collector (OnionPost's answerLost, broken), and (Build 34 audit
   * M4) the bridge's own "did not answer." when the phone said nothing in time: it may still have posted it. A time out
   * before it went says "could not be reached" (FoxyBridge+Problem.swift `answerFailureText`), so it may be sent again. */
  var HELP_MAYBE_SENT = /did not answer in time|connection broke|problemReport did not answer/i;

  /* APPROVE (`body`, the exact text shown) or DENY (`body` null): sealed by the phone to the team's inbox keys and posted
   * with the case's secret (FoxyBridge+Problem.swift op `answer`). Resolves the request's new state.
   *
   * (review L1) One answer per request, ever: one send at a time per request, and the request is written "sending" before
   * the post. A clear no (the collector's refusal, or the phone's before it posted) puts it back to waiting; a post that
   * may have arrived (no answer in time, the connection broke), or an app killed mid-post, leaves it "sending": never
   * answered again (the team can ask again under a new id). */
  function helpAnswerSend(code, id, body) {
    var key = code + ':' + id;
    if (helpSending[key]) return Promise.reject(new Error('That answer is already being sent.'));
    var c = problemCases().filter(function (x) { return x.c === code && !x.p; })[0];
    if (!c || !problemHex(c.k, 64)) return Promise.reject(new Error('This case is not on this phone.'));
    var th = helpRead().filter(function (x) { return x.c === code; })[0];
    var line = th && th.l.filter(function (l) { return l.w === 'team' && l.q && l.q.id === id; })[0];
    if (!line || !line.q.f || line.q.s !== 'asked') return Promise.reject(new Error('That request is not waiting.'));
    var deny = body == null;
    if (!deny && (!helpAnswers[key] || helpAnswers[key].body !== body)) return Promise.reject(new Error('That is not the answer on screen.'));
    var text = deny ? problemCanon({ v: 1, case: code, req: id, ok: false }) : body;
    if (!deny) {
      var why = helpAnswerCheck(text, problemForbidden());
      if (why) return Promise.reject(new Error('This answer could not be sent safely (' + why + '). Nothing was sent.'));
    }
    helpSending[key] = true;
    helpRequestState(code, id, 'sending');
    // (audit M4) longer than the phone's own: its proof of work, 60 s to reach and send, 30 s for the answer
    return bridgeAsk('problemReport', { op: 'answer', key: c.k, case: code, body: text }, 120000).then(function (t) {
      delete helpSending[key];
      var status = parseInt(String(t), 10);
      if (!(status >= 200 && status <= 204)) {
        helpRequestState(code, id, 'asked');
        throw new Error('It did not go through. Try again later.');
      }
      delete helpAnswers[key];
      helpRequestState(code, id, deny ? 'declined' : 'sent');
      return deny ? 'declined' : 'sent';
    }, function (e) {
      delete helpSending[key];
      if (!HELP_MAYBE_SENT.test(String((e && e.message) || e))) helpRequestState(code, id, 'asked');
      throw e;
    });
  }

  function helpClear() { helpAnswers = {}; helpCache = null; save(HELP_KEY, { v: 1, th: [], cs: [] }); }
