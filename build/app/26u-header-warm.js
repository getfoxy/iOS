  /* ---- THE NEWEST BLOCK FOR A CARD'S CLOCK, KEPT FRESH ON HOME AND WHILE A CARD OR THE TILL IS ON SCREEN ----
   *
   * A card's clock is the newest Bitcoin block header it has been shown (08b-block-headers.js), and a tap never waits for one to be
   * fetched. So on home (the keeper: found as the app arrives on home, so a card tapped next is ready to go), and while a card's
   * screen or the till is open, one is asked for as it opens and then every ten minutes (the wallet
   * asks for no more than that: one kept for ten minutes is reused). One timer, started and stopped by `syncHeaderWarm` after
   * every render, and cleared when the page goes (`componentWillUnmount`). */
  headerWarmOn() {
    const s = this.state || {};
    return !!(s.till || s.fc || s.screen === 'home' || /^(flashcard|fc[A-Z])/.test(String(s.screen || '')));
  }

  syncHeaderWarm() {
    const W = window.FoxyWallet;
    const on = this.headerWarmOn() && !!W && !!W.headerWarm;
    if (on && !this._headerWarmT) {
      const ask = () => { try { W.headerWarm().then(null, () => {}); } catch (e) { /* the next tap fetches it */ } };
      ask();
      this._headerWarmT = setInterval(() => { if (this.headerWarmOn()) ask(); }, 10 * 60 * 1000);
    } else if (!on && this._headerWarmT) {
      clearInterval(this._headerWarmT);
      this._headerWarmT = null;
    }
  }
