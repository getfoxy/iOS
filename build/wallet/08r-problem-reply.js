  /* ---- REPORT A PROBLEM: replies (Build 33; docs/PROBLEM-REPORTS.md, "Replies") -------------------------------------
   *
   * Each report gets a secret of its own when it is made (`problemReplySecret`: 32 random bytes), kept beside its case
   * code in `foxy.problems` (the native store, never in a backup) once the collector took the report, and never logged.
   * The report carries only the secret's hash (`rk`, `problemReplyId`), so nothing in it ties it to this phone or to its
   * beta reports.
   *
   * `problemReplyCheck` asks the collector, over Tor and on a circuit of its own for each case, whether the team replied:
   * the phone posts the secret alone to the collector's /q (FoxyBridge+Problem.swift, op `reply`) and gets the reply or
   * "none", the same 4,096 bytes either way. The secret goes nowhere else. At most once an hour, only for a case under 30
   * days old or still with no reply (90 days at most: the collector keeps a report no longer), and never while money
   * moves: the screen asks it only once home is up and no payment runs (26x-report-problem.js `rpReplyKick`), and `busy`
   * is asked again before each case. A reply is kept with its case as plain text, marked new until the person opens it. */
  var PROBLEM_REPLY_ASKED = 'foxy.problems.asked';
  var PROBLEM_REPLY_EVERY_S = 3600;
  var PROBLEM_REPLY_FRESH_S = 30 * 86400;
  var PROBLEM_REPLY_KEPT_S = 90 * 86400;
  var PROBLEM_REPLY_MAX = 1000;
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

  /* The collector's answer: { r, d } (the reply as plain text and its day), or null when it is not one. An empty `r`
   * is "no reply". The text is kept as it came but for control characters (a line break stays), to PROBLEM_REPLY_MAX. */
  function problemReplyRead(text) {
    var o;
    try { o = JSON.parse(String(text)); } catch (e) { return null; }
    if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.r !== 'string' || typeof o.d !== 'string') return null;
    var r = o.r.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '').trim();
    if (r.length > PROBLEM_REPLY_MAX) r = r.slice(0, PROBLEM_REPLY_MAX);
    return { r: r, d: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(o.d) ? o.d : '' };
  }

  // one case's record changed, read again from the store first so nothing written meanwhile is lost
  function problemCaseUpdate(code, patch) {
    var l = problemCases();
    var hit = false;
    l.forEach(function (c) { if (c.c === code) { for (var k in patch) c[k] = patch[k]; hit = true; } });
    if (hit) save(PROBLEM_KEY, l);
    return hit;
  }

  /* Ask about every case due, one after another. `opts.busy()`: true while money moves (asked before each case; the
   * check stops there). Resolves { asked, found, skipped }: `skipped` 'hour' within the hour of the last check, 'none'
   * with no case due, 'busy' when it stopped for a payment, 'failed' when the phone could not ask. */
  function problemReplyCheck(opts) {
    if (problemReplyRunning) return problemReplyRunning;
    var o = opts && typeof opts === 'object' ? opts : {};
    var busy = typeof o.busy === 'function' ? o.busy : function () { return false; };
    var nowS = Math.floor(Date.now() / 1000);
    var last = Number(load(PROBLEM_REPLY_ASKED, 0)) || 0;
    if (last > 0 && nowS - last < PROBLEM_REPLY_EVERY_S && last <= nowS) return Promise.resolve({ asked: 0, found: 0, skipped: 'hour' });
    var due = problemCases().filter(function (c) { return problemReplyDue(c, nowS); });
    if (!due.length) return Promise.resolve({ asked: 0, found: 0, skipped: 'none' });
    if (busy()) return Promise.resolve({ asked: 0, found: 0, skipped: 'busy' });
    save(PROBLEM_REPLY_ASKED, nowS);
    var out = { asked: 0, found: 0, skipped: '' };
    var problemReplyNext = function (i) {
      if (i >= due.length) return Promise.resolve(out);
      if (busy()) { out.skipped = 'busy'; return Promise.resolve(out); }
      var c = due[i];
      out.asked += 1;
      return bridgeAsk('problemReport', { op: 'reply', key: c.k }, 90000).then(function (t) {
        var got = problemReplyRead(t);
        if (got && got.r && got.r !== c.r) {
          problemCaseUpdate(c.c, { r: got.r, rd: got.d, n: true });
          out.found += 1;
        }
        return problemReplyNext(i + 1);
      }, function () { out.skipped = 'failed'; return out; });
    };
    problemReplyRunning = problemReplyNext(0).then(function (r) { problemReplyRunning = null; return r; },
      function () { problemReplyRunning = null; return out; });
    return problemReplyRunning;
  }

  // what the screen may read of a case: never its secret
  function problemCaseShown(c) {
    var v = { c: c.c, t: c.t };
    if (typeof c.r === 'string' && c.r) { v.r = c.r; v.rd = typeof c.rd === 'string' ? c.rd : ''; v.n = c.n === true; }
    return v;
  }
