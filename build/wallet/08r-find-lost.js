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

  /* ---------- reading what the person pasted ---------- */

  /* What a pasted text is, read on this phone alone: { kind, ... }. Kinds: 'empty', 'toolong', 'token' ({ mint, amount, unit,
   * n, ys, locked }), 'invoice' ({ payHash, expired }), 'hex' ({ hex, hashed }: a payment hash, a preimage or a transaction
   * id, all 64 hex digits), 'proof' (a PROOF OF PAYMENT another Foxy shared: { proof } with its public parts only),
   * 'address' ({ address }), 'unknown'. Hostile text is only ever matched against fixed shapes: nothing is run, nothing
   * longer than FL_TEXT_MOST is read, and no field of the answer holds the text itself or anything that can spend. */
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

  /* One history row (`tx`, as HISTORY shows it) and what was found about it (`f`):
   *   open      journal steps for this payment written and never marked done (Foxy closed mid-step)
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
    if (Array.isArray(x.open) && x.open.length) return v('open-step', { fix: flFix('recover') });
    if (t.spentElsewhere) return v('spent-elsewhere');
    if (out && (t.didNotGo || t.failed)) return v('out-back');
    if (x.offline && (t.pending || t.atRisk || (out && t.token))) return v('offline', { fix: flFix('again') });
    if (net === 'ln' && !out) {
      if (x.stuck) return v('ln-in-paid', { fix: flFix('collect', x.stuck.quote) });
      if (x.quoteState === 'PAID') return v('ln-in-paid', { fix: flFix('collect', x.quote && x.quote.quote) });
      if (x.quoteState === 'ISSUED') return t.pending ? v('ln-in-paid', { fix: flFix('collect', x.quote && x.quote.quote) }) : v('in-done');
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
        if (x.token === 'waiting') return v('ecash-out-waiting', { fix: flFix('takeBack', t.hash) });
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
   *   offline    no route */
  function flPasteCase(p, f) {
    var r = p || { kind: 'unknown' };
    var x = f || {};
    var hits = Array.isArray(x.hits) ? x.hits : [];
    if (r.kind === 'empty' || r.kind === 'toolong' || r.kind === 'unknown') return flVerdict('unreadable');
    if (r.kind === 'token') {
      var tb = { mint: r.mint, amount: r.amount, unit: r.unit };
      if (x.offline) return flVerdict('offline', Object.assign(tb, { fix: flFix('again') }));
      if (x.statesSilent) return flVerdict('mint-silent', Object.assign(tb, { fix: flFix('again') }));
      var s = x.states;
      if (s && s.pending > 0) return flVerdict('ecash-in-pending', Object.assign(tb, { fix: flFix('again') }));
      if (flNoneSpent(s)) return flVerdict(r.locked ? 'ecash-in-locked' : 'ecash-in-new', Object.assign(tb, { fix: flFix('receive') }));
      if (hits.length || x.taken) return flVerdict('ecash-in-ours', Object.assign(tb, { hash: hits[0] ? hits[0].hash : '', at: x.taken ? Number(x.taken.at) * 1000 || 0 : 0 }));
      return flVerdict('ecash-in-gone', tb);
    }
    if (r.kind === 'proof' && hits.length) return flVerdict('row', { hash: hits[0].hash });
    if (r.kind === 'invoice' || r.kind === 'hex' || r.kind === 'proof') {
      var proofOk = r.kind === 'hex' && !!x.quote && x.quote.payHash === r.hashed;
      var more = proofOk ? { proof: true } : {};
      if (x.quote) {
        var qb = Object.assign({ mint: String(x.quote.mint || ''), amount: satsOf(x.quote.amount) || 0,
          unit: x.quote.unit === 'usd' ? 'usd' : 'sat' }, more);
        if (x.offline) return flVerdict('offline', Object.assign(qb, { fix: flFix('again') }));
        if (x.quoteSilent) return flVerdict('mint-silent', Object.assign(qb, { fix: flFix('again') }));
        if (x.quoteState === 'PAID' || (x.quoteState === 'ISSUED' && !hits.length)) return flVerdict('ln-in-paid', Object.assign(qb, { fix: flFix('collect', x.quote.quote) }));
        if (x.quoteState === 'UNPAID') {
          var gone = r.expired || (Number(x.quote.expiry) > 0 && Number(x.quote.expiry) * 1000 < Date.now());
          return flVerdict(gone ? 'ln-in-expired' : 'ln-in-unpaid', qb);
        }
      }
      if (hits.length) return flVerdict('row', Object.assign({ hash: hits[0].hash }, more));
      if (r.kind === 'invoice') return flVerdict(r.expired ? 'ln-in-expired-other' : 'ln-in-not-ours');
      return flVerdict('not-found');
    }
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
   *   open       journal steps never marked done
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
    if (Array.isArray(x.open) && x.open.length) {
      var openMints = {};
      x.open.forEach(function (s) { if (s && s.m) openMints[s.m] = true; });
      items.push(flVerdict('open-step', { mint: Object.keys(openMints)[0] || '', count: x.open.length, fix: flFix('recover') }));
    }
    (x.melts || []).forEach(function (m) { items.push(flVerdict('out-pending', { mint: m.mint, amount: m.amount, unit: m.unit, fix: flFix('settle') })); });
    (x.held || []).forEach(function (h) { if ((satsOf(h.amount) || 0) > 0) items.push(flVerdict('held', { mint: h.mint, amount: h.amount, unit: h.unit, fix: flFix('recover') })); });
    (x.unclaimed || []).forEach(function (u) { items.push(flVerdict('ecash-out-waiting', { hash: u.hash, mint: u.mint, amount: u.amount, unit: u.unit, fix: flFix('takeBack', u.hash) })); });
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
    return { code: items.length ? 'found' : 'nothing', items: items, since: Number(x.since) || 0, journal: !!x.journal, report: !items.length };
  }

  /* "My balance seems too low": the balance at one mint in one unit now (`now`), against the journal's snapshot at `start`
   * ({ t, n, rate }), and every change between them named:
   *   rows    the history rows since (each { dir, amt, fee, int, failed, didNotGo, spentElsewhere, pending, forKeeper })
   *   drops   journal `drop` entries since (pieces taken out with no payment)
   *   held    sats set aside now (a swap the mint has not answered, a melt still with the mint)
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
    var held = Math.max(0, Math.round(Number(x.held) || 0));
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
    var expected = start.n + got - paid - fees - moved - spentTotal - dropsAside - held;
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
    if (!/^https?:\/\//.test(at)) return Promise.reject(new Error('no-mint'));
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
    return inChunks(list, 100, function (part) {
      return flAsk(mint, '/v1/checkstate', 'POST', { Ys: part }, key).then(function (j) { return (j && j.states) || []; });
    }).then(function (states) {
      var out = { n: list.length, spent: 0, unspent: 0, pending: 0 };
      states.forEach(function (s) {
        var st = String((s && s.state) || '').toUpperCase();
        if (st === 'SPENT') out.spent += 1; else if (st === 'PENDING') out.pending += 1; else if (st === 'UNSPENT') out.unspent += 1;
      });
      // an answer that left a piece out says nothing of it: not read as unspent
      if (out.spent + out.unspent + out.pending !== out.n) throw new Error('the mint answered for some pieces only');
      return out;
    });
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
  function flOpenFor(hash) {
    if (!hash) return [];
    var mine = flJournal.forRef(hash, 0);
    var done = {};
    mine.forEach(function (e) { if (e && e.k === 'done') done[e.of] = true; });
    var open = {};
    flJournal.open().forEach(function (s) { if (s && s.i != null) open[s.i] = true; });
    return mine.filter(function (e) { return e && e.k === 'step' && !done[e.i] && open[e.i]; });
  }

  /* Everything this phone and the payment's own mint say about one history row, then its rule (`flRowCase`). Asks nothing
   * of a mint for a row the rules already settle from this phone's records. */
  function flRowCheck(tx) {
    var t = tx || {};
    var f = { open: flOpenFor(t.hash) };
    var offline = !bridged() || !routeOpen();
    var out = t.dir !== 'in';
    var mint = String(t.mint || mintUrl || '');
    var asks = [];
    var stuck = null;
    try { stuck = (FoxyWallet.stuckInvoices() || []).filter(function (q) { return q && q.quote === t.hash; })[0] || null; } catch (e) { stuck = null; }
    if (stuck) f.stuck = stuck;
    var quote = !out ? (flQuoteById(t.hash) || flQuoteByPayHash(t.payHash)) : null;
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
    if (!offline && out && t.token && !melt) {
      var tys = [];
      try { piecesOfText(t.token).slice(0, FL_YS_MOST).forEach(function (p) { var y = lookupOf(p); if (y) tys.push(y); }); } catch (e) { tys = []; }
      var tm = '';
      try { tm = (FoxyWallet.tokenInfo(t.token) || {}).mint || ''; } catch (e) { tm = ''; }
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
   * mint. The text itself is not kept, logged or sent. */
  function flPasteCheck(text) {
    var r = /** @type {any} */ (flPasteRead(text));
    var f = /** @type {any} */ ({ hits: [] });
    var offline = !bridged() || !routeOpen();
    if (offline) f.offline = true;
    var find = function (s) { try { return (FoxyWallet.findPayment(s) || {}); } catch (e) { return {}; } };
    var asks = [];
    if (r.kind === 'token') {
      var got = find(String(text || '').trim());
      f.hits = got.hits || [];
      if (got.taken) f.taken = got.taken;
      if (!offline) asks.push(flYsStates(r.mint, r.ys).then(function (s) { f.states = s; }, function () { f.statesSilent = true; }));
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
      if (q && !q.unclaimed) {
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

  /* What this phone holds that is not in the balance and not settled: the background checks FIND LOST MONEY runs the
   * moment it opens. Read from this phone's records, then the open invoices (the newest ten, not past their expiry) and
   * the payments still with a mint are asked of their own mints. { items: [verdict], asked, mints, journal, since }. */
  function flScan() {
    var items = [];
    var mints = {};
    var asked = 0;
    var offline = !bridged() || !routeOpen();
    var push = function (v) { items.push(v); };
    try {
      (FoxyWallet.stuckInvoices() || []).forEach(function (q) {
        push(flVerdict('ln-in-paid', { mint: q.mint, amount: q.amount, unit: q.unit === 'usd' ? 'usd' : 'sat', fix: flFix('collect', q.quote) }));
      });
    } catch (e) {}
    var open = flJournal.open();
    if (open.length) push(flVerdict('open-step', { count: open.length, mint: (open[0] && open[0].m) || '', fix: flFix('recover') }));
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
      if (heldBy[k] > 0) push(flVerdict('held', { mint: k.split('|')[0], unit: k.split('|')[1], amount: heldBy[k], fix: flFix('recover') }));
    });
    flOnchainRecords().forEach(function (r) {
      if (onchainOwed(r)) push(flVerdict('chain-in-claim', { mint: r.mint, amount: (Number(r.paid) || 0) - Math.max(Number(r.issued) || 0, Number(r.seenIssued) || 0), fix: flFix('collectChain', r.quote) }));
    });
    var asks = [];
    if (!offline) {
      var now = Date.now();
      var stuckIds = {};
      items.forEach(function (v) { if (v.fix && v.fix.op === 'collect') stuckIds[v.fix.ref] = true; });
      flQuoteRecords().filter(function (q) {
        return !q.unclaimed && !stuckIds[q.quote] && q.mint && !(Number(q.expiry) > 0 && Number(q.expiry) * 1000 < now - 3600000);
      }).slice(0, 10).forEach(function (q) {
        asked += 1; mints[canonicalMint(q.mint)] = true;
        asks.push(flMintQuoteState(q.mint, q.quote).then(function (s) {
          if (s === 'PAID' || s === 'ISSUED') push(flVerdict('ln-in-paid', { mint: q.mint, amount: q.amount, unit: q.unit === 'usd' ? 'usd' : 'sat', fix: flFix('collect', q.quote) }));
        }, function () { push(flVerdict('mint-silent', { mint: q.mint, fix: flFix('again') })); }));
      });
      (load(K.melting, []) || []).forEach(function (m) {
        if (!m || !m.quote) return;
        asked += 1; mints[canonicalMint(m.mint || mintUrl)] = true;
        asks.push(flMeltQuoteState(m.mint || mintUrl, m.quote).then(function (s) {
          push(flVerdict(s === 'PAID' ? 'out-paid' : s === 'PENDING' ? 'out-pending' : 'out-back',
            { mint: m.mint, amount: m.amount, unit: m.unit === 'usd' ? 'usd' : 'sat', fix: flFix('settle') }));
        }, function () { push(flVerdict('out-pending', { mint: m.mint, amount: m.amount, unit: m.unit === 'usd' ? 'usd' : 'sat', fix: flFix('settle') })); }));
      });
      asks.push(Promise.resolve().then(function () { return FoxyWallet.tokensNotClaimed(); }).then(function (list) {
        (list || []).forEach(function (u) {
          asked += 1; mints[canonicalMint(u.mint)] = true;
          push(flVerdict('ecash-out-waiting', { hash: u.hash, mint: u.mint, amount: u.unit === 'usd' ? u.amount : u.sats, unit: u.unit === 'usd' ? 'usd' : 'sat', fix: flFix('takeBack', u.hash) }));
        });
      }, function () {}));
    } else {
      (load(K.melting, []) || []).forEach(function (m) {
        if (m && m.quote) push(flVerdict('out-pending', { mint: m.mint, amount: m.amount, unit: m.unit === 'usd' ? 'usd' : 'sat', fix: flFix('settle') }));
      });
    }
    var st = flJournal.stats();
    return Promise.all(asks).then(function () {
      return { items: items, asked: asked, mints: Object.keys(mints).length, offline: offline, journal: flJournal.available(),
        since: st && Number(st.first) > 0 ? Number(st.first) : 0 };
    });
  }

  /* The worst case's facts (`flSentCase`): the scan, plus the journal's drops, "did not go" rows and the largest fall in a
   * balance between two snapshots. */
  function flSentCheck(scan) {
    var s = scan || { items: [] };
    var since = Date.now() - 30 * 86400000;
    var drops = flJournal.read({ from: since, kinds: ['drop'] });
    var dng = flJournal.read({ from: since, kinds: ['dng'] });
    var snaps = flJournal.snapshots({ from: since });
    var fall = null;
    var last = {};
    snaps.forEach(function (sn) {
      if (!sn) return;
      var k = sn.m + '|' + (sn.u || 'sat');
      if (last[k] && Number(last[k].n) > Number(sn.n)) {
        var by = Number(last[k].n) - Number(sn.n);
        /* explained when a row, a fee, a drop or a step still in flight between the two names it: a payment out by its row
         * and its fee; pieces spent elsewhere by their drop, less any "spent elsewhere" row already counted (both are
         * written for one event); a step with no answer yet by its amount, as no row has been written for it */
        var rows = flJournal.read({ from: last[k].t, to: sn.t, mint: sn.m, kinds: ['tx', 'fee', 'drop', 'step', 'done'] });
        var outs = 0, fees = 0, dropped = 0, spentRows = 0, inFlight = 0;
        var answered = {};
        rows.forEach(function (e) { if (e && e.k === 'done') answered[e.of] = true; });
        rows.forEach(function (e) {
          if (!e) return;
          if (e.k === 'tx' && e.dir !== 'in') { outs += Number(e.amt) || 0; if (/^spent-/.test(String(e.h || ''))) spentRows += Number(e.amt) || 0; }
          else if (e.k === 'fee') fees += Number(e.amt) || 0;
          else if (e.k === 'drop') dropped += Number(e.amt) || 0;
          else if (e.k === 'step' && !answered[e.i]) inFlight += Number(e.amt) || 0;
        });
        var named = outs + fees + Math.max(0, dropped - spentRows) + inFlight;
        var left = by - named;
        if (left > 0 && (!fall || left > fall.by)) fall = { t: sn.t, m: sn.m, u: sn.u || 'sat', by: left };
      }
      last[k] = sn;
    });
    var pick = function (code) { return s.items.filter(function (v) { return v.code === code; }); };
    return flSentCase({
      open: pick('open-step').length ? flJournal.open() : [],
      melts: pick('out-pending').concat(pick('out-paid'), pick('out-back')),
      held: pick('held'),
      unclaimed: pick('ecash-out-waiting'),
      drops: drops, dng: dng, fall: fall, journal: s.journal, since: s.since,
    });
  }

  /* The balance path's facts (`flBalanceCase`) for one mint and unit, from the journal's first snapshot at or after `from`
   * (a day ago unless said), the journal's own rows since, and what is held now. */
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
      flJournal.read({ from: first.t, mint: mint, unit: unit, kinds: ['tx', 'fee', 'drop'] }).forEach(function (e) {
        if (!e) return;
        // (a "did not go" row never left the balance; a "spent elsewhere" row is named by its own `drop`, `flBalanceCase`)
        if (e.k === 'tx') rows.push({ dir: e.dir, amt: e.amt, int: !!e.int, failed: e.st === 'failed' || /^dng-/.test(String(e.h || '')),
          spentElsewhere: /^spent-/.test(String(e.h || '')), pending: e.set === false });
        else if (e.k === 'fee') rows.push({ dir: 'out', amt: 0, fee: e.amt });
        else if (e.k === 'drop') drops.push({ amt: e.amt, why: e.why });
      });
    }
    var held = 0;
    try { held = unit === 'sat' ? (Number(FoxyWallet.heldSats(mint)) || 0) : 0; } catch (e) { held = 0; }
    var rate = 0;
    try { rate = Number((FoxyWallet.lastPrice() || {}).rate) || 0; } catch (e) { rate = 0; }
    var out = flBalanceCase({ start: first ? { t: first.t, n: first.n, rate: first.rate } : null, now: x.now, rows: rows, drops: drops,
      held: held, silent: !!x.silent, rateNow: rate, unit: unit });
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
