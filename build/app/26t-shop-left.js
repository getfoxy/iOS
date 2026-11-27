  /* ---- WHAT A BUILD THAT COLLECTED SHOP SALES LEFT (08g-shop-left.js) ----
   *
   * Once, at the first launch past the lock with anything to say: the shops this phone collected for, whose old engine
   * may still hold sales only Build 26 can take, who a collection left part done still owes, those already sent said
   * so, and each sale it was minting that came back whole, its collaborators' shares in it. No screen of its own: one
   * card, then never again, unless a sale comes back late: that card names the new sale with its amount and what it
   * said before by name alone. */
  shopLeftMaybe() {
    const W = window.FoxyWallet;
    if (!W || !W.shopLeftover || this._shopLeftAsked) return;
    this._shopLeftAsked = true;
    Promise.resolve(W.shopLeftover()).then((v) => {
      if (v && v.due) this.shopLeftCard(v);
    }).catch(() => {});
  }

  shopLeftCard(v) {
    const W = window.FoxyWallet;
    const amount = (x) => (x.unit === 'usd' ? '$' + (x.amount / 100).toFixed(2) : this.group(x.amount) + ' sats');
    const lines = ['This Foxy no longer collects shop sales.'];
    if (v.shops.length) lines.push('Sales the old shop engine still holds for ' + v.shops.join(', ') + ' can be taken only by Build 26.');
    const owed = v.owed.filter((x) => !x.sent), sent = v.owed.filter((x) => x.sent);
    if (owed.length) lines.push('Still owed: ' + owed.map((x) => x.name + ' ' + amount(x)).join(', ') + '. Pay them from SEND.');
    if (sent.length) lines.push('Already sent: ' + sent.map((x) => x.name + ' ' + amount(x)).join(', ') + '.');
    if (v.left.length) lines.push('Back to you whole: ' + v.left.map((x) => 'order ' + x.order + ' ' + amount(x)).join(', ')
      + '. Its collaborators’ shares are in it: pay them by hand, from the old orders page.');
    const before = v.before || [];
    if (before.length) lines.push('Named on this card before: ' + before.map((x) => x.name || ((t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t))('order ' + x.order)).join(', ')
      + '. If you paid them then, do not pay them again.');
    this.blockedCard('shopLeft', {
      tone: 'warn', title: 'SHOP SALES', reason: lines.join('\n'), long: true,
      retry: 'OK', go: () => { if (W.shopLeftTold) W.shopLeftTold(); },
      shut: { label: 'LATER' },
    });
  }
