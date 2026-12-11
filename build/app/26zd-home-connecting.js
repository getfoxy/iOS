  /* ---- home while Foxy connects, and MONEY FOUND (Build 34, the keeper's design of 2026-12-11) ---------------------------
   *
   * Reopened after a while away, Foxy takes about three seconds to connect again, and the small pill under the price was easy
   * to miss: someone waiting for a payment saw no sign of anything for five. So for each opening (launch, or a return from
   * the background: `hcArm`) the area of BITCOIN PRICE and its chart says what is happening:
   *
   *   connecting ......... SECURING YOUR CONNECTION… over the connecting screen's triangle (Web/foxy-tor-gate.js
   *                        `circuitLoop`), scaled to the space. Only while a connection is on its way (`connecting`): not
   *                        offline by choice, nor with no network, nor when Tor cannot connect (the pill says those). Not
   *                        at all when the route is there within HC_FLASH_MS of the opening.
   *   found .............. the route is up and money this opening will collect has not landed (W.moneyFound: a payment
   *                        being swapped in, an invoice the mint says is paid; and an Ecash ID payment said as arriving,
   *                        `hcCidSaid`): MONEY FOUND, the amount as the balance shows it ("Money may be waiting." where it
   *                        is not known), and a wheel. When it lands the RECEIVED screen comes as it always has; DONE is home.
   *   home ............... the price and its chart, as ever.
   *
   * The balance and every button stay as they are throughout. Nothing here waits on anything or holds anything back: it is
   * only what this one area draws. The rule is `hcStep`, a function of what it is given, so the suites can walk it. */

  HC_FLASH_MS = 300;        // connected within this of the opening: no triangle at all
  HC_LOOK_MS = 15000;       // after the route is up, how long money newly found is still said as MONEY FOUND
  HC_FOUND_MAX_MS = 20000;  // the most MONEY FOUND turns: then home, with the payment's usual row ("never stuck on the wheel")
  HC_LAND_MS = 2000;        // landed: held this long for its RECEIVED to come up over it, never longer
  HC_ARM_MAX_MS = 120000;   // an opening that never connects stops asking after this

  /* One opening's machine, from what it is told.
   *   m: { armedAt, openAt, foundAt, landAt, landed0, landedSat0, landedUsd0, held, end }   (kept between renders in `_hc`)
   *   i: { now, coming, open, waiting, paidSeen, landed, landedSat, landedUsd }
   *      waiting: money not yet landed, true or false; landed: how many found payments have landed so far, and landedSat and
   *      landedUsd what they brought (all only count up). `m.held`: what the hold after landing says ({ sat, usd }), only
   *      what landed since MONEY FOUND began, never an amount that came to nothing (review of b34/home-connecting N2)
   * Returns { phase: 'connecting' | 'found' | 'home', m, nextAt } — `nextAt`, the next moment the answer can change by time
   * alone (0: none). Pure. */
  hcStep(m0, i) {
    const m = Object.assign({ armedAt: 0, openAt: 0, foundAt: 0, landAt: 0, landed0: 0, landedSat0: 0, landedUsd0: 0, held: null,
      end: false }, m0 || {});
    const landed = Math.max(0, Number(i.landed) || 0);
    const landedSat = Math.max(0, Number(i.landedSat) || 0), landedUsd = Math.max(0, Number(i.landedUsd) || 0);
    const now = i.now;
    const hcRest = (nextAt) => ({ phase: 'home', m, nextAt: nextAt || 0 });
    if (!m.armedAt || m.end) return hcRest();
    // its RECEIVED came up: that screen says the rest, and DONE goes home
    if (i.paidSeen && m.foundAt) { m.end = true; return hcRest(); }
    if (!i.open) {
      if (now - m.armedAt > this.HC_ARM_MAX_MS) { m.end = true; return hcRest(); }
      // the route went again after it was up: this opening is over (the pill says the rest)
      if (m.openAt) { m.end = true; return hcRest(); }
      if (!i.coming) return hcRest();
      if (now - m.armedAt < this.HC_FLASH_MS) return hcRest(m.armedAt + this.HC_FLASH_MS);
      // and its own end, if nothing else draws the screen by then (a Tor that is stuck: review of b34/home-connecting L2)
      return { phase: 'connecting', m, nextAt: m.armedAt + this.HC_ARM_MAX_MS + 1 };
    }
    if (!m.openAt) m.openAt = now;
    if (i.waiting) {
      m.landAt = 0;
      if (!m.foundAt) {
        if (now - m.openAt > this.HC_LOOK_MS) { m.end = true; return hcRest(); }
        m.foundAt = now;
        m.landed0 = landed; m.landedSat0 = landedSat; m.landedUsd0 = landedUsd;
      }
      m.held = null;
      if (now - m.foundAt >= this.HC_FOUND_MAX_MS) {
        console.log('[foxy] home: money found has not landed in ' + Math.round(this.HC_FOUND_MAX_MS / 1000) + ' s; home again, its row says where it is');
        m.end = true; return hcRest();
      }
      return { phase: 'found', m, nextAt: m.foundAt + this.HC_FOUND_MAX_MS };
    }
    if (m.foundAt) {
      /* Nothing landed (a claim that failed, an Ecash ID swap that did not go through): home at once, no hold. Landed: a
       * moment for its RECEIVED to come up over it, so home does not flash its chart between the two, saying what landed
       * (`m.held`; review of b34/home-connecting M1 and N2). Nothing of a known amount landed: home at once too. */
      if (!m.landAt) {
        const held = { sat: Math.max(0, landedSat - m.landedSat0), usd: Math.max(0, landedUsd - m.landedUsd0), unknown: 0 };
        if (!(landed > m.landed0) || !(held.sat > 0 || held.usd > 0)) { m.end = true; return hcRest(); }
        m.held = held;
        m.landAt = now;
      }
      if (now - m.landAt < this.HC_LAND_MS) return { phase: 'found', m, nextAt: m.landAt + this.HC_LAND_MS };
      m.end = true; return hcRest();
    }
    if (now - m.openAt > this.HC_LOOK_MS) { m.end = true; return hcRest(); }
    return hcRest(m.openAt + this.HC_LOOK_MS + 1);
  }

  /* A new opening: launch (`componentDidMount`) or a return from the background (`watchWake`). */
  hcArm(at) {
    this._hc = { armedAt: at || Date.now(), openAt: 0, foundAt: 0, landAt: 0, landed0: 0, landedSat0: 0, landedUsd0: 0, held: null,
      end: false };
    this._hcPaid = false;
    // the Ecash ID payments said in the last opening are that opening's (review L1)
    this._hcCids = {};
    clearTimeout(this._hcT); this._hcT = null; this._hcTAt = 0;
  }

  /* An Ecash ID payment said as arriving (26o-cashu-id.js `cidArrivingSaid`), one entry per delivery (`key`, the wallet's:
   * review N1), until it is paid or its swap does not go through (`hcCidLanded(true / false, key)`). Those landed count with
   * the wallet's, with what they brought (`_hcCidLanded`, for the hold). */
  hcCidSaid(unit, amount, key) {
    if (!this._hcCids) this._hcCids = {};
    this._hcCids[String(key || '-')] = { unit: unit === 'usd' ? 'usd' : 'sat', amount: Math.max(0, Math.round(Number(amount) || 0)), at: Date.now() };
  }
  hcCidLanded(landed, key) {
    const k = String(key || '-');
    const one = this._hcCids && this._hcCids[k];
    if (!one) return;
    delete this._hcCids[k];
    if (landed !== true) return;
    const l = this._hcCidLanded || (this._hcCidLanded = { n: 0, sat: 0, usd: 0 });
    l.n += 1; l[one.unit] += one.amount;
  }

  /* Money this opening will collect, not yet landed: { sat, usd, unknown, landed } (`W.moneyFound`, and an Ecash ID payment
   * said; `landed`, how many have landed so far). */
  hcWaiting() {
    const W = window.FoxyWallet;
    let w = { sat: 0, usd: 0, unknown: 0, landed: 0, landedSat: 0, landedUsd: 0 };
    try { if (W && W.moneyFound) w = Object.assign(w, W.moneyFound() || {}); } catch (e) {}
    const cids = this._hcCids || {};
    Object.keys(cids).forEach((k) => {
      const cid = cids[k];
      // (said, and never paid: let go after the longest MONEY FOUND turns)
      if (cid && Date.now() - cid.at < this.HC_FOUND_MAX_MS) { if (cid.unit === 'usd') w.usd += cid.amount; else w.sat += cid.amount; }
    });
    const l = this._hcCidLanded || { n: 0, sat: 0, usd: 0 };
    w.landed = (Number(w.landed) || 0) + l.n;
    w.landedSat = (Number(w.landedSat) || 0) + l.sat;
    w.landedUsd = (Number(w.landedUsd) || 0) + l.usd;
    return w;
  }

  /* What the price area draws: `hcPhase`, and the words and figures of MONEY FOUND. */
  /** @param {RenderContext} c */
  renderHomeConnecting(c) {
    const { s, sc } = c;
    const W = window.FoxyWallet;
    const _tx = (t) => (typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(t) : t);
    let phase = 'home';
    let waiting = { sat: 0, usd: 0, unknown: 0, landed: 0 };
    if (sc === 'home' && !s.priceCollapsed && !s.priceRemoved && this._hc && !this._hc.end) {
      waiting = this.hcWaiting();
      const any = waiting.sat > 0 || waiting.usd > 0 || waiting.unknown > 0;
      const open = !!(W && (W.routeOpen ? W.routeOpen() : W.connected));

      const st = this.hcStep(this._hc, { now: Date.now(), coming: !!this.connecting(), open, waiting: any, paidSeen: !!this._hcPaid,
        landed: waiting.landed, landedSat: waiting.landedSat, landedUsd: waiting.landedUsd });
      this._hc = st.m;
      phase = st.phase;
      // landed and held: what landed, never "Money may be waiting." nor an amount that came to nothing (review M1, N2)
      if (phase === 'found' && !any && st.m.held) waiting = Object.assign({}, st.m.held);
      this.hcLater(st.nextAt);
    } else if (sc === 'paid' && this._hc && this._hc.foundAt) {
      this._hcPaid = true;
    }
    const hidden = !!s.hidden;
    const px = this.px ? this.px() : 0;
    const hcSats = (n) => '₿ ' + this.group(n);
    const hcDollars = (cents) => '$ ' + this.usd(cents / 100);
    let big = '', sub = '';
    if (phase === 'found') {
      if (waiting.sat > 0 && waiting.usd > 0) { big = hcSats(waiting.sat); sub = '+ ' + hcDollars(waiting.usd); }
      else if (waiting.usd > 0) {
        big = hcDollars(waiting.usd);
        const su = this.satUsd ? this.satUsd() : 0;
        sub = su ? hcSats(Math.round(waiting.usd / 100 / su)) : '';
      } else if (waiting.sat > 0) {
        big = hcSats(waiting.sat);
        sub = px ? '$ ' + this.usd((waiting.sat / 1e8) * px) : '';
      }
      if (hidden && big) { big = '••••••'; sub = ''; }
    }
    return {
      hcConnecting: phase === 'connecting',
      hcFound: phase === 'found',
      hcPrice: phase === 'home',
      // the keeper's words; the dots are the screen's, so the words are the ones every language already has
      hcTitle: _tx('SECURING YOUR CONNECTION') + '…',
      hcBig: big,
      hcMaybe: phase === 'found' && !big ? 'Money may be waiting.' : '',
      hcSub: sub,
      // the space between the round buttons and the card, whatever the price area's own top (`priceTopPad`)
      hcTopPad: (68 - (s.priceCollapsed ? 2 : (this.twoUnitsOn && this.twoUnitsOn()) ? 8 : 4)) + 'px',
      hcCircuitRef: this._hcCircuitRef || (this._hcCircuitRef = (el) => {
        if (!el || el.firstChild) return;
        const G = window.FoxyGate;
        const node = G && G.circuitLoop ? G.circuitLoop() : null;
        if (node) el.appendChild(node);
      }),
    };
  }

  /* A render at `at`, when the area's answer can change by time alone (no flash, the wheel's longest turn). One at a time. */
  hcLater(at) {
    if (!at) return;
    if (this._hcT && this._hcTAt === at) return;
    clearTimeout(this._hcT);
    this._hcTAt = at;
    this._hcT = setTimeout(() => { this._hcT = null; this._hcTAt = 0; this.setState({}); }, Math.max(0, at - Date.now()) + 5);
  }
