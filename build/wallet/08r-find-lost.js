  /* ---- FIND LOST MONEY and PROVE THIS PAYMENT: the rules (build/app/26zb-find-lost.js draws them) ------------------
   *
   * Fixed rules, no AI: each answer is worked out from this phone's own records (history, the quote and melt records, the
   * held pieces, the money journal through `flJournal`) and from what the payment's own mint says when asked (NUT-07 for
   * pieces, the quote's state for an invoice). The rules hand back a code, figures and the one button that fixes it; the
   * app says each code in fixed, translated words. Cards are left out until Build 34.
   *
   * Every rule ends in an answer. Where something cannot be known from here (a mint that does not answer, a time before the
   * journal began) the code says exactly that, never that nothing is known.
   *
   * What leaves the phone: only the questions a payment's own mint already answers for this wallet, each to that mint and
   * no other, over Tor: the state of pieces by their public value (Y), the state of a quote by its id. A pasted text is
   * never sent anywhere, never kept and never logged; an unclaimed quote id goes only to the mint that made it. */

  var FL_TEXT_MOST = 20000;
  var FL_YS_MOST = 256;
  var FL_ASK_MS = 20000;
  /* (Build 34, the keeper's phone test 2026-12-11) A mint's piece checks: at most FL_YS_PER_CALL Ys to a call (the mint's
   * own cap where it says a lower one, `mintArrayCap`), at most FL_CALLS_AT_ONCE calls to one mint at once, every mint at
   * once. Asked one token at a time, sixteen sent tokens were sixteen calls of 1 to 2.7 s each, one after another: 13 s
   * before the first answer showed. */
  var FL_YS_PER_CALL = 100;
  var FL_CALLS_AT_ONCE = 3;
  /* (Build 34, the review's M3, the keeper's privacy default) Sent tokens are never asked about together: each token's
   * pieces go in a check of their own, on that token's own circuit (`token:<hash>`, as the token screen asks), so a mint
   * is never told which tokens came from one wallet. FL_TOKENS_AT_ONCE tokens are asked at once, every mint together. */
  var FL_TOKENS_AT_ONCE = 4;

  /* ---------- reading what the person pasted ---------- */

  /* What a pasted text is, read on this phone alone: { kind, ... }. Kinds: 'empty', 'toolong', 'token' ({ mint, amount, unit,
   * n, ys, locked }), 'invoice' ({ payHash, expired }), 'hex' ({ hex, hashed }: a payment hash, a preimage or a transaction
   * id, all 64 hex digits), 'proof' (a PROOF OF PAYMENT another Foxy shared: { proof } with its public parts only),
   * 'address' ({ address }), 'unknown'. Hostile text is only ever matched against fixed shapes: nothing is run, nothing
   * longer than FL_TEXT_MOST is read, and no field of the answer holds the text itself or anything that can spend. */
  /* (leftovers fix L1) Text that is never an invoice's ID, by its prefix, so never sent to a mint as one: a Nostr key or
   * note (nsec is a secret key), an extended key (xprv/tprv… are secret), an LNURL, a Lightning offer, invoice or address
   * code, a cashu token or request, a fedimint code, an Ecash ID. */
  var FL_NOT_QUOTE_ID = /^(?:(?:nsec|npub|nprofile|nevent|naddr|nrelay|note|ncryptsec|lnurl|lno|lni|fed|ecashid|foxyid)1|[xtyzuv](?:prv|pub)|ln(?:bc|tb|bcrt)|cashu[AB]|creq[AB])/i;

  /* 64 hex digits are a quote id only at a mint whose quote ids this phone has seen in that shape (a payment hash, a preimage
   * or a hex private key otherwise: never sent to a mint as an ID). */
  function flHexQuoteShape(home) {
    return flQuoteRecords().some(function (q) { return canonicalMint(String(q.mint || '')) === home && /^[0-9a-f]{64}$/.test(String(q.quote || '')); });
  }

  function flPasteRead(text) {
    var raw = String(text == null ? '' : text);
    if (raw.length > FL_TEXT_MOST) return { kind: 'toolong' };
    // control characters, zero-width and direction marks, and spaces a share sheet adds, gone; nothing else is changed
    var t = raw.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim();
    if (!t) return { kind: 'empty' };
    if (/^\{[\s\S]*\}$/.test(t)) {
      var pr = null;
      try { pr = JSON.parse(t); } catch (e) { pr = null; }
      if (pr && typeof pr === 'object' && !Array.isArray(pr)) {
        var proof = flProofPublic(pr);
        if (proof) return { kind: 'proof', proof: proof };
      }
      return { kind: 'unknown' };
    }
    var plain = t.replace(/^(?:web\+cashu:\/\/|cashu:|lightning:|bitcoin:)/i, '').replace(/\?.*$/, '').replace(/\s+/g, '');
    var kind = null;
    try { kind = FoxyWallet.classify(plain); } catch (e) { kind = null; }
    if (kind === 'token' || /^cashu[AB][A-Za-z0-9_\-+/=]{20,}$/.test(plain)) {
      var info = null;
      try { info = FoxyWallet.tokenInfo(plain); } catch (e) { info = null; }
      var pieces = piecesOfText(plain);
      if (!info || !pieces.length) return { kind: 'unknown' };
      var ys = [];
      pieces.slice(0, FL_YS_MOST).forEach(function (p) { var y = lookupOf(p); if (y) ys.push(y); });
      var locked = pieces.some(function (p) { return /^\s*\[\s*"(?:P2PK|HTLC)"/.test(String(p.secret || '')); });
      return { kind: 'token', mint: canonicalMint(String(info.mint || '')), amount: Math.max(0, satsOf(info.amount) || 0),
        unit: unitOf(info.unit) || 'sat', n: pieces.length, ys: ys, locked: locked };
    }
    if (kind === 'invoice' || /^ln(?:bc|tb|bcrt|tbs)[0-9a-z]{20,}$/i.test(plain)) {
      var ph = '';
      try { ph = invoicePaymentHash(plain) || ''; } catch (e) { ph = ''; }
      if (!/^[0-9a-f]{64}$/.test(ph)) return { kind: 'unknown' };
      var exp = 0;
      try { exp = Number(invoiceExpiresAt(plain)) || 0; } catch (e) { exp = 0; }
      return { kind: 'invoice', payHash: ph, expired: exp > 0 && exp * 1000 < Date.now() };
    }
    var hex = plain.toLowerCase().replace(/:\d{1,6}$/, '');
    if (/^[0-9a-f]{64}$/.test(hex)) return { kind: 'hex', hex: hex, hashed: flSha(hex) };
    if (kind === 'address') return { kind: 'address', address: plain };
    /* an invoice's ID at its mint (a quote id: letters, digits, - and _), as a receipt, a report or another phone's history
     * keeps it: asked of a mint only when the person says so (`flFromWords`) */
    if (!kind && /^[A-Za-z0-9_-]{16,128}$/.test(t) && /[0-9]/.test(t) && !FL_NOT_QUOTE_ID.test(t)) return { kind: 'quoteId' };
    return { kind: 'unknown' };
  }

  function flSha(hex) {
    try { return hexOf(sha256(Array.prototype.slice.call(bytesOfHex(hex)))); } catch (e) { return ''; }
  }

  /* A PROOF OF PAYMENT's public parts, each checked for its shape, or null: never a token, a secret, a signature or a key,
   * whatever the text held besides. */
  function flProofPublic(pr) {
    var out = {};
    var hex = function (v) { return typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v.trim()) ? v.trim().toLowerCase() : ''; };
    if (hex(pr.paymentHash)) out.paymentHash = hex(pr.paymentHash);
    if (hex(pr.preimage)) out.preimage = hex(pr.preimage);
    if (hex(String(pr.txid || '').replace(/:\d+$/, ''))) out.txid = hex(String(pr.txid).replace(/:\d+$/, ''));
    if (typeof pr.invoice === 'string' && /^ln[a-z0-9]{20,}$/i.test(pr.invoice.trim()) && pr.invoice.length < 4000) out.invoice = pr.invoice.trim();
    if (typeof pr.fingerprint === 'string' && /^[0-9a-z]{14}$/.test(pr.fingerprint)) out.fingerprint = pr.fingerprint;
    var ys = (Array.isArray(pr.ys) ? pr.ys : []).filter(function (y) { return typeof y === 'string' && /^0[23][0-9a-f]{64}$/i.test(y); })
      .slice(0, FL_YS_MOST).map(function (y) { return y.toLowerCase(); });
    if (ys.length) out.ys = ys;
    if (typeof pr.mint === 'string' && /^https?:\/\/[^\s"<>]{3,200}$/.test(pr.mint)) out.mint = canonicalMint(pr.mint);
    return Object.keys(out).length ? out : null;
  }

  /* ---------- the rules ---------- */

  function flFix(op, ref) { return { op: op, ref: ref == null ? '' : String(ref) }; }
  function flVerdict(code, o) { return Object.assign({ code: code, fix: null, report: false }, o || {}); }
  function flAllSpent(s) { return !!s && s.n > 0 && s.spent === s.n; }
  function flNoneSpent(s) { return !!s && s.n > 0 && s.unspent === s.n; }
  /// What a journal step was doing, in a word the words can say: 'melt' (a payment), 'mint' (collecting) or 'swap'.
  function flStepOp(s) { var op = String((s && (s.op || (s.step && s.step.op))) || ''); return op === 'melt' || op === 'mint' ? op : 'swap'; }
  /* The newest of Foxy's older records (archive rows) a text names, as a verdict's figures: { dir, amount, unit, mint, at }.
   * A row of the archive is a payment HISTORY no longer shows (past its 500 rows, or cleared), never a guess. */
  function flArchivedPick(list) {
    var rows = (Array.isArray(list) ? list : []).filter(function (a) { return a && (a.dir === 'in' || a.dir === 'out'); });
    if (!rows.length) return null;
    var a = rows[rows.length - 1];
    return { dir: a.dir, amount: Math.max(0, Math.round(Number(a.a) || 0)), unit: a.u === 'usd' ? 'usd' : 'sat', mint: String(a.m || ''),
      at: Number(a.t) > 0 ? Number(a.t) * 1000 : 0, failed: a.s === 'fail' };
  }

  /* One history row (`tx`, as HISTORY shows it) and what was found about it (`f`):
   *   open      the journal's `killed` steps for this payment: Foxy was stopped in the middle of them, and no recovery
   *             followed (08q-find-lost-journal.js `killed`)
   *   running   its steps under way right now (`journalOpen`): still going, waiting for the mint's answer
   *   unmatched the mint issued its invoice and this phone could not account for the claim (`issuedUnmatched`, kept for a
   *             report)
   *   offline   no route to any mint right now
   *   stuck     the paid-not-collected record of its invoice ({ quote, unclaimed })
   *   quote     this phone's record of its invoice still open ({ quote, expiry }), and `quoteState` the mint's word for it
   *             ('PAID', 'UNPAID', 'ISSUED'), or `quoteSilent` when the mint was asked and did not answer
   *   melt      its payment still held against a melt quote, and `meltState` ('PENDING', 'PAID', 'UNPAID', 'FAILED') or
   *             `meltSilent`
   *   token     a sent token's state ('taken', 'waiting'), or `tokenSilent`
   *   ys        its pieces' states at its mint ({ n, spent, unspent, pending }), or `ysSilent`
   *   onchain   its address's record ({ paid, issued }), or `chainSilent`
   * Returns { code, fix, report, ... }. */
  function flRowCase(tx, f) {
    var t = tx || {};
    var x = f || {};
    var out = t.dir !== 'in';
    var net = t.net || (/^onchain-/.test(String(t.hash || '')) ? 'chain' : (t.token || /^(token-|req-|tap-change-|reclaim-)/.test(String(t.hash || ''))) ? 'cashu' : 'ln');
    var base = { hash: String(t.hash || ''), mint: String(t.mint || ''), amount: Math.round(Number(t.unit === 'usd' ? t.amount : t.sats) || 0),
      unit: t.unit === 'usd' ? 'usd' : 'sat', at: Number(t.atMs) || 0 };
    var v = function (code, more) { return flVerdict(code, Object.assign({}, base, more || {})); };
    if (Array.isArray(x.running) && x.running.length) return v('step-running', { op: flStepOp(x.running[0]) });
    if (Array.isArray(x.open) && x.open.length) return v('open-step', { fix: flFix('recover') });
    if (x.unmatched) return v('ln-in-unmatched', { report: true });
    if (t.spentElsewhere) return v('spent-elsewhere');
    if (out && (t.didNotGo || t.failed)) return v('out-back');
    /* (Build 34, the review's M1) a load put onto the person's own card: it was never handed to anyone, so it is neither
     * waiting for someone nor theirs to take back; its pieces are not asked about */
    if (out && x.card) return v('done');
    if (x.offline && (t.pending || t.atRisk || (out && t.token))) return v('offline', { fix: flFix('again') });
    if (net === 'ln' && !out) {
      if (x.stuck) return v('ln-in-paid', { fix: flFix('collect', x.stuck.quote) });
      if (x.quoteState === 'PAID') return v('ln-in-paid', { fix: flFix('collect', x.quote && x.quote.quote) });
      /* ISSUED: the mint has signed. A record still here means the answer was lost (or a claim is finishing now): the
       * recovery door brings it back (`sweepQuotes` -> `recoverIssued`), never a fresh claim, which the mint refuses */
      if (x.quoteState === 'ISSUED') return t.pending ? v('ln-in-issued', { fix: flFix('recover') }) : v('in-done');
      if (x.quoteState === 'UNPAID') {
        var expired = !!(x.quote && Number(x.quote.expiry) > 0 && Number(x.quote.expiry) * 1000 < Date.now());
        return v(expired ? 'ln-in-expired' : 'ln-in-unpaid');
      }
      if (x.quoteSilent) return v('mint-silent', { fix: flFix('again') });
      if (!t.pending) return v('in-done');
      return v('no-record', { report: true });
    }
    if (net === 'ln' || net === 'chain') {
      if (out && x.melt) {
        if (x.meltSilent) return v('mint-silent', { fix: flFix('again') });
        if (x.meltState === 'PAID') return v('out-paid', { fix: flFix('settle') });
        if (x.meltState === 'UNPAID' || x.meltState === 'FAILED') return v('out-back', { fix: flFix('settle') });
        return v('out-pending', { fix: flFix('settle') });
      }
      if (out) {
        if (t.pending) {
          if (x.ysSilent) return v('mint-silent', { fix: flFix('again') });
          if (flAllSpent(x.ys)) return v('out-paid');
          if (x.ys && x.ys.unspent > 0) return v('held', { fix: flFix('recover') });
          if (x.ys && x.ys.pending > 0) return v('out-pending', { fix: flFix('settle') });
          return v('out-pending', { fix: flFix('settle') });
        }
        return v('out-paid', { fix: flFix('prove') });
      }
      // an on-chain receive
      if (x.chainSilent) return v('mint-silent', { fix: flFix('again') });
      if (x.onchain && Number(x.onchain.paid) > Number(x.onchain.issued || 0)) return v('chain-in-claim', { fix: flFix('collectChain', x.onchain.quote) });
      if (t.pending) return v('chain-in-wait', { fix: flFix('again') });
      return v('in-done');
    }
    // ecash
    if (out) {
      if (t.token) {
        if (x.tokenSilent) return v('mint-silent', { fix: flFix('again') });
        if (x.token === 'taken') return v('ecash-out-taken', { fix: flFix('prove') });
        if (x.token === 'waiting') {
          /* (Build 34) locked to the person it was sent to: theirs alone to take, never offered back (`flTakeBackHow`); an
           * Ecash ID payment past its time lock comes back by this phone's refund key */
          var how = x.takeBack || { can: true };
          if (!how.can) return v('ecash-out-locked', { until: Number(how.until) || 0 });
          return v('ecash-out-waiting', { fix: flFix(how.refund ? 'refund' : 'takeBack', t.hash) });
        }
      }
      if (x.ysSilent) return v('mint-silent', { fix: flFix('again') });
      if (flAllSpent(x.ys)) return v('ecash-out-taken', { fix: flFix('prove') });
      if (x.ys && x.ys.pending > 0) return v('ecash-in-pending', { fix: flFix('again') });
      // pieces that left and are still unspent, with no token left on this phone to take them back with
      if (x.ys && x.ys.unspent > 0) return v('no-record', { report: true });
      return v('done', { fix: flFix('prove') });
    }
    if (t.pending || t.atRisk) return v('held', { fix: flFix('recover') });
    return v('in-done');
  }

  /* What a pasted text (read by `flPasteRead`) is, and what to do about it, for someone who was to receive money:
   *   hits       this phone's rows the text names (`findPayment`): [{ hash, dir }]
   *   taken      ecash this phone swapped in before rows kept a fingerprint ({ at })
   *   quote      this phone's open invoice record with its payment hash, `quoteState`, `quoteSilent`
   *   states     a token's pieces at its mint ({ n, spent, unspent, pending }), or `statesSilent`
   *   onchain    this phone's address record, `onchainState` ({ paid, issued }), `chainSilent`
   *   offline    no route
   *   mintBad    a token's mint address is not one Foxy contacts (`mintUrlProblem`): it is never asked
   *   mintNew    a token's mint is not one of this phone's, and the person has not said to ask it yet
   *   unmatched  this phone's invoice was issued and the claim could not be accounted for (`issuedUnmatched`)
   *   archived   rows of Foxy's older records (`archiveFind`: past HISTORY's 500 rows, or cleared) the text names
   *   capped     a token's pieces past the first FL_YS_MOST, not asked about */
  function flPasteCase(p, f) {
    var r = p || { kind: 'unknown' };
    var x = f || {};
    var hits = Array.isArray(x.hits) ? x.hits : [];
    if (r.kind === 'empty' || r.kind === 'toolong' || r.kind === 'unknown') return flVerdict('unreadable');
    if (r.kind === 'token') {
      var tb = { mint: r.mint, amount: r.amount, unit: r.unit };
      if (r.n > FL_YS_MOST) tb.capped = { asked: FL_YS_MOST, of: r.n };
      if (x.mintBad) return flVerdict('ecash-mint-bad', { amount: r.amount, unit: r.unit });
      if (x.mintNew) return flVerdict('ecash-mint-new', Object.assign(tb, { fix: flFix('askMint'), unprotected: !!x.unprotected }));
      if (x.offline) return flVerdict('offline', Object.assign(tb, { fix: flFix('again') }));
      if (x.statesSilent) return flVerdict('mint-silent', Object.assign(tb, { fix: flFix('again') }));
      var s = x.states;
      if (s && s.pending > 0) return flVerdict('ecash-in-pending', Object.assign(tb, { fix: flFix('again') }));
      if (flNoneSpent(s)) return flVerdict(r.locked ? 'ecash-in-locked' : 'ecash-in-new', Object.assign(tb, { fix: flFix('receive') }));
      /* spent, and this phone's rows name it: which way decides the words. Money in (a receive, or ecash this phone swapped
       * in) means this phone took it. A payment out alone means the other side took it; out and back in means it came
       * back to this phone. */
      var ins = hits.filter(function (h) { return h && h.dir === 'in'; });
      var outs = hits.filter(function (h) { return h && h.dir !== 'in'; });
      var tookIn = ins.length > 0 || !!x.taken;
      var at = x.taken ? Number(x.taken.at) * 1000 || 0 : 0;
      if (outs.length && tookIn) return flVerdict('ecash-out-back', Object.assign(tb, { hash: ins[0] ? ins[0].hash : outs[0].hash, at: at }));
      if (outs.length) return flVerdict('ecash-out-taken', Object.assign(tb, { hash: outs[0].hash, fix: flFix('prove') }));
      if (tookIn) return flVerdict('ecash-in-ours', Object.assign(tb, { hash: ins[0] ? ins[0].hash : '', at: at }));
      var oldT = flArchivedPick(x.archived);
      if (oldT) return flVerdict('archived', Object.assign(tb, oldT));
      return flVerdict('ecash-in-gone', tb);
    }
    if (r.kind === 'proof' && hits.length) return flVerdict('row', { hash: hits[0].hash });
    if (r.kind === 'invoice' || r.kind === 'hex' || r.kind === 'proof') {
      var proofOk = r.kind === 'hex' && !!x.quote && x.quote.payHash === r.hashed;
      var more = proofOk ? { proof: true } : {};
      if (x.quote && x.unmatched) {
        return flVerdict('ln-in-unmatched', { mint: String(x.quote.mint || ''), amount: satsOf(x.quote.amount) || 0,
          unit: x.quote.unit === 'usd' ? 'usd' : 'sat', report: true });
      }
      if (x.quote) {
        var qb = Object.assign({ mint: String(x.quote.mint || ''), amount: satsOf(x.quote.amount) || 0,
          unit: x.quote.unit === 'usd' ? 'usd' : 'sat' }, more);
        if (x.offline) return flVerdict('offline', Object.assign(qb, { fix: flFix('again') }));
        if (x.quoteSilent) return flVerdict('mint-silent', Object.assign(qb, { fix: flFix('again') }));
        if (x.quoteState === 'PAID') return flVerdict('ln-in-paid', Object.assign(qb, { fix: flFix('collect', x.quote.quote) }));
        // issued, with no row here: the answer was lost; the recovery door brings it back, never a fresh claim
        if (x.quoteState === 'ISSUED' && !hits.length) return flVerdict('ln-in-issued', Object.assign(qb, { fix: flFix('recover') }));
        if (x.quoteState === 'UNPAID') {
          var gone = r.expired || (Number(x.quote.expiry) > 0 && Number(x.quote.expiry) * 1000 < Date.now());
          return flVerdict(gone ? 'ln-in-expired' : 'ln-in-unpaid', qb);
        }
      }
      if (hits.length) return flVerdict('row', Object.assign({ hash: hits[0].hash }, more));
      var oldR = flArchivedPick(x.archived);
      if (oldR) return flVerdict('archived', Object.assign(oldR, more));
      if (r.kind === 'invoice') return flVerdict(r.expired ? 'ln-in-expired-other' : 'ln-in-not-ours');
      // (64 hex digits that name nothing here may be an invoice's ID at its mint, as a quote id often is: asked only if the person says so)
      if (r.kind === 'hex' && x.home) return flVerdict('ln-in-quote-id', { mint: x.home, fix: flFix('fromWords') });
      return flVerdict('not-found');
    }
    // an invoice's ID: its key from the words is looked for at the mint this phone is on, once the person says so (`flFromWords`)
    if (r.kind === 'quoteId') return x.home ? flVerdict('ln-in-quote-id', { mint: x.home, fix: flFix('fromWords') }) : flVerdict('unreadable');
    if (r.kind === 'address') {
      if (hits.length) return flVerdict('row', { hash: hits[0].hash });
      if (!x.onchain) return flVerdict('chain-not-ours');
      var cb = { mint: String(x.onchain.mint || '') };
      if (x.offline) return flVerdict('offline', Object.assign(cb, { fix: flFix('again') }));
      if (x.chainSilent) return flVerdict('mint-silent', Object.assign(cb, { fix: flFix('again') }));
      var st = x.onchainState || x.onchain;
      if (Number(st.paid) > Number(st.issued || 0)) return flVerdict('chain-in-claim', Object.assign(cb, { amount: Number(st.paid) - Number(st.issued || 0), fix: flFix('collectChain', x.onchain.quote) }));
      if (Number(st.paid) > 0) return flVerdict('in-done', cb);
      return flVerdict('chain-in-wait', Object.assign(cb, { fix: flFix('again') }));
    }
    return flVerdict('unreadable');
  }

  /* Money sent that is not in history (the worst case): every place it can be, from this phone's own records.
   *   open       steps Foxy was stopped in the middle of (the journal's `killed`, with no recovery after)
   *   running    steps under way right now: still going, not lost
   *   held       [{ mint, amount, unit }]: pieces set aside while a mint answers about a swap
   *   melts      [{ quote, mint, amount, unit }]: payments still with a mint
   *   unclaimed  [{ hash, mint, amount, unit }]: ecash sent and not picked up
   *   drops      journal `drop` entries ({ t, m, u, amt, why })
   *   dng        journal `dng` entries ({ t, h, m, u, amt })
   *   fall       the largest fall in a balance between two of the journal's snapshots that no row explains ({ t, m, u, by })
   *   journal    whether a journal is kept; `since` (ms) when its record starts
   * { code: 'found' | 'nothing', items: [verdict], since, journal }. */
  function flSentCase(f) {
    var x = f || {};
    var items = [];
    if (Array.isArray(x.running) && x.running.length) {
      items.push(flVerdict('step-running', { mint: (x.running[0] && x.running[0].m) || '', count: x.running.length, op: flStepOp(x.running[0]) }));
    }
    if (Array.isArray(x.open) && x.open.length) {
      var openMints = {};
      x.open.forEach(function (s) { if (s && s.m) openMints[s.m] = true; });
      items.push(flVerdict('open-step', { mint: Object.keys(openMints)[0] || '', count: x.open.length, fix: flFix('recover') }));
    }
    (x.melts || []).forEach(function (m) { items.push(flVerdict('out-pending', { mint: m.mint, amount: m.amount, unit: m.unit, fix: flFix('settle') })); });
    (x.held || []).forEach(function (h) { if ((satsOf(h.amount) || 0) > 0) items.push(flVerdict('held', { mint: h.mint, amount: h.amount, unit: h.unit, fix: flFix('recover') })); });
    (x.unclaimed || []).forEach(function (u) {
      if (!u) return;
      // (Build 34) ecash locked to the person it was sent to keeps its words, and no TAKE IT BACK (`flTakeBackHow`)
      if (u.code === 'ecash-out-locked') { items.push(flVerdict('ecash-out-locked', { hash: u.hash, mint: u.mint, amount: u.amount, unit: u.unit, until: Number(u.until) || 0 })); return; }
      // (the review's L1) a check that failed or was cut short: not known to be picked up, nor known not to be
      if (u.code === 'mint-silent') { items.push(flVerdict('mint-silent', { hash: u.hash, mint: u.mint, amount: u.amount, unit: u.unit, sent: true, fix: flFix('again') })); return; }
      items.push(flVerdict('ecash-out-waiting', { hash: u.hash, mint: u.mint, amount: u.amount, unit: u.unit,
        fix: flFix(u.fix && u.fix.op === 'refund' ? 'refund' : 'takeBack', u.hash) }));
    });
    (x.drops || []).forEach(function (d) {
      if (!d) return;
      items.push(flVerdict(d.why === 'set aside' ? 'set-aside' : 'spent-elsewhere', { mint: d.m, amount: Math.round(Number(d.amt) || 0), unit: d.u === 'usd' ? 'usd' : 'sat', at: Number(d.t) || 0 }));
    });
    (x.dng || []).forEach(function (d) {
      if (d) items.push(flVerdict('out-back', { hash: d.h, mint: d.m, amount: Math.round(Number(d.amt) || 0), unit: d.u === 'usd' ? 'usd' : 'sat', at: Number(d.t) || 0 }));
    });
    if (x.fall && Number(x.fall.by) > 0) {
      items.push(flVerdict('balance-fell', { mint: x.fall.m, amount: Math.round(Number(x.fall.by)), unit: x.fall.u === 'usd' ? 'usd' : 'sat', at: Number(x.fall.t) || 0, report: true }));
    }
    return { code: items.length ? 'found' : 'nothing', items: items, since: Number(x.since) || 0, journal: !!x.journal, report: !items.length,
      checks: x.checks || null };
  }

  /* "My balance seems too low": the balance at one mint in one unit now (`now`), against the journal's snapshot at `start`
   * ({ t, n, rate }), and every change between them named:
   *   rows    the history rows since (each { dir, amt, fee, int, failed, didNotGo, spentElsewhere, pending, forKeeper })
   *   drops   journal `drop` entries since (pieces taken out with no payment)
   *   held    sats set aside now (a swap the mint has not answered), and `heldStart` the part of them already set aside at
   *           the start (outside the start's balance too): only the change between the two is named
   *   silent  whether this mint has not been answering
   *   rateNow the dollar price now, to name a price move
   * { lines: [{ code, amount }], start, now, unexplained, report }. A fall no record explains is a bug in Foxy's records,
   * and says so: `report` true. Without a snapshot (no journal, or none before `since`), the lines are from history alone
   * and `code` says the journal could not be used. */
  function flBalanceCase(f) {
    var x = f || {};
    var lines = [];
    var add = function (code, figure) { var n = Math.round(Number(figure) || 0); if (n > 0) lines.push({ code: code, amount: n }); };
    var rows = Array.isArray(x.rows) ? x.rows : [];
    var paid = 0, got = 0, fees = 0, moved = 0, spentEls = 0, back = 0;
    rows.forEach(function (r) {
      if (!r || r.forKeeper) return;
      var amt = Math.max(0, Math.round(Number(r.amt) || 0));
      var fee = Math.max(0, Math.round(Number(r.fee) || 0));
      if (r.dir === 'in') {
        if (r.pending || r.failed) return;
        if (r.int) moved -= amt; else got += amt;
        return;
      }
      if (r.didNotGo || r.failed) { back += amt; return; }
      if (r.spentElsewhere) { spentEls += amt; return; }
      if (r.int) moved += amt; else paid += amt;
      fees += fee;
    });
    var dropsAside = 0, dropsElse = 0;
    (Array.isArray(x.drops) ? x.drops : []).forEach(function (d) {
      if (!d) return;
      if (d.why === 'set aside') dropsAside += Math.round(Number(d.amt) || 0);
      else dropsElse += Math.round(Number(d.amt) || 0);
    });
    // held now, less what was already held at the start: the start's balance did not hold that either
    var heldMove = Math.round(Number(x.held) || 0) - Math.round(Number(x.heldStart) || 0);
    var held = Math.max(0, heldMove);
    var now = Math.round(Number(x.now) || 0);
    var start = x.start && Number.isFinite(Number(x.start.n)) ? { t: Number(x.start.t) || 0, n: Math.round(Number(x.start.n)), rate: Number(x.start.rate) || 0 } : null;
    add('bal-paid', paid);
    add('bal-fees', fees);
    add('bal-moved', moved);
    /* Pieces spent by another wallet are written twice, as a row ("Spent elsewhere") and as the journal's `drop`: the larger
     * of the two is the amount, never their sum. */
    var spentTotal = Math.max(spentEls, dropsElse);
    add('bal-spent-elsewhere', spentTotal);
    add('bal-set-aside', dropsAside);
    add('bal-held', held);
    add('bal-received', got);
    add('bal-did-not-go', back);
    if (x.silent) lines.push({ code: 'bal-mint-silent', amount: 0 });
    if (x.unit !== 'usd' && start && start.rate > 0 && Number(x.rateNow) > 0 && now > 0) {
      // the same sats priced at the start and now, in cents
      var cents = Math.round((start.rate - Number(x.rateNow)) * now / 1e8 * 100);
      if (cents > 0) lines.push({ code: 'bal-price', amount: cents });
    }
    if (!start) return { code: 'no-start', lines: lines, start: null, now: now, unexplained: 0, report: false };
    // what the records say the balance should be now; the drops are already in the spent elsewhere and set aside rows
    var expected = start.n + got - paid - fees - moved - spentTotal - dropsAside - heldMove;
    var unexplained = now - expected;
    if (unexplained < 0) lines.push({ code: 'bal-unexplained', amount: -unexplained });
    return { code: unexplained < 0 ? 'unexplained' : 'explained', lines: lines, start: start, now: now, unexplained: unexplained, report: unexplained < 0 };
  }

  /* PROVE THIS PAYMENT's share: the payment's PROOF OF PAYMENT (`txProof`, 26-render-history-and-contacts.js) and what its
   * mint said just now (`checked`), passed through a list of what may be shared, each value checked for its shape. Anything
   * else is left out, whatever the record held: never a token, a piece's secret or signature, a key, or a quote id. */
  function flShareProof(base, checked) {
    var b = base && typeof base === 'object' ? base : {};
    var out = {};
    var hex64 = function (v) { return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v); };
    if (typeof b.mint === 'string' && /^https?:\/\/[^\s"<>]{3,200}$/.test(b.mint)) out.mint = b.mint;
    if (b.network === 'ln' || b.network === 'cashu' || b.network === 'chain') out.network = b.network;
    if (b.dir === 'in' || b.dir === 'out') out.dir = b.dir;
    if (Number.isSafeInteger(b.amount) && b.amount >= 0) out.amount = b.amount;
    if (b.unit === 'sat' || b.unit === 'usd') out.unit = b.unit;
    if (typeof b.at === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(b.at)) out.at = b.at;
    if (b.status === 'paid' || b.status === 'pending') out.status = b.status;
    if (typeof b.invoice === 'string' && /^ln[a-z0-9]{20,4000}$/i.test(b.invoice)) out.invoice = b.invoice;
    if (hex64(b.paymentHash)) out.paymentHash = b.paymentHash;
    if (hex64(b.preimage) && b.dir === 'out') out.preimage = b.preimage;
    if (hex64(b.txid)) out.txid = b.txid;
    if (typeof b.address === 'string' && /^(bc1|tb1|bcrt1|[123mn])[a-zA-Z0-9]{20,90}$/.test(b.address)) out.address = b.address;
    if (typeof b.fingerprint === 'string' && /^[0-9a-z]{14}$/.test(b.fingerprint)) out.fingerprint = b.fingerprint;
    var ys = (Array.isArray(b.ys) ? b.ys : []).filter(function (y) { return typeof y === 'string' && /^0[23][0-9a-f]{64}$/.test(y); });
    if (ys.length) out.ys = ys.slice(0, FL_YS_MOST);
    var c = checked && typeof checked === 'object' ? checked : null;
    if (c) {
      var ck = {};
      if (typeof c.at === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(c.at)) ck.at = c.at;
      ['pieces', 'spent', 'unspent', 'pending'].forEach(function (k) { if (Number.isSafeInteger(c[k]) && c[k] >= 0) ck[k] = c[k]; });
      if (c.invoice === 'paid' || c.invoice === 'unpaid') ck.invoice = c.invoice;
      if (c.mint === 'unreached' || c.mint === 'silent' || c.mint === 'unasked') ck.mint = c.mint;
      out.checked = ck;
    }
    return Object.keys(out).length ? out : null;
  }

  /* ---------- asking a payment's own mint ---------- */

  function flAsk(mint, path, method, body, key) {
    if (!bridged() || !routeOpen()) return Promise.reject(Object.assign(new Error('no route'), { flOffline: true }));
    var at = canonicalMint(String(mint || ''));
    /* only an address the app would take as a mint: https (or an .onion over Tor), and never one with a sign-in part, a
     * query or a fragment, whatever a pasted text or a record named (`mintUrlProblem`, the app's one gate for them) */
    if (!/^https?:\/\//.test(at) || mintUrlProblem(at)) return Promise.reject(new Error('no-mint'));
    var o = { endpoint: at + path, method: method, foxyCircuit: circuitFor(key) };
    if (body) { o.headers = { 'Content-Type': 'application/json' }; o.requestBody = body; }
    return withTimeout(FoxyWallet.nativeRequest(o), FL_ASK_MS, 'the mint');
  }

  /// Pieces' states at their mint by their public values (NUT-07): { n, spent, unspent, pending }.
  function flYsStates(mint, ys) {
    var list = (Array.isArray(ys) ? ys : []).filter(function (y) { return typeof y === 'string' && /^0[23][0-9a-f]{64}$/i.test(y); })
      .slice(0, FL_YS_MOST).map(function (y) { return y.toLowerCase(); });
    if (!list.length) return Promise.resolve(null);
    var key = 'find-lost:ys:' + list[0].slice(2, 18);
    return flPartsAtOnce(list, flYsPerCall(mint), FL_CALLS_AT_ONCE, function (part) {
      return flAsk(mint, '/v1/checkstate', 'POST', { Ys: part }, key).then(function (j) { return (j && j.states) || []; });
    }).then(function (parts) {
      var out = { n: list.length, spent: 0, unspent: 0, pending: 0 };
      [].concat.apply([], parts).forEach(function (s) {
        var st = String((s && s.state) || '').toUpperCase();
        if (st === 'SPENT') out.spent += 1; else if (st === 'PENDING') out.pending += 1; else if (st === 'UNSPENT') out.unspent += 1;
      });
      // an answer that left a piece out says nothing of it: not read as unspent
      if (out.spent + out.unspent + out.pending !== out.n) throw new Error('the mint answered for some pieces only');
      return out;
    });
  }

  /// How many Ys go in one check at `mint`: FL_YS_PER_CALL, or the mint's own lower cap where this phone knows it.
  function flYsPerCall(mint) {
    var cap = FL_YS_PER_CALL;
    try {
      if (wallet && canonicalMint(String(mint || '')) === canonicalMint(String(mintUrl || ''))) cap = Math.min(cap, mintArrayCap(wallet));
    } catch (e) { cap = FL_YS_PER_CALL; }
    return Math.max(1, cap);
  }

  /* `list` in parts of at most `size`, at most `most` of them asked at once; `each` told of every part's answer as it comes
   * (any order). Resolves the answers in the list's order; rejects with the first part that failed. */
  function flPartsAtOnce(list, size, most, ask, each) {
    var all = Array.isArray(list) ? list : [];
    var step = Math.max(1, Math.floor(Number(size)) || 1);
    var parts = [];
    for (var i = 0; i < all.length; i += step) parts.push(all.slice(i, i + step));
    var got = new Array(parts.length);
    var next = 0;
    var flLane = function () {
      if (next >= parts.length) return Promise.resolve();
      var k = next++;
      return Promise.resolve().then(function () { return ask(parts[k], k); }).then(function (r) {
        got[k] = r;
        if (each) { try { each(r, parts[k], k); } catch (e) { /* the answer stands */ } }
        return flLane();
      });
    };
    var lanes = [];
    for (var j = 0; j < Math.min(Math.max(1, Math.floor(Number(most)) || 1), parts.length); j++) lanes.push(flLane());
    return Promise.all(lanes).then(function () { return got; });
  }

  /* Whether this phone can take back ecash it sent (`proofs`, the token's pieces): { can, refund, until }.
   *   plain ecash                                  yes (`takeBackToken` swaps it back)
   *   locked, and already signed for by this phone yes: an offline payer's own locked change, signed into the token
   *   locked to a key of this phone's alone        yes: a lock row of this phone's names it (`lockRowFor`)
   *   an Ecash ID payment (`cidOutboxRows`)        locked to the contact until its time lock (`until`, ms); after it, back
   *                                                by this phone's refund key (`refund`, `cidTakeBack`)
   *   anything else locked                         no: the person it was sent to is the only one who can take it
   * Read from this phone's own records: nothing is asked of a mint, and no key is walked for. */
  function flTakeBackHow(proofs, hash, token) {
    var locked = lockedProofs(proofs || []);
    if (!locked.length) return { can: true };
    var row = null;
    try {
      row = cidOutboxRows().filter(function (r) { return r && ((token && r.token === token) || (hash && r.hash === hash)); })[0] || null;
    } catch (e) { row = null; }
    if (row && Number(row.lockUntil) > 0 && row.refundPub) {
      return Number(row.lockUntil) * 1000 <= Date.now() ? { can: true, refund: true } : { can: false, until: Number(row.lockUntil) * 1000 };
    }
    var CT = window.CashuTS;
    var sigAll = false;
    try { sigAll = !!(CT && CT.isP2PKSigAll && CT.isP2PKSigAll(proofs)); } catch (e) { sigAll = true; }
    var signed = !sigAll && locked.every(function (pr) {
      if (!pr || !pr.witness) return false;
      try { return JSON.parse(pr.secret)[0] === 'P2PK' && CT.isP2PKSpendAuthorised(pr) === true; } catch (e) { return false; }
    });
    if (signed) return { can: true };
    var mine = locked.every(function (pr) {
      var to = '';
      try { to = String(lockedTo(pr) || ''); } catch (e) { to = ''; }
      return !!to && !!lockRowFor(to) && onlyLockedTo(pr, to, { swapNow: true });
    });
    return mine ? { can: true } : { can: false };
  }

  /// Whether a history row is a load put onto the person's own card (its note's `to: 'card'`, 20-helpers.js `_sentTokens`).
  function flCardLoad(hash) {
    if (!hash) return false;
    try { var m = (load('foxy.txmeta', {}) || {})[hash]; return !!(m && m.to === 'card'); } catch (e) { return false; }
  }

  /* Ecash this phone sent that nobody has picked up yet (the token on its history row, `_sentTokens`), each said as soon as
   * its mint answers (`onItem`). Each token is asked about on its own: its pieces in a check of their own (more than a mint
   * takes in one check: one after another), on that token's own circuit, FL_TOKENS_AT_ONCE tokens at once, every mint
   * together. A mint is never told which tokens came from one wallet (the review's M3). A load put onto the person's own
   * card is not a sent token: never listed, never asked about (M1). A token at a mint Foxy would not contact, or not one of
   * this phone's, or with no route, is listed from this phone's records. A check that failed or left a piece out is
   * MINT-SILENT for that token (TRY AGAIN), never read as picked up, nor said as waiting (L1). Otherwise
   * ECASH-OUT-WAITING with TAKE IT BACK, or ECASH-OUT-LOCKED where only the person it was sent to can take it
   * (`flTakeBackHow`). A token the mint says was picked up in every piece is remembered so (`forgetClaimedToken`: its text
   * kept on its note to show, no longer as a token not claimed), so the next scan does not ask about it again (the
   * re-review's L-a). `onAnswer`: told each time a mint's answer comes in, a finding or not. Resolves { items, n }. */
  function flSentWaiting(onItem, onAnswer) {
    var list = FoxyWallet._sentTokens() || [];
    var offline = !bridged() || !routeOpen();
    var items = [];
    var flSay = function (row, silent) {
      var base = { hash: row.hash, mint: row.mint, unit: row.unit, amount: row.unit === 'usd' ? row.amount : (row.sats != null ? row.sats : row.amount) };
      var v;
      if (silent) v = flVerdict('mint-silent', Object.assign(base, { sent: true, fix: flFix('again') }));
      else {
        var how = flTakeBackHow(row.proofs, row.hash, row.token);
        v = how.can ? flVerdict('ecash-out-waiting', Object.assign(base, { fix: flFix(how.refund ? 'refund' : 'takeBack', row.hash) }))
          : flVerdict('ecash-out-locked', Object.assign(base, { until: Number(how.until) || 0 }));
      }
      items.push(v);
      if (onItem) { try { onItem(v); } catch (e) { /* the list stands */ } }
    };
    var toAsk = [];
    list.forEach(function (e) {
      if (!e || /** @type {any} */ (e).card) return;
      var info = null;
      try { info = FoxyWallet.tokenInfo(e.token); } catch (x) { info = null; }
      if (!info || !info.proofs || !info.proofs.length) return;
      var row = { hash: e.hash, token: e.token, mint: info.mint, unit: unitOf(info.unit) || 'sat', amount: satsOf(info.amount) || 0, sats: info.sats,
        proofs: info.proofs };
      var m = canonicalMint(String(info.mint || ''));
      var ys = [];
      info.proofs.forEach(function (p) { var y = String(lookupOf(p) || '').toLowerCase(); if (ys.indexOf(y) < 0) ys.push(y); });
      if (offline || !m || mintUrlProblem(m) || !flMintKnown(m) || ys.some(function (y) { return !y; })) { flSay(row); return; }
      toAsk.push({ row: row, ys: ys, m: m, key: 'token:' + (e.hash || ys[0].slice(2, 18)) });
    });
    return flPartsAtOnce(toAsk, 1, FL_TOKENS_AT_ONCE, function (one) {
      var t = one[0];
      var states = {};
      // this token's pieces alone, on its own circuit: a part that fails leaves its pieces unknown, never spent
      return flPartsAtOnce(t.ys, flYsPerCall(t.m), 1, function (part) {
        return flAsk(t.m, '/v1/checkstate', 'POST', { Ys: part }, t.key).then(function (j) {
          var got = (j && Array.isArray(j.states)) ? j.states : [];
          got.forEach(function (st, i) {
            var y = String((st && st.Y) || part[i] || '').toLowerCase();
            var w = String((st && st.state) || '').toUpperCase();
            if (part.indexOf(y) >= 0 && (w === 'SPENT' || w === 'UNSPENT' || w === 'PENDING')) states[y] = w;
          });
        }, function () { /* left unknown */ });
      }).then(function () {
        var known = t.ys.every(function (y) { return !!states[y]; });
        if (!known) flSay(t.row, true);
        else if (!t.ys.every(function (y) { return states[y] === 'SPENT'; })) flSay(t.row);
        else { try { FoxyWallet.forgetClaimedToken(t.row.token); } catch (e) { /* asked again next time */ } }
      }, function () { flSay(t.row, true); }).then(function () {
        if (typeof onAnswer === 'function') { try { onAnswer(); } catch (e) { /* the scan goes on */ } }
      });
    }).then(function () { return { items: items, n: items.length }; });
  }

  /// An invoice's state at the mint that made it (the quote id goes to that mint and no other): 'PAID', 'UNPAID', 'ISSUED'.
  function flMintQuoteState(mint, quoteId) {
    return flAsk(mint, '/v1/mint/quote/bolt11/' + encodeURIComponent(String(quoteId)), 'GET', null, 'quote:' + quoteId).then(function (j) {
      var st = String((j && j.state) || '').toUpperCase();
      if (!st && j && typeof j.paid === 'boolean') st = j.paid ? (j.issued ? 'ISSUED' : 'PAID') : 'UNPAID';
      if (['PAID', 'UNPAID', 'ISSUED', 'PENDING'].indexOf(st) < 0) throw new Error('no state');
      return st === 'PENDING' ? 'UNPAID' : st;
    });
  }

  /// A payment's state at the mint paying it: 'PENDING', 'PAID', 'UNPAID', 'FAILED'.
  function flMeltQuoteState(mint, quoteId) {
    return flAsk(mint, '/v1/melt/quote/bolt11/' + encodeURIComponent(String(quoteId)), 'GET', null, 'melt:' + quoteId).then(function (j) {
      var st = String((j && j.state) || '').toUpperCase();
      if (['PENDING', 'PAID', 'UNPAID', 'FAILED'].indexOf(st) < 0) throw new Error('no state');
      return st;
    });
  }

  /// An address's record at its mint: { paid, issued } (sats confirmed and sats issued).
  function flOnchainState(mint, quoteId) {
    return flAsk(mint, '/v1/mint/quote/onchain/' + encodeURIComponent(String(quoteId)), 'GET', null, 'quote:' + quoteId).then(function (j) {
      return { paid: satsOf(j && j.amount_paid) || 0, issued: satsOf(j && j.amount_issued) || 0 };
    });
  }

  /* ---------- this phone's records ---------- */

  /** @return {Array<any>} */
  function flQuoteRecords() {
    return /** @type {Array<any>} */ ([]).concat(load(K.quotes, []) || [], load(K.quotesOld, []) || []).filter(function (q) { return q && q.quote; });
  }
  /** @return {any} */
  function flQuoteByPayHash(ph) {
    if (!ph) return null;
    return flQuoteRecords().filter(function (q) { return q.payHash === ph; })[0] || null;
  }
  /** @return {any} */
  function flQuoteById(id) {
    if (!id) return null;
    return flQuoteRecords().filter(function (q) { return q.quote === id; })[0] || null;
  }
  /** @return {Array<any>} */
  function flOnchainRecords() { return (load(K.onchain, []) || []).filter(function (r) { return r && r.quote; }); }
  function flAuditYs(hash) {
    try {
      var rec = (FoxyWallet.auditTrail(hash) || [])[0];
      return (rec && Array.isArray(rec.ys) ? rec.ys : []).filter(function (y) { return typeof y === 'string'; });
    } catch (e) { return []; }
  }
  /* This payment's journal steps that Foxy was stopped in the middle of (`killed`, with no recovery after) and those under
   * way right now (`running`): { killed, running }. */
  function flStepsFor(hash) {
    var out = /** @type {{ killed: Array<any>, running: Array<any> }} */ ({ killed: [], running: [] });
    if (!hash) return out;
    var mine = /** @type {Object<string, any>} */ ({});
    flJournal.forRef(hash, 0).forEach(function (e) { if (e && e.k === 'step') mine[e.i] = e; });
    if (!Object.keys(mine).length) return out;
    flJournal.killed(0).forEach(function (k) { if (mine[k.of]) out.killed.push(Object.assign({}, k, { step: mine[k.of] })); });
    flJournal.running().forEach(function (st) { if (st && mine[st.i]) out.running.push(st); });
    return out;
  }
  /* Whether a mint is one of this phone's: the one it is on, its home mint, one it has connected to before, or one it
   * holds a pile at. A token from any other is asked about only once the person says so (`flPasteCheck`). */
  function flMintKnown(m) {
    var at = canonicalMint(String(m || ''));
    if (!at) return false;
    if (at === canonicalMint(String(mintUrl || ''))) return true;
    try { if (FoxyWallet.homeMint && canonicalMint(String(FoxyWallet.homeMint() || '')) === at) return true; } catch (e) {}
    try { if (FoxyWallet.mintUsedBefore && FoxyWallet.mintUsedBefore(at)) return true; } catch (e) {}
    try { return piles().some(function (p) { return canonicalMint(p.mint) === at; }); } catch (e) { return false; }
  }

  /* Everything this phone and the payment's own mint say about one history row, then its rule (`flRowCase`). Asks nothing
   * of a mint for a row the rules already settle from this phone's records. */
  function flRowCheck(tx) {
    var t = tx || {};
    var steps = flStepsFor(t.hash);
    var f = /** @type {any} */ ({ open: steps.killed, running: steps.running });
    var offline = !bridged() || !routeOpen();
    var out = t.dir !== 'in';
    var mint = String(t.mint || mintUrl || '');
    var asks = [];
    var stuck = null;
    try { stuck = (FoxyWallet.stuckInvoices() || []).filter(function (q) { return q && q.quote === t.hash; })[0] || null; } catch (e) { stuck = null; }
    if (stuck) f.stuck = stuck;
    var quote = !out ? (flQuoteById(t.hash) || flQuoteByPayHash(t.payHash)) : null;
    // (an issued invoice this phone could not account for is kept for a report, and asked about no more: receive-keys)
    if (quote && quote.issuedUnmatched) { f.unmatched = true; return Promise.resolve(flRowCase(t, f)); }
    var melt = out ? (load(K.melting, []) || []).filter(function (m) { return m && (m.quote === t.hash || (t.bolt11 && m.bolt11 === t.bolt11)); })[0] : null;
    var chain = !out && /^onchain-/.test(String(t.hash || '')) ? flOnchainRecords().filter(function (r) {
      return String(t.hash).indexOf(r.quote) >= 0 || (t.address && r.address === t.address);
    })[0] : null;
    if (offline) f.offline = true;
    if (quote && !stuck && !offline) {
      f.quote = quote;
      asks.push(flMintQuoteState(quote.mint || mint, quote.quote).then(function (s) { f.quoteState = s; }, function () { f.quoteSilent = true; }));
    } else if (quote) f.quote = quote;
    if (melt && !offline) {
      f.melt = melt;
      asks.push(flMeltQuoteState(melt.mint || mint, melt.quote).then(function (s) { f.meltState = s; }, function () { f.meltSilent = true; }));
    } else if (melt) f.melt = melt;
    if (chain) {
      f.onchain = { quote: chain.quote, paid: Number(chain.paid) || 0, issued: Math.max(Number(chain.issued) || 0, Number(chain.seenIssued) || 0) };
      if (!offline && t.pending) {
        asks.push(flOnchainState(chain.mint || mint, chain.quote).then(function (s) { f.onchain.paid = s.paid; f.onchain.issued = s.issued; },
          function () { f.chainSilent = true; }));
      }
    }
    // (the review's M1) a load put onto the person's own card: never asked about as a sent token (`flRowCase` `card`)
    if (out && t.token && flCardLoad(t.hash)) f.card = true;
    else if (!offline && out && t.token && !melt) {
      var tys = [];
      try { piecesOfText(t.token).slice(0, FL_YS_MOST).forEach(function (p) { var y = lookupOf(p); if (y) tys.push(y); }); } catch (e) { tys = []; }
      var tm = '';
      try { tm = (FoxyWallet.tokenInfo(t.token) || {}).mint || ''; } catch (e) { tm = ''; }
      try { f.takeBack = flTakeBackHow((FoxyWallet.tokenInfo(t.token) || {}).proofs || [], t.hash, t.token); } catch (e) { f.takeBack = { can: false }; }
      asks.push(flYsStates(tm || mint, tys).then(function (s) { f.token = s && flAllSpent(s) ? 'taken' : s ? 'waiting' : null; },
        function () { f.tokenSilent = true; }));
    } else if (!offline && out && !melt && (t.pending || !t.token)) {
      var ys = flAuditYs(t.hash);
      if (ys.length && (t.pending || (t.net === 'cashu'))) {
        asks.push(flYsStates(mint, ys).then(function (s) { f.ys = s; }, function () { f.ysSilent = true; }));
      }
    }
    return Promise.all(asks).then(function () { return flRowCase(t, f); });
  }

  /* A pasted text, read and checked (`flPasteCase`): with this phone's history first, then the token's or the invoice's own
   * mint. The text itself is not kept, logged or sent. A token's mint is asked only when it is an address Foxy contacts
   * (`mintUrlProblem`), and, when it is not one of this phone's mints, only once the person said so (`opts.askNew`), as
   * the receive path asks before it goes to a new mint (`offerNewMint`). */
  function flPasteCheck(text, opts) {
    var o = opts || {};
    var r = /** @type {any} */ (flPasteRead(text));
    var f = /** @type {any} */ ({ hits: [] });
    var offline = !bridged() || !routeOpen();
    if (offline) f.offline = true;
    var find = function (s) { try { return (FoxyWallet.findPayment(s) || {}); } catch (e) { return {}; } };
    var old = function (ref) { flJournal.archived(ref).forEach(function (a) { (f.archived = f.archived || []).push(a); }); };
    var asks = [];
    // the mint an invoice's ID would be asked of: the one this phone is on (a phone restored from its words is on its mint)
    var home = canonicalMint(String(mintUrl || ''));
    if ((r.kind === 'quoteId' || (r.kind === 'hex' && flHexQuoteShape(home))) && home && !mintUrlProblem(home)) f.home = home;
    if (r.kind === 'token') {
      var got = find(String(text || '').trim());
      f.hits = got.hits || [];
      if (got.taken) f.taken = got.taken;
      if (mintUrlProblem(r.mint)) f.mintBad = true;
      else if (!flMintKnown(r.mint) && !o.askNew) { f.mintNew = true; f.unprotected = !!privacy.unprotected; }
      else if (!offline) asks.push(flYsStates(r.mint, r.ys).then(function (s) { f.states = s; }, function () { f.statesSilent = true; }));
    } else if (r.kind === 'invoice' || r.kind === 'hex' || r.kind === 'proof') {
      var ph = r.kind === 'invoice' ? r.payHash : r.kind === 'hex' ? r.hex : (r.proof.paymentHash || '');
      var q = flQuoteByPayHash(ph) || (r.kind === 'hex' ? flQuoteByPayHash(r.hashed) : null)
        || (r.kind === 'proof' && r.proof.preimage ? flQuoteByPayHash(flSha(r.proof.preimage)) : null);
      if (r.kind === 'proof') {
        ['preimage', 'paymentHash', 'invoice', 'txid'].forEach(function (k) {
          if (r.proof[k]) (find(r.proof[k]).hits || []).forEach(function (h) { if (!f.hits.some(function (x) { return x.hash === h.hash; })) f.hits.push(h); });
        });
        if (!f.hits.length) f.hits = find(JSON.stringify(r.proof)).hits || [];
      } else f.hits = find(String(text || '').trim().replace(/^lightning:/i, '')).hits || [];
      // Foxy's older records (past HISTORY's 500 rows, or cleared): by payment hash, and a preimage by what it hashes to
      if (!f.hits.length) {
        if (ph) old(ph);
        if (r.kind === 'hex' && r.hashed) old(r.hashed);
        if (r.kind === 'proof' && r.proof.preimage) old(flSha(r.proof.preimage));
      }
      if (q && q.issuedUnmatched) { f.quote = q; f.unmatched = true; }
      else if (q && !q.unclaimed) {
        f.quote = q;
        if (!offline) asks.push(flMintQuoteState(q.mint || mintUrl, q.quote).then(function (s) { f.quoteState = s; }, function () { f.quoteSilent = true; }));
      } else if (q && q.unclaimed) { f.quote = q; f.quoteState = 'PAID'; }
    } else if (r.kind === 'address') {
      f.hits = find(r.address).hits || [];
      var rec = flOnchainRecords().filter(function (x) { return x.address === r.address; })[0] || null;
      if (rec) {
        f.onchain = { quote: rec.quote, mint: rec.mint, paid: Number(rec.paid) || 0, issued: Number(rec.issued) || 0 };
        if (!offline) asks.push(flOnchainState(rec.mint, rec.quote).then(function (s) { f.onchainState = s; }, function () { f.chainSilent = true; }));
      }
    }
    return Promise.all(asks).then(function () { return Object.assign(flPasteCase(r, f), { kind: r.kind }); });
  }

  /* A paid invoice whose record is gone (a phone restored from its words, its data lost), by the ID the person pasted
   * (`flPasteRead` 'quoteId', or 64 hex digits that named nothing here): asked of the mint this phone is on, once the person
   * said so (ASK THE MINT on 'ln-in-quote-id'), and its key looked for among the keys the words make for invoices
   * (15-receiving.js `claimQuoteFromWords`, 50,000 back and on from the newest known). `further` k: SEARCH FURTHER's k-th
   * next 50,000, the person's own choice each time; nothing walks on by itself. The ID goes to that mint alone and is not
   * kept, logged or put in a verdict. A verdict, as `flPasteCase` gives:
   *   in-done            found and claimed: in the balance, with its row in history (`amount`, `unit`)
   *   ln-in-unpaid       the mint says it is not paid yet
   *   ln-in-given-out    the mint says it was paid out already (collected, on this phone or another with these words)
   *   ln-in-search-further  not among the keys walked, and more are left: SEARCH FURTHER (`fix.ref`, the next k)
   *   ln-in-not-ours     not made with these words, or no key left to walk
   *   quote-not-here      the mint does not know that ID
   *   offline / mint-silent  no route, or no answer: TRY AGAIN */
  function flFromWords(text, further) {
    var r = flPasteRead(text);
    var id = r.kind === 'quoteId' ? String(text).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trim()
      : r.kind === 'hex' ? r.hex : '';
    var home = canonicalMint(String(mintUrl || ''));
    var base = { mint: home };
    if (!id || !home) return Promise.resolve(flVerdict('unreadable'));
    if (!bridged() || !routeOpen()) return Promise.resolve(flVerdict('offline', Object.assign(base, { fix: flFix('again') })));
    if (r.kind === 'hex' && !flHexQuoteShape(home)) return Promise.resolve(flVerdict('not-found'));
    var k = Math.max(0, Math.floor(Number(further) || 0));
    /* (leftovers fix M1) A record of this invoice already on this phone: its state asked first, and only a paid one claimed;
     * after a claim that failed, a record now here (the key found and written, the mint having said PAID) is said by its
     * state, never as NOT AT THIS MINT, which is only for an ID the mint does not know with nothing of it here. */
    var claimIt = function () {
      return Promise.resolve().then(function () { return FoxyWallet.claimQuoteFromWords(home, id, k ? { further: k } : {}); });
    };
    var first = flQuoteById(id) ? flFromWordsLocal(id, base).then(function (v) { return v.code === 'ln-in-paid' ? claimIt() : { verdict: v }; })
      : claimIt();
    return first.then(function (got) {
      if (got && got.verdict) return got.verdict;
      var st = String((got && got.state) || '');
      if (st === 'claimed') return flVerdict('in-done', Object.assign(base, { amount: Math.max(0, Math.round(Number(got.sats) || 0)), unit: 'sat', fixed: true }));
      if (st === 'unpaid') return flVerdict('ln-in-unpaid', base);
      if (st === 'issued') return flVerdict('ln-in-given-out', base);
      if (st === 'not-ours' && Number(got.further) > 0) return flVerdict('ln-in-search-further', Object.assign(base, { fix: flFix('further', got.further) }));
      if (st === 'not-ours') return flVerdict('ln-in-not-ours', base);
      return flVerdict('mint-silent', Object.assign(base, { fix: flFix('again') }));
    }, function (e) {
      if (flQuoteById(id)) return flFromWordsLocal(id, base);
      var status = Number(e && (e.status || (e.response && e.response.status))) || 0;
      var said = String((e && e.message) || e || '');
      if ((status >= 400 && status < 500) || /not found|unknown|no such|does not exist/i.test(said)) return flVerdict('quote-not-here', base);
      return flVerdict('mint-silent', Object.assign(base, { fix: flFix('again') }));
    });
  }

  /* An invoice's record on this phone (M1), said by the state its mint gives now, as a pasted invoice of this phone's is:
   * PAID, NOT COLLECTED (COLLECT IT); PAID, BEING COLLECTED (ASK THE MINT); in history already; not paid yet; or the mint
   * silent (TRY AGAIN). */
  function flFromWordsLocal(id, base) {
    var q = flQuoteById(id);
    var qb = Object.assign({}, base, { mint: String((q && q.mint) || base.mint || ''), amount: satsOf(q && q.amount) || 0,
      unit: q && q.unit === 'usd' ? 'usd' : 'sat' });
    if (q && q.issuedUnmatched) return Promise.resolve(flVerdict('ln-in-unmatched', Object.assign(qb, { report: true })));
    if (!bridged() || !routeOpen()) return Promise.resolve(flVerdict('offline', Object.assign(qb, { fix: flFix('again') })));
    return flMintQuoteState(qb.mint || base.mint, id).then(function (st) {
      if (st === 'PAID') return flVerdict('ln-in-paid', Object.assign(qb, { fix: flFix('collect', id) }));
      if (st === 'ISSUED') {
        var hits = [];
        try { hits = (FoxyWallet.findPayment(id) || {}).hits || []; } catch (e) { hits = []; }
        return hits.length ? flVerdict('row', { hash: hits[0].hash }) : flVerdict('ln-in-issued', Object.assign(qb, { fix: flFix('recover') }));
      }
      var gone = Number(q && q.expiry) > 0 && Number(q.expiry) * 1000 < Date.now();
      return flVerdict(gone ? 'ln-in-expired' : 'ln-in-unpaid', qb);
    }, function () { return flVerdict('mint-silent', Object.assign(qb, { fix: flFix('again') })); });
  }

  /* What this phone holds that is not in the balance and not settled: the background checks FIND LOST MONEY runs the
   * moment it opens. Read from this phone's records, then the open invoices (the newest FL_SCAN_INVOICES, not past their
   * expiry) and the payments still with a mint are asked of their own mints.
   * { items: [verdict], asked, mints, journal, since, offline, checks }. `checks` says exactly what was looked at and what
   * was not: { invoices: { asked, of } | 'offline', melts: n, sent: n | 'failed', held: true, steps: true | 'none' }. */
  var FL_SCAN_INVOICES = 10;
  /* (Build 34) `onItem`: told of each finding the moment it is known, this phone's own records first, then each mint's
   * answer as it comes, so the chat says them while the rest are still being asked. */
  function flScan(onItem, onAnswer) {
    var items = [];
    var mints = {};
    var asked = 0;
    var offline = !bridged() || !routeOpen();
    var checks = /** @type {any} */ ({ held: true, steps: flJournal.available() ? true : 'none' });
    // a mint's answer came in, a finding or not (`onAnswer`: the chat's wait starts its time limit again)
    var flHeard = function () { if (typeof onAnswer === 'function') { try { onAnswer(); } catch (e) { /* the scan goes on */ } } };
    var flNote = function (v) {
      items.push(v);
      if (typeof onItem === 'function') { try { onItem(v); } catch (e) { /* the scan goes on */ } }
    };
    try {
      (FoxyWallet.stuckInvoices() || []).forEach(function (q) {
        flNote(flVerdict('ln-in-paid', { mint: q.mint, amount: q.amount, unit: q.unit === 'usd' ? 'usd' : 'sat', fix: flFix('collect', q.quote) }));
      });
    } catch (e) {}
    // steps Foxy was stopped in the middle of (each launch's `killed`, with no recovery since), and those under way now
    var since30 = Date.now() - 30 * 86400000;
    var killed = flJournal.killed(since30);
    if (killed.length) flNote(flVerdict('open-step', { count: killed.length, mint: killed[0].m || (killed[0].step && killed[0].step.m) || '', fix: flFix('recover') }));
    var running = flJournal.running();
    if (running.length) flNote(flVerdict('step-running', { count: running.length, mint: (running[0] && running[0].m) || '', op: flStepOp(running[0]) }));
    // pieces held while a mint answers about a swap, per mint
    var heldBy = {};
    try {
      var all = load(K.held, {}) || {};
      Object.keys(all).forEach(function (id) {
        var h = all[id];
        if (!h || !h.mint) return;
        var k = canonicalMint(h.mint) + '|' + (h.unit === 'usd' ? 'usd' : 'sat');
        heldBy[k] = (heldBy[k] || 0) + sumProofs(h.proofs || []);
      });
    } catch (e) {}
    Object.keys(heldBy).forEach(function (k) {
      if (heldBy[k] > 0) flNote(flVerdict('held', { mint: k.split('|')[0], unit: k.split('|')[1], amount: heldBy[k], fix: flFix('recover') }));
    });
    flOnchainRecords().forEach(function (r) {
      if (onchainOwed(r)) flNote(flVerdict('chain-in-claim', { mint: r.mint, amount: (Number(r.paid) || 0) - Math.max(Number(r.issued) || 0, Number(r.seenIssued) || 0), fix: flFix('collectChain', r.quote) }));
    });
    // invoices the mint issued that this phone could not account for (receive-keys' `issuedUnmatched`): kept for a report
    flQuoteRecords().forEach(function (q) {
      if (q.issuedUnmatched) flNote(flVerdict('ln-in-unmatched', { mint: q.mint, amount: satsOf(q.amount) || 0, unit: q.unit === 'usd' ? 'usd' : 'sat', report: true }));
    });
    var asks = [];
    var melting = (load(K.melting, []) || []).filter(function (m) { return m && m.quote; });
    checks.melts = melting.length;
    /* ecash sent and not picked up: from this phone's own records, with or without a connection, each token asked on its
     * own circuit, four at once, and said as its answer comes (`flSentWaiting`) */
    asks.push(Promise.resolve().then(function () {
      return FoxyWallet.findLostSentWaiting(function (v) { mints[canonicalMint(String(v.mint || ''))] = true; flNote(v); }, onAnswer);
    }).then(function (r) { checks.sent = (r && Number(r.n)) || 0; }, function () { checks.sent = 'failed'; }));
    if (!offline) {
      var now = Date.now();
      var stuckIds = {};
      items.forEach(function (v) { if (v.fix && v.fix.op === 'collect') stuckIds[v.fix.ref] = true; });
      var open = flQuoteRecords().filter(function (q) {
        return !q.unclaimed && !q.issuedUnmatched && !stuckIds[q.quote] && q.mint && !(Number(q.expiry) > 0 && Number(q.expiry) * 1000 < now - 3600000);
      }).sort(function (x, y) { return (Number(y.at) || 0) - (Number(x.at) || 0); });
      var ask = open.slice(0, FL_SCAN_INVOICES);
      checks.invoices = { asked: ask.length, of: open.length };
      ask.forEach(function (q) {
        asked += 1; mints[canonicalMint(q.mint)] = true;
        asks.push(flMintQuoteState(q.mint, q.quote).then(function (s) {
          if (s === 'PAID') flNote(flVerdict('ln-in-paid', { mint: q.mint, amount: q.amount, unit: q.unit === 'usd' ? 'usd' : 'sat', fix: flFix('collect', q.quote) }));
          // issued: the mint signed and the answer was lost; the recovery door brings it back (`sweepQuotes` -> `recoverIssued`)
          else if (s === 'ISSUED') flNote(flVerdict('ln-in-issued', { mint: q.mint, amount: q.amount, unit: q.unit === 'usd' ? 'usd' : 'sat', fix: flFix('recover') }));
        }, function () { flNote(flVerdict('mint-silent', { mint: q.mint, fix: flFix('again') })); }).then(flHeard));
      });
      melting.forEach(function (m) {
        asked += 1; mints[canonicalMint(m.mint || mintUrl)] = true;
        asks.push(flMeltQuoteState(m.mint || mintUrl, m.quote).then(function (s) {
          flNote(flVerdict(s === 'PAID' ? 'out-paid' : s === 'PENDING' ? 'out-pending' : 'out-back',
            { mint: m.mint, amount: m.amount, unit: m.unit === 'usd' ? 'usd' : 'sat', fix: flFix('settle') }));
        }, function () { flNote(flVerdict('out-pending', { mint: m.mint, amount: m.amount, unit: m.unit === 'usd' ? 'usd' : 'sat', fix: flFix('settle') })); }).then(flHeard));
      });
    } else {
      checks.invoices = 'offline';
      melting.forEach(function (m) {
        flNote(flVerdict('out-pending', { mint: m.mint, amount: m.amount, unit: m.unit === 'usd' ? 'usd' : 'sat', fix: flFix('settle') }));
      });
    }
    return Promise.all(asks).then(function () {
      return { items: items, asked: asked, mints: Object.keys(mints).length, offline: offline, journal: flJournal.available(),
        since: flJournal.since(), checks: checks };
    });
  }

  /* A history row as the journal last wrote it (08q-find-lost-journal.js `rows`): whether its money left the balance, and
   * how. A "did not go" row (or one whose newest state is failed) never left it; a "spent elsewhere" row is named by its
   * own `drop` as well, and counted once (`flBalanceCase`). */
  function flRowLeft(e) {
    var failed = e.st === 'failed' || !!e.dng || /^dng-/.test(String(e.h || ''));
    return { dir: e.dir === 'in' ? 'in' : 'out', amt: Math.round(Number(e.amt) || 0), fee: Math.round(Number(e.fee) || 0), int: !!e.int,
      failed: failed, didNotGo: failed && e.dir !== 'in', spentElsewhere: !!e.spent || /^spent-/.test(String(e.h || '')), pending: e.set === false };
  }

  /* What a row's fee took from the balance between two snapshots (`lo` < t <= `hi`), from the journal's `fee` entries in the
   * order they were written (08q-find-lost-journal.js `rows`, `fees`): each entry is the row's whole fee as it then was, so
   * what it charged is its rise over the one before, counted when it was written, as the balance path takes the newest. A
   * payment's fee at its first write left with it; a receive's came off what arrived, never out of the balance, so only its
   * later changes count (a top-up fee charged to it). A row read with no fee list (an older reader's shape): its fee, in the
   * gap it was first written in, for a payment. */
  function flFeeWithin(e, r, lo, hi) {
    var list = Array.isArray(e.fees) ? e.fees : null;
    if (!list) return (r.dir !== 'in' && e.t > lo && e.t <= hi) ? r.fee : 0;
    var before = 0, got = 0;
    list.forEach(function (f, i) {
      var amt = Math.round(Number(f.amt) || 0);
      // (a receive's first fee, written with the row, is the mint's on what came in: where it stands, not a charge)
      var charged = (r.dir === 'in' && i === 0 && !f.amend) ? 0 : amt - before;
      if (f.t > lo && f.t <= hi) got += charged;
      before = amt;
    });
    return got;
  }

  /* The worst case's facts (`flSentCase`): the scan, plus the journal's drops, "did not go" rows and the largest fall in a
   * balance between two snapshots of one mint and unit that no record between them explains. Each history row is counted
   * once, in the gap it was first written in, with its newest state (a row is written again at each change). */
  function flSentCheck(scan) {
    var s = scan || { items: [] };
    var since = Date.now() - 30 * 86400000;
    var drops = flJournal.read({ from: since, kinds: ['drop'] });
    var dng = flJournal.read({ from: since, kinds: ['dng'] });
    var snaps = flJournal.snapshots({ from: since });
    var rowsBy = {};
    var rowsOf = function (m, u) {
      var k = m + '|' + u;
      if (!rowsBy[k]) rowsBy[k] = flJournal.rows({ from: since, mint: m, unit: u });
      return rowsBy[k];
    };
    var meltStepBySnap = {};
    flJournal.read({ from: since, kinds: ['step'] }).forEach(function (st) {
      if (st && st.op === 'melt' && st.q && st.m) meltStepBySnap[st.t + '|' + st.m] = String(st.q);
    });
    var fall = null;
    var last = {};
    var usedRows = {};
    snaps.forEach(function (sn, snIdx) {
      if (!sn) return;
      var u = sn.u || 'sat';
      var k = sn.m + '|' + u;
      if (last[k] && Number(last[k].n) > Number(sn.n)) {
        var by = Number(last[k].n) - Number(sn.n);
        var lo = last[k].t, hi = sn.t;
        var nextHi = Date.now();
        for (var j = snIdx + 1; j < snaps.length; j++) {
          var nx = snaps[j];
          if (nx && nx.m === sn.m && (nx.u || 'sat') === u) { nextHi = nx.t; break; }
        }
        var within = function (t) { return t > lo && t <= hi; };
        /* When a Lightning payment swapped exact pieces before melting, the melt's own `before` snapshot (`sn`) is taken
         * with the pieces already out of the pile, and the payment's row (tagged with the same melt quote id `meltQ`) is
         * written once the melt answers. Only the row whose id matches that melt step (`e.h === meltQ || e.q === meltQ`)
         * may explain that gap — never an unrelated later payment. */
        var meltQ = sn.why === 'before' ? (meltStepBySnap[sn.t + '|' + sn.m] || '') : '';
        var outs = 0, fees = 0, dropped = 0, spentRows = 0, inFlight = 0, unweighed = false;
        rowsOf(sn.m, u).forEach(function (e, rIdx) {
          var r = flRowLeft(e);
          if (r.failed) return;
          var rKey = k + '|' + (e.id || e.h || rIdx);
          // a row's fee in the gap it was charged in (`flFeeWithin`): a top-up fee charged to an earlier row, in or out, later
          fees += flFeeWithin(e, r, lo, hi);
          if (usedRows[rKey] || r.dir === 'in') return;
          var matchedMelt = !!meltQ && e.t > hi && e.t <= nextHi && (e.h === meltQ || e.q === meltQ);
          if (!within(e.t) && !matchedMelt) return;
          usedRows[rKey] = true;
          outs += r.amt;
          if (r.spentElsewhere) spentRows += r.amt;
          if (matchedMelt) fees += flFeeWithin(e, r, hi, nextHi);
        });
        var steps = flJournal.read({ from: lo, to: hi, mint: sn.m, unit: u, kinds: ['drop', 'step'] });
        // (an answer, `done`, names no mint or unit: it is matched to its step by `of`)
        var answered = {};
        flJournal.read({ from: lo, to: hi, kinds: ['done'] }).forEach(function (e) { if (e && e.k === 'done') answered[e.of] = true; });
        steps.forEach(function (e) {
          if (!e) return;
          if (e.k === 'drop') { if (within(e.t)) dropped += Number(e.amt) || 0; return; }
          // a step out during the gap: from the one that begins it (its balance is the one before it left) to before its end
          if (e.k === 'step' && e.t >= lo && e.t < hi && !answered[e.i]) {
            if (Number(e.amt) > 0) { if ((e.u || 'sat') === u) inFlight += Number(e.amt); } else unweighed = true;
          }
        });
        if (unweighed) { last[k] = sn; return; }
        var named = outs + fees + Math.max(0, dropped - spentRows) + inFlight;
        var left = by - named;
        if (left > 0 && (!fall || left > fall.by)) fall = { t: sn.t, m: sn.m, u: u, by: left };
      }
      last[k] = sn;
    });
    var pick = function (code) { return s.items.filter(function (v) { return v.code === code; }); };
    return flSentCase({
      open: pick('open-step').length ? flJournal.killed(since) : [],
      running: pick('step-running').length ? flJournal.running() : [],
      melts: pick('out-pending').concat(pick('out-paid'), pick('out-back')),
      held: pick('held'),
      unclaimed: pick('ecash-out-waiting').concat(pick('ecash-out-locked'), s.items.filter(function (v) { return v.code === 'mint-silent' && v.sent; })),
      drops: drops, dng: dng, fall: fall, journal: s.journal, since: s.since,
      checks: Object.assign({}, s.checks || {}, { failed: !!s.failed, journalFrom: s.journal ? since : 0 }),
    });
  }

  /* Sats held for a mint now at `mint`, and the part of them already held at `t`: { now, atStart }. A held record keeps no
   * time of its own, so its time is the journal's: the step that sent its pieces (a piece is named by its Y in the step's
   * `ys`). A held piece no step in the journal names was held before the journal began, and so before any snapshot. */
  function flHeldAt(mint, t) {
    var out = { now: 0, atStart: 0 };
    try {
      var all = load(K.held, {}) || {};
      var ids = Object.keys(all).filter(function (id) {
        var h = all[id];
        return h && !(h.unit && h.unit !== 'sat') && canonicalMint(h.mint) === mint;
      });
      // (and what is kept out of the pile in memory, its held copy not written: `keepOut`, as `heldSats` counts it; new)
      if (typeof keptOutSats === 'function') out.now += Math.round(Number(keptOutSats(mint, all)) || 0);
      if (!ids.length) return out;
      var sentAt = {};
      flJournal.read({ mint: mint, kinds: ['step'] }).forEach(function (e) {
        (Array.isArray(e && e.ys) ? e.ys : []).forEach(function (y) { if (sentAt[y] === undefined) sentAt[y] = Number(e.t) || 0; });
      });
      ids.forEach(function (id) {
        var list = Array.isArray(all[id].proofs) ? all[id].proofs : [];
        var n = Math.round(Number(sumProofs(list)) || 0);
        out.now += n;
        var when = 0;
        list.slice(0, 16).some(function (p) { var y = ''; try { y = lookupOf(p); } catch (e) { y = ''; } if (y && sentAt[y] !== undefined) { when = sentAt[y]; return true; } return false; });
        if (!when || when <= t) out.atStart += n;
      });
    } catch (e) {}
    return out;
  }

  /* The balance path's facts (`flBalanceCase`) for one mint and unit, from the journal's first snapshot at or after `from`
   * (a day ago unless said), the journal's own rows since (each once), and what is held now and was held then. "Now" is
   * the wallet's own sum of the piles at that mint, as the journal's snapshots are (`jBalancesAt`), not the screen's. */
  function flBalanceCheck(o) {
    var x = o || {};
    var mint = canonicalMint(String(x.mint || mintUrl || ''));
    var unit = x.unit === 'usd' ? 'usd' : 'sat';
    var from = Number(x.from) > 0 ? Number(x.from) : Date.now() - 86400000;
    var snaps = flJournal.snapshots({ from: from, mint: mint, unit: unit });
    var first = snaps.filter(function (s) { return s && Number.isFinite(Number(s.n)); })[0] || null;
    var rows = [];
    var drops = [];
    if (first) {
      flJournal.rows({ from: first.t, mint: mint, unit: unit }).forEach(function (e) {
        // (only rows first written after the snapshot: one written at the same moment is in it already)
        if (e.t > first.t) rows.push(flRowLeft(e));
      });
      flJournal.read({ from: first.t, mint: mint, unit: unit, kinds: ['drop'] }).forEach(function (e) {
        if (e && e.t > first.t) drops.push({ amt: e.amt, why: e.why });
      });
    }
    var held = unit === 'sat' ? flHeldAt(mint, first ? first.t : 0) : { now: 0, atStart: 0 };
    var rate = 0;
    try { rate = Number((FoxyWallet.lastPrice() || {}).rate) || 0; } catch (e) { rate = 0; }
    var now = Math.round(Number(x.now) || 0);
    try { if (typeof jBalancesAt === 'function') now = Math.round(Number(jBalancesAt(mint)[unit]) || 0); } catch (e) {}
    var out = flBalanceCase({ start: first ? { t: first.t, n: first.n, rate: first.rate } : null, now: now, rows: rows, drops: drops,
      held: held.now, heldStart: first ? held.atStart : 0, silent: !!x.silent, rateNow: rate, unit: unit });
    out.mint = mint; out.unit = unit; out.journal = flJournal.available();
    return out;
  }

  /* PROVE THIS PAYMENT's check with the mint: its pieces (by their public values) or its invoice, asked of its own mint now.
   * { at, kind: 'pieces' | 'invoice' | 'none', states, quoteState, silent, offline }. Nothing in the answer can spend. */
  function flProveCheck(tx) {
    var t = tx || {};
    var at = Date.now();
    var mint = String(t.mint || mintUrl || '');
    if (!bridged() || !routeOpen()) return Promise.resolve({ at: at, kind: 'none', offline: true });
    var ys = flAuditYs(t.hash);
    if (!ys.length && t.token) {
      try { piecesOfText(t.token).slice(0, FL_YS_MOST).forEach(function (p) { var y = lookupOf(p); if (y) ys.push(y); }); } catch (e) {}
    }
    if (ys.length) {
      return flYsStates(mint, ys).then(function (s) { return { at: at, kind: 'pieces', states: s }; },
        function () { return { at: at, kind: 'pieces', silent: true }; });
    }
    var q = t.dir === 'in' ? flQuoteById(t.hash) : null;
    if (q) {
      return flMintQuoteState(q.mint || mint, q.quote).then(function (s) { return { at: at, kind: 'invoice', quoteState: s }; },
        function () { return { at: at, kind: 'invoice', silent: true }; });
    }
    return Promise.resolve({ at: at, kind: 'none' });
  }
