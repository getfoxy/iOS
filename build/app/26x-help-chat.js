  /* ---- ASK FOXY: the website's help chat, in the app (PROTOTYPE, branch b31/help-chat-proto) ------------------------
   *
   * The keeper, 2026-11-24: the ? on the money card (where the shield was, `shieldVals` still colours it and turns its
   * ring) and ASK FOXY at the foot of the menu open one sheet over home, the chat as getfoxy.io has it: FOXY's head, the
   * greeting, the five first questions, a box and SEND, the round X at the top left to put it away (the keeper's v2,
   * 2026-11-24). The conversation is kept in memory while the app runs and begins again at the next launch; nothing of
   * it is written to the phone's store.
   *
   * What goes out: the question's own words, and `from: 'starter'` for a first question, POSTed to getfoxy.io's
   * /api/chat/ask through the wallet's own road (`nativeRequest`, the `mintRequest` bridge action: Tor, on a circuit of
   * this conversation's own, never a mint's). No history, no wallet data, no balance, no ID. An email typed is sent as
   * [email]; a token, an invoice or a key is not sent at all. The server's puzzle (a 428 with need 'pow') is solved here,
   * in the page, in slices so the screen keeps moving.
   *
   * Where the server cannot be reached (no route, no bridge, no answer), a first question is answered from the answers
   * stored below (fetched from the live chat 2026-11-24) and marked STORED ANSWER; any other question says it could not
   * reach the chat. */
  HC_BASE = 'https://getfoxy.io';
  HC_STARTERS = ['Who is Foxy for?', 'What is Cashu?', 'How does Foxy keep me private?', 'How does Foxy work offline?',
    "How can you say it's the coolest way to use bitcoin?"];
  HC_STORED = {
    "Who is Foxy for?": "Foxy is for people who want to spend and be paid in bitcoin or US dollars privately, in small sums, the way cash is used. It's for shops and market stalls that want to be paid by a tap, a code or a card. It's for anyone who wants to hand someone a card loaded with money, and for developers who want to read and build on public code. It isn't for savings. Foxy is test software, so keep in it only what you'd carry in cash. You must be 18 or over.",
    "What is Cashu?": "Cashu is digital cash for bitcoin. You send bitcoin into a Cashu mint over Lightning or on-chain. The mint holds your bitcoin and gives you signed vouchers (ecash). Your ecash has serial numbers that the mint did not see when it signed them. Therefore, the mint can't tie them to your initial deposit when you spend them.",
    "How does Foxy keep me private?": "Three things. The mint signs your ecash blind, so it can't match what you got with what you spent. Foxy talks to mints and relays over Tor, built into the app, so they see a Tor relay instead of your IP address. And there's no account, so there's nothing to look you up by. The limits: the mint still sees amounts, the person you pay knows you paid them, and Tor's first relay sees your address.",
    "How does Foxy work offline?": "Your money in Foxy is ecash, long strings of text. Whoever holds a string holds the money, like a banknote, and handing it over needs no internet. What needs the internet is the mint checking the same string wasn't also given to someone else. A Foxy Card can pay an offline phone, and that phone can take it with confidence. It checks the card is a genuine Foxy Card chip, which can't pay the same money twice. Between two phones, one side must be online. Ecash taken from a phone while offline is high risk until the mint has checked it.",
    "How can you say it's the coolest way to use bitcoin?": "A Foxy Card makes paying feel like cash again. It's money in your hand that works with no signal at all, and it's more private than any bank card. Hand someone a loaded card and they have digital money. Every line of our code is public, for anyone to read, use and improve. Every time you tap, you pay with art, and every card sold supports the artist who drew it. How could a Foxy Card be cooler?",
  };
  HC_FOX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFgAAABYCAYAAABxlTA0AAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAWKADAAQAAAABAAAAWAAAAADngEgQAAAPZklEQVR4Ae2dB8wVRRCAF0RBFBCwoCKC0qwIVmyAWGgKiIpYicYQQ9TYjYZolGJBCGoQQUWiYIUoIAQVFEWNYEEjKAiCgr0XsIHrfBvucnf/vbvbvXs/D8Mk77+2Mzs7t7c7OzM7fw2llJbfViiTBGqWie5WspsksFXAZe4KWwW8VcBllkCZyW/twZUo4J122klts802ZWatcsjXqVNH7bLLLs4MoaZl/p144on666+/1q+88oo+/PDDM+PZ1FFJZfv27as//PBD/d133+kzzzzTpb3ZhUvDx40bpz34888/9dChQ10qrXic3XbbTd97771eU81x0qRJLnzbCZhKojBt2jS99957u1RekTgHHXSQ/uSTT6LN1A899JA1v9aT3N9//y0dWampU6eqiy66SN15552qW7du6tVXX1UHHHCAebYl/6FNc+fOVU2bNlWjRo1SV1xxhXr33XdNkxo2bKhq1rQWmV0Pfuqpp/Svv/6q27Rp47/NfffdVy9atEh/8cUXukOHDv594WqLOr/ttttMr12yZIlu27atzzvzzoYNG/R7772n69at69/P2L7sQqhVq5Z+/fXX9WeffaZFiwhV1KBBA83w8cMPP+hzzz039CwjI5sNh3YNHz7cCPftt9/W0ntDvGy77bZ61apV+ssvv9SNGjUKPcvQtuwCpqI333zTVCafSpWKYPTxxx83jF533XVVnmdgptpxENgTTzxheJahQO++++5VeKhRo4ZesWKFaTcdybId2QVMr5WxVn/66aeaSuMqaty4sV68eLFheMiQIbFl4vA2x7299tpLv/baa4bXDz74QO+5556x/NJW2vzOO+/o2rVrx5ZJ4D+7gCHC22aIKCVgyvCJoTsClSrkZs2aaYQKfPzxx4laEG1dvXq1njlzZmK7SwjZTsATJ07Ua9asqTIGR4l37NhR//PPP6YBN954o+1bL2t5OoD3lf3777/6tNNOS6wPAdPmhx9+OLFcVAabru0EzBiLtsB4XIKgf//KK6/UNIDfoEGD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';

  hcNow() {
    return Object.assign({ open: false, lines: [], draft: '', busy: false, status: '', circuit: '', freeLeft: -1 }, this.state.hc || {});
  }

  hcSet(patch) {
    this.setState(p => ({ hc: Object.assign({}, this.hcNow(), p.hc || {}, typeof patch === 'function' ? patch(Object.assign({}, this.hcNow(), p.hc || {})) : patch) }));
  }

  hcOpen() {
    const hc = this.hcNow();
    // one circuit for this conversation, no other: the puzzle's challenge and its answer must leave by one exit
    let circuit = hc.circuit;
    if (!circuit) {
      const b = new Uint8Array(16);
      (window.crypto || /** @type {any} */ (window).msCrypto).getRandomValues(b);
      circuit = Array.from(b, x => ('0' + x.toString(16)).slice(-2)).join('');
    }
    this.hcSet({ open: true, circuit });
    setTimeout(() => this.hcScroll(), 30);
  }

  hcClose() { this.hcSet({ open: false }); }

  hcScroll() {
    const el = this._hcList;
    if (el) { try { el.scrollTop = el.scrollHeight; } catch (e) { /* gone */ } }
  }

  hcAdd(line) {
    this.hcSet(h => ({ lines: h.lines.concat([line]) }));
    setTimeout(() => this.hcScroll(), 30);
  }

  /* What must never leave in a question: ecash, an invoice, a key. Caught here, before anything is sent. */
  hcRefuse(text) {
    return /\bcashu[AB][A-Za-z0-9_\-]{20,}/.test(text) || /\bln(bc|tb|bcrt)[0-9a-z]{30,}/i.test(text)
      || /\b(nsec1|xprv|tprv)[0-9a-z]{20,}/i.test(text) || /\bcreq[AB][A-Za-z0-9_\-]{20,}/.test(text);
  }

  hcAsk(question, from) {
    const hc = this.hcNow();
    const shown = String(question || '').trim().slice(0, 600);
    if (!shown || hc.busy) return;
    this.hcSet({ draft: '' });
    this.hcAdd({ who: 'you', text: shown });
    if (this.hcRefuse(shown)) {
      this.hcAdd({ who: 'foxy', text: "That looks like money or a key. Never share it, not even with me. I didn't send it anywhere." });
      return;
    }
    // every email address, but ours, leaves as [email] (the website's rule)
    const sent = shown.replace(/[^\s@<>()"']+@[^\s@<>()"']+\.[a-z]{2,}/gi, m => m.toLowerCase() === 'hello@getfoxy.io' ? m : '[email]');
    this.hcSet({ busy: true, status: 'Thinking…' });
    this.hcSend(sent, from).then((data) => {
      if (data && data.answer) {
        if (typeof data.freeLeft === 'number') this.hcSet({ freeLeft: data.freeLeft });
        this.hcAdd({ who: 'foxy', text: String(data.answer), next: Array.isArray(data.next) ? data.next.slice(0, 3) : [] });
      } else {
        this.hcAdd({ who: 'foxy', text: String((data && data.error) || 'The chat could not answer just now. Try again in a minute.') });
      }
    }, () => {
      const stored = this.HC_STORED[shown];
      this.hcAdd(stored
        ? { who: 'foxy', text: stored, standIn: true }
        : { who: 'foxy', text: "I can't reach the chat right now. Try again once Foxy is connected.", standIn: true });
    }).then(() => this.hcSet({ busy: false, status: '' }));
  }

  /* One question to the live chat. Resolves the server's JSON (an answer, or its own words for a refusal); rejects only
   * when there was no answer at all, which is when the stored answers stand in. */
  hcSend(question, from) {
    const W = window.FoxyWallet;
    if (!W || typeof W.nativeRequest !== 'function') return Promise.reject(new Error('no bridge'));
    const p = W.privacy ? W.privacy() : null;
    if (p && p.tor !== 'up' && !p.unprotected) return Promise.reject(new Error('no route'));
    const circuit = this.hcNow().circuit;
    const body = { question };
    if (from) body.from = from;
    const ask = (pow) => W.nativeRequest({
      endpoint: this.HC_BASE + '/api/chat/ask', method: 'POST', headers: { 'Content-Type': 'application/json' },
      requestBody: pow ? Object.assign({ pow }, body) : body, foxyCircuit: circuit, foxyText: true, foxyNoPace: true,
    }).then(raw => JSON.parse(String(raw || '{}')), (e) => {
      if (e && e.status === 428 && e.body && e.body.need === 'pow' && !pow) return this.hcPuzzle().then(ask);
      if (e && typeof e.status === 'number' && e.status > 0) return Object.assign({ error: '' }, e.body || {});
      throw e;
    });
    const go = this.hcNow().freeLeft === 0 ? this.hcPuzzle().then(ask) : ask(null);
    // the bridge's own minute is too long to look at a still screen
    return Promise.race([go, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 45000))]);
  }

  hcPuzzle() {
    const W = window.FoxyWallet;
    this.hcSet({ status: 'Working out a small puzzle so the chat stays free…' });
    return W.nativeRequest({ endpoint: this.HC_BASE + '/api/chat/challenge', method: 'GET',
      foxyCircuit: this.hcNow().circuit, foxyText: true, foxyNoPace: true })
      .then(raw => JSON.parse(String(raw || '{}')))
      .then(job => this.hcSolve(String(job.challenge || ''), Number(job.difficulty) || 20)
        .then(nonce => { this.hcSet({ status: 'Thinking…' }); return { challenge: job.challenge, nonce }; }));
  }

  /* The website's puzzle (FoxyChat public/pow.js): a decimal nonce such that SHA-256 of the challenge's hex followed by
   * the nonce starts with `difficulty` zero bits. One 64-byte block a try; 20,000 tries a slice, then the screen. */
  hcSolve(challenge, difficulty) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
      0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
      0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
      0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
      0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
      0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2].map(x => x | 0);
    const H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const Wd = new Array(64).fill(0);
    const block = new Uint8Array(64);
    const first = (text) => {
      const n = text.length;
      for (let i = 0; i < n; i++) block[i] = text.charCodeAt(i);
      block[n] = 0x80;
      for (let i = n + 1; i < 60; i++) block[i] = 0;
      const bits = n * 8;
      block[60] = (bits >>> 24) & 255; block[61] = (bits >>> 16) & 255; block[62] = (bits >>> 8) & 255; block[63] = bits & 255;
      for (let i = 0; i < 16; i++) Wd[i] = (block[4 * i] << 24) | (block[4 * i + 1] << 16) | (block[4 * i + 2] << 8) | block[4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const x = Wd[i - 15], y = Wd[i - 2];
        Wd[i] = ((((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + Wd[i - 7]
          + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) + Wd[i - 16]) | 0;
      }
      let a = H0[0], b = H0[1], c = H0[2], d = H0[3], e = H0[4], f = H0[5], g = H0[6], h = H0[7];
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + Wd[i]) | 0;
        const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      const out = [a, b, c, d, e, f, g, h].map((v, i) => (H0[i] + v) | 0);
      let z = 0;
      for (let i = 0; i < 8; i++) { if (out[i] === 0) { z += 32; continue; } return z + Math.clz32(out[i]); }
      return z;
    };
    return new Promise((ok, no) => {
      if (!/^[0-9a-f]{16,40}$/.test(challenge) || !(difficulty > 0 && difficulty < 33)) { no(new Error('puzzle')); return; }
      let nonce = 0;
      const slice = () => {
        const end = nonce + 20000;
        for (; nonce < end; nonce++) if (first(challenge + nonce) >= difficulty) { ok(String(nonce)); return; }
        if (nonce > 2e8) { no(new Error('puzzle')); return; }
        setTimeout(slice, 0);
      };
      slice();
    });
  }

  /* The sheet's bindings, and the ? on the money card's tap. `v` is renderVals' own (the home's `torBanner`, `shieldVals`). */
  helpChatVals(v) {
    const hc = this.hcNow();
    const typed = String(hc.draft || '').trim().length > 0 && !hc.busy;
    const bubbleYou = 'background:var(--acc);color:#fff;align-self:flex-end;border-radius:22px 22px 6px 22px';
    const bubbleFoxy = 'background:rgba(var(--ink-rgb),.08);color:var(--ink);align-self:flex-start;border-radius:22px 22px 22px 6px';
    const last = hc.lines.length - 1;
    return {
      hcShown: !!hc.open,
      /* The ? is always the menu's section-heading orange (21-render-values.js SECTION_INK, OFFLINE LIMITS' words): it
       * says nothing about the connection, which the price pill says now (`routePillVals`). */
      helpInk: '#FFA24D',
      hcFox: this.HC_FOX,
      helpOpen: () => this.hcOpen(),
      hcClose: () => this.hcClose(),
      hcGreeting: hc.lines.length === 0,
      hcStarters: hc.lines.length === 0 ? this.HC_STARTERS.map(q => ({ q, tap: () => this.hcAsk(q, 'starter') })) : [],
      hcLines: hc.lines.map((l, i) => ({
        text: l.text,
        style: l.who === 'you' ? bubbleYou : bubbleFoxy,
        standIn: !!l.standIn,
        next: (i === last && !hc.busy && l.next) ? l.next.map(q => ({ q, tap: () => this.hcAsk(q, 'choice') })) : [],
      })),
      hcStatus: hc.status,
      hcDraft: hc.draft,
      hcType: (e) => this.hcSet({ draft: String(e.target.value || '').slice(0, 600) }),
      hcKey: (e) => { if (e && e.key === 'Enter') { e.preventDefault(); this.hcAsk(this.hcNow().draft, ''); } },
      hcSend: () => { if (typed) this.hcAsk(this.hcNow().draft, ''); },
      hcSendBg: typed ? 'var(--acc)' : 'rgba(var(--ink-rgb),.14)',
      hcSendInk: typed ? '#fff' : 'rgba(var(--ink-rgb),.4)',
      hcListRef: this._hcRef || (this._hcRef = (el) => { this._hcList = el; }),
    };
  }

  /* The connection, said in the pill under BITCOIN PRICE (the keeper, 2026-11-24, v3), where the shield said it by colour:
   *
   *   secure, tunnel (Orbot, a VPN)             the day's change, as before; its tap opens the range, as before
   *   securing, mint (a mint switched to)       CONNECTING
   *   mintDown (a mint not answering)           CONNECTING: Foxy keeps asking it
   *   offline, cannot                           OFFLINE, in the banner's amber ink
   *   exposed                                   IP ADDRESS EXPOSED, the banner's own words, in the app's red
   *
   * A state's tap is the shield's old tap (`torBanner`): the connection card, or offline the way back (RETRY). */
  routePillVals(v) {
    const st = this.shieldVals().shieldState;
    const word = (st === 'securing' || st === 'mint' || st === 'mintDown') ? 'CONNECTING'
      : (st === 'offline' || st === 'cannot') ? 'OFFLINE'
      : st === 'exposed' ? 'IP ADDRESS EXPOSED' : '';
    if (!word) return { routeState: st, deltaTap: v.toggleRange };
    return {
      routeState: st,
      deltaShown: true,
      deltaText: word,
      deltaInk: word === 'OFFLINE' ? '#E6D8A8' : word === 'CONNECTING' ? 'rgba(var(--ink-rgb),.62)' : 'var(--bad)',
      deltaTap: () => { if (v && typeof v.torBanner === 'function') v.torBanner(); },
    };
  }
