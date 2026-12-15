  /* ---- ASK FOXY: local help answers on the phone (no AI, nothing leaves the phone) -------------------------------------
   *
   * The ? on the money card and the menu's ASK FOXY button open one sheet over home: FOXY's head, the greeting, the five
   * first questions, Report a problem, Money missing? Tap here., a box and SEND, and the round X at the top left to put
   * it away. The conversation is kept in memory while the app runs and begins again at the next launch; nothing of it is
   * written to the phone's store and nothing typed in ASK FOXY leaves the phone.
   *
   * Answers come from the phone: the five starter answers (`HC_STORED`, translated in all 34 languages) and the stored
   * public questions and answers (`HC_PUBLIC` in 26x-help-answers.js, English only). Typed words are matched locally to a
   * stored question. When nothing matches closely enough, ASK FOXY shows the closest stored questions and a Report a
   * problem chip, never a made-up answer.
   *
   * Recovery words, a token, an invoice, an LNURL or a key is refused before it is drawn (`hcRefuse`, also used by
   * REPORT A PROBLEM). FIND LOST MONEY, REPORT A PROBLEM and the Foxy team's replies stay in the chat as before. */
  HC_STARTERS = ['Who is Foxy for?', 'What is Cashu?', 'How does Foxy keep me private?', 'How does Foxy work offline?',
    "How can you say it's the coolest way to use bitcoin?"];
  HC_STORED = {
    "Who is Foxy for?": "Foxy is for people who want to spend and be paid in bitcoin or US dollars privately, in small sums, the way cash is used. It's for shops and market stalls that want to be paid by a tap, a code or a card. It's for anyone who wants to hand someone a card loaded with money, and for developers who want to read and build on public code. It isn't for savings. Foxy is test software, so keep in it only what you'd carry in cash.",
    "What is Cashu?": "Cashu is digital cash for bitcoin. You send bitcoin into a Cashu mint over Lightning or on-chain. The mint holds your bitcoin and gives you signed vouchers (ecash). Your ecash has serial numbers that the mint did not see when it signed them. Therefore, the mint can't tie them to your initial deposit when you spend them.",
    "How does Foxy keep me private?": "Three things. The mint signs your ecash blind, so it can't match what you got with what you spent. Foxy talks to mints and relays over Tor, built into the app, so they see a Tor relay instead of your IP address. And there's no account, so there's nothing to look you up by. The limits: the mint still sees amounts, the person you pay knows you paid them, and Tor's first relay sees your address.",
    "How does Foxy work offline?": "Your money in Foxy is ecash, long strings of text. Whoever holds a string holds the money, like a banknote, and handing it over needs no internet. What needs the internet is the mint checking the same string wasn't also given to someone else. A Foxy Card can pay an offline phone, and that phone can take it with confidence. It checks the card is a genuine Foxy Card chip, which can't pay the same money twice. Between two phones, one side must be online. Ecash taken from a phone while offline is high risk until the mint has checked it.",
    "How can you say it's the coolest way to use bitcoin?": "A Foxy Card makes paying feel like cash again. It's money in your hand that works with no signal at all, and it's more private than any bank card. Hand someone a loaded card and they have digital money. Every line of our code is public, for anyone to read, use and improve. Every time you tap, you pay with art, and every card sold supports the artist who drew it. How could a Foxy Card be cooler?",
  };
  HC_FOX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFgAAABYCAYAAABxlTA0AAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAWKADAAQAAAABAAAAWAAAAADngEgQAAAPZklEQVR4Ae2dB8wVRRCAF0RBFBCwoCKC0qwIVmyAWGgKiIpYicYQQ9TYjYZolGJBCGoQQUWiYIUoIAQVFEWNYEEjKAiCgr0XsIHrfBvucnf/vbvbvXs/D8Mk77+2Mzs7t7c7OzM7fw2llJbfViiTBGqWie5WspsksFXAZe4KWwW8VcBllkCZyW/twZUo4J122klts802ZWatcsjXqVNH7bLLLs4MoaZl/p144on666+/1q+88oo+/PDDM+PZ1FFJZfv27as//PBD/d133+kzzzzTpb3ZhUvDx40bpz34888/9dChQ10qrXic3XbbTd97771eU81x0qRJLnzbCZhKojBt2jS99957u1RekTgHHXSQ/uSTT6LN1A899JA1v9aT3N9//y0dWampU6eqiy66SN15552qW7du6tVXX1UHHHCAebYl/6FNc+fOVU2bNlWjRo1SV1xxhXr33XdNkxo2bKhq1rQWmV0Pfuqpp/Svv/6q27Rp47/NfffdVy9atEh/8cUXukOHDv594WqLOr/ttttMr12yZIlu27atzzvzzoYNG/R7772n69at69/P2L7sQqhVq5Z+/fXX9WeffaZFiwhV1KBBA83w8cMPP+hzzz039CwjI5sNh3YNHz7cCPftt9/W0ntDvGy77bZ61apV+ssvv9SNGjUKPcvQtuwCpqI333zTVCafSpWKYPTxxx83jF533XVVnmdgptpxENgTTzxheJahQO++++5VeKhRo4ZesWKFaTcdybId2QVMr5WxVn/66aeaSuMqaty4sV68eLFheMiQIbFl4vA2x7299tpLv/baa4bXDz74QO+5556x/NJW2vzOO+/o2rVrx5ZJ4D+7gCHC22aIKCVgyvCJoTsClSrkZs2aaYQKfPzxx4laEG1dvXq1njlzZmK7SwjZTsATJ07Ua9asqTIGR4l37NhR//PPP6YBN954o+1bL2t5OoD3lf3777/6tNNOS6wPAdPmhx9+OLFcVAabru0EzBiLtsB4XIKgf//KK6/UNIDfoEGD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';

  HC_STOP = new Set([
    'a', 'an', 'the', 'is', 'are', 'am', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did',
    'can', 'could', 'will', 'would', 'should', 'may', 'might', 'must', 'to', 'of', 'in', 'on', 'for',
    'with', 'at', 'by', 'from', 'it', 'its', 'i', 'my', 'me', 'you', 'your', 'we', 'our', 'they',
    'them', 'their', 'this', 'that', 'these', 'those', 'there', 'here', 'what', 'whats', 'how', 'why',
    'when', 'where', 'who', 'which', 'if', 'or', 'and', 'but', 'so', 'about', 'into', 'get', 'got',
    'have', 'has', 'had', 'use', 'using', 'used', 'make', 'makes', 'made', 'tell', 'explain', 'please', 'help',
    'much', 'many', 'anything', 'something', 'anyone', 'someone', 'ever', 'still', 'just', 'really', 'actually',
  ]);

  hcNow() {
    return Object.assign({ open: false, lines: [], draft: '', busy: false, wait: null, status: '' }, this.state.hc || {});
  }

  hcSet(patch) {
    this.setState(p => ({ hc: Object.assign({}, this.hcNow(), p.hc || {}, typeof patch === 'function' ? patch(Object.assign({}, this.hcNow(), p.hc || {})) : patch) }));
  }

  hcOpen() {
    this.hcSet({ open: true });
    setTimeout(() => this.hcScroll(), 30);
    // (Build 34) the team's lines are in the chat: opening it sees them (the menu's count and home's banner go)
    setTimeout(() => { if (this.hxSeen && this.hcNow().open) this.hxSeen(); }, 40);
  }

  hcClose() { this.hcStop(); this.hcSet({ open: false }); }

  hcStop() {
    this._hcGen = (this._hcGen || 0) + 1;
    if (this.hcNow().busy) this.hcSet({ busy: false, status: '' });
  }

  hcScroll() {
    const el = this._hcList;
    if (el) { try { el.scrollTop = el.scrollHeight; } catch (e) { /* gone */ } }
  }

  hcAdd(line) {
    this.hcSet(h => ({ lines: h.lines.concat([line]) }));
    setTimeout(() => this.hcScroll(), 30);
  }

  /* What must never be shown or carried into a report: a Cashu token, a Nostr secret, an extended private key, recovery
   * words, a WIF private key, an invoice, a payment request, an LNURL, an encrypted Nostr key. Not a 64-character hex
   * string (a payment hash, a transaction id) and not a BOLT12 offer (lno1), which are public. Recovery words by the
   * wallet's one detector (`hcWordsHeld`), the same the report's bundle is held to. */
  hcRefuse(text) {
    /* (Build 34 audit M3) read as a person sees it: NFKC (fullwidth letters are letters) with invisible characters taken
     * out, and with no word boundary in front, so `my_cashuB…`, `xnsec1…` or a token broken by a zero-width space is
     * refused as the bare one is */
    const t = String(text || '').normalize('NFKC').replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g, '')
      // (outside audit #3, Android M11 parity) and every other format character (\p{Cf}: tag characters, annotation marks)
      .replace(/\p{Cf}/gu, '');
    if (/cashu[AB][A-Za-z0-9_\-+/=]{20,}/.test(t) || /(?:creq[AB]|CREQB1|creqb1)[A-Za-z0-9_\-+/=]{20,}/.test(t)
      || /nsec1[02-9ac-hj-np-z]{20,}/i.test(t) || /ncryptsec1[02-9ac-hj-np-z]{20,}/i.test(t)
      || /[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{50,}/i.test(t)
      || /(^|[^1-9A-HJ-NP-Za-km-z])(?:5[HJK][1-9A-HJ-NP-Za-km-z]{49}|[KLc][1-9A-HJ-NP-Za-km-z]{51}|9[1-9A-HJ-NP-Za-km-z]{50})(?![1-9A-HJ-NP-Za-km-z])/.test(t)
      || /ln(bc|tb|bcrt)[0-9a-z]{30,}/i.test(t) || /lnurl1[02-9ac-hj-np-z]{20,}/i.test(t)) return true;
    return this.hcWordsHeld(t);
  }

  /* Recovery words in a text, by the wallet's one detector (08q-problem-words.js `wordsHeld`: NFKC, invisible characters
   * out, words run together read apart, fillers skipped, 10 different list words in any 16). The page has no list of its
   * own here. A page with no detector holds every question back. */
  hcWordsHeld(text) {
    const W = typeof window !== 'undefined' ? window.FoxyWallet : null;
    if (!W || typeof W.wordsHeld !== 'function') return true;
    try { return W.wordsHeld(String(text || '')) === true; } catch (e) { return true; }
  }

  /* A phrase split over questions: the last question read with the ones before it in this run of the app (kept in
   * memory only, `sent`, the last three asked). */
  hcRefuseWithEarlier(text) {
    if (this.hcRefuse(text)) return true;
    const earlier = (this.hcNow().sent || []).slice(-3);
    return earlier.length > 0 && this.hcWordsHeld(earlier.concat([text]).join(' '));
  }

  HC_REFUSED = "That looks like recovery words, a key or money. I didn't show it or send it anywhere. Never share your words, "
    + 'keys or tokens with anyone, here included.';

  hcNorm(text) {
    return String(text || '').normalize('NFKC').toLowerCase()
      .replace(/['\u2018\u2019]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  hcStem(w) {
    if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
    if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('ed')) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  }

  hcTokens(text) {
    const norm = this.hcNorm(text);
    if (!norm) return [];
    const parts = norm.split(' ');
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i];
      if (!w || w.length < 2 || this.HC_STOP.has(w)) continue;
      out.push(this.hcStem(w));
    }
    return out;
  }

  hcIndex() {
    if (this._hcIdx) return this._hcIdx;
    const pub = /** @type {{ a: string[], q: [string, number][] }} */ (this.HC_PUBLIC || { a: [], q: [] });
    const df = Object.create(null);
    const byNorm = new Map();
    const firstQ = [];
    const entries = [];
    for (let i = 0; i < pub.q.length; i++) {
      const pair = pub.q[i];
      const q = pair[0];
      const ai = pair[1];
      const norm = this.hcNorm(q);
      const toks = Array.from(new Set(this.hcTokens(q)));
      const tokSet = new Set(toks);
      if (firstQ[ai] === undefined) firstQ[ai] = q;
      if (norm && !byNorm.has(norm)) byNorm.set(norm, { q, ai, toks });
      for (let j = 0; j < toks.length; j++) df[toks[j]] = (df[toks[j]] || 0) + 1;
      entries.push({ q, ai, norm, toks, tokSet, weight: 0 });
    }
    const total = Math.max(1, entries.length);
    const idf = (t) => Math.log(1 + total / (1 + (df[t] || 0)));
    for (let i = 0; i < entries.length; i++) {
      let w = 0;
      const ts = entries[i].toks;
      for (let j = 0; j < ts.length; j++) w += idf(ts[j]);
      entries[i].weight = w || 1;
    }
    this._hcIdx = { pub, entries, byNorm, firstQ, idf };
    return this._hcIdx;
  }

  hcRelated(answerIdx, seedToks, prefer) {
    const idx = this.hcIndex();
    const out = [];
    const seen = new Set();
    if (answerIdx >= 0) seen.add(answerIdx);
    if (Array.isArray(prefer)) {
      for (let i = 0; i < prefer.length && out.length < 3; i++) {
        const c = prefer[i];
        if (!c || seen.has(c.ai)) continue;
        seen.add(c.ai);
        out.push(idx.firstQ[c.ai] || c.q);
      }
    }
    if (out.length >= 3 || !seedToks || !seedToks.length) return out;
    const uniq = Array.from(new Set(seedToks));
    const scored = [];
    const bestByAi = new Map();
    for (let i = 0; i < idx.entries.length; i++) {
      const e = idx.entries[i];
      if (seen.has(e.ai)) continue;
      let mw = 0;
      for (let j = 0; j < uniq.length; j++) {
        if (e.tokSet.has(uniq[j])) mw += idx.idf(uniq[j]);
      }
      if (mw <= 0) continue;
      const sc = mw / Math.sqrt(e.weight);
      const prev = bestByAi.get(e.ai);
      if (!prev || sc > prev.sc) bestByAi.set(e.ai, { ai: e.ai, q: idx.firstQ[e.ai] || e.q, sc });
    }
    bestByAi.forEach((v) => scored.push(v));
    scored.sort((a, b) => b.sc - a.sc);
    for (let i = 0; i < scored.length && out.length < 3; i++) {
      seen.add(scored[i].ai);
      out.push(scored[i].q);
    }
    return out;
  }

  hcMatch(query, _tx) {
    const idx = this.hcIndex();
    const norm = this.hcNorm(query);
    if (!norm) return { hit: false, answer: '', answerIdx: -1, starterKey: '', related: [], closest: [] };
    // 1. Exact match against the 5 starters (English or current translation)
    for (let i = 0; i < this.HC_STARTERS.length; i++) {
      const sk = this.HC_STARTERS[i];
      if (this.hcNorm(sk) === norm || (_tx && this.hcNorm(_tx(sk)) === norm)) {
        const pubHit = idx.byNorm.get(this.hcNorm(sk));
        const ai = pubHit ? pubHit.ai : -1;
        return {
          hit: true,
          answer: _tx ? _tx(this.HC_STORED[sk]) : this.HC_STORED[sk],
          answerIdx: ai,
          starterKey: sk,
          related: this.hcRelated(ai, this.hcTokens(sk), null),
          closest: [],
        };
      }
    }
    // 2. Exact normalized match against the 573 stored public questions
    const exact = idx.byNorm.get(norm);
    if (exact && idx.pub.a[exact.ai]) {
      return {
        hit: true,
        answer: idx.pub.a[exact.ai],
        answerIdx: exact.ai,
        starterKey: '',
        related: this.hcRelated(exact.ai, exact.toks, null),
        closest: [],
      };
    }
    // 3. Token-overlap scoring across the 573 stored public questions
    const qUniq = Array.from(new Set(this.hcTokens(query)));
    if (!qUniq.length) return { hit: false, answer: '', answerIdx: -1, starterKey: '', related: [], closest: [] };
    let qWeight = 0;
    for (let i = 0; i < qUniq.length; i++) qWeight += idx.idf(qUniq[i]);
    if (qWeight <= 0) qWeight = 1;
    const bestByAi = new Map();
    for (let i = 0; i < idx.entries.length; i++) {
      const e = idx.entries[i];
      if (!e.toks.length) continue;
      let mw = 0;
      let exactHits = 0;
      for (let j = 0; j < qUniq.length; j++) {
        const qt = qUniq[j];
        if (e.tokSet.has(qt)) {
          mw += idx.idf(qt);
          exactHits += 1;
        } else if (qt.length >= 4) {
          for (let k = 0; k < e.toks.length; k++) {
            const et = e.toks[k];
            if (et.length >= 4 && (et.startsWith(qt) || qt.startsWith(et))) {
              mw += idx.idf(qt) * 0.6;
              break;
            }
          }
        }
      }
      if (mw <= 0) continue;
      const cov = mw / qWeight;
      const prec = mw / e.weight;
      let score = (cov + prec) > 0 ? (2 * cov * prec) / (cov + prec) : 0;
      if (qUniq.length >= 2 && (e.norm.includes(norm) || norm.includes(e.norm))) score = Math.min(1, score + 0.15);
      const prev = bestByAi.get(e.ai);
      if (!prev || score > prev.score) {
        bestByAi.set(e.ai, { ai: e.ai, q: e.q, toks: e.toks, score, cov, exactHits });
      }
    }
    const ranked = [];
    bestByAi.forEach((v) => ranked.push(v));
    ranked.sort((a, b) => b.score - a.score);
    const best = ranked[0];
    if (best && best.score >= 0.52 && best.cov >= 0.45 && best.exactHits >= 1 && idx.pub.a[best.ai]) {
      const prefer = ranked.slice(1).filter((c) => c.score >= 0.25);
      return {
        hit: true,
        answer: idx.pub.a[best.ai],
        answerIdx: best.ai,
        starterKey: '',
        related: this.hcRelated(best.ai, best.toks, prefer),
        closest: [],
      };
    }
    const closest = ranked.filter((c) => c.score > 0.08).slice(0, 3).map((c) => idx.firstQ[c.ai] || c.q);
    return { hit: false, answer: '', answerIdx: -1, starterKey: '', related: [], closest };
  }

  /* Answer locally from stored answers on the phone. Nothing typed in ASK FOXY leaves the phone. */
  hcAsk(question, from) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const hasOwn = Object.prototype.hasOwnProperty;
    const hc = this.hcNow();
    const raw = String(question || '').trim().slice(0, 600);
    const starterCanon = (from === 'starter' && hasOwn.call(this.HC_STORED, raw)) ? raw : '';
    const shown = String(starterCanon ? _tx(starterCanon) : raw).trim().slice(0, 600);
    // (Build 34) words a help flow waits for (a report's "What happened?", a pasted text): to the flow
    if (shown && !from && this.hxTyped && this.hxTyped(raw)) return;
    if (!shown || hc.busy) return;
    this.hcSet({ draft: '' });
    // checked before it is drawn: a refused question is shown as a placeholder, never as itself
    if (this.hcRefuseWithEarlier(shown)) {
      this.hcAdd({ who: 'you', text: _tx('(hidden: it looked like a secret)') });
      this.hcAdd({ who: 'foxy', text: _tx(this.HC_REFUSED) });
      return;
    }
    this.hcAdd({ who: 'you', text: shown });
    // the last three asked, for the split-phrase check above; memory only, gone with the app
    this.hcSet(h => ({ sent: (h.sent || []).concat([shown]).slice(-3) }));
    if (starterCanon) {
      const idx = this.hcIndex();
      const pubHit = idx.byNorm.get(this.hcNorm(starterCanon));
      const ai = pubHit ? pubHit.ai : -1;
      const next = this.hcRelated(ai, this.hcTokens(starterCanon), null);
      this.hcAdd({ who: 'foxy', text: _tx(this.HC_STORED[starterCanon]), next });
      return;
    }
    const m = this.hcMatch(shown, _tx);
    if (m.hit && m.answer) {
      this.hcAdd({ who: 'foxy', text: m.answer, next: m.related });
      return;
    }
    const noMatchText = m.closest.length > 0
      ? _tx("I don't have an exact answer for that. Here are the closest questions:")
      : _tx("I don't have an answer for that.");
    const chips = [{ label: _tx('Report a problem'), tap: () => this.hcReportProblem(), orange: true }];
    this.hcAdd({ who: 'foxy', text: noMatchText, next: m.closest, chips });
  }

  /* The red chip's tap: the chat put away as its X puts it away, then FIND LOST MONEY, as the menu's HELP row opens it.
   * Nothing leaves the phone for it. */
  hcLostMoney() {
    this.hcStop();
    if (typeof this.hxFindStart === 'function') this.hxFindStart();
  }

  /* the orange chip: REPORT A PROBLEM, in the chat (26x-help-flows.js), its report marked from: chat; nothing leaves the
   * phone before its SEND */
  hcReportProblem() {
    this.hcStop();
    if (typeof this.hxReportStart === 'function') this.hxReportStart({ from: 'chat' });
  }

  /* The sheet's bindings, and the ? on the money card's tap. `v` is renderVals' own (the home's `torBanner`, `shieldVals`). */
  helpChatVals(v) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const hc = this.hcNow();
    const typed = String(hc.draft || '').trim().length > 0 && !hc.busy;
    const bubbleYou = 'background:var(--acc);color:#fff;align-self:flex-end;border-radius:22px 22px 6px 22px';
    const bubbleFoxy = 'background:rgba(var(--ink-rgb),.08);color:var(--ink);align-self:flex-start;border-radius:22px 22px 22px 6px';
    const last = hc.lines.length - 1;
    return {
      hcShown: !!hc.open,
      /* The ? is in the menu button's and the Ecash ID button's dark chip with the ink's icon (the keeper, 2026-12-11; it was the
       * section headings' orange, build/markup.html `data-help-button`): it says nothing about the connection, which the price
       * pill says (`routePillVals`). It is on the money card's left; across from it, on the right, home's card button (21-render-values.js `homeCardGo`). */
      hcFox: this.HC_FOX,
      helpOpen: () => this.hcOpen(),
      hcClose: () => this.hcClose(),
      hcGreeting: hc.lines.length === 0,
      hcStarters: hc.lines.length === 0 ? this.HC_STARTERS.map(q => ({ q, tap: () => this.hcAsk(q, 'starter') })) : [],
      /* The keeper, 2026-12-10: under the first questions, always last, one red-outlined chip, "Money missing? Tap here."
       * It asks nothing: no question is sent. It starts FIND LOST MONEY in the chat (26x-help-flows.js `hxFindStart`). */
      hcLostShown: hc.lines.length === 0,
      hcLostText: _tx('Money missing? Tap here.'),
      hcLostTap: () => this.hcLostMoney(),
      /* The keeper, 2026-12-10, second chip: "Report a problem", just above the red one (so money missing stays last), outlined
       * in the app's own orange (the FOXY accent, #E8622A: 6.2:1 on black, 3.4:1 on white). REPORT A PROBLEM in the chat,
       * its report marked from: chat. Nothing is sent until the person sends their report. */
      hcReportShown: hc.lines.length === 0 && !!(window.FoxyWallet && window.FoxyWallet.problemBuild),
      hcReportText: _tx('Report a problem'),
      hcReportTap: () => this.hcReportProblem(),
      // (Build 34) the help threads kept on this phone, where they began, among this run's lines (26x-help-flows.js `hxLines`)
      // (read only while the sheet is up: a closed chat draws nothing, and reads no store)
      hcLines: !hc.open ? [] : this.hxLines ? this.hxLines(hc.lines, hc.busy) : hc.lines.map((l, i) => {
        const showChips = (i === last || l.keep) && Array.isArray(l.chips) && l.chips.length > 0;
        const chips = showChips ? l.chips.map((c) => ({
          label: c.label, sub: c.sub || '', tap: c.tap,
          edge: c.red ? 'var(--bad)' : c.orange ? '#E8622A' : c.go ? 'var(--acc)' : 'rgba(var(--ink-rgb),.28)',
          bg: c.go ? 'rgba(var(--acc-rgb,232,98,42),.16)' : 'transparent',
        })) : [];
        return {
          text: l.text,
          style: l.who === 'you' ? bubbleYou : bubbleFoxy,
          standIn: !!l.standIn,
          standInText: l.why || '',
          next: (i === last && !hc.busy && l.next) ? l.next.map((q) => ({ q, tap: () => this.hcAsk(q, 'choice') })) : [],
          chips,
          hasChips: chips.length > 0,
        };
      }),
      /* (the keeper, 2026-12-11) the wheel: FOXY's next bubble while the chat waits on a help flow (`hc.wait` a flow's check,
       * a report or a take back, 26x-help-flows.js `hxWaitOn`; a team request's answer being made), gone when the answer comes. */
      hcWheel: !!hc.open && (!!hc.busy || !!hc.wait || !!(this.hxBuilding && this.hxBuilding())),
      hcWheelSay: (!!hc.open && (!!hc.busy || !!hc.wait || !!(this.hxBuilding && this.hxBuilding()))) ? _tx('Checking…') : '',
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
   *   mintDown (a mint not answering)           MINT NOT ANSWERING, the app's own words for it (11-mint-risk.js)
   *   offline, cannot                           OFFLINE, in the banner's amber ink
   *   exposed                                   IP ADDRESS EXPOSED, the banner's own words, in the app's red
   *   securing, offline, cannot, on a Wi-Fi       SIGN IN TO WI-FI, in the same amber (the route's `captive`, which only Android
   *                                              sends: its system says the Wi-Fi wants a sign-in), until the app is connected
   *
   * Money pending with the mint is never hidden by it: the state and the held amount share the pill
   * ("OFFLINE · $ 3.20 PENDING", `heldPill`'s words). A state's tap is the shield's old tap (`torBanner`): the connection
   * card, or offline the way back (RETRY). */
  /* Does the Wi-Fi want a sign-in, with the app not connected yet? The route's `captive` (the platform's own flag, sent only by
   * Android) over a state in which no route is open: connecting, offline or Tor stopped. Once Tor is up, or with a mint being
   * switched to, the Wi-Fi has plainly let traffic through and the words would be stale. */
  captiveNow() {
    const W = window.FoxyWallet;
    const p = (W && W.privacy) ? W.privacy() : null;
    // Tor up (circuits being rebuilt, or kept offline) means traffic is flowing: a flag Android has not cleared yet is stale
    if (!p || !p.captive || p.tor === 'up') return false;
    const st = this.shieldVals().shieldState;
    return st === 'securing' || st === 'offline' || st === 'cannot';
  }

  captiveCard() {
    this.blockedCard('torConnection', {
      tone: 'warn',
      title: 'SIGN IN TO WI-FI',
      reason: 'This Wi-Fi may need you to sign in. Open your browser.',
      chip: 'SIGN IN TO WI-FI',
    });
  }

  routePillVals(v) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const isRtl = !!(typeof window !== 'undefined' && window.FoxyI18n && window.FoxyI18n.isRtl && window.FoxyI18n.isRtl());
    const st = this.shieldVals().shieldState;
    const word = this.captiveNow() ? 'SIGN IN TO WI-FI'
      : (st === 'securing' || st === 'mint') ? 'CONNECTING'
      : st === 'mintDown' ? 'MINT NOT ANSWERING'
      : (st === 'offline' || st === 'cannot') ? 'OFFLINE'
      : st === 'exposed' ? 'IP ADDRESS EXPOSED' : '';
    if (!word) return { routeState: st, deltaTap: v.toggleRange };
    const held = this.heldPill ? String(this.heldPill() || '') : '';
    const wordTx = _tx(word);
    let deltaText = wordTx;
    if (held) {
      const shortHeld = held.replace(/ with the mint$/i, '').toUpperCase();
      const heldTx = _tx(shortHeld);
      // (an amount the translator already isolated, foxy-i18n.js `fmt`, is not isolated twice)
      const iso = (s) => (isRtl && !/[\u2066\u2068]/.test(s) ? s.replace(/([+\-\u2212]?(?:\$|₿)\s*[\d,.]+(?:\s*(?:SATS?|USD|BTC))?)/gi, '\u2066$1\u2069') : s);
      deltaText = wordTx + ' \u00b7 ' + iso(heldTx);
    }
    return {
      routeState: st,
      deltaShown: true,
      deltaText,
      deltaInk: (word === 'OFFLINE' || word === 'SIGN IN TO WI-FI') ? '#E6D8A8' : word === 'IP ADDRESS EXPOSED' ? 'var(--bad)'
        : word === 'MINT NOT ANSWERING' ? '#E6D8A8' : 'rgba(var(--ink-rgb),.62)',
      // the sign-in word's tap opens its own card: the shield's would try Tor again, which cannot work until the person has signed in
      deltaTap: word === 'SIGN IN TO WI-FI' ? () => this.captiveCard()
        : () => { if (v && typeof v.torBanner === 'function') v.torBanner(); },
    };
  }
