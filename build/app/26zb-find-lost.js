  /* ---- FIND LOST MONEY and PROVE THIS PAYMENT (build/wallet/08r-find-lost.js; Local/designs/help-2026-12-07) ----
   *
   * HELP > FIND LOST MONEY in the menu, and FIND THIS MONEY and PROVE THIS PAYMENT on a payment's detail. Fixed rules on this
   * phone, no AI: the wallet works out a code from this phone's records and the payment's own mint (`findLostRow`,
   * `findLostPaste`, `findLostSent`, `findLostBalance`), and this part says each code in fixed words with the one button
   * that fixes it, or a prefilled REPORT A PROBLEM. Every path ends in an answer: never "we don't know"; where something
   * cannot be known from here the words say what is known and what is not.
   *
   * The checks start the moment it opens (`findLostScan`: open invoices, payments still with a mint, held pieces, sent ecash
   * not picked up, steps left open), while the person answers the questions. Cards are not in it until Build 34.
   *
   * Drawn on the app's own card (11-cards.js `blockedCard`), one card at a time under one kind, so each answer replaces the
   * question before it. A pasted text stays in memory for the one check and the RECEIVE IT it may offer: never kept, logged
   * or put in a report (`flPastedSafe` hands a report its public parts only). */

  flOpen() {
    this._fl = { path: 'menu', answers: {}, scan: null, scanRun: null, at: 'q1', began: Date.now(), trail: ['menu'] };
    this.flScanStart();
    this.flQ1();
  }

  /// The background checks, once a visit: their answer is kept for the questions and redrawn on the first one if it is up.
  /* (Build 34) `onItem`: each finding as the wallet knows it (this phone's records first, then each mint's answer), for the
   * chat to say while the rest are asked; a visit's later callers get the whole answer. */
  flScanStart(onItem, onAnswer) {
    const W = window.FoxyWallet;
    const fl = this._fl;
    if (!fl || !W || !W.findLostScan) return Promise.resolve(null);
    if (fl.scanRun) return fl.scanRun;
    fl.scanRun = Promise.resolve().then(() => W.findLostScan(onItem, onAnswer)).then((scan) => {
      fl.scan = scan || { items: [] };
      if (this._fl === fl && fl.at === 'q1' && this._blockedKind === 'findLost') this.flQ1();
      return fl.scan;
    }, () => {
      fl.scan = { items: [], failed: true };
      return fl.scan;
    });
    return fl.scanRun;
  }

  flCard(over) {
    // (Build 34) in ASK FOXY, each card is said as a chat line with its buttons as chips (26x-help-flows.js `hxCard`)
    if (this._fl && this._fl.chat && this.hxCard) { this.hxCard(over); return; }
    this.blockedCard('findLost', Object.assign({ tone: 'ask' }, over || {}));
  }

  /// One step taken, for REPORT A PROBLEM's path (fixed step names only, twelve at most, as b33/report keeps them).
  flStep(name) {
    const fl = this._fl;
    if (!fl || !/^[a-z0-9][a-z0-9_.:-]{0,59}$/.test(String(name || ''))) return;
    fl.trail = (fl.trail || []).concat([String(name)]).slice(-12);
  }

  flHost(m) {
    const u = String(m || '').replace(/\/+$/, '');
    if (!u) return 'the mint';
    return (this.mintNameOf && this.mintNameOf(u)) || u.replace(/^https?:\/\//, '');
  }

  flMoney(v) {
    return this.moneyIn(Number(v && v.amount) || 0, v && v.unit === 'usd' ? 'usd' : 'sat');
  }

  /// What the background checks said, one line, for the questions' cards.
  flChecksLine() {
    // (in ASK FOXY the checks' findings are said first, one line each: not again under each question)
    if (this._fl && this._fl.chat) return '';
    const s = this._fl && this._fl.scan;
    if (!s) return 'Checking with your mints…';
    if (s.failed) return 'The checks could not run. The questions below still find your money.';
    const n = (s.items || []).length;
    if (s.offline) return n ? 'No connection: this phone’s own records found ' + n + ' to look at.'
      : 'No connection: this phone’s own records show nothing stuck.';
    const said = n ? 'Found ' + n + ' to look at.' : 'Nothing is stuck on this phone.';
    const inv = s.checks && s.checks.invoices;
    return inv && inv.of > inv.asked ? said + '\n' + this.flCappedInvoices(inv) : said;
  }

  /// When the background checks asked about only the newest open invoices, how many of how many.
  flCappedInvoices(inv) {
    return 'Checked the ' + inv.asked + ' newest open invoices of ' + inv.of + '.';
  }

  flQ1() {
    const fl = this._fl;
    if (!fl) return;
    fl.at = 'q1';
    const found = !!(fl.scan && (fl.scan.items || []).length);
    this.flCard({
      title: 'FIND LOST MONEY',
      reason: 'Is this about a payment in your history?',
      chip: this.flChecksLine(),
      pillsFirst: true,
      pills: [].concat(
        found ? [{ label: 'SEE WHAT WAS FOUND', glow: true, tap: () => this.flFound() }] : [],
        // (the keeper's layout, 2026-12-10: YES or NO only; MY BALANCE SEEMS TOO LOW is on NO's question)
        [
          { label: 'YES', tap: () => { this.flStep('history'); this.flPickFromHistory(); } },
          { label: 'NO', tap: () => { fl.answers.history = 'no'; this.flStep('not-history'); this.flQ2(); } },
        ]),
      shut: { label: 'CLOSE', tap: () => this.flEnd('closed') },
    });
  }

  /* YES: HISTORY's own search (16-history-lists.js `histFindSet`), which finds a payment by its QUICK CODE, a receipt or an
   * amount; the payment picked opens its detail, where FIND THIS MONEY runs its check. */
  flPickFromHistory() {
    if (this._fl && this._fl.chat && this.hxPickHistory) { this.hxPickHistory(); return; }
    const fl = this._fl;
    if (fl) { fl.answers.history = 'yes'; fl.at = 'history'; fl.path = 'history'; }
    this.setState(p => ({ screen: 'history', stack: p.stack.concat([p.screen]), histSearch: true, histFindText: '', histFind: null,
      histFilterOpen: false, open0: false, menuReturn: null }));
    this.toast('Find the payment by its quick code, amount or receipt, then tap FIND THIS MONEY.');
  }

  flQ2() {
    const fl = this._fl;
    if (fl) fl.at = 'q2';
    this.flCard({
      title: 'FIND LOST MONEY',
      reason: 'Did you send money, or were you supposed to receive it?',
      chip: this.flChecksLine(),
      pillsFirst: true,
      pills: [
        { label: 'I SENT MONEY', tap: () => this.flQ3('sent') },
        { label: 'I WAS TO RECEIVE MONEY', tap: () => this.flQ3('receive') },
        { label: 'MY BALANCE SEEMS TOO LOW', tap: () => { if (fl) fl.answers.history = 'balance'; this.flStep('balance'); this.flBalance(); } },
      ],
      shut: { label: 'CLOSE', tap: () => this.flEnd('closed') },
    });
  }

  flQ3(dir) {
    const fl = this._fl;
    if (fl) { fl.at = 'q3'; fl.answers.dir = dir; fl.path = dir; }
    this.flStep(dir);
    const pick = (how) => () => {
      if (fl) fl.answers.how = how;
      this.flStep(how);
      if (dir === 'sent') this.flSent(how); else this.flAskPaste(how, 'receive');
    };
    this.flCard({
      title: 'FIND LOST MONEY',
      reason: 'How was it sent?',
      chip: this.flChecksLine(),
      pillsFirst: true,
      pills: [
        { label: 'LIGHTNING', tap: pick('ln') },
        { label: 'ECASH', tap: pick('ecash') },
        { label: 'ON-CHAIN', tap: pick('chain') },
        { label: 'I DON’T KNOW', tap: pick('any') },
      ],
      shut: { label: 'CLOSE', tap: () => this.flEnd('closed') },
    });
  }

  /// What to ask the other side for, by how the money moved.
  flAskWords(how, side) {
    if (side === 'sent') return 'Paste the invoice you paid, the address you sent to, or the ecash you sent.';
    if (how === 'ln') return 'Ask the payer for the invoice they paid, or its receipt. Paste it here.';
    if (how === 'ecash') return 'Ask the sender for the ecash they sent. It starts with cashuA or cashuB. Paste it here.';
    if (how === 'chain') return 'Ask the sender for the address they paid, or the transaction ID. Paste it here.';
    return 'Ask the sender for whatever they have: the ecash, the invoice, a receipt or a transaction ID. Paste it here.';
  }

  /// The paste card: a field, PASTE (the clipboard, through iOS's own question) and SCAN.
  flAskPaste(how, side) {
    const fl = this._fl;
    if (fl) fl.at = 'paste';
    const W = window.FoxyWallet;
    this.flCard({
      title: side === 'sent' ? 'WHAT YOU PAID' : 'WHAT THEY SENT',
      reason: this.flAskWords(how, side),
      field: { value: '', placeholder: 'Paste here', max: 20000, plain: true },
      retry: 'CHECK',
      go: (text) => this.flPasteGo(text, side),
      pillsFirst: true,
      pills: [
        { label: 'PASTE', tap: () => {
          if (!W || !W.clipboard) return;
          Promise.resolve(W.clipboard()).then((t) => {
            if (!String(t || '').trim()) { this.toast('Nothing on the clipboard.', true); this.flAskPaste(how, side); return; }
            this.flPasteGo(t, side);
          }, () => this.toast('Could not read the clipboard.', true));
        } },
        { label: 'SCAN', tap: () => {
          if (!W || !W.scan) return;
          Promise.resolve(W.scan('Scan what they sent')).then((t) => this.flPasteGo(t, side), () => this.flAskPaste(how, side));
        } },
      ],
      shut: { label: 'CLOSE', tap: () => this.flEnd('closed') },
    });
  }

  flChecking() {
    this.flCard({ title: 'CHECKING', reason: 'Asking the mint…', shut: { label: 'CLOSE' } });
  }

  /// A pasted text, checked: for a receiver, or (`side` 'sent') for a payer looking for money that left.
  flPasteGo(text, side, opts) {
    const W = window.FoxyWallet;
    const t = String(text || '');
    if (!t.trim()) { this.flAskPaste(this._fl && this._fl.answers.how, side); return; }
    const fl = this._fl;
    if (fl) fl.pasted = t;
    this.flStep(opts && opts.askNew ? 'ask-mint' : 'pasted');
    this.flChecking();
    Promise.resolve().then(() => W.findLostPaste(t, opts && opts.askNew ? { askNew: true } : undefined)).then((v) => {
      if (v && v.code === 'row') { this.flRowByHash(v.hash, v); return; }
      this.flAnswer(side === 'sent' ? this.flSentSide(v) : v, { text: t, side, again: () => this.flPasteGo(t, side) });
    }, () => this.flAnswer({ code: 'mint-silent', fix: { op: 'again' } }, { text: t, side, again: () => this.flPasteGo(t, side) }));
  }

  /* The same answers, for someone who paid: their own ecash still unspent is theirs to take back (RECEIVE IT takes it), and an
   * invoice or address with no payment of this phone's behind it is money that did not leave from here. Ecash this phone
   * took in stays "ALREADY YOURS" (it is true: this phone received it); "ALREADY BACK" comes only from the rules, for a
   * payment out that came back here (`flPasteCase`). */
  flSentSide(v) {
    const c = v && v.code;
    if (c === 'ecash-in-new' || c === 'ecash-in-locked') return Object.assign({}, v, { code: 'ecash-out-mine' });
    if (c === 'ecash-in-gone') return Object.assign({}, v, { code: 'ecash-out-taken', fix: null });
    if (c === 'ln-in-not-ours' || c === 'ln-in-expired-other' || c === 'chain-not-ours' || c === 'not-found' || c === 'ln-in-quote-id') {
      return { code: 'sent-not-found', report: true };
    }
    return v;
  }

  /// A payment of this phone's history by its hash, checked as FIND THIS MONEY checks it.
  flRowByHash(hash, extra) {
    const rows = [].concat(...(this.histRowsAll ? this.histRowsAll() : []).map((g) => g.items || []));
    const tx = rows.filter((x) => x && x.hash === hash)[0];
    if (!tx) { this.flAnswer({ code: 'not-found' }, {}); return; }
    this.flFromRow(tx, extra);
  }

  /// FIND THIS MONEY, on a payment's detail, and YES's payment once picked.
  flFromRow(tx, extra) {
    const W = window.FoxyWallet;
    if (!tx || !W || !W.findLostRow) return;
    if (!this._fl) this._fl = { path: 'payment', answers: {}, scan: null, scanRun: null, at: 'row', began: Date.now() };
    const fl = this._fl;
    fl.at = 'row';
    if (fl.path === 'menu' || !fl.path) fl.path = 'payment';
    this.flStep('row');
    fl.row = tx.hash || '';
    this.flChecking();
    Promise.resolve().then(() => W.findLostRow(tx)).then((v) => {
      this.flAnswer(Object.assign({}, v, extra && extra.proof ? { proof: true } : {}), { tx, again: () => this.flFromRow(tx, extra) });
    }, () => this.flAnswer({ code: 'mint-silent', fix: { op: 'again' }, mint: tx.mint }, { tx, again: () => this.flFromRow(tx, extra) }));
  }

  /* Each code's words: { title, says }. Fixed, translated as whole sentences (tools/i18n), with the money, the mint's name and
   * a time put in. */
  flWords(v) {
    const host = this.flHost(v && v.mint);
    const money = this.flMoney(v);
    const when = Number(v && v.at) > 0 ? this.agoWords(Date.now() - Number(v.at)) : '';
    switch (v && v.code) {
      case 'ln-in-paid': return { title: 'PAID, NOT COLLECTED', says: money + ' was paid to your invoice at ' + host + '. The mint is holding it for you.' };
      case 'ln-in-issued': return { title: 'PAID, BEING COLLECTED', says: money + ' was paid to your invoice at ' + host + ', and the mint has made the ecash. Its answer did not reach this phone. ASK THE MINT brings it back.' };
      case 'ln-in-unmatched': return { title: 'KEPT FOR A CHECK', says: money + ' was paid to your invoice at ' + host + ', but this phone could not match all of what the mint made. Its record is kept. Report it so Foxy can look into it.' };
      case 'ln-in-unpaid': return { title: 'NOT PAID YET', says: host + ' says this invoice has not been paid. The money has not left the payer: ask them to check their wallet.' };
      case 'ln-in-expired': return { title: 'NEVER PAID', says: host + ' says this invoice was never paid, and it has expired. Nothing left the payer. Make a new invoice.' };
      case 'ln-in-expired-other': return { title: 'EXPIRED', says: 'This invoice has expired, and this phone did not make it. Nothing was paid to this phone with it.' };
      // an invoice's ID, claimed with the words (leftovers item 1: the wallet's `findLostFromWords`)
      case 'ln-in-quote-id': return { title: 'INVOICE ID', says: 'If this is the ID of an invoice made with your words, Foxy can ask ' + host + ' about it and collect what was paid.' };
      case 'ln-in-given-out': return { title: 'ALREADY COLLECTED', says: host + ' says the money paid to this invoice was already collected, by this phone or another with your words. Look for it in your history.' };
      case 'ln-in-search-further': return { title: 'NOT FOUND YET', says: 'Foxy has not found this invoice among the keys your words make yet. SEARCH FURTHER looks through the next 50,000.' };
      case 'quote-not-here': return { title: 'NOT AT THIS MINT', says: host + ' has no invoice with this ID. It may be from another mint.' };
      case 'ln-in-not-ours': return { title: 'NOT FROM THIS FOXY', says: 'This phone did not make this invoice, so money paid to it does not come here. Ask whoever made it.' };
      case 'in-done': return { title: 'RECEIVED', says: when ? 'This payment is in your balance. It arrived ' + when + '.' : 'This payment is in your balance.' };
      case 'out-pending': return { title: 'STILL WITH THE MINT', says: host + ' has not finished this payment. Your money is held for it, not lost. CHECK AGAIN asks the mint now.' };
      case 'out-paid': return { title: 'PAID', says: host + ' says this payment went through. Its proof shows whoever was paid.' };
      case 'out-back': return { title: 'DID NOT GO', says: 'This payment did not go through. The money stays yours.' };
      case 'ecash-out-waiting': return { title: 'NOT PICKED UP YET', says: 'Nobody has taken this ecash yet. You can take it back.' };
      // (Build 34) locked to the person it was sent to: only they can take it, and it is not offered back
      case 'ecash-out-locked': return { title: 'NOT PICKED UP YET', says: Number(v.until) > Date.now()
        ? 'This ecash is locked to the person you sent it to, so only they can take it. It is waiting for them. If they don’t take it by ' + this.histDayName(new Date(Number(v.until)), new Date()) + ', it comes back to you by itself.'
        : Number(v.until) > 0
        ? 'Nobody took it in time. Foxy is bringing it back to you.'
        : 'This ecash is locked to the person you sent it to, so only they can take it. It is waiting for them, and it can’t be taken back.' };
      case 'ecash-out-taken': return { title: 'PICKED UP', says: host + ' says this ecash was taken. Whoever holds it now was paid.' };
      case 'ecash-out-mine': return { title: 'NOT PICKED UP YET', says: 'Nobody has taken this ecash yet. RECEIVE IT takes it back into your balance.' };
      case 'ecash-out-back': return { title: 'ALREADY BACK', says: 'This phone took this ecash back. It is in your balance.' };
      case 'ecash-mint-bad': return { title: 'NOT A MINT FOXY USES', says: 'This ecash names a mint address Foxy does not contact, so nothing was asked. Ask the sender for ecash from a mint with an https:// address.' };
      case 'ecash-mint-new': return { title: 'ANOTHER MINT', says: 'This ecash is ' + money + ' at ' + host + ', a mint this phone does not use. Ask ' + host + ' about this ecash?' };
      case 'ecash-in-new': return { title: 'NOT TAKEN YET', says: 'Nobody has taken this ecash yet: ' + money + ' at ' + host + '. Take it now.' };
      case 'ecash-in-locked': return { title: 'LOCKED ECASH', says: 'This ecash is locked to a key. RECEIVE IT takes it if the key is this phone’s. If not, only its owner can.' };
      case 'ecash-in-ours': return { title: 'ALREADY YOURS', says: 'This phone already took this ecash. It is in your balance.' };
      case 'ecash-in-gone': return { title: 'TAKEN BY SOMEONE ELSE', says: host + ' says this ecash was already used, and not by this phone. Ask the sender to send it again.' };
      case 'ecash-in-pending': return { title: 'BEING SPENT', says: host + ' says this ecash is being spent right now. Check again in a minute.' };
      case 'chain-in-wait': return { title: 'WAITING FOR CONFIRMATIONS', says: host + ' has not seen this deposit confirmed yet. It counts once enough blocks confirm it.' };
      case 'chain-in-claim': return { title: 'CONFIRMED, NOT COLLECTED', says: money + ' arrived at your address and is waiting at ' + host + '.' };
      case 'chain-not-ours': return { title: 'NOT THIS FOXY’S ADDRESS', says: 'This phone did not make this address, so money sent to it does not come here.' };
      case 'spent-elsewhere': return { title: 'SPENT ELSEWHERE', says: host + ' says these pieces were spent by another wallet with your words. This phone did not send them.' };
      case 'set-aside': return { title: 'SET ASIDE', says: money + ' at ' + host + ' was set aside because the mint refused those pieces.' };
      case 'held': return { title: 'HELD FOR THE MINT', says: money + ' is set aside while ' + host + ' answers about an earlier step. CHECK AGAIN asks it now.' };
      case 'step-running': return { title: 'STILL GOING', says: v.op === 'melt' ? host + ' is still making a payment. Foxy is waiting for its answer, and nothing is lost.'
        : v.op === 'mint' ? host + ' is still handing over money you received. Foxy is waiting for its answer, and nothing is lost.'
          : host + ' is still swapping pieces of your money. Foxy is waiting for its answer, and nothing is lost.' };
      case 'archived': return { title: 'IN OLDER RECORDS', says: v.dir === 'in'
        ? 'This phone received this: ' + money + ' at ' + host + '. It is in Foxy’s older records, past what HISTORY shows.'
        : v.failed ? 'This phone tried to pay this: ' + money + ' at ' + host + '. It did not go, and the money stayed. It is in Foxy’s older records.'
          : 'This phone paid this: ' + money + ' at ' + host + '. It is in Foxy’s older records, past what HISTORY shows.' };
      case 'open-step': return { title: 'INTERRUPTED', says: 'Foxy closed in the middle of a step at ' + host + '. ASK THE MINT brings back anything the mint made.' };
      case 'mint-silent': return { title: 'MINT NOT ANSWERING', says: host + ' did not answer. This phone’s record is all that is known until it does. Try again later.' };
      case 'offline': return { title: 'NO CONNECTION', says: 'This phone cannot reach the mint right now. Connect, then try again.' };
      case 'unreadable': return { title: 'NOT RECOGNISED', says: 'That is not ecash, an invoice, a receipt or a transaction ID. Paste exactly what the other side sent.' };
      case 'not-found': return { title: 'NOT ON THIS PHONE', says: 'Nothing on this phone matches that. For a transaction ID, paste the address it paid instead.' };
      case 'sent-not-found': return { title: 'NOT SENT FROM HERE', says: 'This phone has no payment to that, and holds nothing for one. If money left, it left another wallet, or before this phone’s records begin.' };
      case 'no-record': return { title: 'NO RECORD LEFT', says: 'This phone no longer holds what the mint needs to settle this payment. Report it and Foxy will look into it.' };
      case 'balance-fell': return { title: 'BALANCE FELL', says: when
        ? 'Your balance at ' + host + ' fell by ' + money + ' ' + when + ', and no record explains it. That is a bug in Foxy’s records: please report it.'
        : 'Your balance at ' + host + ' fell by ' + money + ', and no record explains it. That is a bug in Foxy’s records: please report it.' };
      default: return { title: 'COMPLETE', says: 'This payment is complete. Its proof is on its detail.' };
    }
  }

  /// The button that fixes it, by the rule's `fix.op`.
  flFixLabel(op, v) {
    if (op === 'collect' || op === 'collectChain') return 'COLLECT IT';
    if (op === 'takeBack' || op === 'refund') return 'TAKE IT BACK';
    if (op === 'receive') return 'RECEIVE IT';
    if (op === 'recover') return (v && (v.code === 'open-step' || v.code === 'ln-in-issued')) ? 'ASK THE MINT' : 'CHECK AGAIN';
    if (op === 'askMint' || op === 'fromWords') return 'ASK THE MINT';
    if (op === 'further') return 'SEARCH FURTHER';
    if (op === 'settle') return 'CHECK AGAIN';
    if (op === 'prove') return 'PROVE THIS PAYMENT';
    return 'TRY AGAIN';
  }

  /* One answer on the card: its words, its button, and REPORT A PROBLEM, prefilled, where the rules could not settle it or as
   * the quiet way out when they did ("Still missing?"). */
  flAnswer(v, ctx) {
    const fl = this._fl || (this._fl = { path: 'payment', answers: {}, scan: null, scanRun: null, began: Date.now() });
    fl.at = 'answer';
    fl.last = v && v.code;
    if (v && v.code) this.flStep(String(v.code));
    const c = ctx || {};
    const w = this.flWords(v || {});
    const fix = v && v.fix && v.fix.op ? v.fix : null;
    // (a question before the check, not an answer: the beta report waits for the answer itself)
    if (!fix || (fix.op !== 'askMint' && fix.op !== 'fromWords')) this.flDiag(v);
    const report = !!(v && v.report);
    const pills = [];
    if (fix) pills.push({ label: this.flFixLabel(fix.op, v), glow: true, tap: () => this.flDo(fix, v, c) });
    if (report) pills.push({ label: 'REPORT A PROBLEM', glow: !fix, tap: () => this.flReport(v, c) });
    this.flCard({
      tone: report ? 'warn' : 'ask',
      title: w.title,
      reason: w.says,
      chip: this.flAnswerChip(v),
      pillsFirst: true,
      pills,
      shut: { label: 'DONE', tap: () => this.flEnd(v && v.code) },
      also: report ? null : { label: 'STILL MISSING? REPORT A PROBLEM', tap: () => this.flReport(v, c) },
    });
  }

  /// The line under an answer: a receipt that matched, Tor being off before a new mint is asked, or a check that was capped.
  flAnswerChip(v) {
    const T = (t) => (typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.tx ? window.FoxyI18n.tx(t) : t);
    const lines = [];
    if (v && v.proof) lines.push(T('This receipt matches the invoice: it was paid.'));
    if (v && v.code === 'ecash-mint-new' && v.unprotected) lines.push(T('Foxy is not using Tor now, so ' + this.flHost(v.mint) + ' will see your IP address.'));
    if (v && v.capped && v.capped.of > v.capped.asked) lines.push(T('Checked the first ' + v.capped.asked + ' pieces of ' + v.capped.of + '. The rest were not asked about.'));
    return lines.join('\n');
  }

  /// SEE WHAT WAS FOUND: the background checks' answers, each with its own button (four at most; the rest after those).
  flFound() {
    const fl = this._fl;
    const items = ((fl && fl.scan && fl.scan.items) || []).slice();
    if (!items.length) { this.flQ1(); return; }
    if (fl) { fl.at = 'found'; fl.path = 'found'; }
    if (items.length === 1) { this.flAnswer(items[0], { again: () => this.flRescan() }); return; }
    const shown = items.slice(0, 4);
    this.flCard({
      title: 'FOUND',
      reason: shown.map((v) => this.flWords(v).says).join('\n\n'),
      long: true,
      pillsFirst: true,
      pills: shown.filter((v) => v.fix && v.fix.op).map((v) => ({
        label: this.flFixLabel(v.fix.op, v),
        // (which one: its amount, or its mint's name, under the button)
        note: Number(v.amount) > 0 ? this.flMoney(v) : this.flHost(v.mint),
        tap: () => this.flDo(v.fix, v, { again: () => this.flRescan() }),
      })),
      shut: { label: 'DONE', tap: () => this.flEnd('found') },
      also: { label: 'STILL MISSING? REPORT A PROBLEM', tap: () => this.flReport({ code: 'found' }, {}) },
    });
  }

  /// The checks again, after a fix: what is left, or that nothing is.
  flRescan() {
    const fl = this._fl;
    if (!fl) return;
    fl.scan = null; fl.scanRun = null;
    this.flChecking();
    this.flScanStart().then(() => {
      if (this._fl !== fl) return;
      if ((fl.scan.items || []).length) this.flFound();
      else this.flCard({ title: 'NOTHING STUCK', reason: 'Nothing is stuck on this phone now.', shut: { label: 'DONE', tap: () => this.flEnd('clear') } });
    });
  }

  /* The fixing button. Each is a door the app already has (the stuck invoice's TRY AGAIN, the held swaps' recovery, a sent
   * token's RECLAIM, a pasted token's receive); this only chooses which. */
  flDo(fix, v, ctx) {
    const W = window.FoxyWallet;
    const c = ctx || {};
    const op = fix && fix.op;
    if (!W || !op) return;
    if (op === 'again') { if (c.again) c.again(); else this.flRescan(); return; }
    if (op === 'prove') {
      const tx = c.tx || this.flTxOf(v && v.hash);
      if (tx) this.flProve(tx);
      return;
    }
    /* (Build 34, the keeper's phone test) TAKE IT BACK in ASK FOXY acts on its own card, in the chat: no new search, no
     * other screen (26x-help-flows.js `hxTakeBack`) */
    if ((op === 'takeBack' || op === 'refund') && this._fl && this._fl.chat && this.hxTakeBack) { this.hxTakeBack(fix, v, c); return; }
    // a door to another screen, from ASK FOXY: the chat is put away first, its lines kept, so the screen is seen
    if (this._fl && this._fl.chat && op === 'receive' && this.hcSet) this.hcSet({ open: false });
    if (op === 'receive') { if (c.text) this.takeTokenFromPaste(c.text); return; }
    // a token from a mint this phone does not use: asked about now that the person said so
    if (op === 'askMint') { if (c.text) this.flPasteGo(c.text, c.side, { askNew: true }); return; }
    /* An invoice's ID: its mint asked, and its key looked for among the keys the words make (`findLostFromWords`); SEARCH
     * FURTHER the next 50,000, each time the person presses it. The ID is the pasted text, held for this card alone. */
    if (op === 'fromWords' || op === 'further') {
      if (!c.text || !W.findLostFromWords) return;
      const k = op === 'further' ? Math.max(0, Math.floor(Number(fix.ref) || 0)) : 0;
      this.flStep(op === 'further' ? 'search-further' : 'ask-words');
      this.flCard({ title: 'CHECKING', reason: k ? 'Looking through the next 50,000 keys…' : 'Asking the mint…', shut: { label: 'CLOSE' } });
      const next = Object.assign({}, c, { again: () => this.flDo(fix, v, c) });
      Promise.resolve().then(() => W.findLostFromWords(c.text, k)).then((r) => {
        if (r && r.code === 'in-done') { this.refreshBalance(); this.loadHistory(); }
        this.flAnswer(r || { code: 'mint-silent', fix: { op: 'again' } }, next);
      }, () => this.flAnswer({ code: 'mint-silent', fix: { op: 'again' } }, next));
      return;
    }
    if (op === 'takeBack') {
      const tx = c.tx && c.tx.token ? c.tx : this.flTxOf(fix.ref);
      if (tx && tx.token) this.reclaimFromTx(tx.token, tx.hash);
      else this.flAnswer({ code: 'no-record', report: true }, c);
      return;
    }
    // an Ecash ID payment past its time lock: back by this phone's refund key (the wallet's watch, `cashuIdWatch`)
    if (op === 'refund') {
      this.flChecking();
      Promise.resolve().then(() => W.cashuIdWatch && W.cashuIdWatch()).then(() => {
        this.refreshBalance();
        this.loadHistory();
        if (c.again) c.again(); else this.flRescan();
      }, () => this.flAnswer({ code: 'mint-silent', fix: { op: 'again' } }, c));
      return;
    }
    if (op === 'collect') {
      const hit = { quote: fix.ref, amount: Number(v && v.amount) || 0, mint: (v && v.mint) || '', unit: v && v.unit === 'usd' ? 'usd' : 'sat' };
      this.flChecking();
      Promise.resolve().then(() => W.retryRefusedClaim(fix.ref)).then((got) => {
        this.flCloseCard();
        this.flDiag({ code: 'fixed' });
        this.stuckCollected(hit, got);
        this.loadHistory();
      }, (e) => { this.flCloseCard(); this.claimFailed(e, null, hit.mint); });
      return;
    }
    if (op === 'collectChain') {
      this.flChecking();
      Promise.resolve().then(() => W.onchainClaim(fix.ref)).catch(() => W.onchainClaimAway(fix.ref)).then((n) => {
        this.flCloseCard();
        if (Number(n) > 0) this.flDiag({ code: 'fixed' });
        this.toast(Number(n) > 0 ? 'Collected ' + this.moneyIn(n, 'sat') : 'Nothing to collect yet.');
        this.refreshBalance();
        this.loadHistory();
      }, (e) => { this.flCloseCard(); this.toast(W.reason ? W.reason(e) : 'Could not collect.', true); });
      return;
    }
    if (op === 'recover' || op === 'settle') {
      this.flChecking();
      const runs = op === 'settle' ? [W.sweepMelts && W.sweepMelts()]
        : [W.recoverSwaps && W.recoverSwaps(), W.sweepMelts && W.sweepMelts(), W.sweepQuotes && W.sweepQuotes()];
      Promise.all(runs.map((p) => Promise.resolve(p).catch(() => null))).then(() => {
        this.refreshBalance();
        this.loadHistory();
        if (c.again) c.again(); else this.flRescan();
      });
    }
  }

  flCloseCard() {
    if (this._blockedKind === 'findLost' && this._blockedClose) this._blockedClose();
  }

  flTxOf(hash) {
    if (!hash) return null;
    const rows = [].concat(...(this.histRowsAll ? this.histRowsAll() : []).map((g) => g.items || []));
    return rows.filter((x) => x && x.hash === hash)[0] || null;
  }

  /* I SENT MONEY: everything the scan found that is money of this phone's not in its balance, then the journal's drops,
   * "did not go" rows and any fall in a balance no record explains (`findLostSent`). With nothing, the exact span checked is
   * said, the destination can be pasted, and REPORT A PROBLEM is offered. */
  flSent(how) {
    const W = window.FoxyWallet;
    const fl = this._fl;
    this.flChecking();
    this.flScanStart().then((scan) => Promise.resolve(W.findLostSent(scan))).then((r) => {
      if (this._fl !== fl) return;
      const items = (r && r.items) || [];
      if (items.length === 1) { this.flAnswer(items[0], { again: () => this.flSent(how) }); return; }
      if (items.length > 1) { if (fl.scan) fl.scan = Object.assign({}, fl.scan, { items }); this.flFound(); return; }
      this.flNothing(r, how);
    }, () => this.flAnswer({ code: 'mint-silent', fix: { op: 'again' } }, { again: () => this.flSent(how) }));
  }

  /* NOTHING FOUND, with exactly what was checked and what was not (the scan's `checks`): never more than was looked at. */
  flNothingLines(r) {
    const T = (t) => (typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.tx ? window.FoxyI18n.tx(t) : t);
    const k = (r && r.checks) || {};
    const lines = [];
    if (k.failed) lines.push('Not checked: the background checks could not run.');
    else {
      if (k.invoices === 'offline') lines.push('Not checked: invoices and payments at the mints. There is no connection.');
      else if (k.invoices) {
        lines.push('Checked with the mints: open invoices and payments still with a mint.');
        if (k.invoices.of > k.invoices.asked) lines.push(this.flCappedInvoices(k.invoices));
      }
      lines.push(k.sent === 'failed' ? 'Not checked: ecash you sent. Its records could not be read.' : 'Checked: ecash you sent that nobody has picked up.');
      lines.push('Checked: money held for a mint, and steps Foxy was stopped in.');
    }
    const since = Math.max(Number(r && r.since) || 0, Number(k.journalFrom) || 0);
    if (r && r.journal && since) lines.push('Checked the money journal from ' + this.agoWords(Date.now() - since) + ' to now: no fall in a balance that its records do not explain.');
    else lines.push('Foxy’s money journal began with this version, so earlier steps are not in it.');
    return lines.map(T);
  }

  flNothing(r, how) {
    this.flDiag({ code: 'nothing', report: true });
    this.flStep('nothing');
    this.flCard({
      tone: 'warn',
      title: 'NOTHING FOUND',
      reason: this.flNothingLines(r).join('\n'),
      long: true,
      chip: 'If you have the invoice you paid, the address or the ecash, Foxy can check it.',
      pillsFirst: true,
      pills: [
        { label: 'I HAVE WHAT I PAID', tap: () => this.flAskPaste(how, 'sent') },
        { label: 'REPORT A PROBLEM', glow: true, tap: () => this.flReport({ code: 'nothing' }, {}) },
      ],
      shut: { label: 'DONE', tap: () => this.flEnd('nothing') },
    });
  }

  /* MY BALANCE SEEMS TOO LOW: the balance now against the journal's from a day before, each change named (`findLostBalance`),
   * and the history's own books (`histAudit`). Asked from NO's question, beside sent and supposed to receive. With two balances here, which one is asked first. "Now" is the wallet's own
   * sum of the piles at the mint, as the journal's snapshots are, not the figure on the screen. */
  flBalance(unit) {
    const W = window.FoxyWallet;
    const fl = this._fl;
    if (!W || !W.findLostBalance) return;
    if (!unit && this.twoUnitsOn && this.twoUnitsOn()) {
      this.flCard({
        title: 'FIND LOST MONEY', reason: 'Which balance seems too low?', pillsFirst: true,
        pills: [{ label: 'BITCOIN', tap: () => this.flBalance('sat') }, { label: 'DOLLARS', tap: () => this.flBalance('usd') }],
        shut: { label: 'CLOSE', tap: () => this.flEnd('closed') },
      });
      return;
    }
    const u = unit === 'usd' ? 'usd' : 'sat';
    if (fl) { fl.at = 'balance'; fl.path = 'balance'; fl.answers.unit = u; }
    const mint = W.mintUrl || '';
    let r = null;
    try { r = W.findLostBalance({ mint, unit: u, silent: !!(this.offlineNow && this.offlineNow()) }); } catch (e) { r = null; }
    this.flBalanceSay(r || { code: 'no-start', lines: [], now: this.unitBalance(u) }, mint, u);
  }

  flBalanceLine(l, u) {
    const m = this.moneyIn(l.amount, u);
    switch (l.code) {
      case 'bal-paid': return 'Paid out: ' + m;
      case 'bal-received': return 'Received: ' + m;
      case 'bal-fees': return 'Fees: ' + m;
      case 'bal-moved': return 'Moved to your other balances: ' + m;
      case 'bal-spent-elsewhere': return 'Spent elsewhere, the mint says: ' + m;
      case 'bal-set-aside': return 'Set aside, the mint refused it: ' + m;
      case 'bal-held': return 'Held while the mint answers: ' + m;
      case 'bal-did-not-go': return 'Did not go, stayed yours: ' + m;
      case 'bal-price': return 'The price fell: the same sats are worth ' + this.moneyIn(l.amount, 'usd') + ' less';
      case 'bal-mint-silent': return 'The mint is not answering right now';
      case 'bal-unexplained': return 'Not explained by any record: ' + m;
      default: return '';
    }
  }

  flBalanceSay(r, mint, u) {
    const host = this.flHost(mint);
    /* each line put into the person's language on its own: joined first, a pattern's last value reached to the end of the
     * text and took the lines under it with it */
    const T = (t) => (typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.tx ? window.FoxyI18n.tx(t) : t);
    const lines = (r.lines || []).map((l) => T(this.flBalanceLine(l, u))).filter(Boolean);
    // the history's own books, as HISTORY's card works them out
    let books = '';
    let booksOff = false;
    try {
      const A = u === 'usd' && this.histAuditUsd ? this.histAuditUsd() : this.histAudit();
      if (A && A.whole) booksOff = !!A.off;
      if (A && A.whole) books = T(A.off ? 'History and balance differ by ' + this.moneyIn(Math.abs(A.off), u) + '.' : 'History and balance add up.');
    } catch (e) { books = ''; }
    const start = r.start;
    const reason = start
      ? 'At ' + host + ', ' + this.agoWords(Date.now() - start.t) + ': ' + this.moneyIn(start.n, u) + '. Now: ' + this.moneyIn(r.now, u) + '.'
      : 'Foxy’s money journal has no earlier balance at ' + host + ' to start from, so these come from history and what is held now.';
    const report = !!r.report || (booksOff && !start);
    this.flDiag({ code: report ? 'unexplained' : 'explained', report });
    this.flCard({
      tone: report ? 'warn' : 'ask',
      title: 'WHERE YOUR BALANCE WENT',
      reason,
      chip: (lines.length ? lines.join('\n') : 'No change since then.') + (books ? '\n' + books : ''),
      long: true,
      pillsFirst: true,
      pills: report
        ? [{ label: 'REPORT A PROBLEM', glow: true, tap: () => this.flReport({ code: 'balance', lines: r.lines || [] }, {}) }]
        : [],
      shut: { label: 'DONE', tap: () => this.flEnd('balance') },
      also: report ? null : { label: 'STILL MISSING? REPORT A PROBLEM', tap: () => this.flReport({ code: 'balance', lines: r.lines || [] }, {}) },
    });
  }

  /* What a report may carry of a pasted text: its kind, and only what Foxy worked out from it itself, never a piece of the
   * text. REPORT A PROBLEM's guards read only the person's own words (b33/report `problemPasted` takes `kind`, `ph`,
   * `txid`, `ys` from a caller as given), so nothing pasted is copied into a field here: an invoice gives the payment hash
   * decoded from a real invoice (`ph`), ecash the public values of its pieces worked out from it (`ys`, hashed to the
   * curve here). 64 hex digits, an address, a shared proof or anything else give their kind alone: 64 hex digits may be a
   * preimage, and text that is none of these may be recovery words. */
  flPastedSafe(text) {
    const W = window.FoxyWallet;
    if (!text || !W || !W.findLostRules) return null;
    let p = null;
    try { p = W.findLostRules.pasteRead(text); } catch (e) { p = null; }
    if (!p) return null;
    const kind = ['token', 'invoice', 'hex', 'proof', 'address'].indexOf(p.kind) >= 0 ? p.kind : 'other';
    const out = { kind };
    if (kind === 'token') {
      const ys = (p.ys || []).filter((y) => typeof y === 'string' && /^0[23][0-9a-f]{64}$/.test(y)).slice(0, 8);
      if (ys.length) out.ys = ys;
    } else if (kind === 'invoice' && typeof p.payHash === 'string' && /^[0-9a-f]{64}$/.test(p.payHash)) out.ph = p.payHash;
    return out;
  }

  /* REPORT A PROBLEM, prefilled: the steps taken (`path`, as b33/report takes it: fixed step names), the answers, the pasted
   * info (public parts only) and the payment's row. */
  flReport(v, ctx) {
    const fl = /** @type {any} */ (this._fl || {});
    const c = ctx || {};
    this.flDiag({ code: 'report', report: true });
    this.openReportProblem({
      from: 'findlost',
      path: (Array.isArray(fl.trail) && fl.trail.length ? fl.trail : [fl.path || 'menu']).slice(-12),
      answers: this.flReportAnswers(fl.answers, v),
      pasted: this.flPastedSafe(c.text || fl.pasted || ''),
      historyRowId: (c.tx && c.tx.hash) || (v && v.hash) || fl.row || '',
    });
  }

  /* The answers a report carries, as b33/report keeps them (`problemAnswers`: at most 12, each a fixed key and a string,
   * number or yes/no): the questions' answers, the outcome's code, and the balance path's figures flattened one per line
   * (`bal-paid: 5000`), the fall no record explains first, as many as fit. Fixed codes and whole numbers only. */
  flReportAnswers(given, v) {
    const out = {};
    const a = given && typeof given === 'object' ? given : {};
    Object.keys(a).forEach((k) => { if (/^[a-z]{1,20}$/.test(k) && typeof a[k] === 'string' && /^[a-z0-9-]{0,20}$/.test(a[k])) out[k] = a[k]; });
    out.outcome = (v && typeof v.code === 'string' && /^[a-z0-9-]{1,40}$/.test(v.code)) ? v.code : '';
    const lines = (v && Array.isArray(v.lines) ? v.lines : []).filter((l) => l && /^bal-[a-z-]{1,36}$/.test(String(l.code)) && Number.isSafeInteger(l.amount) && l.amount >= 0);
    lines.sort((x, y) => (y.code === 'bal-unexplained' ? 1 : 0) - (x.code === 'bal-unexplained' ? 1 : 0));
    lines.forEach((l) => { if (Object.keys(out).length < 12 && !(l.code in out)) out[l.code] = l.amount; });
    return out;
  }

  /* The beta report of each case (b33/beta's `betaFindLost(path, answer, began)`, from its fixed lists): how the person came
   * and how it ended, once a case, and FIXED once a button fixed it. Nothing of the money, the mint or what was pasted. */
  flDiag(v) {
    const W = window.FoxyWallet;
    const fl = this._fl;
    if (!fl || !W || typeof W.diagFindLost !== 'function') return;
    const path = this.flDiagPath(fl);
    const answer = this.flDiagAnswer(v);
    if (!path || !answer || (fl.diagSaid && answer !== 'fixed' && answer !== 'report')) return;
    fl.diagSaid = true;
    try { W.diagFindLost(path, answer, fl.began); } catch (e) { /* a beta report never stops FIND LOST MONEY */ }
  }

  /// The beta report's path: history, sent.<how>, receive.<how> or low.
  flDiagPath(fl) {
    const how = { ln: 'ln', ecash: 'ecash', chain: 'onchain', any: 'unknown' }[fl.answers && fl.answers.how] || 'unknown';
    if (fl.path === 'balance') return 'low';
    if (fl.path === 'sent' || fl.path === 'receive') return fl.path + '.' + how;
    if (fl.path === 'history' || fl.path === 'payment' || fl.path === 'found' || fl.path === 'menu') return 'history';
    return '';
  }

  /// The beta report's answer, from the rule's code and button.
  flDiagAnswer(v) {
    const c = String((v && v.code) || '');
    if (c === 'fixed' || c === 'left' || c === 'explained') return c;
    // (an answer that fixed it, as a claim made with the words: said as fixed, even after an earlier SEARCH FURTHER said fixable)
    if (v && v.fixed) return 'fixed';
    if (v && v.report) return 'report';
    if (c === 'spent-elsewhere') return 'spent_elsewhere';
    const op = v && v.fix && v.fix.op;
    if (op && op !== 'again' && op !== 'prove' && op !== 'settle') return 'fixable';
    if (op === 'settle' || c === 'out-pending' || c === 'chain-in-wait' || c === 'ln-in-unpaid' || c === 'ecash-in-pending'
      || c === 'mint-silent' || c === 'offline') return 'waiting';
    return 'settled';
  }

  flEnd(code) {
    const fl = this._fl;
    void code;
    if (fl && !fl.diagSaid) this.flDiag({ code: 'left' });
    this._fl = null;
  }

  /* PROVE THIS PAYMENT: its mint asked again now (the pieces by their public values, or the invoice), what it said shown,
   * and the proof shared with that answer added. Only public, non-spendable values: never a token, a secret, a signature or
   * an unclaimed quote id (`txProof`, 26-render-history-and-contacts.js). */
  flProve(tx) {
    const W = window.FoxyWallet;
    if (!tx || !W || !W.proveCheck) return;
    this.flCard({ title: 'CHECKING', reason: 'Asking the mint…', shut: { label: 'CLOSE' } });
    Promise.resolve().then(() => W.proveCheck(tx)).then((r) => this.flProveSay(tx, r || {}), () => this.flProveSay(tx, { silent: true, at: Date.now() }));
  }

  /// The proof to share: this phone's record of the payment and, under `checked`, what the mint said just now.
  flProofWithCheck(tx, r) {
    const base = this.txProof ? this.txProof(tx, (window.FoxyWallet && window.FoxyWallet.auditTrail && tx.hash) ? window.FoxyWallet.auditTrail(tx.hash) : []) : null;
    if (!base) return null;
    const checked = { at: new Date(Number(r && r.at) || Date.now()).toISOString() };
    if (r && r.states) Object.assign(checked, { pieces: r.states.n, spent: r.states.spent, unspent: r.states.unspent, pending: r.states.pending });
    else if (r && r.quoteState) checked.invoice = r.quoteState === 'ISSUED' || r.quoteState === 'PAID' ? 'paid' : 'unpaid';
    else checked.mint = r && r.offline ? 'unreached' : r && r.silent ? 'silent' : 'unasked';
    // through the wallet's list of what may be shared, and nothing else (08r-find-lost.js `flShareProof`)
    const W = window.FoxyWallet;
    return W && W.findLostRules && W.findLostRules.shareProof ? W.findLostRules.shareProof(base, checked) : null;
  }

  flProveWords(tx, r) {
    const s = r && r.states;
    const host = this.flHost(tx && tx.mint);
    if (r && r.offline) return 'No connection to ' + host + ' now. The proof is this phone’s record of the payment.';
    if (r && r.silent) return host + ' did not answer. The proof is this phone’s record of the payment; ask again later for the mint’s word.';
    if (s && s.spent === s.n) return host + ' says all ' + s.n + ' pieces of this payment are spent: they were taken.';
    if (s && s.pending > 0) return host + ' says ' + s.pending + ' of ' + s.n + ' pieces are being spent right now.';
    if (s && s.unspent > 0) return host + ' says ' + s.unspent + ' of ' + s.n + ' pieces are not spent: nobody has taken them yet.';
    if (r && (r.quoteState === 'PAID' || r.quoteState === 'ISSUED')) return host + ' says this invoice was paid.';
    if (r && r.quoteState === 'UNPAID') return host + ' says this invoice was not paid.';
    return 'There is nothing to ask the mint about this payment. The proof is this phone’s record of it.';
  }

  flProveSay(tx, r) {
    const proof = this.flProofWithCheck(tx, r);
    const text = proof ? JSON.stringify(proof, null, 1) : '';
    this.flCard({
      title: 'PROVE THIS PAYMENT',
      reason: this.flProveWords(tx, r),
      chip: text ? 'Shared: the payment’s public record and the mint’s answer. Nothing in it can spend money.' : '',
      retry: text ? 'SHARE PROOF' : '',
      go: () => {
        const W = window.FoxyWallet;
        if (W && W.share && W.share(text)) return;
        const copied = this.copyText(text);
        this.toast(copied ? 'Proof of payment copied' : 'Could not copy', !copied);
      },
      shut: { label: 'DONE' },
    });
  }
