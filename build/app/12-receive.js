  /* Under a Cashu request: payments by message that could be refused are stopped at this mint in `unit` (W.requestRunStopped,
   * 07-request-delivery.js `requestTurn`), after forged ones left counters unsigned and the phone holds nothing a heal could
   * swap. Said plainly, with what still arrives; '' otherwise (red team of b5/request-burn-29, MEDIUM). */
  recvRunNote(unit) {
    const W = window.FoxyWallet;
    let stopped = false;
    try { stopped = !!(W && W.requestRunStopped && W.requestRunStopped(unit)); } catch (e) { stopped = false; }
    return stopped ? 'Some payments by message from other wallets may be turned away for now. Payments from Foxy still arrive.' : '';
  }


  /* Did the person pick the balance this receive goes into (CURRENCY, or WALLET on the invoice), at a mint with two,
   * and is it `unit`, the unit of the request being made? A sat request made beside a dollar pick (a Lightning
   * address's, for one) is not what was picked, so what is paid to it is swapped as the person's hold says. */
  recvPicked(unit) {
    const s = this.state;
    // a till in one currency: that one, the keeper's, or picked by the code a cashier scanned (26m-till.js, `tillUnit`)
    if (this.tillUnit && this.tillUnit()) return this.tillUnit() === (unit === 'usd' ? 'usd' : 'sat');
    /* a till in both: either, since it takes both and what comes in one stays in it (the keeper, 2026-11-02: dollars taken as
     * dollars, with no conversion's fee) */
    if (this.tillBoth && this.tillBoth()) return true;
    return !!(this.twoUnitsOn && this.twoUnitsOn() && s.flow === 'receive' && (s.wallet === 'usd' || s.wallet === 'sat')
      && s.wallet === (unit === 'usd' ? 'usd' : 'sat'));
  }

  // sats for whatever is on the keypad, at the live price
  wantedSats() {
    const s = this.state;
    const val = parseFloat(s.amount) || 0;
    if (s.unit === 'SATS') return Math.round(val);
    const px = this.px();
    if (!px) return 0;          // no price, no conversion
    return Math.round(val / px * 1e8);
  }

  /* What this receive asks for, in the balance it goes into: cents for
   * dollars (typed exactly, or sats put into cents at this phone's price,
   * `centsTyped`), or sats as `wantedSats` works them out. */
  wantedAmount() {
    if (this.walletNow && this.walletNow('receive') === 'usd') return { unit: 'usd', amount: this.centsTyped() };
    return { unit: 'sat', amount: this.wantedSats() };
  }

  // real invoice for the receive screen, then wait for it to be paid
  /* Not while the phone is on its way home (`_homeGoing`, 07-history-tokens-mints.js `crossComeHome`): an invoice
   * made at the mint being visited is one the phone is no longer on a moment later. Made once it is home, if the
   * screen is still up. */
  openReceive() {
    const W = window.FoxyWallet;
    if (this._homeGoing) {
      const screen = this.state.screen;
      const after = () => { if (this.state.screen === screen && !this._homeGoing) this.openReceive(); };
      this._homeGoing.then(after, after);
      return;
    }
    this.stopReceive();
    /* The code for the amount before goes now, not once Tor has said it is quiet: its run is over (`_invoiceRun`), so a
     * late answer or renewal of it never comes back on screen, and its amount (`recvAmount`) goes, so the Cashu request
     * and a tap meanwhile ask what is on screen now. A tip added was charged as the amount before it (red team 2026-11-22,
     * POS-H9). */
    this._invoiceRun = (this._invoiceRun || 0) + 1;
    this._recvNote = '';
    this.setState({ invoice: '', invoiceHash: '', invoiceErr: '', recvAmount: null, recvExpiresAt: null });
    if (!W || !W.connected) { this.setState({ invoiceErr: 'No wallet connected.' }); return; }
    /* An invoice being made at the mint the phone is on, from here to the mint's answer (`_invMaking`): the trip home
     * waits for it (`homeWaitsFor`). The hold began only once the mint had answered (`_watching`), so the trip's
     * second try went under an invoice still being asked for, and it landed on a screen at home naming the mint
     * visited. Let go by the answer, a failure, or the receive being stopped (`stopReceive`). */
    this._invMaking = { at: Date.now() };

    // Requesting an invoice is a mint call like any other, so Tor is
    // checked first and the work happens in its own method. Calling back into
    // openReceive() re-entered this guard and the check looped forever.
    const G = window.FoxyGate;
    if (G && G.quiet) {
      return G.quiet().then(ok => {
        if (!ok) { this._invMaking = null; this.setState({ invoiceErr: 'Tor is reconnecting. Try again in a moment.' }); return; }
        console.log('[foxy] receive invoice |', G.stamp());
        this.openReceiveNow();
      });
    }
    return this.openReceiveNow();
  }

  /* How a receive is paid: LIGHTNING (the invoice) or CASHU (a payment
   * request a Cashu wallet answers with a token, taken with SCAN). The request
   * is made once for an amount, mint and purpose and kept, so its id does not
   * change with every render.
   *
   * It names this phone's onion address, so a payer on Foxy sends the payment
   * straight here over Tor (07-request-delivery.js, OnionInbox.swift) and
   * nothing needs scanning. The address is made first, which is why this is
   * '' for a moment; without Tor (Orbot) the request goes without one and SCAN
   * takes the token as before. `purpose` is 'receive' or 'split:<payer>'. */
  /* `usdCents` instead of a sat amount, for a phone with no route: the request
   * names dollars and leaves the conversion to the phone that has a current
   * price (`dollarsOnly`, `asksInDollars`). The two are alternatives — a
   * request carries one amount — so the cache key holds both. */
  /* A fourth argument, 'usd', asks in dollars as the request's own unit: `sats` is then the
   * cents asked for, exactly, and the request names `unit: 'usd'`. That is not
   * the dollar figure above (`usdCents`), which rides a sat request for a
   * phone with no price; the two never go together. */
  railRequest(sats, purpose, usdCents) {
    const W = window.FoxyWallet;
    if (!W || !W.paymentRequest) return '';
    /* Nothing while the phone is on its way home (`_homeGoing`): a request made at the mint being visited names a mint
     * the phone has left by the time it is paid, and the payment is refused. '' is waiting, as for the onion address;
     * the screen asks again when the trip home lands and the balance is read. */
    if (this._homeGoing) return '';
    const unit = arguments[3];             // 'usd' for a request in dollars (above)
    /* A cashier's till: every request is locked to the keeper's key, from the code, and named for the till, so what pays
     * it goes to the keeper and never into this phone's pile (26m-till.js, `tillLockFor`; the wallet's `paymentRequest`). */
    const tillLock = this.tillLockFor ? this.tillLockFor() : '';
    const why = tillLock ? 'till' : (purpose || 'receive');
    /* And in either role's till, the mints it takes, the default first, so a payer at any of them pays there and one at
     * another crosses into the default (26m-till.js, `tillMintsNow`). */
    const tillMints = this.tillMintsNow ? this.tillMintsNow() : [];
    const tillOpts = Object.assign({}, tillLock ? { lockPub: tillLock } : {}, tillMints.length ? { mints: tillMints } : {});
    const inUsd = unit === 'usd';
    const cents = inUsd ? 0 : Math.round(Number(usdCents) || 0);
    /* The key a request is kept under: a request in dollars has its unit on
     * the end, so 500 cents and 500 sats are never the same row. A sat
     * request's key is what it always was. */
    // (a cashier's with a tip on it is kept apart from one without: 26p-till-tips.js `tillTipKey`)
    const key = W.mintUrl + '|' + (Number(sats) || 0) + '|' + (why) + '|$' + Math.round(Number(cents) || 0) + (unit === 'usd' ? '|usd' : '')
      + (this.tillTipKey ? this.tillTipKey() : '');
    this._creqs = this._creqs || {};
    // (a till's request is its sale's: one kept for another is made again, 26m-till.js `tillReqStale`)
    if (this.tillReqStale && this.tillReqStale(this._creqs[key])) delete this._creqs[key];
    const have = this._creqs[key];
    const sale = this.tillReqStamp ? this.tillReqStamp() : '';
    if (have && have.making) return '';
    /* Made once and kept. It used to be remade whenever the open address
     * changed, which fought syncInbox: each made a new address for the other
     * to close (seen in a phone log). Leaving the screen clears these. */
    if (have) return have.text;
    this._creqs[key] = { making: true };
    // the person picked this balance for this receive: what is paid in it stays in it (08c-units.js, `convertDue`)
    const kept = why === 'receive' && this.recvPicked(inUsd ? 'usd' : 'sat');
    // `ways` is { onion, nostr }, either of which may be missing
    // the part that is a tip, on a cashier's code that offers tips (26p-till-tips.js `tillTipOpt`)
    const tipOpt = this.tillTipOpt ? this.tillTipOpt(inUsd ? Math.round(Number(sats) || 0) : (cents > 0 ? 0 : sats), inUsd ? 0 : cents) : {};
    const gen = this._inboxGen || 0;
    const make = ways => {
      if (gen !== (this._inboxGen || 0)) return '';
      const text = inUsd
        ? W.paymentRequest(Math.round(Number(sats) || 0), Object.assign({ deliverTo: ways, purpose: why, unit: 'usd', kept: kept }, tillOpts, tipOpt))
        : W.paymentRequest(cents > 0 ? 0 : sats,
          Object.assign({ deliverTo: ways, purpose: why, usd: cents > 0 ? cents : 0, kept: kept }, tillOpts, tipOpt));
      /* The request is written as it is made (its lock key's row, a till's sale key), and the code goes on screen only
       * once those writes are on disk: until then the screen keeps its loading code (`qrLoadingSrc`). With no native
       * store (a browser), settled() has nothing to wait for. */
      const shown = () => {
        if (gen !== (this._inboxGen || 0)) return '';
        this._creqs[key] = Object.assign({ text: text, inbox: ways }, sale ? { sale } : {});
        if (ways && this._inboxUrl === ways) this._inboxShown = true;
        this.setState({ creqMade: Date.now() });
        return text;
      };
      if (window.FoxyStore && FoxyStore.MODE === 3) return FoxyStore.settled().then(shown);
      return shown();
    };
    /* The key the payer locks the ecash to is derived from the seed by the
     * phone, and `paymentRequest` is synchronous, so it can only take one the
     * phone derived earlier. Primed here, beside the address, because this is
     * the one moment before the code goes on screen when there is time to wait.
     * Without this the first request of a page load would go out unlocked.
     *
     * It never rejects — no key means an unlocked request, which is what every
     * request was before requests were locked — so nothing here has to handle
     * a failure.
     * The address is what decides when the code appears, as it did before. */
    // (a till's request names the keeper's key, and takes none from this phone's pool)
    const primed = (W.primeLocks && !tillLock) ? W.primeLocks() : Promise.resolve(0);
    /* No route, no address, and no waiting to find that out.
     *
     * `openInbox` is a bridge call with a twenty-five second timeout, and an
     * offline phone cannot publish an onion address at all — so it waited out
     * the whole twenty-five and then made the request without one. That is
     * invisible on the receive screen, which simply shows its code a little
     * late. It is not invisible in a tap: the receiver agreed a price, and the
     * request it agreed to went back twenty-five seconds later, by which time
     * the payer's link was gone and the payment never happened.
     *
     * Offline the answer is known, so it is given at once. */
    const opening = this.offlineNow()
      ? Promise.reject(new Error('this phone has no route, so it has no address to give'))
      : (this._inboxOpening || (W.openInbox ? W.openInbox() : Promise.reject(new Error('no inbox'))));
    this._inboxOpening = opening;
    const both = opening.then(ways => {
      if (gen !== (this._inboxGen || 0)) return null;
      this._inboxOpening = null;
      this._inboxUrl = ways;
      // (a screen left while it was opening closes it: `syncInbox`, neon audit REL-CONN-27)
      setTimeout(() => this.syncInbox(), 0);
      return ways;
    }, () => {
      this._inboxOpening = null;
      // (online, the address is asked for again a few seconds on, and this request is made again naming it once it opens: `inboxRetryLater`)
      if (!this.offlineNow()) { this._inboxFailedAt = Date.now(); this.inboxRetryLater(); }
      return null;
    });
    /* Kept so a caller that cannot make do with '' can wait for it
     * (`railRequestReady`). The row is replaced by `make`, which is why this is
     * set on the one that is here now and read only while `making` is true. */
    const ready = Promise.all([both, primed]).then(([ways]) => make(ways), () => make(null));
    this._creqs[key].ready = ready;
    return '';
  }

  /* The same request, for a caller that has to have it.
   *
   * `railRequest` answers '' for an amount it has not made one for yet, because
   * the screen that calls it renders many times a second and simply shows
   * nothing until the code exists. A caller with one shot cannot do that: the
   * receiver agreeing a price has to send the agreed request *now*, and reading
   * '' once made it tell the payer it had been refused — ACCEPT reported a
   * rejection.
   *
   * Resolves to the text, or to '' when it genuinely could not be made.
   */
  railRequestReady(sats, purpose, usdCents) {
    const W = window.FoxyWallet;
    const unit = arguments[3];
    // made once the phone is home, where a trip home is out (`railRequest`)
    if (this._homeGoing) {
      const again = () => this.railRequestReady(sats, purpose, usdCents, unit);
      return this._homeGoing.then(again, again);
    }
    const now = this.railRequest(sats, purpose, usdCents, unit);
    if (now) return Promise.resolve(now);
    if (!W || !W.paymentRequest) return Promise.resolve('');
    // (a cashier's till names its requests 'till', as `railRequest` keeps them)
    const why = (this.tillLockFor && this.tillLockFor()) ? 'till' : (purpose || 'receive');
    const key = W.mintUrl + '|' + (Number(sats) || 0) + '|' + why + '|$' + Math.round(Number(unit === 'usd' ? 0 : usdCents) || 0) + (unit === 'usd' ? '|usd' : '')
      + (this.tillTipKey ? this.tillTipKey() : '');
    const have = (this._creqs || {})[key];
    if (have && have.ready) return have.ready.then(t => t || '', () => '');
    /* No row and no promise: `railRequest` refused it outright. */
    return Promise.resolve(have ? (have.text || '') : '');
  }

  /* A request for a phone that is right here, made now.
   *
   * The one the receive screen shows names an onion address, so somebody who
   * scans the code and walks away can still pay it — and publishing that
   * address takes Tor several seconds. A tap needs none of that: the payment
   * comes straight back over the Bluetooth link that carried the offer
   * (`viaTap`), so the request can be made synchronously and offered the
   * instant the phones touch.
   *
   * That is what was making a tap wait on the Lightning invoice and the onion
   * address, neither of which another Foxy at the same mint needs ("a tap from another foxy device on the same mint should pass
   * data immediately"). The invoice still goes in the offer when it arrives,
   * for the wallets that do need one.
   *
   * Kept per amount, like `railRequest`, so the id does not change with every
   * render; cleared with the rest when the screen goes.
   */
  /* A third argument, 'usd': a request in dollars, `sats` then being the cents. */
  tapOnlyRequest(sats, purpose) {
    const W = window.FoxyWallet;
    if (!W || !W.paymentRequest) return '';
    // nor while the phone is on its way home (`railRequest`): the tap offer waits for it
    if (this._homeGoing) return '';
    const unit = arguments[2];
    const n = Math.max(0, Math.round(Number(sats) || 0));
    const inUsd = unit === 'usd';
    // a share of a split names itself, which is how `forgetRequests` tells them apart
    // (and a till's is kept apart, so a request locked to a keeper is never handed out once the till is closed)
    const tillAt = (this.tillLockFor && this.tillLockFor()) ? '|till' : '';
    const key = 'tap|' + W.mintUrl + '|' + n + (purpose ? '|' + purpose + '|' : '') + (inUsd ? '|usd' : '') + tillAt
      + (this.tillTipKey ? this.tillTipKey() : '');
    this._creqs = this._creqs || {};
    if (this.tillReqStale && this.tillReqStale(this._creqs[key])) delete this._creqs[key];
    const have = this._creqs[key];
    if (have && have.text) return have.text;
    /* The lock pool is filled in the background: a request that goes out
     * unlocked is what every request was before requests were locked, and
     * waiting for a key here would put back the delay this exists to remove. */
    // a cashier's till: locked to the keeper's key and named for the till, as `railRequest` makes them (26m-till.js)
    const tillLock = this.tillLockFor ? this.tillLockFor() : '';
    if (W.primeLocks && !tillLock) { try { W.primeLocks(); } catch (e) {} }
    const kept = !purpose && this.recvPicked(inUsd ? 'usd' : 'sat');
    const tillMints = this.tillMintsNow ? this.tillMintsNow() : [];
    const till = Object.assign(tillLock ? { purpose: 'till', lockPub: tillLock } : {}, tillMints.length ? { mints: tillMints } : {},
      this.tillTipOpt ? this.tillTipOpt(n) : {});
    const text = inUsd ? W.paymentRequest(n, Object.assign({ purpose: purpose || 'receive', unit: 'usd', kept: kept }, till))
      : W.paymentRequest(n, Object.assign({ purpose: purpose || 'receive', kept: kept }, till));
    if (!text) return '';
    this._creqs[key] = Object.assign({ text: text }, this.tillReqStamp && this.tillReqStamp() ? { sale: this.tillReqStamp() } : {});
    return text;
  }

  /* The other half of a till in both's offer: a request for the same price in the currency that is not the till's main, beside
   * `first`, the main's (the request the screen shows, or the tap's own). The payer pays the one it holds (26d-tap.js,
   * `tapPickOfTwo`): dollars in dollars and sats in sats, so neither side pays a conversion's fee (the keeper, 2026-11-02).
   *
   * The price is what was typed. In dollars for a dollar request, exactly, or sats typed put into cents at this phone's price
   * (`centsTyped`); in sats for a bitcoin one, the sats typed or the dollars typed at this phone's price (`wantedSats`), and
   * with no route the dollars alone, as an offline receive asks (`dollarsOnly`): the payer then works the sats out and this
   * phone agrees them (`tapQuote`). Locked as the main's is (a cashier's to the keeper's key), at the till's mints, and paired
   * with the main's in the wallet (`twin`), so the first paid closes the other and one price is never paid twice. Made here
   * and now, with no onion address on it, as `tapOnlyRequest` makes one: it is for a tap, and comes back over the link.
   * '' outside a till in both, for nothing typed, or where the other currency has no figure (no price). */
  tillTwinRequest(first) {
    const W = window.FoxyWallet;
    if (!W || !W.paymentRequest || !first || !(this.tillBoth && this.tillBoth())) return '';
    if (this._homeGoing) return '';
    const s = this.state;
    const other = this.tillMain() === 'usd' ? 'sat' : 'usd';
    let n = 0, usd = 0;
    if (other === 'usd') n = Math.round(Number(this.centsTyped()) || 0);
    else if (this.dollarsOnly()) usd = Math.round((parseFloat(s.amount) || 0) * 100);
    else n = Math.round(Number(this.wantedSats()) || 0);
    if (!(n > 0) && !(usd > 0)) return '';
    const key = 'twin|' + W.mintUrl + '|' + other + '|' + n + '|$' + usd + '|' + String(first);
    this._creqs = this._creqs || {};
    if (this.tillReqStale && this.tillReqStale(this._creqs[key])) delete this._creqs[key];
    const have = this._creqs[key];
    if (have && have.text) return have.text;
    const tillLock = this.tillLockFor ? this.tillLockFor() : '';
    if (W.primeLocks && !tillLock) { try { W.primeLocks(); } catch (e) {} }
    const tillMints = this.tillMintsNow ? this.tillMintsNow() : [];
    const opts = Object.assign({ purpose: tillLock ? 'till' : 'receive', kept: true, twin: String(first) },
      other === 'usd' ? { unit: 'usd' } : (usd > 0 ? { usd: usd } : {}),
      tillLock ? { lockPub: tillLock } : {}, tillMints.length ? { mints: tillMints } : {}, this.tillTipOpt ? this.tillTipOpt(n, usd) : {});
    const text = W.paymentRequest(n, opts);
    if (!text) return '';
    this._creqs[key] = Object.assign({ text: text }, this.tillReqStamp && this.tillReqStamp() ? { sale: this.tillReqStamp() } : {});
    console.log('[foxy] till: the offer carries a request in ' + (other === 'usd' ? 'dollars' : 'bitcoin') + ' as well, for the same price');
    return text;
  }

  /* Whether a request for this amount is still being made: the moment between
   * the receive screen opening and its onion address answering. railRequest
   * returns '' both while it is waiting and when it will never come, and the
   * tap offer has to tell those apart (26d-tap.js). */
  railRequestPending(sats, purpose, usdCents) {
    const W = window.FoxyWallet;
    if (!W || !W.paymentRequest) return false;
    const unit = arguments[3];
    const why = (this.tillLockFor && this.tillLockFor()) ? 'till' : (purpose || 'receive');
    const key = W.mintUrl + '|' + (Number(sats) || 0) + '|' + why + '|$' + Math.round(Number(unit === 'usd' ? 0 : usdCents) || 0) + (unit === 'usd' ? '|usd' : '')
      + (this.tillTipKey ? this.tillTipKey() : '');
    const have = (this._creqs || {})[key];
    return !!(have && have.making);
  }

  /* The Cashu payment request behind the receive screen's QR, or '' while
   * there is not yet one worth showing.
   *
   * '' is what leaves the loading animation on the QR (21-render-values), and
   * that is the point: a code goes on screen only once it carries the figure
   * the person asked for. A figure typed in dollars is 0 sats until the price
   * lands, and a receive reopened from history has only its invoice to read
   * the figure back out of. In both cases the QR waits, rather than showing a
   * request for no amount — which the payer's wallet offers as "pay any
   * amount", and which they may well scan before the real code replaces it.
   *
   * Someone who typed nothing is asking for anything, and that request is made
   * and shown as it always was. */
  cashuRequest() {
    const W = window.FoxyWallet;
    if (!W) return '';
    const s = this.state;
    if (s.invoiceIsAddress) return this.railRequest(0);
    /* A receive into the dollar balance asks in dollars, as the request's own
     * unit: the cents typed, exactly, with no price anywhere. Nothing is shown
     * until there is an amount (a dollar request for any amount is not one
     * Foxy offers). */
    if (this.walletNow && this.walletNow('receive') === 'usd') {
      const cents = Math.round(Number(s.recvAmount != null ? s.recvAmount : this.centsTyped()) || 0);
      return cents > 0 ? this.railRequest(cents, 'receive', 0, 'usd') : '';
    }
    /* Offline, the amount typed is dollars and stays dollars all the way into
     * the request. Converting it here at a price hours old is the one thing
     * this whole leg exists to avoid. */
    if (this.dollarsOnly()) {
      const cents = Math.round((parseFloat(s.amount) || 0) * 100);
      if (cents > 0) return this.railRequest(0, 'receive', cents);
      return this.railRequest(0);
    }
    const sats = this.wantedSats() || W.amountOf(s.invoice) || 0;
    if (sats > 0) return this.railRequest(sats);
    if ((parseFloat(s.amount) || 0) > 0) return '';   // typed, not converted yet
    return this.railRequest(0);
  }

  /* The onion address is open through a receive and a split, and closed on the
   * way out. It is opened at the keypad rather than when the QR appears: Tor
   * takes half a minute or so to publish an address, and until it is published
   * a payer cannot reach it (the payer's Foxy waited 25 s; seen in a phone
   * log). Nobody is told the address until a request names it.
   *
   * Called on every update, so it must not flap: leaving and coming back would
   * otherwise make a new address every render. */
  /* Foxy left the foreground, so the native side ended the address
   * (FoxyBridge+Delivery.closeInboxForBackground). What the page holds about it
   * is now stale: the URL, and every payment request built around that URL. Let
   * them go, and the next render opens a fresh address and writes a fresh
   * request naming it. */
  inboxWake() {
    /* and an open still on its way from before is not this one's: its answer names an address the phone just closed
     * (`_inboxGen`, red team 2026-11-23) */
    this._inboxGen = (this._inboxGen || 0) + 1;
    this._inboxUrl = null;
    this._inboxShown = false;
    this._inboxOpening = null;
    this._inboxLeftAt = 0;
    // (a keeper's sale's requests noted first: a payer who scanned before the trip still pays the sale, 26m-till.js `tillSaleNote`)
    if (this.tillSaleNote) this.tillSaleNote();
    this._creqs = {};
    this.syncInbox();
    /* The till's inbox and the Ecash ID's, which the phone closed with the rest, are opened again here (26m-till.js `tillWake`,
     * 26o-cashu-id.js `cidWake`). Not in the same moment where this phone listens on cashier codes: the two inboxes opened
     * together tie the codes to this phone's own Ecash ID at the relays. One of them waits 5 to 60 seconds, at random (red
     * team 2026-11-22, DEP-T5). Which one (Build 30, the keeper): with a till's screen open, the Ecash ID's, as before, for
     * the sale; with none, the till's, so a payment to the Ecash ID that came while Foxy was away lands in seconds. */
    /* Which one waits, and how long, was decided as Foxy came back (`inboxWakeArm`, in `watchWake`), before the lock came off
     * and before the route returned; decided here, after the unlock, both had already opened (M1). A wake with no return
     * before it decides now. */
    const armed = this._wakeArmed || this.inboxWakeArm();
    this._wakeArmed = null;
    const tillWaits = armed.wait > 0 && !armed.tillScreen;
    const cidWaits = armed.wait > 0 && armed.tillScreen;
    // (-1: the till's listen is the armed wait's, `_tillListenT`; what the till has to send goes at once)
    if (this.tillWake) this.tillWake(tillWaits ? -1 : 0);
    // (the Ecash ID's, when it waits, is the armed wait's own: `_cidWakeT`; one that ran out under the lock listens now)
    if (this.cidWake && (!cidWaits || (armed.cidFired && !armed.cidDone))) this.cidWake();
    // and any open 24-hour Cashu-code requests whose Nostr keys are in Keychain
    const W = window.FoxyWallet;
    if (W && W.reqListen) Promise.resolve(W.reqListen()).catch(() => {});
  }

  /* The return's wait for one of its two inboxes (DEP-T5), decided the moment Foxy comes back (`watchWake`), before the lock
   * comes off and before the route returns (outside review of Build 31, M1). It was decided only in `inboxWake`, after the
   * unlock: the unlock's own Ecash ID listen (`cashuIdGateOpened`) and the route's till catch-up (`tillCatchUp`) had gone
   * already, with no wait, and on a keeper's till the two inboxes opened in the same moment. Whichever waits keeps its gate
   * shut until its wait ends (`_cashuIdGate` for the Ecash ID, `_tillGate` for the till); the other is not held back at all,
   * so nothing is slower than before. Resolves nothing; returns what it decided. */
  inboxWakeArm() {
    this.inboxWakeStop();
    const wait = this.cidWake ? this.cidWakeWait() : 0;
    const tillScreen = !!(this.state && this.state.till);
    const armed = this._wakeArmed = { wait, tillScreen, cidFired: false, cidDone: false };
    if (!(wait > 0)) return armed;
    if (tillScreen) this._cidWakeT = setTimeout(() => this.inboxWakeEnd(armed, 'cid'), wait);
    else this._tillListenT = setTimeout(() => this.inboxWakeEnd(armed, 'till'), wait);
    return armed;
  }

  /* The return's wait for one inbox has run (`inboxWakeArm`): it listens now. Not with the route still down (review of
   * b32/ext-general, LOW-5): then the other inbox, asked at the return, opens as the route comes back (the phone's socket
   * goes through Tor as soon as Tor can carry it, and the wallet's `cidOnRoute` listens then), and this one would open in
   * that same moment too. So it is held (`_inboxRouteWait`, its gate shut) until the route is back, and waits again from
   * there (`inboxWakeRoute`). A route that is up when the wait runs, as on a normal return, changes nothing. */
  inboxWakeEnd(armed, which) {
    const W = window.FoxyWallet;
    if (which === 'cid') this._cidWakeT = null; else this._tillListenT = null;
    let route = true;
    try { route = !(W && typeof W.routeOpen === 'function') || !!W.routeOpen(); } catch (e) { route = true; }
    if (!route) { this._inboxRouteWait = { armed, which }; return; }
    if (which === 'cid') {
      armed.cidFired = true;
      // (under the lock the wake's own listen waits for `inboxWake`, after the unlock)
      if (this.cidWake && !this._pinLocked) { armed.cidDone = true; this.cidWake(); }
      // the wake's wait was the Ecash ID's gate too (`_cashuIdGate`): a listen the route's return held back goes now
      if (W && W.cashuIdGateOpened) W.cashuIdGateOpened();
    } else {
      try { if (W && W.tillListen) Promise.resolve(W.tillListen()).catch(() => {}); } catch (e) {}
    }
  }

  /* The route is back (06-wallet-boot-and-restore.js, the wallet's privacy watcher, which it calls before its own route-up
   * listens, `cidOnRoute`): a return's wait that ran out while there was none waits again, 5 to 60 seconds from now, so the
   * two inboxes do not open together at the route's return (LOW-5). Its gate stays shut meanwhile. */
  inboxWakeRoute() {
    const held = this._inboxRouteWait;
    const W = window.FoxyWallet;
    if (!held) return;
    try { if (!(W && W.routeOpen && W.routeOpen())) return; } catch (e) { return; }
    this._inboxRouteWait = null;
    const again = this.cidWakeWait();
    // (no cashier codes now: nothing to keep apart)
    if (!(again > 0)) { this.inboxWakeEnd(held.armed, held.which); return; }
    const t = setTimeout(() => this.inboxWakeEnd(held.armed, held.which), again);
    if (held.which === 'cid') this._cidWakeT = t; else this._tillListenT = t;
  }

  // the return's waits let go (Foxy put away, or the lock going up): what they held is decided afresh at the next return
  inboxWakeStop() {
    clearTimeout(this._cidWakeT);
    this._cidWakeT = null;
    clearTimeout(this._tillListenT);
    this._tillListenT = null;
    this._inboxRouteWait = null;
    this._wakeArmed = null;
  }

  // how long one of the two inboxes waits on a return (`inboxWake`): 0, or 5 to 60 seconds where the till's inbox opens too
  cidWakeWait() {
    const W = window.FoxyWallet;
    let till = !!(this.state && this.state.till);
    if (!till) { try { till = !!(W && W.tillPasses && W.tillPasses().length > 0); } catch (e) { till = false; } }
    if (!till) { try { till = !!(W && W.tillPendingCount && W.tillPendingCount() > 0); } catch (e) { till = false; } }
    if (!till) return 0;
    const b = new Uint8Array(4);
    window.crypto.getRandomValues(b);
    return 5000 + ((((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]) % 55001);
  }

  /* The requests this screen shows: the ids of those it holds (`_creqs`, emptied as the receive screen closes, `syncInbox`), none
   * for one still being made. The wallet makes change for a scanned token's note only for one of them (19-bill-split.js
   * `changeAskOpen`, backlog 492): a stale request, its screen closed, answered with nothing newer open. */
  requestsOnScreen() {
    const W = window.FoxyWallet;
    const all = this._creqs || {};
    const ids = [];
    Object.keys(all).forEach((k) => {
      const t = all[k] && all[k].text;
      if (!t || !W || !W.decodeRequest) return;
      let r = null;
      try { r = W.decodeRequest(t); } catch (e) { r = null; }
      if (r && typeof r.id === 'string' && r.id && ids.indexOf(r.id) < 0) ids.push(r.id);
    });
    return ids;
  }

  /* A request is for one payment, so one that has been answered is let go.
   *
   * They are kept per amount so a code does not change with every render, and
   * nothing took them out again once they were paid. The wallet closes a paid
   * request and drops its lock key, so the next person asked for the same
   * amount was handed a request this phone no longer knew: "That payment
   * answers no request open here", after the payer had moved its sats across
   * mints to make it, and ecash locked to a key with no row (1,198 sats asked
   * twice; and 1,201 twice).
   *
   * A split's other shares are kept: they are separate requests, still owed,
   * and their codes may be on somebody's screen. `paid` names the share that
   * has been answered, or nothing for an ordinary receive. */
  forgetRequests(paid) {
    const all = this._creqs || {};
    const keys = Object.keys(all);
    if (!keys.length) return;
    const kept = {};
    let let_go = 0;
    keys.forEach(k => {
      const share = /\|(split:[^|]+)\|/.exec(k);
      if (share && share[1] !== paid) kept[k] = all[k]; else let_go += 1;
    });
    this._creqs = kept;
    if (let_go) console.log('[foxy] receive: ' + let_go + ' request(s) let go; the next is made fresh');
  }

  /* The address failed to open: asked again in four to six seconds, at a random point in them, with nothing else needed to happen first.
   * It was asked again only on a render, and a receive screen that drew nothing more kept its code with no way for a payer to reach it
   * (neon audit REL-CONN-36). One wait at a time; `syncInbox` decides whether the screen still wants it. */
  inboxRetryLater() {
    clearTimeout(this._inboxRetryT);
    const b = new Uint8Array(2);
    try { window.crypto.getRandomValues(b); } catch (e) { b[0] = 0; b[1] = 0; }
    const wait = 4100 + (((b[0] << 8) + b[1]) % 2000);
    this._inboxRetryT = setTimeout(() => { this._inboxRetryT = null; this.syncInbox(); }, wait);
  }

  /* The address is open: the requests made while it was not (no way to deliver in them, `inbox` null) are made again naming it, and the
   * screen draws the new code (`railRequest`). A request one being made is left to finish. The tap-only requests (`tap|`, `tapOnlyRequest`)
   * and the till's twins (`twin|`, `tillTwinRequest`) never name an address, and are kept: made again, a tap offer would change its id
   * under a payer mid-tap. */
  inboxOpened(url) {
    clearTimeout(this._inboxRetryT);
    this._inboxRetryT = null;
    this._inboxUrl = url;
    if (!url) return;
    const all = this._creqs || {};
    const bare = Object.keys(all).filter((k) => all[k] && !all[k].making && !all[k].inbox && !/^(tap|twin)\|/.test(k));
    if (!bare.length) return;
    bare.forEach((k) => { delete all[k]; });
    console.log('[foxy] receive: the address opened; ' + bare.length + ' request(s) made without it are made again naming it');
    this.setState({ creqMade: Date.now() });
  }

  syncInbox() {
    const W = window.FoxyWallet;
    const s = this.state;
    const screen = String(s.screen || '');
    const inReceive = (screen === 'amount' || screen === 'confirm') && s.flow === 'receive';
    /* And the two screens that are a tap still being talked about. They are not
     * receive screens, so this read them as leaving and closed the address a
     * payment may be on its way to — the same seam that took the Bluetooth
     * radio down under the price screen (26d-tap.js). */
    const talking = !!this._tapTalking;
    const wants = inReceive || talking || /^sp/.test(screen);
    if (wants) {
      this._inboxLeftAt = 0;
      /* A failure waits a beat before it is asked again.
       *
       * This runs on every render, and with no route `openInbox` rejects in
       * milliseconds — so a receive screen sitting offline asked for an onion
       * address over and over, and the phone built and tore down an inbox each
       * time: eleven "onion inbox closed" in fourteen seconds, none of which
       * could ever have opened. The screen is unchanged; what changes is how
       * often it asks while the answer is no.
       * A route arriving does not have to wait for this: the gate's own
       * reconnect re-renders, and four seconds is shorter than the connect. */
      const rested = !this._inboxFailedAt || Date.now() - this._inboxFailedAt > 4000;
      if (!this._inboxUrl && !this._inboxOpening && rested && W && W.openInbox) {
        const opening = W.openInbox();
        this._inboxOpening = opening;
        // (an answer from before a trip to the background is dropped: `inboxWake` moved `_inboxGen` on)
        const gen = this._inboxGen || 0;
        const mine = () => gen === (this._inboxGen || 0) && this._inboxOpening === opening;
        opening.then(url => { if (!mine()) return; this._inboxOpening = null; this._inboxFailedAt = 0; this.inboxOpened(url); this.syncInbox(); },
          () => { if (!mine()) return; this._inboxOpening = null; this._inboxFailedAt = Date.now(); this.inboxRetryLater(); });
      }
      return;
    }
    /* No address, and the requests go all the same.
     *
     * They were only ever let go below, beside the address they named — and a
     * phone with no route has no address, so it returned here and kept every
     * request it had made for as long as the page lived (forgetRequests). */
    if (!this._inboxUrl && !this._inboxOpening && this.forgetRequests) this.forgetRequests();
    /* An address still opening is closed once it opens: its answer runs this again (above, and `railRequest`). It was left open on Home
     * when the screen was left before it opened, as nothing ran this again (neon audit REL-CONN-27). */
    if (!this._inboxUrl || this._inboxOpening) return;
    // a beat before closing, so a screen change in two steps does not churn
    this._inboxLeftAt = this._inboxLeftAt || Date.now();
    if (Date.now() - this._inboxLeftAt < 1500) {
      clearTimeout(this._inboxWait);
      this._inboxWait = setTimeout(() => this.syncInbox(), 1600);
      return;
    }
    /* The address goes on answering for a minute and a half if a request
     * naming it was ever put on screen.
     *
     * A payment can be crossing to it. The tap that falls back to the onion is
     * exactly that: the receiver changes screen, the Bluetooth link drops, and
     * the payer — who is still minting the token — posts to the address about
     * half a second after this closes it. Closed, that post spends two minutes
     * finding out the service is gone, because the descriptor is still cached
     * where it was published (120893 ms, then 130714 ms). Held open, it
     * arrives in seconds.
     *
     * `_creqs` is empty unless a request naming this address was actually
     * built and shown, so an address nobody was ever given is dropped at once.
     * It costs nothing to wait: the phone hands the next screen a fresh warm
     * address immediately (warmSpare), and backgrounding still closes
     * everything outright. */
    /* `_creqs` is emptied as soon as a request is paid (`forgetRequests`,
     * `syncTill`), so `_inboxShown` remembers that a request naming this
     * address was shown: the address stays up 90 s for another payment to the
     * same code, and an address nobody was ever given still goes at once. */
    const shown = !!this._inboxShown || Object.keys(this._creqs || {}).length > 0;
    this._inboxUrl = null;
    this._inboxShown = false;
    if (this.tillSaleNote) this.tillSaleNote();
    this._creqs = {};
    if (W && W.closeInbox) W.closeInbox(shown ? 90 : 0);
  }

  /* A payment for one of this phone's requests, sent straight here over Tor. */
  requestPaidHere(ev) {
    const W = window.FoxyWallet;
    // a share of a bill: 'split:<bill>:<share>' (`spPurpose`); one of the older form, 'split:<share>', is an ordinary payment
    const split = /^split:([0-9a-z]+):(\d+)$/.exec(String(ev.purpose || ''));
    /* A keeper's till with a sale's code up, and a payment to another request of this phone's (an earlier sale's, B4-H11): taken,
     * and the sale's code stays up, its wait, its tap and its request untouched; its PAYMENT RECEIVED waits for the code to go
     * (26m-till.js `tillHoldsPaid`). It closed the sale's screen, and the history pass then raised it as if it were the sale. */
    if (!split && ev.stage !== 'ask' && this.tillForeignRequest && this.tillForeignRequest(ev)) {
      console.log('[foxy] till: a payment to another request than the sale’s; the sale’s code stays up');
      if (ev.stage === 'arrived') return;
      this.refreshBalance();
      this.loadHistory();
      return;
    }
    // the wait is over, whichever way it went
    if (this.hideStage) this.hideStage('waitPayer');
    const onIt = split ? /^sp/.test(String(this.state.screen || '')) : this.state.screen === 'confirm';
    /* A payment more than 2% under a sale the till asked for with no route (08d-till.js `tillShortAsk`): the cashier
     * says whether it pays it, the payer waiting on the answer. */
    // the wallet's answer to a payment put to the cashier, final: its SHORT PAYMENT card comes down (26m-till.js)
    const shortEnded = !!(ev.till && (ev.stage === 'paid' || ev.stage === 'failed') && this.tillShortEnd && this.tillShortEnd(ev));
    if (ev.stage === 'ask') {
      clearTimeout(this._recvProgT);
      this._recvProg = false;
      this.hideMelt();
      if (this.tillShortCard && typeof ev.decide === 'function') this.tillShortCard(ev, ev.decide);
      else if (typeof ev.decide === 'function') ev.decide(false);
      return;
    }
    if (ev.stage === 'arrived') {
      // it is all here: the percentage's screen gives way to the ordinary one
      clearTimeout(this._recvProgT);
      if (this._recvProg && !onIt) this.hideMelt();
      this._recvProg = false;
      // the figure in sats only for sats: dollars arriving are not a number of sats
      if (onIt) this.showMelt('Receiving ecash\u2026', 0, { sats: ev && ev.unit === 'usd' ? 0 : ev && ev.sats });
      /* A payment has landed on this screen: it does not go back on the air.
       * It did — the request was let go and a fresh one armed while the claim
       * was still at the mint — and the payer, home again, linked to it a
       * second time. Cleared when the screen is left. */
      this._tapPaidHere = true;
      return;
    }
    this.hideMelt();
    if (ev.stage === 'failed') this._tapPaidHere = false;
    /* And the conversation is over, whichever way it went.
     *
     * The hold is taken when a decision is put to a person and kept through the
     * answer AND the payment that answer was about — because `tapTerms`
     * resolving means the write is queued, not delivered, and because after
     * sending the terms this phone is waiting for exactly this (26d-tap.js).
     * This is where it ends. */
    if (this.tapTalking) this.tapTalking(false);
    /* The tap is over either way, so the screen stops claiming one.
     *
     * `tapArmed` means "this screen has a tap going" and is what keeps the
     * receiver alive through a payment (26d-tap.js). A payment that has landed
     * — taken or refused — is the end of it, and the next customer is a fresh
     * press, because one receiver is one payment's worth of radio. The four
     * digits stay up; they are what the person looks at next. */
    if (this.state.tapArmed) this.setState({ tapArmed: false });
    /* Answered, so the request it answered is not offered again. Whichever way
     * it went: a refused payment's request may be closed too, and a fresh one
     * costs nothing. */
    if (this.forgetRequests) this.forgetRequests(split ? split[0] : '');
    if (ev.stage !== 'paid') {
      // short of a sale and NOT PAID: taken for the keeper as no sale, and the sale still asks its whole price
      if (ev.tillNotSale) {
        this.loadHistory();
        // (the clock's own word, `tillShortEnd`, is said already; this is NOT PAID pressed, or a tap's short payment)
        if (onIt && !shortEnded) this.toast('Not paid. The sale still asks its whole price.', true);
        return;
      }
      if (onIt) this.toast('A payment arrived but could not be redeemed. Ask them to try again.', true);
      return;
    }
    /* A share of a split is reported by the split's own screens — the row
     * turns green on COLLECTING and EVERYONE HAS PAID sums them up — so its
     * history entry must not also queue a confirmation of its own. It did:
     * dismissing EVERYONE HAS PAID dropped the person on home and then played
     * one payment screen per share, back to back, for money they had just been
     * told about (three in a row).
     *
     * Marked seen before the history pass runs, because that pass is what
     * queues them and it is one line below.
     *
     * Only a payment that does pay a share (`spShareHit`): of the bill on file or on screen, unpaid, and for at least
     * its amount. A payment to a request of a bill stopped or replaced, to a share already paid, or for less than the
     * share was taken all the same and ticked a share it did not pay, with nothing on screen to say it had come. It is
     * now an ordinary payment, announced as one. */
    const share = split ? this.spShareHit(split[1], Number(split[2]), ev) : null;
    if (split && !share) console.log('[foxy] split: a payment to a share\u2019s request pays no share still owed here; it is an ordinary payment');
    if (share && ev.id) this.txIsNew('req-' + ev.id);
    /* Nor one that is still to be carried home: it is announced when it has
     * landed at this phone's own mint, and not before (`carryHomeNow`). */
    const carrying = /^carry:/.test(String(ev.purpose || '')) && !!this.carryHomeNow;
    if (carrying && ev.id) this.txIsNew('req-' + ev.id);
    // a receive screen paid by Cashu request / tap: retire its unused invoice row (the quote record & key stay)
    if (!split && !carrying && this.state && this.state.invoiceHash && W && W.retireInvoiceRow) {
      try { W.retireInvoiceRow(this.state.invoiceHash); } catch (e) {}
    }
    this.refreshBalance();
    this.loadHistory();
    /* A payment taken at somebody else's mint, on their behalf, because they
     * had no route to move it themselves. It is this phone's money now — the
     * swap has come back, which is the whole of the risk — and what is left is
     * melting it home. Ordinary work, and a failure leaves it safe where it is
     * (26d-tap.js). */
    if (/^carry:/.test(String(ev.purpose || '')) && this.carryHomeNow) {
      this.carryHomeNow();
      return;
    }
    if (share) {
      const idx = share.idx;
      if (share.row) {
        this.spMarkPaid(idx, share.row.hash);
        // (not over a till: the split's screen is the owner's, and it took the till's sale off the screen, SPL-H10)
        if (this.state.spFromWaiting && !this.state.till) this.setState({ screen: 'spWaiting', spFromWaiting: false });
      } else {
        /* Paid by tap before the share's invoice was made, so there is no row
         * yet: the tally is marked, and the rows are written as paid when
         * they arrive (`spMakeInvoices`). */
        this.spMarkPaid(idx, '');
      }
      // and the screen moves on to the next payer (17-split-bill-and-copy.js)
      setTimeout(() => this.spAdvanceAfterPaid(idx), 0);
      return;
    }
    // as a scanned token: the invoice screen closes, and the history pass announces it
    // (named for the entry it wrote, `req-<id>`, which a till's tip on this screen goes with: 26p-till-tips.js `tillTipBind`)
    if (this.state.screen === 'confirm') this.closeReceive(ev.id ? 'req-' + ev.id : '');
    this.noteReceived();
    /* And small change is made from it. Only a send armed this, so a wallet
     * that had just been paid 8,357 sats in five pieces sat online for twenty
     * seconds making none, went offline, and paid 8,192 for a 1,194-sat
     * payment. */
    if (this.tidyChangeNow) this.tidyChangeNow();
  }

  /* The choice of LIGHTNING or CASHU, as a sheet over the screen. */
  /* The sheet the NETWORK button and the speed picker both raise: a title and
   * a few rows, one of them ticked. */
  /* `rows` is an array, or a function returning one — which is how a sheet
   * that can be changed from inside itself redraws without closing. */
  chooseFrom(title, rows) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    document.querySelectorAll('[data-foxy-rail-sheet]').forEach(n => n.remove());
    const root = document.createElement('div');
    root.setAttribute('data-foxy-rail-sheet', '1');
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483300;background:rgba(0,0,0,.6);display:flex;'
      + 'flex-direction:column;justify-content:flex-end;font-family:SatSymbol,Sora,system-ui,sans-serif;animation:foxyIn .16s ease';
    const card = document.createElement('div');
    card.style.cssText = 'background:#141518;border-radius:28px 28px 0 0;padding:26px 22px calc(26px + env(safe-area-inset-bottom));'
      + 'display:flex;flex-direction:column;gap:12px';
    const head = document.createElement('div');
    head.style.cssText = 'font-size:22px;font-weight:800;letter-spacing:-0.022em;color:#F5F1EC;text-align:center;margin-bottom:4px';
    head.textContent = _tx(title);
    card.appendChild(head);
    const close = () => root.remove();
    const draw = () => {
    while (card.children.length > 1) card.removeChild(card.lastChild);
    (typeof rows === 'function' ? rows() : rows).forEach(o => {
      const on = !!o.on;
      /* A network this amount cannot use is shown and not offered.
       *
       * It used to be listed like any other and refuse on the tap, with the
       * reason in a toast — so the person chose a network, watched the sheet
       * close, and read why two seconds later somewhere else. Greyed with the
       * reason under its name, the answer is in front of them before they
       * reach for it. */
      const off = !!o.off;
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:14px;padding:14px 18px;border-radius:20px;'
        + 'cursor:' + (off ? 'default' : 'pointer') + ';opacity:' + (off ? '0.45' : '1') + ';'
        + 'background:' + (on ? 'rgba(242,128,46,.14)' : '#1C1C1E') + ';border:1.5px solid ' + (on ? '#F2802E' : 'rgba(255,255,255,.1)');
      /* A block, not a column of flex items: the pill below sits in the
       * description's own text flow, and a float inside a flex container is
       * ignored. */
      const text = document.createElement('div');
      text.style.cssText = 'flex:1;min-width:0';
      const name = document.createElement('div');
      name.style.cssText = 'font-size:18px;font-weight:800;color:#F5F1EC;margin-bottom:' + (o.sub ? '3px' : '0') + ';line-height:30px';
      name.textContent = _tx(o.label);
      text.appendChild(name);
      let sub = null;
      if (o.sub) {
        sub = document.createElement('div');
        // flow-root so the floated pill is inside it rather than hanging out
        sub.style.cssText = 'font-size:16px;font-weight:500;line-height:1.35;'
          + 'color:rgba(245,241,236,.6);display:flow-root';
        sub.textContent = _tx(o.sub);
        text.appendChild(sub);
      }
      /* Two different questions in one sheet: the tick is which network this
       * screen is on, the pill is which one every receive starts on. The
       * pill answers in place — setting a default is not choosing a network,
       * so the sheet stays open.
       *
       * It floats at the end of the description rather than taking a column
       * of its own. A column squeezed every line of the description into what
       * was left beside the widest word on the pill; floated last, the first
       * lines run the full width of the card and only the last one wraps
       * around it, with the pill sitting at the foot of the row on the right. */
      if (o.isDefault || o.makeDefault) {
        const isDef = !!o.isDefault;
        const pill = document.createElement('div');
        pill.style.cssText = 'float:right;margin:2px 0 0 12px;padding:6px 11px;border-radius:13px;'
          + 'font-size:13px;font-weight:800;letter-spacing:0.06em;white-space:nowrap;'
          + (isDef
            ? 'background:rgba(191,227,236,.16);color:#BFE3EC;border:1.5px solid rgba(191,227,236,.5)'
            : 'background:transparent;color:rgba(245,241,236,.45);border:1.5px solid rgba(255,255,255,.14);cursor:pointer');
        pill.textContent = _tx(isDef ? 'DEFAULT' : 'SET DEFAULT');
        if (!isDef && o.makeDefault) {
          pill.addEventListener('click', (e) => {
            e.stopPropagation();
            o.makeDefault();
            draw();
          });
        }
        // last in the description's flow, so it lands on its last line; with no description, beside the name
        if (!sub) pill.style.cssText += 'float:none;display:inline-block;vertical-align:middle;margin:0 0 0 12px';
        (sub || name).appendChild(pill);
      }
      if (off && o.offWhy) {
        const why = document.createElement('div');
        why.style.cssText = 'margin-top:5px;font-size:15px;font-weight:700;color:#F7931A;display:flow-root';
        why.textContent = _tx(o.offWhy);
        text.appendChild(why);
      }
      row.appendChild(text);
      /* Every row carries a ring at its end, so each reads as a choice: hollow on the ones not chosen, filled in the
       * accent with a tick on the one this screen is on. */
      const ring = document.createElement('div');
      ring.style.cssText = 'flex:none;width:30px;height:30px;border-radius:50%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;'
        + (on ? 'background:#F2802E;border:2px solid #F2802E' : 'background:transparent;border:2px solid rgba(255,255,255,.3)');
      if (on) {
        ring.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0B0B0C" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"></path></svg>';
      }
      row.appendChild(ring);
      // a greyed row is not a control: the sheet stays open and nothing happens
      row.addEventListener('click', () => { if (off) return; close(); if (!on && o.tap) o.tap(); });
      card.appendChild(row);
    });
    };
    draw();
    root.appendChild(card);
    root.addEventListener('click', (e) => { if (e.target === root) close(); });
    document.body.appendChild(root);
  }

  /* LIGHTNING, CASHU, and ON-CHAIN where the mint does it (26b-onchain.js). */
  /* `opts.noOnChain`: a picker that has no address to give (a bill's shares are invoices or requests, `spPickNetwork`),
   * so ON-CHAIN is not offered: picked, it did nothing (red team 2026-11-22, SPL-M2). */
  chooseRail(current, pick, opts) {
    const rails = [
      { rail: 'LIGHTNING' },
      { rail: 'CASHU' },
    ];
    // (not in the till, either role: a till takes Lightning and Cashu only, and at a cashier's an address's deposit would be minted here: `openReceiveNow`)
    if (this.ocCan('receive') && !(this.state && this.state.till) && !(opts && opts.noOnChain)) {
      rails.push({ rail: 'ON-CHAIN' });
    }
    const W = window.FoxyWallet;
    this.chooseFrom('NETWORK', () => rails.map(o => {
      /* Under the mint's floor an on-chain payment is swallowed rather than
       * refused, so that network is greyed with the reason rather than offered
       * and then refused. */
      const sats = this.state.invoiceIsAddress ? 0
        : (window.FoxyWallet.amountOf(this.state.invoice) || 0);
      const barred = o.rail === 'ON-CHAIN' && this.ocReceiveBlocked(sats);
      /* Dollars go by Lightning (the dollar invoice) or Cashu (a request in
       * dollars). On chain is bitcoin's own. */
      const usd = !!(this.walletNow && this.walletNow('receive') === 'usd');
      const notDollars = usd && o.rail === 'ON-CHAIN' ? 'On chain is bitcoin only.' : '';
      const row = {
        label: o.rail, on: o.rail === current,
        off: barred, offWhy: barred ? this.ocFloorShort() : '',
        isDefault: !!(W && W.defaultRail && W.defaultRail() === o.rail),
        // a network this amount cannot use is not one to start every receive on
        makeDefault: (!barred && W && W.defaultRail) ? () => {
          W.defaultRail(o.rail);
          this.toast(o.rail + ' is now the default.');
        } : null,
        tap: () => pick(o.rail),
      };
      // nor one dollars cannot use, said the same way
      if (notDollars) Object.assign(row, { off: true, offWhy: notDollars, makeDefault: null });
      /* Nor in a till: the default is the phone owner's for every receive, and whoever holds the till may not be them (red team
       * 2026-11-22, POS-M7). The network is still picked for this sale. */
      if (this.state && this.state.till) Object.assign(row, { isDefault: false, makeDefault: null });
      return row;
    }));
  }

  // how long a receive waits for a mint switched to that has not answered (a connect's own deadline)
  MINT_ANSWER_WAIT_MS = 30000;

  openReceiveNow() {
    const W = window.FoxyWallet;
    /* A dollar balance asks in cents, exactly, by a mint quote in dollars: one
     * network (Lightning), no tap and no card, and a code that lives a minute
     * (`recvClock`). */
    const want = this.wantedAmount ? this.wantedAmount() : { unit: 'sat', amount: this.wantedSats() };
    const usd = want.unit === 'usd';
    /* Sats typed for the dollar balance: asked as the cents they are worth at this phone's price (`centsTyped`). */
    if (usd && this.state.unit === 'SATS') {
      console.log('[foxy] receive: ' + this.group(parseFloat(this.state.amount) || 0) + ' sats typed for dollars, asked as ' + want.amount + ' cents at $ ' + this.group(Math.round(this.unitPx())));
    }
    if (usd) return this.openUsdReceive(want.amount);
    const sats = this.wantedSats();
    /* The network this person asked every receive to start on, which used to
     * be Lightning whatever they chose (FoxyWallet.defaultRail). On-chain is
     * refused under the mint's floor, where the payment would be swallowed
     * rather than refused, so that falls back rather than opening on a
     * network this amount cannot use. */
    let rail = (W && W.defaultRail) ? W.defaultRail() : 'LIGHTNING';
    if (rail === 'ON-CHAIN' && (!this.ocCan('receive') || this.ocReceiveBlocked(sats))) rail = 'LIGHTNING';
    // nor in the till, either role: a till takes no payment on chain (and at a cashier's, a deposit on chain would be minted into the phone that asked)
    if (rail === 'ON-CHAIN' && this.state && this.state.till) rail = 'LIGHTNING';
    /* Offline there is one network, and it is Cashu.
     *
     * A Lightning invoice is the mint's to make and an on-chain address is the
     * mint's to give, so neither exists without a route. A Cashu payment request
     * is this phone's own: the amount, the unit, the mint it will accept and a
     * lock key the phone derives from the seed. `railRequest` already copes with
     * `openInbox` failing by making the request with no transport at all, which
     * is exactly right here — the payer is an inch away and the offer crosses
     * Bluetooth, not an onion. */
    if (this.offlineNow()) rail = 'CASHU';
    this.setState({ recvRail: rail, recvUnit: 'sat', recvExpiresAt: null });
    if (sats < 1) {
      /* SKIP on the amount screen: show the address so they choose the amount.
       * Not reachable while the keypad hides SKIP (`hideSkip`, home screen
       * redesign) and NEXT stays dead at zero; kept because it is
       * the fallback that comes back with SKIP, not because anything reaches
       * it today. */
      const addr = W.myAddress();
      this._invMaking = null;
      this.setState({ invoice: addr, invoiceHash: '', invoiceIsAddress: true });
      return;
    }
    this.setState({ invoiceIsAddress: false });

    /* And offline, no invoice is asked for at all.
     *
     * The screen used to ask for one whatever the rail, because on Lightning it
     * is the QR and on Cashu it costs nothing. Offline it costs everything: the
     * request cannot be made, the three tries are spent, and the person is put
     * back on the screen they came from with an error — so opening RECEIVE while
     * offline would bounce them straight out of it. The Cashu request drives the
     * code on this screen (`creq`), and a payment arriving over Bluetooth is
     * announced through `_requestPaid`, not through an invoice's watch, so
     * nothing here needs one. */
    if (this.offlineNow()) {
      this._invMaking = null;
      this.setState({ invoice: '', invoiceHash: '', invoiceErr: '' });
      console.log('[foxy] receive: offline, so a Cashu request and no invoice');
      return;
    }

    // the person's note or nothing: 'Foxy' on every invoice told the payer and the mint which wallet made it
    const memo = (this.state.note || '').trim();

    /* Three tries, not one.
     *
     * A first request to a mint failing is ordinary over a tunnel — the logs
     * are full of calls taking two and three seconds, and of a mint answering
     * 400 before working on the retry. Reporting failure two seconds in was
     * reporting the first stumble as the outcome. */
    /* A failure that never left the phone does not spend one of the three.
     *
     * The three tries are for a mint that stumbles. They were being spent on a
     * network that was shut: backgrounding the receive screen takes Tor off the
     * air on purpose, so every request made between then and the next circuit
     * fails without asking the mint anything. On a phone all three went
     * that way inside 100 seconds — two while the app was suspended, and the
     * third two seconds after it woke, with Tor still at "setting up" — and the
     * person was told "Foxy is still connecting to Tor" as the final answer to
     * a receive they had asked for once.
     *
     * `neverSent` is the wallet's own name for that class, the same list the
     * NUT-13 counters use. When it is one of those, wait for the gate to go
     * quiet instead — `FoxyGate.quiet` already waits for a circuit that was up
     * before — and try again without having used a try. Bounded, because a
     * radio that never comes back must still end in an answer rather than a
     * screen that waits for ever. */
    const G = window.FoxyGate;
    const WAITS = 3;
    /* A cashier's till: the ecash the mint signs for this invoice is locked to the keeper's key, and goes to the keeper
     * (26m-till.js, `tillLockFor`; the wallet's `invoice`). Asked as it always was otherwise. */
    const tillLock = this.tillLockFor ? this.tillLockFor() : '';
    const replaces = String((this.state && this.state.invoiceHash) || '');
    // (and the part of it that is a tip, on a cashier's code that offers tips: 26p-till-tips.js `tillTipOpt`)
    const attempt = (n, waits) => (tillLock
      ? W.invoice(sats, memo, Object.assign({ lockPub: tillLock }, replaces ? { replaces } : {}, this.tillTipOpt ? this.tillTipOpt(sats) : {}))
      : W.invoice(sats, memo, replaces ? { replaces } : undefined)).catch(e => {
      /* A mint switched to a moment ago that has not answered yet (`switchTo`): the invoice is its to make, so the
       * screen waits for it, as long as a connect waits, without spending a try; one that will not answer ends it. */
      if (e && e.foxyConnecting && waits < WAITS && W.routeSoon) {
        console.log('[foxy] invoice: the mint switched to has not answered yet — waiting for it');
        return W.routeSoon(this.MINT_ANSWER_WAIT_MS).then(ok => {
          if (!ok) throw e;
          return attempt(n, waits + 1);
        });
      }
      const closed = !!(W.neverSent && W.neverSent(e));
      if (closed && waits < WAITS && G && G.quiet) {
        console.warn('[foxy] invoice: the request never left \u2014 waiting for Tor'
          + ' rather than spending a try (' + (waits + 1) + ' of ' + WAITS + ')');
        return G.quiet().then(ok => {
          if (!ok) throw e;
          return attempt(n, waits + 1);
        });
      }
      if (n >= 3) throw e;
      console.warn('[foxy] invoice attempt', n, 'failed \u2014', W.reason(e), '\u2014 retrying');
      return new Promise(ok => setTimeout(ok, n * 1500)).then(() => attempt(n + 1, waits));
    });

    /* This request, and no earlier one.
     *
     * Asking the mint for an invoice takes a while over Tor, and in that while
     * the person can change the amount and ask again. Both answers came back,
     * both armed a watch, and only the second was remembered — so the first
     * kept asking the mint about an invoice nobody was looking at until it
     * expired. Two of them were still running fifteen minutes on, once every
     * ten seconds, each on its own circuit, on a phone with poor connectivity,
     * the least able to carry it. */
    const mine = (this._invoiceRun = (this._invoiceRun || 0) + 1);

    attempt(1, 0).then(inv => {
      if (mine !== this._invoiceRun) {
        console.log('[foxy] invoice: an older request answered late; letting it go');
        return;
      }
      W.tag(inv.hash, { note: memo });
      // the note belonged to this invoice, not the next one
      if (this._recvNote && W && W.tag && inv && inv.hash) W.tag(inv.hash, { note: this._recvNote });
      this.setState({ invoice: inv.bolt11, invoiceHash: inv.hash, note: '', noteDraft: '' });
      // the watch polls and claims at whichever mint is connected, so a mint
      // switch waits until it has paid, expired or been stopped (moneyBusy)
      // whatever was being watched before, stop watching it
      this.stopReceive();
      this._watching = true;
      this._stopWatch = W.watch(inv.hash, paid => {
        if (mine !== this._invoiceRun) return;
        this._watching = false;
        /* (outside audit #2 NEW-H4) Already said PAID for this invoice (the history pass found its row first, as after a
         * wake collected it): marked seen, the balance asked again, and no second haptic or push onto the stack. */
        if (this.paidAlreadyUp(inv.hash)) return;
        // what arrived, in its own unit: the paid screen reads it first
        this.setState({ paidUnit: (paid && paid.unit) || 'sat', paidAmount: paid && paid.amount != null ? paid.amount : (paid && paid.sats),
          /* Claimed at the mint that made it, with the phone on another (the watch's away claim): the sats are in
           * that mint's pile, so the line says NOW AT it, as a card's transfer does, and not ADDED TO this balance. */
          paidPlace: paid && paid.away && paid.mint
            ? { label: 'NOW AT', to: (this.mintNameOf && this.mintNameOf(paid.mint)) || String(paid.mint).replace(/^https?:\/\//, '') } : null });
        // the payer said so first, and the mint has now agreed (tapPaidNotice)
        this._tapPaidNote = 0;
        if (this.hideStage) this.hideStage('paidCheck');
        this.haptic && this.haptic('success');
        this.setState(p => ({
          screen: 'paid',
          // never paid over itself (`announcePayment`)
          stack: p.screen === 'paid' ? p.stack : p.stack.concat([p.screen]),
          recvResolved: true,
          recv: Object.assign({}, p.recv, { live: 'in' }),
          // (its history row, for a till's tip: 26p-till-tips.js)
          paidHash: String(inv.hash || ''),
        }));
        this.noteReceived();
        // The confirmation is already on screen; the history sweep must not
        // announce the same payment a second time when it catches up.
        this._seenTx = this._seenTx || {};
        this._seenTx[inv.hash] = true;
        // hold the figure from before the money landed, so dismissing the
        // confirmation has something to count up from
        if (this._preSettle == null) this._preSettle = this.balNow();
        this.refreshBalance();
      }, {
        timeoutMs: inv.expiresIn * 1000,
        // asked every second while the code is first shown (PERF-APP-06)
        early: true,
        onExpired: () => { this._watching = false; this.setState({ invoiceErr: 'This invoice expired.' }); },
      });
    }).catch(e => {
      if (mine !== this._invoiceRun) return;
      this._invMaking = null;
      // invoiceErr is not rendered anywhere on that screen, so a failure here
      // used to be completely silent: no code, no message, nothing to copy.
      console.error('[foxy] invoice failed after 3 tries:', e);
      /* Back to where they came from, not onward to a screen they cannot
       * read. netLost renders black in this build, so it stranded people —
       * worse than the silence it was added to fix. The reason still surfaces,
       * in the toast and in the log. */
      this.setState(p => ({
        invoiceErr: W.reason(e),
        blockedWhy: W.reason(e),
        screen: (p.stack && p.stack.length) ? p.stack[p.stack.length - 1] : 'home',
        stack: (p.stack && p.stack.length) ? p.stack.slice(0, -1) : [],
      }));
      this.toast(W.reason(e), true);
    });
  }

  stopReceive() {
    if (this._stopWatch) { this._stopWatch(); this._stopWatch = null; }
    this._watching = false;
    this._invMaking = null;
    clearInterval(this._recvClockT);
    this._recvClockT = null;
  }

  /* A receive into the dollar balance.
   *
   * The invoice is a mint quote in dollars, for the cents typed. Its life is
   * the mint's (a minute at Forge), so the screen counts it down under the
   * code (`recvClock`) and asks for a new one when it runs out: the old one's
   * watch goes when the new one is up, and its record stays for the wallet's
   * sweep. What it answers is announced in its unit ("ADDED TO DOLLARS").
   *
   * Beside it, on the air, a Cashu request in dollars (`unit: 'usd'`, the
   * cents): another Foxy at this mint pays it in dollar ecash by a tap, with
   * no price anywhere (`tapOffering`). And CARD: a dollar card held to this
   * phone pays the cents asked straight into the dollar balance, with no
   * code needed; a bitcoin card pays the invoice's own sats, which then pay
   * it (26f-flashcard.js, `payUsdByCard`), and the dollars land here as for
   * any other payer.
   *
   * Offline there is no invoice: the mint makes those. The request is this
   * phone's own, so it is the code (NETWORK CASHU), with no minute to count
   * down — a request does not run out — and TAP armed as on any receive. */
  openUsdReceive(cents) {
    const W = window.FoxyWallet;
    const off = this.offlineNow();
    this.setState({ recvRail: off ? 'CASHU' : 'LIGHTNING', invoiceIsAddress: false, recvUnit: 'usd', recvAmount: cents, recvExpiresAt: null });
    if (!(cents > 0)) { this._invMaking = null; this.toast('Ask for an amount above zero.', true); this.back(); return; }
    if (off) {
      this._invMaking = null;
      this.setState({ invoice: '', invoiceHash: '', invoiceErr: '' });
      console.log('[foxy] receive: offline, so a Cashu request in dollars and no invoice');
      return;
    }
    const memo = (this.state.note || '').trim();
    this._recvMemo = memo;
    const mine = (this._invoiceRun = (this._invoiceRun || 0) + 1);
    // the code is being made: CARD waits for it rather than read a bitcoin card now and refuse it (26f-flashcard.js, `payUsdByCard`)
    this._usdCodeMaking = mine;
    const G = window.FoxyGate;
    // (a cashier's till: locked to the keeper's key, as `openReceiveNow` asks)
    const tillLock = this.tillLockFor ? this.tillLockFor() : '';
    const replaces = String((this.state && this.state.invoiceHash) || '');
    const attempt = (n, waits) => W.invoice(cents, memo, Object.assign({ unit: 'usd' }, replaces ? { replaces } : {}, tillLock ? Object.assign({ lockPub: tillLock }, this.tillTipOpt ? this.tillTipOpt(cents) : {}) : {})).catch(e => {
      // a mint switched to that has not answered yet: waited for, as `openReceiveNow` waits
      if (e && e.foxyConnecting && waits < 3 && W.routeSoon) {
        return W.routeSoon(this.MINT_ANSWER_WAIT_MS).then(ok => { if (!ok) throw e; return attempt(n, waits + 1); });
      }
      const closed = !!(W.neverSent && W.neverSent(e));
      if (closed && waits < 3 && G && G.quiet) return G.quiet().then(ok => { if (!ok) throw e; return attempt(n, waits + 1); });
      if (n >= 3) throw e;
      console.warn('[foxy] dollar invoice attempt', n, 'failed \u2014', W.reason(e), '\u2014 retrying');
      return new Promise(ok => setTimeout(ok, n * 1500)).then(() => attempt(n + 1, waits));
    });
    attempt(1, 0).then(inv => {
      if (this._usdCodeMaking === mine) this._usdCodeMaking = 0;
      if (mine !== this._invoiceRun) { console.log('[foxy] dollar invoice: an older request answered late; letting it go'); return; }
      if (W.tag) W.tag(inv.hash, { note: memo });
      if (this._recvNote && W && W.tag && inv && inv.hash) W.tag(inv.hash, { note: this._recvNote });
      this.setState({ invoice: inv.bolt11, invoiceHash: inv.hash, note: '', noteDraft: '' });
      this.usdInvoiceUp(inv, mine);
    }).catch(e => {
      if (this._usdCodeMaking === mine) this._usdCodeMaking = 0;
      if (mine !== this._invoiceRun) return;
      this._invMaking = null;
      console.error('[foxy] dollar invoice failed after 3 tries:', e);
      this.setState(p => ({
        invoiceErr: W.reason(e), blockedWhy: W.reason(e),
        screen: (p.stack && p.stack.length) ? p.stack[p.stack.length - 1] : 'home',
        stack: (p.stack && p.stack.length) ? p.stack.slice(0, -1) : [],
      }));
      this.toast(W.reason(e), true);
    });
  }

  /* A dollar invoice on screen: watched, and its minute counted down. */
  usdInvoiceUp(inv, mine) {
    const W = window.FoxyWallet;
    const life = Number(inv.expiresIn) > 0 ? Number(inv.expiresIn) : 60;
    const ends = Number(inv.expiresAt) > 0 ? Number(inv.expiresAt) : Date.now() + life * 1000;
    this.stopReceive();
    this.setState({ recvExpiresAt: ends, recvAmount: inv.amount != null ? inv.amount : this.state.recvAmount });
    this._watching = true;
    const hash = inv.hash;
    this._stopWatch = W.watch(hash, paid => {
      if (mine !== this._invoiceRun) return;
      // the code on screen, or the one it replaced a moment ago: either is this receive
      this._watching = false;
      // said PAID already (outside audit #2 NEW-H4, `paidAlreadyUp`)
      if (this.paidAlreadyUp(hash)) { clearInterval(this._recvClockT); this._recvClockT = null; return; }
      clearInterval(this._recvClockT);
      this._recvClockT = null;
      this._tapPaidNote = 0;
      if (this.hideStage) this.hideStage('paidCheck');
      this.haptic && this.haptic('success');
      const unit = (paid && paid.unit) || 'usd';
      this.setState(p => ({
        screen: 'paid', stack: p.screen === 'paid' ? p.stack : p.stack.concat([p.screen]), recvResolved: true,
        paidUnit: unit, paidAmount: paid && paid.amount != null ? paid.amount : p.recvAmount, paidHash: String(hash || ''),
        // claimed at the mint that made it, with the phone on another: NOW AT that mint (`openReceiveNow`)
        paidPlace: paid && paid.away && paid.mint
          ? { label: 'NOW AT', to: (this.mintNameOf && this.mintNameOf(paid.mint)) || String(paid.mint).replace(/^https?:\/\//, '') } : null,
        recvExpiresAt: null,
        recv: Object.assign({}, p.recv, { live: 'in' }),
      }));
      this.noteReceived();
      this._seenTx = this._seenTx || {};
      this._seenTx[hash] = true;
      if (this._preSettle == null) this._preSettle = this.balNow();
      this.refreshBalance();
    }, {
      // past its minute, the sweep has it; a new code is asked for on the screen
      timeoutMs: (life + 15) * 1000,
      // asked every second while the code is first shown (PERF-APP-06)
      early: true,
      onExpired: () => { if (this.state.invoiceHash === hash) this._watching = false; },
    });
    clearInterval(this._recvClockT);
    this._recvClockT = setInterval(() => this.recvClockTick(mine), 1000);
  }

  /* Once a second while a dollar code is up: the screen redrawn with what is
   * left of it, and a new code asked for when it runs out. */
  recvClockTick(mine) {
    const s = this.state;
    /* (The confirmation of a card at another mint paying this code is the receive's own, over it: the code is kept alive under it,
     * 26f-flashcard.js `fcXmRenew`.) */
    if (mine !== this._invoiceRun || (s.screen !== 'confirm' && s.screen !== 'fcXmConfirm') || s.recvUnit !== 'usd' || !s.recvExpiresAt) {
      clearInterval(this._recvClockT);
      this._recvClockT = null;
      return;
    }
    /* A card paying this very code (26f-flashcard.js, `fcUsdHolds`) keeps it: its sats are on their way to it, and a
     * new code would be one nobody pays while this one goes unwatched. The clock stays at nought until the card is done. */
    if (Date.now() >= s.recvExpiresAt && !(this.fcUsdHolds && this.fcUsdHolds(s.invoiceHash))) { this.recvRequote(mine); return; }
    this.setState({ recvTick: Date.now() });
  }

  /* The dollar code ran out unpaid: a new one for the same amount, in place.
   * The old one's watch is let go when the new one is up, and not before, so
   * a payment that lands in between is still seen. */
  recvRequote(mine) {
    const W = window.FoxyWallet;
    const s = this.state;
    if (this._requoting || mine !== this._invoiceRun) return;
    /* Offline, no new invoice can be had: the screen goes to the Cashu request, which needs no mint (as `openUsdReceive` does
     * offline). It stayed on the Lightning code that had run out, and NETWORK is shut offline (red team 2026-11-22, POS-M9). */
    if (this.offlineNow()) { this.setState({ recvExpiresAt: null, recvRail: 'CASHU' }); return; }
    this._requoting = true;
    console.log('[foxy] receive: the dollar code ran out; asking for a new one');
    // (a cashier's till: the new code is locked to the keeper's key as the first was, `openUsdReceive`)
    const tillLock = this.tillLockFor ? this.tillLockFor() : '';
    /* (`replaces`: the code that ran out, whose NOT PAID YET row in history this one's takes the place of: one row for the
     * screen, not one a minute. Its record and key stay, so a payment to it in the gap still lands. Build 33, review M2) */
    W.invoice(s.recvAmount, this._recvMemo || '', Object.assign({ unit: 'usd', replaces: s.invoiceHash || '' }, tillLock ? Object.assign({ lockPub: tillLock }, this.tillTipOpt ? this.tillTipOpt(s.recvAmount) : {}) : {})).then(inv => {
      this._requoting = false;
      if (mine !== this._invoiceRun || (this.state.screen !== 'confirm' && this.state.screen !== 'fcXmConfirm') || this.state.recvUnit !== 'usd') return;
      if (W.tag && this._recvMemo) W.tag(inv.hash, { note: this._recvMemo });
      this.setState({ invoice: inv.bolt11, invoiceHash: inv.hash });
      this.usdInvoiceUp(inv, mine);
      // under a card's confirmation from another mint: the card is asked to pay the new code instead (26f-flashcard.js)
      if (this.state.screen === 'fcXmConfirm' && this.fcXmRenew) this.fcXmRenew();
    }, e => {
      this._requoting = false;
      console.warn('[foxy] receive: no new dollar code yet:', W.reason ? W.reason(e) : e);
      // asked again in a few seconds; the old code is still watched meanwhile
      if (mine === this._invoiceRun) this.setState({ recvExpiresAt: Date.now() + 5000 });
    });
  }

  /* WALLET on the invoice: which balance this receive goes into. A new code
   * is made in it, for the same amount; nothing is kept for the next receive. */
  pickRecvWallet() {
    /* Never in the till: one in one currency takes that one, and one that takes both receives in its main, a tap being offered
     * a request in each (26m-till.js, `tillMain`) */
    if (this.state && this.state.till) return;
    const now = this.walletNow('receive') || 'sat';
    this.chooseFrom('WALLET', () => ['usd', 'sat'].map(u => ({
      label: this.unitWord(u),
      on: u === now,
      tap: () => this.recvSwitchWallet(u),
    })));
  }

  recvSwitchWallet(unit) {
    const s = this.state;
    if (unit === (this.walletNow('receive') || 'sat')) return;
    const patch = { wallet: unit, walletTapped: true };
    if (unit === 'usd' && s.unit === 'SATS') {
      // sats on the keypad become their worth in dollars, at the price on screen
      const px = this.px();
      if (!px) { this.toast('No bitcoin price yet, so the amount cannot be put in dollars.', true); return; }
      const v = parseFloat(s.amount) || 0;
      Object.assign(patch, { unit: 'USD', amount: v ? (v / 1e8 * px).toFixed(2) : '' });
    }
    if (unit === 'sat' && s.unit !== 'SATS' && !this.px()) {
      this.toast('No bitcoin price yet, so the amount cannot be asked in bitcoin.', true);
      return;
    }
    this.stopReceive();
    this.setState(Object.assign(patch, { invoice: '', invoiceHash: '', recvExpiresAt: null,
      recvUnit: unit, asset: 'BITCOIN', recvRail: 'LIGHTNING' }));
    /* Offline only the request changes, which needs no mint: made here, at
     * once, rather than by way of the gate's wait for Tor. */
    if (this.offlineNow()) { this.openReceiveNow(); return; }
    this.openReceive();
  }

  /* ---- sending ---- */

  /* What an invoice is told when there is no connection and none coming and
   * it is not the mint's own: said at the scan, and again by the send
   * confirmation when the connection it was waiting for does not come. */
  offlineInvoiceCard() {
    this.blockedCard('offlineInvoice', {
      tone: 'warn',
      title: 'YOU\u2019RE OFFLINE',
      reason: 'A Lightning invoice can only be paid offline when it comes from your own mint. '
        + 'Ask them for a Cashu request, or reconnect.',
    });
  }

  // anything payable: a bolt11 invoice, a lightning address, or an lnurl code
  acceptTarget(text) {
    const W = window.FoxyWallet;
    /* Nothing read while FOXY IS LOCKED is acted on (QR-H1): a code the camera or a paste handed over then
     * would be paid or taken under the lock, out of sight. */
    if (this._pinLocked) { console.log('[foxy] scan: a code read while locked; ignored'); return false; }
    const t = String(text || '').trim().replace(/^lightning:/i, '');
    const kind = W.classify(t);
    /* In the till nothing is paid and nothing is joined: a token is taken, the rest is said no to (26m-till.js, `tillAccept`).
     * Outside it, a cashier code asks whether to work the keeper's till (`tillJoinAsk`). */
    if (this.state.till && this.tillAccept) return this.tillAccept(t, kind);
    // SEND ALL's destination: everything ticked goes there, never an amount (26zc-send-all.js)
    if (this.state.saOn && this.saAccept && !(this.fcOutMode && this.fcOutMode())) return this.saAccept(t, kind);
    if (kind === 'till') return this.tillJoinAsk ? this.tillJoinAsk(t) : false;
    // a Drop Off ID another Foxy's card owner shared: saved under a name, then SEND TO (26w-card-dropoff.js)
    if (/^foxydrop1[A-Za-z0-9_-]+$/.test(t) && this.dropIdPasted) return this.dropIdPasted(t);
    /* another Foxy's Ecash ID: paying that person (the keeper, 2026-12-11; 26o-cashu-id.js `cidPayAsk`), a new one named first.
     * From a card's SEND, which pays Lightning only, it is added as a contact and nothing is paid. */
    if (kind === 'cashuid') {
      if (this.fcOutMode && this.fcOutMode()) return this.cidAddAsk ? this.cidAddAsk(t) : false;
      return this.cidPayAsk ? this.cidPayAsk(t) : false;
    }
    /* Paying from a card (SEND on the card's screen, 26f-flashcard.js): a card pays Lightning, an invoice or an address,
     * and a bitcoin address on chain where the mint pays on chain (`fcOutAddress`, which asks it first). A Cashu payment
     * request is said no to here, before anything moves, and the person is left where they were. */
    const cardOut = !!(this.fcOutMode && this.fcOutMode());
    /* A Foxy Card's printed code (26z1-qr-pay.js): paid from this phone, with no page. From a card's own SEND, said no to: a card
     * pays Lightning. */
    if (kind === 'qrcard' && cardOut) { this.toast('That is a Foxy Card’s code. WITHDRAW to this phone and pay it from there.', true); return false; }
    if (kind === 'qrcard') return this.qrpStart ? this.qrpStart(t) : false;
    if (cardOut && kind === 'address') { this.fcOutAddress(t); return true; }
    if (cardOut && kind === 'request') {
      this.blockedCard('fcOutNot', {
        tone: 'warn', title: 'THAT WON\u2019T WORK',
        reason: 'This is a Cashu payment request. A Foxy Card pays Lightning: ask them for an invoice, or WITHDRAW to this phone and pay from there.',
        chip: 'Nothing was taken from the card.',
      });
      return false;
    }

    if (kind === 'lnurl') {
      W.remember(t);                       // LNbits will not recall this later
      this.setState({ book: W.book() });
      // no amount is carried, so go to the keypad with the payee already set
      this.setState(p => ({
        screen: 'amount',
        stack: p.stack.concat([p.screen]),
        flow: 'send',
        asset: 'BITCOIN',
        network: 'LIGHTNING',
        recipientKind: 'email',
        recipient: t,
        unit: 'USD',
        amount: '',
        payFrom: 'BITCOIN',
      }));
      return true;
    }

    /* An address: paid on chain, if the mint does that. The amount comes with
     * it when the code is a bitcoin: URI. */
    if (kind === 'address') { this.payOnchain(t); return true; }

    // A bearer token is not something to pay TO — it is money handed to you,
    // so take it rather than calling it a bad address.
    /* One locked to a sale this phone asked for as a cashier, shown after it left that till: that till's keeper's
     * (08d-till.js `tillLateFor`), taken for them and sent on, never this phone's. */
    if (kind === 'token' && W.tillLateToken && W.tillLateToken(t) && this.tillTokenIn) { this.tillTokenIn(t); return true; }
    if (kind === 'token') { this.takeTokenFromPaste(t); return true; }
    if (kind === 'request') { this.openRequest(t); return true; }
    if (kind === 'fedimint') {
      this.toast('That is a Fedimint invite, not a Cashu token.', true); return false;
    }
    if (kind === 'bolt12') {
      this.toast('That is a BOLT12 offer, which mints cannot pay yet.', true); return false;
    }
    if (kind === 'nostr') {
      this.toast('That is a nostr identity, not something to pay.', true); return false;
    }
    if (/^0[23][0-9a-f]{64}$/i.test(t)) {
      this.toast('That is a public key. Ask them for an invoice or a token.', true);
      return false;
    }

    if (kind !== 'invoice') {
      // 'badAddress' is navigated to but never defined, so setting it renders
      // an empty screen. Say what is wrong and stay put.
      this.toast('That is not an invoice, an address or a token.', true);
      return false;
    }

    const sats = W.amountOf(t);
    /* An invoice that names no amount, from a card: the card is charged the amount and the fee before the payment is made,
     * and the mint will not say the fee on such an invoice until it is paid. Said no to, as a bitcoin address is. */
    if (!sats && cardOut) {
      this.blockedCard('fcOutNot', {
        tone: 'warn', title: 'THAT WON\u2019T WORK',
        reason: 'This invoice names no amount. A Foxy Card pays an invoice for an amount: ask them for one, or pay their Lightning address.',
        chip: 'Nothing was taken from the card.',
      });
      return false;
    }
    if (!sats) {
      /* An invoice that names no amount: ask for one, the way an LNURL does.
       *
       * This used to be turned away — "LNbits needs the amount at pay time,
       * which is a different call" — which was true of LNbits and has not been
       * true since Foxy paid through a mint. NUT-05 carries an `amount_msat`
       * beside the request for exactly this, and a zero-amount invoice is what
       * a "pay me what you like" link hands you, so refusing them refused an
       * ordinary way of being asked for money.
       *
       * Straight to the keypad with the invoice already set, and the same
       * screens after it. If the mint will not do it, `pay` says so by name
       * rather than the person finding out here. */
      this.setState(p => ({
        screen: 'amount',
        stack: p.stack.concat([p.screen]),
        flow: 'send',
        asset: 'BITCOIN',
        network: 'LIGHTNING',
        recipientKind: 'invoice',
        recipient: t,
        unit: 'USD',
        amount: '',
        payFrom: 'BITCOIN',
      }));
      return true;
    }
    /* No route, and an invoice. Lightning cannot be paid from here, but an
     * invoice this phone's own mint made names somebody who takes this mint's
     * ecash, and a token needs no connection to make: they scan it off this
     * screen. Anybody else's invoice is said no to now,
     * rather than after a confirmation screen and a wait.
     *
     * Unless a connection is on its way (`connecting`): Foxy comes back from
     * the background, or opens, working offline for the few seconds Tor takes
     * to connect, and an invoice scanned in them is not one to turn away. It
     * goes to the confirmation like any other, whose button reads CHECKING
     * until the route is up and the mint has quoted the fee (`confirmSpec`),
     * and then SEND. A connection that does not come says the card then
     * (`syncSend`). */
    const off = !!(this.offlineNow && this.offlineNow());
    /* A card is paid from with a route, and only with one: there is no token of the card's to make offline. With one on its
     * way, to the confirmation, which holds NEXT for it as it holds SEND. */
    if (off && cardOut) {
      if (!this.connecting()) { this.offlineNo('Paying from the card'); return true; }
      this.setState(p => ({ screen: 'sendConfirm', stack: p.stack.concat([p.screen]), flow: 'send', asset: 'BITCOIN', network: 'LIGHTNING',
                            recipientKind: 'invoice', recipient: t, unit: 'SATS', amount: String(sats), payFrom: 'BITCOIN' }));
      return true;
    }
    /* To the confirmation first, its amount and "paid as a token" said, and SEND makes the token (QR-C1). The token was
     * made and put on screen at the scan once: a payee standing there who showed a QR for more than was agreed could scan
     * it off the screen before the payer had read the amount. One tap more, offline only.
     *
     * And only with no connection coming. At every launch, and on a return where Tor connects again, the phone works
     * offline until it is up (home first), so this came first then too and an online phone made a bearer token at the
     * scan. With a connection on its way the invoice goes to the ordinary confirmation below, which waits at CHECKING
     * and pays through the mint. */
    if (off && !this.connecting() && W.invoiceFromThisMint && W.invoiceFromThisMint(t)) {
      console.log('[foxy] offline, and the invoice is from this mint: to the confirmation, to be paid with a token');
      this.setState(p => ({
        screen: 'sendConfirm', stack: p.stack.concat([p.screen]), flow: 'send', asset: 'BITCOIN', network: 'LIGHTNING',
        recipientKind: 'invoice', recipient: t, unit: 'SATS', amount: String(sats), payFrom: 'BITCOIN', payAsToken: t,
      }));
      return true;
    }
    if (off && !this.connecting()) {
      console.log('[foxy] offline, and the invoice is not known to be from this mint: refused');
      this.offlineInvoiceCard();
      return true;
    }
    const overLightning = () => {
      this._quotedFor = null;
      this._feeClearedFor = null;
      return this.setState(p => ({
        screen: 'sendConfirm',
        stack: p.stack.concat([p.screen]),
        flow: 'send',
        asset: 'BITCOIN',
        network: 'LIGHTNING',
        recipientKind: 'invoice',
        recipient: t,
        unit: 'SATS',
        amount: String(sats),
        payFrom: 'BITCOIN',
        // (paid through the mint: no mark left from an earlier scan makes it a token, `payingAsToken`)
        payAsToken: '',
      }));
    };
    /* A connection on its way: straight to the confirmation. Whether the
     * invoice is the mint's own is answered from what is on file above; asking
     * the mint for what is not (below) needs the connection that is not up. */
    if (off) { console.log('[foxy] a connection is on its way; the invoice goes to the confirmation, which holds SEND for it'); overLightning(); return true; }

    /* The mint this wallet pays from made this invoice too: it is paid through the mint like any other, which settles it
     * inside itself with no Lightning hop and no fee (decided 2026-11-01: a token to show was offered here before, on a
     * privacy argument that did not hold, since the mint sees both sides either way, and it left the payer holding a
     * token the other phone had to scan). Offline, with no route, the token is still the only way (above). */
    overLightning();
    return true;
  }

  /* (outside audit #2 NEW-H4) Whether the PAID screen is up for invoice `hash` already (the history pass said it first): a
   * receive's watch then only marks it seen and asks the balance again. Not `_seenTx` alone: a row still unsettled marks its
   * hash seen without saying anything (16-history-lists.js), and the watch must still say PAID for it. */
  paidAlreadyUp(hash) {
    if (!hash || this.state.screen !== 'paid') return false;
    const h = String(hash);
    // (review R1b) or one of a bulk RECEIVED's receives, the screen's own hash another's
    const inBulk = Array.isArray(this.state.paidBulk) && this.state.paidBulk.some((r) => r && String(r.hash || '') === h);
    if (String(this.state.paidHash || '') !== h && !inBulk) return false;
    this._seenTx = this._seenTx || {};
    this._seenTx[hash] = true;
    // (review R1) what a receive marks (everReceived, the backup prompt): the history pass's RECEIVED does not
    this.noteReceived();
    if (this._preSettle == null) this._preSettle = this.balNow();
    this.refreshBalance();
    return true;
  }

  // Has this payment already been announced? The socket and the history sweep
  // both call here, so whichever notices a payment first wins and the other
  // stays quiet. On the very first load everything is marked seen without
  // announcing, or opening the app would replay your whole history at you.
  txIsNew(hash) {
    if (!hash) return false;
    this._seenTx = this._seenTx || {};
    if (this._seenTx[hash]) return false;
    this._seenTx[hash] = true;
    return !!this._seenSeeded;
  }

  /* Payments claimed at another mint while a crossing or a carry home had the page quiet (`announcePayment`), said
   * once the quiet is over, oldest first. One timer at a time; it looks again every two seconds while the page is
   * still quiet. One said meanwhile (its receive screen) is dropped by `announcePayment`'s own check. */
  sayHushedAway() {
    if (this._hushedAwayTimer) return;
    const wait = Math.max(2000, (this._hushUntil || 0) - Date.now());
    this._hushedAwayTimer = setTimeout(() => {
      this._hushedAwayTimer = null;
      if (this._quiet || Date.now() < (this._hushUntil || 0)) { this.sayHushedAway(); return; }
      const held = this._hushedAway || [];
      this._hushedAway = [];
      held.forEach((ev) => this.announcePayment(ev));
    }, wait);
  }

  // the confirmation screen, from either path
  announcePayment(ev) {
    const W = window.FoxyWallet;
    this.refreshBalance();
    // (the request a till's card set-up began at, paid: DISMISS after the set-up goes to SET AMOUNT, 26zz-till-card.js `fcTillReqSeen`)
    if (this.fcTillReqSeen) this.fcTillReqSeen(ev);

    /* A cashier's till says PAID for the till's money alone: this phone's own, arriving in the shift, waits for the end
     * of it (26m-till.js `tillHoldsPaid`, red team 2026-11-22, POS-C4). */
    if (this.tillHoldsPaid && this.tillHoldsPaid(ev)) { this.tillHoldPaid(ev); return 'held'; }

    /* SEND ALL's own rows (a crossing's landing, a move's melt, a leg's payment) are reported by its own screen alone: a
     * crossing's landing came up as RECEIVED over SEND ALL's report, and the last payment as SENT over home after it
     * (the keeper's test, 2026-12-11). `saOwnsEv`, 26zc-send-all.js. */
    if (!ev.force && ((this.saOwnsEv && this.saOwnsEv(ev)) || this.state.mrMint)) {
      this.txIsNew(ev.hash || ev.tokenHash);
      if (this._paidQueue) this._paidQueue = this._paidQueue.filter((q) => !(q && q.hash && q.hash === ev.hash));
      console.log('[foxy] confirmation: SEND ALL or mint removal’s own, not raised');
      return;
    }

    /* Change is never a payment received. It is the rest of a payment this
     * phone made, and it was counted when it came back; swapping it in later
     * is bookkeeping. It was announced as ₿ 29 RECEIVED when the phone next
     * found a network, a minute after the 3-sat payment it belonged to. */
    if (!ev.force && /^(req-)?(tap-)?change-/.test(String(ev.hash || ''))) {
      console.log('[foxy] confirmation: change swapped in, not announced');
      return;
    }

    // A sweep is three transactions — claimed at their mint, melted out of it,
    // credited at yours — and announcing each turns one action into three
    // confirmations. They are all real, but only the last figure means
    // anything, so the sweep silences them and reports once itself.
    // A sweep writes several entries and the history pass finds them on its
    // own schedule — seconds after the fact, which is why marking the entries
    // it had already written was not enough. Nothing announces during a sweep
    // or shortly after it, except the sweep's own confirmation, which says so.
    /* A claim made at another mint (`awayAt`) is said by this path alone, so it skips what the history pass skips
     * (16-history-lists.js): a leg of a swap between balances, which its own screen reports; change; money moved to or
     * from a card; a card's share of a split bill; and another unit's receive, except dollars at a mint with two
     * balances. A swap's leg read PAYMENT RECEIVED, NOW AT that mint, for the person's own conversion. */
    if (!ev.force && ev.awayAt && ev.hash) {
      const tags = (W && W.tagsFor && W.tagsFor(ev.hash)) || {};
      const shares = (this.splitCardEntries && this.splitCardEntries()) || {};
      const unit = String(ev.unit || 'sat');
      let usdThere = false;
      try { usdThere = unit === 'usd' && !!(W && W.twoUnits && W.twoUnits(ev.awayAt)); } catch (e) { usdThere = false; }
      if (ev.swap || ev.kind === 'swap' || tags.change || tags.to === 'card' || shares[ev.hash] || (unit !== 'sat' && !usdThere)) {
        this.txIsNew(ev.hash);
        console.log('[foxy] confirmation: a claim at another mint that is not a payment received, not announced');
        return;
      }
    }

    if (!ev.force && (this._quiet || Date.now() < (this._hushUntil || 0))) {
      /* Except a payment claimed at another mint: nothing else will say it (its row is at that mint, and the first
       * history load there seeds quietly), so it waits for the hush to end (`sayHushedAway`). Not one already said. */
      if (ev.awayAt && ev.dir === 'in' && ev.hash && !ev.again && !(this._seenTx && this._seenTx[ev.hash])) {
        this._hushedAway = (this._hushedAway || []).filter((x) => x.hash !== ev.hash).concat([ev]);
        if (this.sayHushedAway) this.sayHushedAway();
      }
      console.log('[foxy] confirmation held back:', ev.dir, ev.sats);
      return;
    }

    /* A payment claimed at another mint (`awayAt`) is said once: the receive screen that watched it may have said it
     * already (it marks the invoice seen). Marked below, when its screen goes up, so its row, filed at that mint, is
     * not announced again when the phone gets there. */
    if (!ev.again && ev.awayAt && ev.hash && this._seenTx && this._seenTx[ev.hash]) {
      console.log('[foxy] confirmation: a payment claimed at another mint, already said');
      return;
    }

    /* DISMISS on its way home (`paidDismiss`, 24-render-receive-and-send.js): a confirmation raised now is swept off by it a moment
     * later, unseen. It waits in the queue instead, and is raised after home has landed (`paidDismissed`). */
    if (this.paidDismissingNow && this.paidDismissingNow() && !ev.again) {
      const hash = String(ev.hash || ev.tokenHash || '');
      const queue = this._paidQueue = this._paidQueue || [];
      if (!(hash && queue.some((q) => q && q.hash === hash))) {
        // (`convert`: what `queuedEv` reads to say it is to be swapped into the other unit)
        queue.push(Object.assign({}, ev, { dir: ev.dir || 'in', sats: ev.sats, hash: ev.hash || ev.tokenHash, party: ev.to || '', convert: !!ev.askConvert, ev: Object.assign({}, ev) }));
      }
      console.log('[foxy] confirmation: waits for the one being dismissed');
      return 'queued';
    }

    // a banner over the app you are already looking at is just noise
    const away = document.visibilityState !== 'visible';

    /* Not while a card is being read or written. A confirmation rose over the Foxy Card screen with the phone's sheet up under it, and the
     * sheet came down. It is kept in the queue of confirmations, in its place, and raised when the card flow is over (`keepForCardFlow`,
     * 26f-flashcard.js). Not the payment the card flow is itself making, whose confirmation the flow holds (below), and not a Foxy that is
     * away: nothing is being tapped, and the banner is what that person needs. `again` is a held confirmation being let go; `cardDone` one
     * that has waited as long as a confirmation may. */
    if (!away && !ev.again && !ev.cardDone && this.cardFlowHolds(ev)) {
      this.keepForCardFlow(ev);
      return;
    }

    const out = ev.dir !== 'in';
    if (away) {
      /* No amount in the body.
       *
       * This renders on the lock screen and stays in notification history, so
       * "+1,234 sats" showed the activity to anyone who glanced at the phone.
       * The app shows the number when it is opened, which is the right place
       * for it. */
      W.notify(out ? 'sent' : 'received');
    }
    this.haptic && this.haptic('success');

    /* Two or more payments in one opening of Foxy are one screen (the keeper's 2026-11-06 bulk RECEIVED): a receive arriving
     * while another receive's RECEIVED is up joins its list and its total rather than raising a screen of its own over it,
     * so they are not dismissed one by one (`paidJoinable`, 15-paid-wake-keyboard.js). The screen it joins keeps what it
     * goes back to: a second confirmation raised over the first used to take it as its own and lose it. */
    if (!out && this.paidJoinable && this.paidRowOf && this.paidJoinable(ev)) {
      if (this.hideStage) this.hideStage('paidCheck');
      if (ev.awayAt && ev.hash) { this._seenTx = this._seenTx || {}; this._seenTx[ev.hash] = true; }
      const row = this.paidRowOf(ev);
      console.log('[foxy] confirmation: in, entry ' + String(ev.hash || '?').slice(0, 12) + ', joins the RECEIVED up');
      this.setState(p => {
        // the list the screen up is the head of, or else its own payment: a row kept from an earlier screen is not this one's
        const own = String(p.paidHash || '');
        const mine = (r) => !!r && String(r.hash || '') === own;
        const had = p.paidBulk && p.paidBulk.length && p.paidBulk.some(mine) ? p.paidBulk
          : [mine(p.paidRow) ? p.paidRow : this.paidRowFromState(p)];
        if (row.hash && had.some((r) => r && r.hash === row.hash)) return {};
        return { paidBulk: [row].concat(had) };
      });
      return 'joined';
    }

    // This confirmation was not asked for: it arrived while the app was on
    // some other screen. Dismissing it should put that screen back rather
    // than dropping the person on home, which loses whatever they were doing.
    // The invoice screen and the send flow are excluded — those ARE this
    // payment, and going home from them is right.
    /* Every confirmation screen is its own payment's: dismissing a transfer's
     * success used to put the confirmation back, still offering to move the
     * sats again. */
    const own = ['paid', 'sendDone', 'confirm', 'amount', 'tokenOut'].concat(CONFIRM_SCREENS);
    /* A token screen is this payment's own only when it shows the token that
     * was redeemed. Another token's confirmation over it went home on DONE and
     * lost the token screen. */
    const otherToken = this.state.screen === 'tokenOut' && ev.tokenHash
      && ev.tokenHash !== this.state.tokenOutHash;
    if (own.indexOf(this.state.screen) < 0 || otherToken) {
      this._returnTo = { screen: this.state.screen, stack: (this.state.stack || []).slice() };
      console.log('[foxy] confirmation interrupted', this.state.screen);
    } else {
      this._returnTo = null;
    }

    /* Which entry raised it. A confirmation came up thirty milliseconds after
     * a refused payment's token screen opened and nothing said what it was
     * confirming. */
    console.log('[foxy] confirmation: ' + (out ? 'out' : 'in') + ', entry '
      + String(ev.hash || ev.tokenHash || '?').slice(0, 12) + (ev.force ? ', forced' : '')
      + ', raised over ' + this.state.screen);
    /* Held while change for it is being made: the change card comes first
     * and DONE raises this (changeMaking, changeStuckCard). Taking a fresh
     * confirmation down when the card arrived still flashed PAYMENT RECEIVED
     * for the second the swap took. */
    /* A card payment's hold names its payment (fcHoldConfirm, 26f-flashcard.js):
     * another payment's confirmation is not held by it. */
    const heldFor = String(this._holdConfirmFor || '');
    if (!ev.again && Date.now() < (this._holdConfirmUntil || 0)
        && (!heldFor || heldFor === String(ev.hash || ev.tokenHash || ''))) {
      console.log('[foxy] confirmation: held behind the change being made');
      this._heldConfirm = ev;
      return;
    }
    this._heldConfirm = null;
    // a card's VERIFYING over the code comes down with the confirmation (26f-flashcard.js, `fcCardVerifying`)
    if (this.hideStage) this.hideStage('paidCheck');
    const canonM = (u) => (W && W.canonicalMint ? W.canonicalMint(u) : String(u || '').replace(/\/+$/, ''));
    // (`awayAt`: the mint a claim was made at with the phone elsewhere, said only by such claims)
    const nowAt = (!out && ev.awayAt && W && W.mintUrl && canonM(ev.awayAt) !== canonM(W.mintUrl))
      ? ((this.mintNameOf && this.mintNameOf(ev.awayAt)) || String(ev.awayAt).replace(/^https?:\/\//, '')) : '';
    if (ev.awayAt && ev.hash) { this._seenTx = this._seenTx || {}; this._seenTx[ev.hash] = true; }
    /* A receive's RECEIVED can be joined by the next one (above), from now: the page draws it a moment later, and the history
     * pass's second payment comes in the same turn as its first. Never a till's: a till shows each sale. */
    const joinable = !out && !ev.says && !this.state.till;
    this._paidOpenAt = joinable ? Date.now() : 0;
    const paidRow = joinable && this.paidRowOf ? this.paidRowOf(ev) : null;
    // the confirmation screen already knows how to word a payment going out
    this.setState(p => ({
      screen: 'paid',
      stack: p.screen === 'paid' ? p.stack : p.stack.concat([p.screen]),
      recvResolved: true,
      // its own heading, where the ordinary one would say the wrong thing
      paidSays: ev.says || '',
      // (the place line and the button are the ordinary ones: a card's TRANSFER names its own, 26f-flashcard.js `fcMovedScreen`)
      /* But a payment claimed at another mint than the one the phone is on (an on-chain deposit to an address made on
       * a visit, `onchainClaimAway`) is in that mint's pile: NOW AT it, the card transfer's line. It said ADDED TO this
       * balance, which did not move. */
      paidPlace: (!out && ev.forKeeper) ? { label: 'SENT TO', to: 'THE KEEPER' } : (nowAt ? { label: 'NOW AT', to: nowAt } : null),
      // what arrived or left in its own unit, read first by the paid screen: cents for dollars
      paidUnit: ev.unit || 'sat',
      paidAmount: ev.amount != null ? ev.amount : ev.sats,
      // its history row, for a till's tip to be said on (26p-till-tips.js `tillTipPaid`)
      paidHash: String(ev.hash || ''),
      /* Sats paid for dollars asked for, which are to be swapped into
       * dollars: the dollars asked and how old the payer's price was, for
       * the headline (`renderPaid`). Nothing on any other payment. */
      paidAsked: !out && ev.askConvert && Number(ev.usdAsked) > 0 ? Math.round(Number(ev.usdAsked)) : 0,
      /* The mirror: dollars a dollar card paid for sats this phone asked (26f-flashcard.js, `fcOtherUnit`), whether they are
       * to be swapped into bitcoin or kept, and whose price the sats were worked out at (`askOwn`: this phone's own). */
      paidAskedSats: !out && Number(ev.satsAsked) > 0 ? Math.round(Number(ev.satsAsked)) : 0,
      paidAskOwn: !out && !!ev.askOwn,
      paidAskAgeMs: !out && (ev.askConvert || Number(ev.satsAsked) > 0) && Number(ev.askAgeMs) >= 0 ? Number(ev.askAgeMs) : 0,
      paidConvert: !out && !!ev.askConvert && (Number(ev.usdAsked) > 0 || Number(ev.satsAsked) > 0),
      payOut: out,
      paidTo: ev.to || (out && ev.memo && /^To /.test(String(ev.memo)) ? String(ev.memo).slice(3) : '') || (out ? p.recipient : ''),
      asset: 'BITCOIN',
      unit: 'SATS',
      amount: String(ev.unit && ev.unit !== 'sat' ? 0 : ev.sats),
      recv: Object.assign({}, p.recv, { live: 'in' }),
      // its row, for a bulk RECEIVED the next arrival makes of it (`paidRowOf`), and no list yet
      paidRow: paidRow,
      paidBulk: null,
    }));
    return 'shown';
  }
