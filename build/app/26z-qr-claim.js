
  /* ---- money sent to a card's printed code (Cashu Card 3.3: the wallet's 08m-qr-claim.js, 08n-qr-taps.js) ---------------------------
   *
   * What a look in a 3.3 card's mailbox found is said on the one MONEY FOUND screen (`fcDpFound`, as the card's other waiting money):
   *   - verified money (checked at the mint, at least 10 days before it goes back to its sender) with its amount, "Waiting to go onto
   *     this card."; with pending money, late money or a payment the card must check beside it, "More may be waiting.";
   *   - nothing verified: "Money may be waiting.", no amount (pending money is never added to a figure);
   *   - money in a currency the card has never held says so on the chip, and ADD NOW is then the holder's yes to it (KEEPER-DECISIONS 3).
   * ADD NOW: the card's PIN and one held tap (`cardQrTap`), which picks the first deposit up; the swap goes by itself after it, and FINISH,
   * a tap with the same PIN (`cardQrLoadFast`), puts the pieces on: a card of 3.3 takes no load with no PIN (6982, outside review of
   * Build 31, C4.3). Where all that waits is already owed to the card (a till's leftovers from its mailbox, H11), ADD NOW is FINISH's
   * tap at once, with no claim. Right after a card's set-up the look is made at once (KEEPER-DECISIONS 7,
   * `fcQrAfterSetUp`). RESET CARD warns where a deposit may still be on its way (decision 5, `fcQrResetWarn`). */
  FC_QR_SWAP_WAIT_MS = 6 * 60000;
  FC_QR_POLL_MS = 1000;

  // the wallet's hook: what a look found for a card (`_onCardQrWaiting`)
  fcQrOffer(ev) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !ev || !ev.card || !ev.any) return;
    if (this.state && this.state.till && this.tillLater) { this.tillLater('qr:' + ev.card, () => this.fcQrOffer(ev)); return; }
    if ((this.cardFlowBusy && this.cardFlowBusy()) || this._pinLocked) { if (!this._pinLocked && this.fcDpWhenFree) this.fcDpWhenFree(() => this.fcQrOffer(ev)); return; }
    const sums = this.fcQrSums(ev);
    const proved = sums.length > 0;
    const more = ['pending', 'late'].some((c) => ev[c] && (ev[c].usd > 0 || ev[c].sat > 0)) || !!ev.may;
    const fresh = this.fcQrNewUnit(ev);
    this.fcDpFound({
      proved, more: proved && more,
      amount: proved ? this.fcPriceAll(sums[0].amount, sums[0].unit, sums.slice(1)) : '',
      chip: fresh ? 'In a currency this card has never held.' : undefined,
      add: () => this.fcQrRun(ev.card, { unitOk: fresh }),
      later: () => {},
    });
  }
  // the verified money by unit, each on its own (never added): [{ amount, unit }]
  fcQrSums(ev) {
    const out = [];
    ['usd', 'sat'].forEach((u) => { const a = ((ev.verified && ev.verified[u]) || 0) + ((ev.late && ev.late[u]) || 0); if (a > 0) out.push({ amount: a, unit: u }); });
    return out;
  }
  // whether what waits is in a currency the card has never held, as this phone last read the card
  fcQrNewUnit(ev) {
    const W = this.fcW ? this.fcW() : null;
    const units = (ev && ev.units) || [];
    if (!units.length) return false;
    let held = [];
    try {
      const row = (W && W.cardsMine ? W.cardsMine() : []).filter((x) => x.key === ev.card)[0];
      const fc = (this.state.fc && this.state.fc.key === ev.card) ? this.state.fc : row;
      if (fc && fc.unit) held.push(fc.unit === 'usd' ? 'usd' : 'sat');
      if (fc && fc.bal) ['usd', 'sat'].forEach((u) => { if (fc.bal[u] > 0 && held.indexOf(u) < 0) held.push(u); });
    } catch (e) { held = []; }
    return held.length > 0 && units.some((u) => held.indexOf(u) < 0);
  }

  /* ADD NOW: the PIN, the claim tap, the swap (by itself, within minutes), then FINISH, one tap with the same PIN that puts the pieces on.
   * A refusal or a failure leaves the money waiting. `o.unitOk`: the holder was told it is a currency the card has never held. */
  fcQrRun(key, o) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrTap) return;
    const opts = o || {};
    this.fcAskPin({ subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (pin) => {
      const flow = this.fcFlowStart(pin, key);
      // (all that waits is owed to the card already, H11: FINISH's tap with this PIN at once, no claim tap before it)
      const owedNow = this.fcQrOwedOnly(key);
      if (owedNow) { this.fcQrFinish(key, owedNow, flow); return; }
      this.fcTap({ flow: 'load', warm: true }, (link) => W.cardQrTap(link, { pin: flow.pin, only: key, unitOk: !!opts.unitOk, till: !!(this.state && this.state.till) }))
        .then((r) => {
          if (!r || !r.claimed) {
            // (owed to the card already, or the till's leftovers opened in this tap: FINISH with this PIN, once they are filed, H11)
            const owed = W.cardQrOwed ? W.cardQrOwed(key) : 0;
            if (owed > 0) { this.fcQrFinish(key, { amount: owed, unit: (r && r.loadsFound && r.loadsFound.unit) || 'sat' }, flow); return; }
            if (r && r.loadsFound && r.loadsFound.amount > 0) { this.fcQrFinishWhenSwapped(key, r.loadsFound, flow); return; }
            flow.pin = '';
            // (nothing to pick up in this tap: a till's notes opened, a pickup finished or given up; what is left is offered again by the look)
            if (!(r && (r.opened || r.loaded || r.dropped || r.forgotten || r.reopened))) this.toast('That money can’t go on this card. Nothing was put on it.', true);
            return;
          }
          // (FINISH with the PIN given here, bound to this card: no load with no PIN, C4.3)
          this.fcQrFinishWhenSwapped(key, r.claimed, flow);
        }, (e) => {
          flow.pin = '';
          // (a currency the card has never held: said, and ADD NOW is then the holder's yes to it, review LOW)
          if (e && e.card === 'qr-unit') { this.fcQrNewUnitAsk(key); return; }
          this.fcFailed(e, { again: () => this.fcQrRun(key, opts) });
        });
    });
  }
  /* What waits for a card when all of it is owed to it already (a till's leftovers from its mailbox, filed here): { amount, unit } for
   * FINISH, else null (a deposit, a quote or a note that may still wait wants the claim tap first). */
  fcQrOwedOnly(key) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrWaiting || !W.cardQrOwed) return null;
    const w = W.cardQrWaiting(key);
    const owed = W.cardQrOwed(key);
    if (!w || !w.owed || !(owed > 0) || w.may) return null;
    const more = ['usd', 'sat'].some((u) => ((w.verified && w.verified[u]) || 0) + ((w.pending && w.pending[u]) || 0) + ((w.late && w.late[u]) || 0) > ((w.owed && w.owed[u]) || 0));
    if (more) return null;
    return w.owed.usd > 0 && !w.owed.sat ? { amount: w.owed.usd, unit: 'usd' } : { amount: owed, unit: 'sat' };
  }
  // MONEY FOUND for money in a currency the card has never held: said on the chip, and ADD NOW is the holder's yes to it
  fcQrNewUnitAsk(key, add) {
    const W = this.fcW ? this.fcW() : null;
    const w = W && W.cardQrWaiting ? W.cardQrWaiting(key) : null;
    const sums = w ? this.fcQrSums(w) : [];
    this.fcDpFound({
      proved: sums.length > 0, amount: sums.length ? this.fcPriceAll(sums[0].amount, sums[0].unit, sums.slice(1)) : '',
      chip: 'In a currency this card has never held.',
      add: () => (typeof add === 'function' ? add() : this.fcQrRun(key, { unitOk: true })), later: () => {},
    });
  }
  // once the claim's swap is answered, FINISH puts its pieces on (one tap with the PIN, `flow`)
  fcQrFinishWhenSwapped(key, claimed, flow) {
    const W = this.fcW ? this.fcW() : null;
    const until = Date.now() + this.FC_QR_SWAP_WAIT_MS;
    const tick = () => {
      const owed = W && W.cardQrOwed ? W.cardQrOwed(key) : 0;
      if (owed > 0) { this.fcQrFinish(key, claimed, flow); return; }
      if (Date.now() < until) { this._fcQrT = setTimeout(tick, this.FC_QR_POLL_MS); return; }
      /* (the wait over with nothing to put on: the PIN let go, the warm road let go, and what this till made for the card posted to its
       * mailbox as when the screen is left, review 2 LOW 1) */
      if (flow) flow.pin = '';
      if (W && W.cardQrLetGo) W.cardQrLetGo(key);
      if (W && W.cardQrLeftovers) W.cardQrLeftovers(key, [], { now: true }).then(null, () => null);
    };
    clearTimeout(this._fcQrT);
    tick();
  }
  // whether a flow's PIN may still be used: its flow the newest, and no lock since it was typed (review 2 LOW 1)
  fcQrPinLive(flow) {
    return !!(flow && flow.pin && this.fcFlowLive && this.fcFlowLive(flow) && !this._pinLocked && (flow.appLock === undefined || flow.appLock === this._lockGen));
  }
  fcQrFinish(key, claimed, flow) {
    const W = this.fcW ? this.fcW() : null;
    if (!W) return;
    /* ("Tap to load" at the till, the keeper 2026-12-03: the PIN the holder gave for PICKUP MONEY, still bound to this card, gives the
     * card's nonce and r for each row and the pieces go on by the fast load; with no such PIN, as "Finish adding" always did) */
    const end = () => { if (flow) flow.pin = ''; if (W.cardQrLetGo) W.cardQrLetGo(key); };
    const amount = this.fcPriceAll(claimed.amount, claimed.unit === 'usd' ? 'usd' : 'sat', []);
    this.fcFamilyScreen('cardDrop', {
      screen: '1e', title: 'MONEY FOUND', amount, words: 'Tap the card again.',
      chip: { icon: 'lock', text: 'Only this card can take it.' },
      solid: { label: 'FINISH', go: () => {
        /* (the PIN checked when FINISH is pressed, not when it was drawn: after a lock it is let go and asked again, bound to this card,
         * review 2 LOW 1; and asked where none was given, as a card of 3.3 takes no load with no PIN, outside review of Build 31, C4.3) */
        if (!this.fcQrPinLive(flow)) {
          if (flow) flow.pin = '';
          if (W.cardQrLoadFast && this.fcAskPin) {
            this.fcAskPin({ title: 'CARD PIN', subtitle: 'To check it and put it on the card.', cta: 'NEXT' }, (p2) => this.fcQrFinish(key, claimed, this.fcFlowStart(p2, key)));
            return;
          }
        }
        const pin = this.fcQrPinLive(flow) && W.cardQrLoadFast ? flow.pin : '';
        this.fcTap({ flow: 'load', warm: true }, (link) => (pin ? W.cardQrLoadFast(link, { pin, only: key }) : W.cardQrLoad(link, { only: key }))).then((r) => {
          if (r && r.left > 0) { this.fcQrFinish(key, { amount: r.left, unit: claimed.unit }, flow); return; }
          end();
          // (the amount the card took, verified by its own answer to each piece: what was added, not what was hoped for)
          const added = r && r.added ? (claimed.unit === 'usd' ? r.added.usd : r.added.sat) : 0;
          if (r && r.loaded > 0) { this.fcDpLand(key, r, { amount: added > 0 ? added : claimed.amount, unit: claimed.unit }); if (this.haptic) this.haptic('success'); }
        }, (e) => this.fcFailed(e, { again: () => this.fcQrFinish(key, claimed, flow),
          // (a wrong PIN: let go, and FINISH asks it again, never the same one sent twice; review of b32/ext-qrnotes H1)
          pinAgain: () => { if (flow) flow.pin = ''; this.fcQrFinish(key, claimed, null); } }));
      } },
      plain: { label: 'ADD LATER', go: () => { end(); if (W.cardQrLeftovers) W.cardQrLeftovers(key, [], { now: true }).then(null, () => null); } },
    });
  }

  /* The simple card's first visit (the keeper, 2026-12-03): the set-up tap signs in the same hold (`cardSetUpSign`) where the search
   * the first tap started is over and found money; the waking film plays behind the sheet then. null: a set-up alone, as ever. */
  // (`how`: the wallet's call that signs, `cardSetUpSign` for the owner's set-up, `cardSetUpForSign` for one set up for its holder)
  fcQrSignTap(key, how) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W[how || 'cardSetUpSign'] || !key || !W.cardQrWaiting) return null;
    const w = W.cardQrWaiting(key);
    return w && w.any ? { film: true } : { film: false };
  }
  /* After the set-up + sign tap: signed, FINISH ("Tap to load") once the swap is answered, the PIN just given bound to this card for it;
   * not signed (the search not over, or a deposit over the card's limit), MONEY FOUND and its ADD NOW, a normal "Tap to sign". */
  fcQrAfterSetUpTap(card, pin) {
    const s = card && card.qrSign;
    const got = s && s.signed ? (s.claimed || s.loadsFound) : null;
    if (got && card.key) { this.fcQrFinishWhenSwapped(card.key, got, this.fcFlowStart(pin, card.key)); return; }
    this.fcQrAfterSetUp(card);
  }

  /* After a set-up for its holder that signed in the same tap, once the first deposit is on (SEND's `fcSendLoad`): what the claim made is
   * put on at FINISH ("Tap to load", the PIN the holder gave bound to this card), where the send's own load did not put it on already. */
  fcQrAfterSendLoad(key, got, pin) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !key || !got) return;
    const owed = W.cardQrOwed ? W.cardQrOwed(key) : 0;
    if (!(owed > 0) && !(W.cardQrBusy && W.cardQrBusy(key))) return;
    this.fcQrFinishWhenSwapped(key, owed > 0 ? { amount: owed, unit: got.unit } : got, this.fcFlowStart(pin, key));
  }

  // decision 7: right after SET_CARD succeeds, the card's mailbox looked in at once (the look tells the app, `fcQrOffer`)
  fcQrAfterSetUp(card) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !card || !W.cardQrHas || !W.cardQrHas(card) || !W.cardQrAfterSetUp) return;
    W.cardQrAfterSetUp(card.key, (card.record && card.record.mint) || '').then(null, () => null);
  }

  /* Before RESET CARD (decision 5): where a deposit may still be on its way to a card with a printed code, the holder is asked first.
   * `go` goes on. A card with no printed code goes on at once. */
  fcQrResetWarn(key, go) {
    const W = this.fcW ? this.fcW() : null;
    if (!W || !W.cardQrOnWay || !key || !W.cardQrOnWay(key)) { go(); return; }
    this.blockedCard('fc-qr-onway', {
      tone: 'warn', title: 'RESET CARD',
      reason: 'A deposit may still be on its way to this card. Give it away anyway?\n\nMoney sent to this card’s printed code from now on goes to its next holder.',
      retry: 'CONTINUE', go,
      shut: { label: 'CANCEL' },
    });
  }
  // after a reset: the card's viewing key and what was filed for it let go here
  fcQrGivenAway(key) {
    const W = this.fcW ? this.fcW() : null;
    if (W && W.cardQrGivenAway && key) W.cardQrGivenAway(key).then(null, () => null);
  }
