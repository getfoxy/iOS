  /* ---- REPORT A PROBLEM: replies (Build 33; docs/PROBLEM-REPORTS.md, "Replies") -------------------------------------
   *
   * Each report gets a secret of its own when it is made (`problemReplySecret`: 32 random bytes), kept beside its case
   * code in `foxy.problems` (the native store, never in a backup) once the collector took the report, and never logged.
   * The report carries only the secret's hash (`rk`, `problemReplyId`), so nothing in it ties it to this phone or to its
   * beta reports.
   *
   * `problemReplyCheck` asks the collector, over Tor and on a circuit of its own, whether the team replied to ONE case,
   * picked at random among those due (review M1: cases asked together, again and again, would tell the collector they
   * are one phone's): the phone posts the secret alone, with a small proof of work, to the collector's /q
   * (FoxyBridge+Problem.swift, op `reply`) and gets the reply or "none", the same 4,096 bytes either way. The secret goes
   * nowhere else. At most once an hour, only for a case under 30 days old or still with no reply (90 days at most: the
   * collector keeps a report no longer), and never while money moves: the screen asks it once per opening, minutes after
   * Foxy comes to the front, only while home is up and no payment runs (26x-report-replies.js `rpReplyKick`), and `busy`
   * is asked again just before. The phone refuses a lookup within two minutes of a beta batch, either side
   * (ProblemReports.swift `OnionSpacing`): then the hour is not used, and the screen asks again later in the same visit.
   * A reply is kept with its case as plain text (`problemReplyPlain`), marked new until the person opens it. */
  var PROBLEM_REPLY_ASKED = 'foxy.problems.asked';
  var PROBLEM_REPLY_EVERY_S = 3600;
  var PROBLEM_REPLY_FRESH_S = 30 * 86400;
  var PROBLEM_REPLY_KEPT_S = 90 * 86400;
  var PROBLEM_REPLY_MAX = 1000;
  // the phone's answer when a beta batch went, or goes, within two minutes (FoxyBridge+Problem.swift): ask later
  var PROBLEM_REPLY_SPACING = 'Not now: asked again later.';
  // (Build 34 review of reply-fast) the phone's answer to a screen's lookup not sent: its screen went, money started moving
  // or a card sheet came up before it went (ProblemReports.swift `replyWatchEnded`): nothing went, the hour given back
  var PROBLEM_REPLY_WATCH_ENDED = "Not sent: the screen's watch stopped.";
  // a screen's name for its visit: 16 lowercase hex, its one circuit (ReplyWatches)
  var PROBLEM_WATCH_RE = /^[0-9a-f]{16}$/;
  var problemReplyRunning = null;

  function problemReplyId(k) {
    return hexOf(sha256(Array.prototype.slice.call(new TextEncoder().encode('foxy-reply-1:' + k))));
  }

  function problemReplySecret() {
    var b = new Uint8Array(32);
    window.crypto.getRandomValues(b);
    var k = hexOf(Array.prototype.slice.call(b));
    return { k: k, rk: problemReplyId(k) };
  }

  // is this case asked about now: a secret of its shape, kept no longer than the collector keeps it, and still waiting
  // for a reply or under 30 days old
  function problemReplyDue(c, nowS) {
    if (!c || !problemHex(c.k, 64)) return false;
    var age = nowS - Number(c.t);
    if (!(age >= 0) || age >= PROBLEM_REPLY_KEPT_S) return false;
    return !c.r || age < PROBLEM_REPLY_FRESH_S;
  }

  /* The team's words as the phone keeps and shows them, by the collector's own rule (FoxyBeta server/lib/reply.js
   * `replyPlain`, both held to tests/fixtures/reply-plain-vectors.json): line breaks as \n (a line or paragraph separator
   * too), no control character, no direction mark, override or isolate, no invisible character but the joiners an emoji
   * or a script needs (U+200C, U+200D), at most one empty line in a row, trimmed. */
  var PROBLEM_REPLY_STRIP = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u17b4\u17b5\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb]/g;
  function problemReplyPlain(text) {
    return String(text).replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(PROBLEM_REPLY_STRIP, '').replace(/\n{3,}/g, '\n\n').trim();
  }

  // at most `most` characters as a person counts them (an emoji, a flag or an accented letter is one): never split
  function problemReplyCut(t, most) {
    var parts = [];
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      var it = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t);
      for (var g of it) { if (parts.length >= most) return parts.join('').trim(); parts.push(g.segment); }
      return t;
    }
    var cps = Array.from(t);
    return cps.length > most ? cps.slice(0, most).join('').trim() : t;
  }

  /* The collector's answer: { r, d } (the reply as plain text and its day), or null when it is not one. An empty `r`
   * is "no reply". The text is kept by `problemReplyPlain`, to PROBLEM_REPLY_MAX characters. */
  function problemReplyRead(text) {
    var o;
    try { o = JSON.parse(String(text)); } catch (e) { return null; }
    if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.r !== 'string' || typeof o.d !== 'string') return null;
    var r = problemReplyCut(problemReplyPlain(o.r), PROBLEM_REPLY_MAX);
    var out = { r: r, d: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(o.d) ? o.d : '' };
    /* (Build 34) `team`: a message of the team's whose signature the phone checked against the keys pinned in the app
     * (HelpTeam.swift `readAnswer`, which makes this answer afresh: nothing the collector sent under that name reaches the
     * page). `forged`: the collector sent a signed message that did not hold, dropped. */
    if (typeof o.team === 'string' && o.team.length <= 8192) {
      try { var m = JSON.parse(o.team); if (m && typeof m === 'object' && !Array.isArray(m)) out.team = m; } catch (e) { /* none */ }
    }
    if (o.forged === true) out.forged = true;
    return out;
  }

  // one case's record changed, read again from the store first so nothing written meanwhile is lost
  function problemCaseUpdate(code, patch) {
    var l = problemCases();
    var hit = false;
    l.forEach(function (c) {
      if (c.c !== code) return;
      for (var k in patch) { if (patch[k] === null) delete c[k]; else c[k] = patch[k]; }
      hit = true;
    });
    if (hit) save(PROBLEM_KEY, l);
    return hit;
  }

  // a whole number below n, from the phone's random source
  function problemReplyPick(n) {
    var b = new Uint8Array(4);
    window.crypto.getRandomValues(b);
    return Math.floor((((b[0] * 256 + b[1]) * 256 + b[2]) * 256 + b[3]) / 4294967296 * n);
  }

  /* Ask about one case due, picked at random. `opts.busy()`: true while money moves (asked before the round and again
   * just before the lookup). Resolves { asked, found, skipped }: `skipped` 'hour' within the hour of the last check,
   * 'none' with no case due, 'busy' when money moves, 'spacing' when the phone said not now (a beta batch near: the hour
   * is not used), 'failed' when the phone could not ask. A pending case (sent, no yes heard: 08q-problem.js
   * `problemSend`) is asked too; a reply to it shows the collector took it, and it is kept as sent. */
  function problemReplyCheck(opts) {
    if (problemReplyRunning) return problemReplyRunning;
    var o = opts && typeof opts === 'object' ? opts : {};
    var busy = typeof o.busy === 'function' ? o.busy : function () { return false; };
    var nowS = Math.floor(Date.now() / 1000);
    var last = Number(load(PROBLEM_REPLY_ASKED, 0)) || 0;
    if (last > 0 && nowS - last < PROBLEM_REPLY_EVERY_S && last <= nowS) return Promise.resolve({ asked: 0, found: 0, skipped: 'hour' });
    // (Build 34) a case the team closed is asked about at most once a day, for 30 days after it closed (08s-help.js)
    var due = problemPendingTidy().filter(function (c) { return problemReplyDue(c, nowS) && helpAskable(c.c, nowS); });
    if (!due.length) return Promise.resolve({ asked: 0, found: 0, skipped: 'none' });
    if (busy()) return Promise.resolve({ asked: 0, found: 0, skipped: 'busy' });
    var c = due[problemReplyPick(due.length)];
    save(PROBLEM_REPLY_ASKED, nowS);
    return problemReplyAsk(c, nowS, last, '');
  }

  /* One case's lookup, the case picked and the hour marked by the caller (`problemReplyCheck`, `problemReplyWatch`): `last`
   * is the mark before, put back when the phone says not now. `watch`: a screen's name for its visit (its one circuit), or
   * '' for the hourly lookup's circuit of its own. */
  function problemReplyAsk(c, nowS, last, watch) {
    // (Build 34) the case and the reply's day go with a reply found, for SOMETHING NEW's key (08s-something-new.js); never its secret
    var out = { asked: 1, found: 0, skipped: '', code: String(c.c || ''), day: 0, msg: 0 };
    // (Build 34) the case code goes with the secret to the phone, never further: the phone holds a signed message to it
    var ask = { op: 'reply', key: c.k, case: c.c };
    if (watch) ask.watch = watch;
    problemReplyRunning = bridgeAsk('problemReport', ask, 90000).then(function (t) {
      var got = problemReplyRead(t);
      helpAsked(c.c, nowS);
      // (Build 34) a signed message of the team's: into the case's thread in ASK FOXY (08s-help.js), once, by its number;
      // the plain words beside it are never taken as well
      if (got && got.team) {
        if (helpTeamTake(c.c, got.team)) {
          if (c.p) problemCaseUpdate(c.c, { p: null });
          out.found = 1;
          // (the merge) SOMETHING NEW's key for it: the team's message by its number in the case, so each new one is told once
          out.msg = Number(got.team.n) || 0;
        }
      } else if (got && got.forged) {
        // (review M2) the phone said the signature did not hold: the words are dropped whole, never shown
        if (c.p) problemCaseUpdate(c.c, { p: null });
      } else if (got && got.r && got.r !== c.r && !helpSigned(c.c)) {
        // (Build 34 audit H6) a case that has had a signed message from the team takes no plain words again: a collector
        // that strips the signature could otherwise speak in the team's place, banner and all. Dropped whole, never told.
        // words already in the thread as an earlier plain reply (A, B, A) are not new: nothing marked, nothing told
        var added = helpPlainReply(c.c, got.r, got.d);
        // (audit review R6) the case keeps the latest words either way, for MY SUPPORT REPORTS: marked new only when they are
        var patch = added ? { r: got.r, rd: got.d, n: true } : { r: got.r, rd: got.d };
        if (c.p) patch.p = null;
        if (Object.keys(patch).length) problemCaseUpdate(c.c, patch);
        if (added) {
          out.found = 1;
          // (audit L2) the reply's day as a number, 20261211, for SOMETHING NEW's key: a second reply on another day is told
          out.day = Number(String(got.d).replace(/-/g, '')) || 0;
        }
      }
      if (got && got.forged) out.forged = 1;
      return out;
    }, function (e) {
      if (e && String(e.message || e) === PROBLEM_REPLY_SPACING) {
        save(PROBLEM_REPLY_ASKED, last);
        return { asked: 0, found: 0, skipped: 'spacing' };
      }
      if (e && String(e.message || e) === PROBLEM_REPLY_WATCH_ENDED) {
        save(PROBLEM_REPLY_ASKED, last);
        return { asked: 0, found: 0, skipped: 'ended' };
      }
      out.skipped = 'failed';
      return out;
    }).then(function (r) { problemReplyRunning = null; return r; }, function () { problemReplyRunning = null; return out; });
    return problemReplyRunning;
  }

  /* (Build 34, the keeper's ask: a reply reaches the phone quickly) Is this case waiting on the team: due (`problemReplyDue`),
   * asked about now (`helpAskable`), and the team's turn: its thread open and its last line not the team's, or the team's
   * request on it answered (sent, sending or declined); a case with no thread, while it has no reply. */
  function problemWaitingOne(c, nowS) {
    if (!problemReplyDue(c, nowS) || !helpAskable(c.c, nowS)) return false;
    var th = helpRead().filter(function (x) { return x.c === c.c; })[0];
    if (!th) return !c.r;
    if (th.st === 'closed') return false;
    var l = th.l[th.l.length - 1];
    if (!l || l.w !== 'team') return true;
    return !!(l.q && (l.q.s === 'sent' || l.q.s === 'sending' || l.q.s === 'declined'));
  }

  // of these case codes, those waiting on the team (in the order given, each once)
  function problemWaiting(codes) {
    var nowS = Math.floor(Date.now() / 1000);
    var want = {};
    (Array.isArray(codes) ? codes : []).forEach(function (x) { if (typeof x === 'string' && PROBLEM_CODE_RE.test(x)) want[x] = 1; });
    if (!Object.keys(want).length) return [];
    return problemCases().filter(function (c) { return c && want[c.c] && problemWaitingOne(c, nowS); })
      .map(function (c) { return String(c.c); });
  }

  /* (Build 34) The lookup a screen asks while it shows this case waiting on the team (26x-report-replies.js `rpWatch`):
   * the same lookup as `problemReplyCheck` (the secret alone, its proof of work, a circuit of its own, the phone's two
   * minutes from a beta batch), but for the case on the screen and not held to the hour; it marks the hour, so the
   * opening's lookup of a random case does not come beside it. One at a time ('running' while one is out); 'none' when
   * the case no longer waits; 'busy' while money moves. */
  function problemReplyWatch(code, opts) {
    if (problemReplyRunning) return Promise.resolve({ asked: 0, found: 0, skipped: 'running' });
    var o = opts && typeof opts === 'object' ? opts : {};
    // (review M2) the screen's visit names its one circuit; a lookup with none is not the screen's
    var watch = typeof o.watch === 'string' && PROBLEM_WATCH_RE.test(o.watch) ? o.watch : '';
    if (!watch) return Promise.resolve({ asked: 0, found: 0, skipped: 'none' });
    var busy = typeof o.busy === 'function' ? o.busy : function () { return false; };
    var nowS = Math.floor(Date.now() / 1000);
    var c = problemPendingTidy().filter(function (x) { return x && x.c === code; })[0];
    if (!c || !problemWaitingOne(c, nowS)) return Promise.resolve({ asked: 0, found: 0, skipped: 'none' });
    if (busy()) return Promise.resolve({ asked: 0, found: 0, skipped: 'busy' });
    var last = Number(load(PROBLEM_REPLY_ASKED, 0)) || 0;
    save(PROBLEM_REPLY_ASKED, nowS);
    return problemReplyAsk(c, nowS, last, watch);
  }

  /* (Build 34 review of reply-fast, M2) A screen's watch ended (its screen went, Foxy put away, twenty minutes up): the
   * phone stops its lookup in flight (answered "not sent"), posts nothing more on its name and closes its circuits, so a
   * payment that starts now shares Tor with nothing of it. Nothing to wait for. */
  function problemReplyWatchEnd(watch) {
    if (typeof watch !== 'string' || !PROBLEM_WATCH_RE.test(watch)) return;
    try { bridgeAsk('problemReport', { op: 'replyEnd', watch: watch }, 10000).catch(function () {}); } catch (e) { /* no phone */ }
  }

  // what the screen may read of a case: never its secret
  function problemCaseShown(c) {
    var v = { c: c.c, t: c.t };
    // what was sent (08q-problem.js `problemSentOf`): the person's words and the payment's date, direction and amount
    if (typeof c.w === 'string' && c.w) v.w = c.w.slice(0, PROBLEM_TEXT_MAX);
    var p = c.pay;
    if (p && typeof p === 'object') {
      var pay = {};
      if (typeof p.t === 'number' && isFinite(p.t) && p.t > 0) pay.t = Math.floor(p.t);
      if (p.dir === 'in' || p.dir === 'out') pay.dir = p.dir;
      if (typeof p.amt === 'number' && isFinite(p.amt) && p.amt >= 0) pay.amt = Math.floor(p.amt);
      if (typeof p.u === 'string' && /^[a-z]{1,8}$/.test(p.u)) pay.u = p.u;
      if (Object.keys(pay).length) v.pay = pay;
    }
    if (typeof c.r === 'string' && c.r) { v.r = c.r; v.rd = typeof c.rd === 'string' ? c.rd : ''; v.n = c.n === true; }
    return v;
  }
