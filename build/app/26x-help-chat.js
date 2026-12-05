  /* ---- ASK FOXY: the website's help chat, in the app (PROTOTYPE, branch b31/help-chat-proto) ------------------------
   *
   * The keeper, 2026-11-24: the ? on the money card (where the shield was; the connection is said by the price pill now,
   * `routePillVals`) and the menu's ASK FOXY button (one of the six at its top since 2026-12-04) open one sheet over home, the chat as getfoxy.io has it: FOXY's head, the
   * greeting, the five first questions, a box and SEND, the round X at the top left to put it away (the keeper's v2,
   * 2026-11-24). The conversation is kept in memory while the app runs and begins again at the next launch; nothing of
   * it is written to the phone's store.
   *
   * What goes out: the question's own words (as shown, translated or not); `from` ('starter' for a first question,
   * 'choice' for a suggestion under an answer); `lang`, the app's language as FoxyI18n names it ('en', 'es', 'pt-BR',
   * 'zh-Hans'…), always; and `pick`, only when a listed question was pressed, never for typed words: 'en:' and the first
   * question's English text (its HC_STARTERS key, not the words shown), or 'k:' and the key the server gave for that
   * suggestion (`nextKeys`; none given, no `pick`), so the server knows its own stored question in any language. All of it
   * POSTed to getfoxy.io's /api/chat/ask through the wallet's own road (`nativeRequest`, the `mintRequest` bridge action: Tor, on a circuit of
   * the question's own, shared only with its puzzle, never a mint's; never while the route is closed or WORK OFFLINE is
   * chosen). No history, no wallet data, no balance, no ID. An email typed is sent as
   * [email]; recovery words, a token, an invoice, an LNURL or a key is not sent at all, and not shown (`hcRefuse`). The server's puzzle (a 428 with need 'pow') is solved here,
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
    this.hcSet({ open: true });
    setTimeout(() => this.hcScroll(), 30);
  }

  /* Closed, or Foxy put away (07-history-tokens-mints.js `putAway`): the question under way stops where it is, its puzzle
   * and its post with it (`hcGen`). */
  hcClose() { this.hcStop(); this.hcSet({ open: false }); }

  hcStop() {
    this._hcGen = (this._hcGen || 0) + 1;
    // the stopped question's own clock goes with it: it can say nothing about a later one
    clearTimeout(this._hcTimer);
    this._hcTimer = null;
    if (this.hcNow().busy) this.hcSet({ busy: false, status: '' });
  }

  // A circuit for one question and its puzzle: the challenge and its answer leave by one exit; nothing else does.
  hcCircuit() {
    const b = new Uint8Array(16);
    (window.crypto || /** @type {any} */ (window).msCrypto).getRandomValues(b);
    return Array.from(b, x => ('0' + x.toString(16)).slice(-2)).join('');
  }

  hcScroll() {
    const el = this._hcList;
    if (el) { try { el.scrollTop = el.scrollHeight; } catch (e) { /* gone */ } }
  }

  hcAdd(line) {
    this.hcSet(h => ({ lines: h.lines.concat([line]) }));
    setTimeout(() => this.hcScroll(), 30);
  }

  /* What must never leave in a question, caught here before anything is drawn or sent: the chat server's own patterns
   * (FoxyChat src/secrets.js: a Cashu token, a Nostr secret, an extended private key, twelve or more recovery words in a
   * row, a word known by its first four letters as wallets and plates keep them), and the money a question here might
   * hold: an invoice, a payment request, an LNURL, an encrypted Nostr key. Not a 64-character hex string (a payment hash,
   * a transaction id) and not a BOLT12 offer (lno1), which are public. */
  hcRefuse(text) {
    const t = String(text || '');
    if (/\bcashu[AB][A-Za-z0-9_\-+/=]{20,}/.test(t) || /\b(?:creq[AB]|CREQB1|creqb1)[A-Za-z0-9_\-+/=]{20,}/.test(t)
      || /\bnsec1[02-9ac-hj-np-z]{20,}/i.test(t) || /\bncryptsec1[02-9ac-hj-np-z]{20,}/i.test(t)
      || /\b[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{50,}/i.test(t)
      || /\bln(bc|tb|bcrt)[0-9a-z]{30,}/i.test(t) || /\blnurl1[02-9ac-hj-np-z]{20,}/i.test(t)) return true;
    return this.hcWordRun(t) >= 12;
  }

  /* The English recovery list, the 2,048 words of Foxy/Keychain/bip39-english.txt (tests/help-chat.js holds the two the
   * same). The page has no word list module of its own (the words are made and checked on the phone, 06-wallet-boot-and-restore.js), and
   * a list of words is no part of any wallet: it is here only so a question holding a phrase is never sent. */
  HC_WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve acid acoustic acquire across act action actor actress actual adapt add addict address adjust admit adult advance advice aerobic affair afford afraid again age agent agree ahead aim air airport aisle alarm album alcohol alert alien all alley allow almost alone alpha already also alter always amateur amazing among amount amused analyst anchor ancient anger angle angry animal ankle announce annual another answer antenna antique anxiety any apart apology appear apple approve april arch arctic area arena argue arm armed armor army around arrange arrest arrive arrow art artefact artist artwork ask aspect assault asset assist assume asthma athlete atom attack attend attitude attract auction audit august aunt author auto autumn average avocado avoid awake aware away awesome awful awkward axis baby bachelor bacon badge bag balance balcony ball bamboo banana banner bar barely bargain barrel base basic basket battle beach bean beauty because become beef before begin behave behind believe below belt bench benefit best betray better between beyond bicycle bid bike bind biology bird birth bitter black blade blame blanket blast bleak bless blind blood blossom blouse blue blur blush board boat body boil bomb bone bonus book boost border boring borrow boss bottom bounce box boy bracket brain brand brass brave bread breeze brick bridge brief bright bring brisk broccoli broken bronze broom brother brown brush bubble buddy budget buffalo build bulb bulk bullet bundle bunker burden burger burst bus business busy butter buyer buzz cabbage cabin cable cactus cage cake call calm camera camp can canal cancel candy cannon canoe canvas canyon capable capital captain car carbon card cargo carpet carry cart case cash casino castle casual cat catalog catch category cattle caught cause caution cave ceiling celery cement census century cereal certain chair chalk champion change chaos chapter charge chase chat cheap check cheese chef cherry chest chicken chief child chimney choice choose chronic chuckle chunk churn cigar cinnamon circle citizen city civil claim clap clarify claw clay clean clerk clever click client cliff climb clinic clip clock clog close cloth cloud clown club clump cluster clutch coach coast coconut code coffee coil coin collect color column combine come comfort comic common company concert conduct confirm congress connect consider control convince cook cool copper copy coral core corn correct cost cotton couch country couple course cousin cover coyote crack cradle craft cram crane crash crater crawl crazy cream credit creek crew cricket crime crisp critic crop cross crouch crowd crucial cruel cruise crumble crunch crush cry crystal cube culture cup cupboard curious current curtain curve cushion custom cute cycle dad damage damp dance danger daring dash daughter dawn day deal debate debris decade december decide decline decorate decrease deer defense define defy degree delay deliver demand demise denial dentist deny depart depend deposit depth deputy derive describe desert design desk despair destroy detail detect develop device devote diagram dial diamond diary dice diesel diet differ digital dignity dilemma dinner dinosaur direct dirt disagree discover disease dish dismiss disorder display distance divert divide divorce dizzy doctor document dog doll dolphin domain donate donkey donor door dose double dove draft dragon drama drastic draw dream dress drift drill drink drip drive drop drum dry duck dumb dune during dust dutch duty dwarf dynamic eager eagle early earn earth easily east easy echo ecology economy edge edit educate effort egg eight either elbow elder electric elegant element elephant elevator elite else embark embody embrace emerge emotion employ empower empty enable enact end endless endorse enemy energy enforce engage engine enhance enjoy enlist enough enrich enroll ensure enter entire entry envelope episode equal equip era erase erode erosion error erupt escape essay essence estate eternal ethics evidence evil evoke evolve exact example excess exchange excite exclude excuse execute exercise exhaust exhibit exile exist exit exotic expand expect expire explain expose express extend extra eye eyebrow fabric face faculty fade faint faith fall false fame family famous fan fancy fantasy farm fashion fat fatal father fatigue fault favorite feature february federal fee feed feel female fence festival fetch fever few fiber fiction field figure file film filter final find fine finger finish fire firm first fiscal fish fit fitness fix flag flame flash flat flavor flee flight flip float flock floor flower fluid flush fly foam focus fog foil fold follow food foot force forest forget fork fortune forum forward fossil foster found fox fragile frame frequent fresh friend fringe frog front frost frown frozen fruit fuel fun funny furnace fury future gadget gain galaxy gallery game gap garage garbage garden garlic garment gas gasp gate gather gauge gaze general genius genre gentle genuine gesture ghost giant gift giggle ginger giraffe girl give glad glance glare glass glide glimpse globe gloom glory glove glow glue goat goddess gold good goose gorilla gospel gossip govern gown grab grace grain grant grape grass gravity great green grid grief grit grocery group grow grunt guard guess guide guilt guitar gun gym habit hair half hammer hamster hand happy harbor hard harsh harvest hat have hawk hazard head health heart heavy hedgehog height hello helmet help hen hero hidden high hill hint hip hire history hobby hockey hold hole holiday hollow home honey hood hope horn horror horse hospital host hotel hour hover hub huge human humble humor hundred hungry hunt hurdle hurry hurt husband hybrid ice icon idea identify idle ignore ill illegal illness image imitate immense immune impact impose improve impulse inch include income increase index indicate indoor industry infant inflict inform inhale inherit initial inject injury inmate inner innocent input inquiry insane insect inside inspire install intact interest into invest invite involve iron island isolate issue item ivory jacket jaguar jar jazz jealous jeans jelly jewel job join joke journey joy judge juice jump jungle junior junk just kangaroo keen keep ketchup key kick kid kidney kind kingdom kiss kit kitchen kite kitten kiwi knee knife knock know lab label labor ladder lady lake lamp language laptop large later latin laugh laundry lava law lawn lawsuit layer lazy leader leaf learn leave lecture left leg legal legend leisure lemon lend length lens leopard lesson letter level liar liberty library license life lift light like limb limit link lion liquid list little live lizard load loan lobster local lock logic lonely long loop lottery loud lounge love loyal lucky luggage lumber lunar lunch luxury lyrics machine mad magic magnet maid mail main major make mammal man manage mandate mango mansion manual maple marble march margin marine market marriage mask mass master match material math matrix matter maximum maze meadow mean measure meat mechanic medal media melody melt member memory mention menu mercy merge merit merry mesh message metal method middle midnight milk million mimic mind minimum minor minute miracle mirror misery miss mistake mix mixed mixture mobile model modify mom moment monitor monkey monster month moon moral more morning mosquito mother motion motor mountain mouse move movie much muffin mule multiply muscle museum mushroom music must mutual myself mystery myth naive name napkin narrow nasty nation nature near neck need negative neglect neither nephew nerve nest net network neutral never news next nice night noble noise nominee noodle normal north nose notable note nothing notice novel now nuclear number nurse nut oak obey object oblige obscure observe obtain obvious occur ocean october odor off offer office often oil okay old olive olympic omit once one onion online only open opera opinion oppose option orange orbit orchard order ordinary organ orient original orphan ostrich other outdoor outer output outside oval oven over own owner oxygen oyster ozone pact paddle page pair palace palm panda panel panic panther paper parade parent park parrot party pass patch path patient patrol pattern pause pave payment peace peanut pear peasant pelican pen penalty pencil people pepper perfect permit person pet phone photo phrase physical piano picnic picture piece pig pigeon pill pilot pink pioneer pipe pistol pitch pizza place planet plastic plate play please pledge pluck plug plunge poem poet point polar pole police pond pony pool popular portion position possible post potato pottery poverty powder power practice praise predict prefer prepare present pretty prevent price pride primary print priority prison private prize problem process produce profit program project promote proof property prosper protect proud provide public pudding pull pulp pulse pumpkin punch pupil puppy purchase purity purpose purse push put puzzle pyramid quality quantum quarter question quick quit quiz quote rabbit raccoon race rack radar radio rail rain raise rally ramp ranch random range rapid rare rate rather raven raw razor ready real reason rebel rebuild recall receive recipe record recycle reduce reflect reform refuse region regret regular reject relax release relief rely remain remember remind remove render renew rent reopen repair repeat replace report require rescue resemble resist resource response result retire retreat return reunion reveal review reward rhythm rib ribbon rice rich ride ridge rifle right rigid ring riot ripple risk ritual rival river road roast robot robust rocket romance roof rookie room rose rotate rough round route royal rubber rude rug rule run runway rural sad saddle sadness safe sail salad salmon salon salt salute same sample sand satisfy satoshi sauce sausage save say scale scan scare scatter scene scheme school science scissors scorpion scout scrap screen script scrub sea search season seat second secret section security seed seek segment select sell seminar senior sense sentence series service session settle setup seven shadow shaft shallow share shed shell sheriff shield shift shine ship shiver shock shoe shoot shop short shoulder shove shrimp shrug shuffle shy sibling sick side siege sight sign silent silk silly silver similar simple since sing siren sister situate six size skate sketch ski skill skin skirt skull slab slam sleep slender slice slide slight slim slogan slot slow slush small smart smile smoke smooth snack snake snap sniff snow soap soccer social sock soda soft solar soldier solid solution solve someone song soon sorry sort soul sound soup source south space spare spatial spawn speak special speed spell spend sphere spice spider spike spin spirit split spoil sponsor spoon sport spot spray spread spring spy square squeeze squirrel stable stadium staff stage stairs stamp stand start state stay steak steel stem step stereo stick still sting stock stomach stone stool story stove strategy street strike strong struggle student stuff stumble style subject submit subway success such sudden suffer sugar suggest suit summer sun sunny sunset super supply supreme sure surface surge surprise surround survey suspect sustain swallow swamp swap swarm swear sweet swift swim swing switch sword symbol symptom syrup system table tackle tag tail talent talk tank tape target task taste tattoo taxi teach team tell ten tenant tennis tent term test text thank that theme then theory there they thing this thought three thrive throw thumb thunder ticket tide tiger tilt timber time tiny tip tired tissue title toast tobacco today toddler toe together toilet token tomato tomorrow tone tongue tonight tool tooth top topic topple torch tornado tortoise toss total tourist toward tower town toy track trade traffic tragic train transfer trap trash travel tray treat tree trend trial tribe trick trigger trim trip trophy trouble truck true truly trumpet trust truth try tube tuition tumble tuna tunnel turkey turn turtle twelve twenty twice twin twist two type typical ugly umbrella unable unaware uncle uncover under undo unfair unfold unhappy uniform unique unit universe unknown unlock until unusual unveil update upgrade uphold upon upper upset urban urge usage use used useful useless usual utility vacant vacuum vague valid valley valve van vanish vapor various vast vault vehicle velvet vendor venture venue verb verify version very vessel veteran viable vibrant vicious victory video view village vintage violin virtual virus visa visit visual vital vivid vocal voice void volcano volume vote voyage wage wagon wait walk wall walnut want warfare warm warrior wash wasp waste water wave way wealth weapon wear weasel weather web wedding weekend weird welcome west wet whale what wheat wheel when where whip whisper wide width wife wild will win window wine wing wink winner winter wire wisdom wise wish witness wolf woman wonder wood wool word work world worry worth wrap wreck wrestle wrist write wrong yard year yellow you young youth zebra zero zone zoo';

  /* The longest run of recovery-list words, as the chat server counts it (FoxyChat src/secrets.js `longestWordRun`: a word
   * known by its first four letters counts). And a phrase broken by one word not on the list ("six words and six words"):
   * there, only words spelt exactly as the list has them count, so an ordinary sentence the four-letter rule reads as
   * list words ("store recovery words, paper, steel, password manager…") is not taken for one. */
  hcWordRun(text) {
    if (!this._hcWords) {
      const list = this.HC_WORDS.split(' ');
      this._hcWords = new Set(list);
      this._hcPre = new Set(list.map(w => w.slice(0, 4)));
    }
    const words = String(text).toLowerCase().split(/[^a-z]+/).filter(Boolean);
    const loose = words.map(w => this._hcWords.has(w) || (w.length >= 4 && w.length <= 9 && this._hcPre.has(w.slice(0, 4))));
    const exact = words.map(w => this._hcWords.has(w));
    let best = 0, run = 0;
    loose.forEach(m => { run = m ? run + 1 : 0; if (run > best) best = run; });
    for (let i = 0; i < exact.length; i++) {
      if (!exact[i]) continue;
      let n = 0, gap = false;
      for (let k = i; k < exact.length; k++) {
        if (exact[k]) { n += 1; continue; }
        if (gap) break;
        gap = true;
      }
      if (n > best) best = n;
    }
    return best;
  }

  /* A phrase split over questions: the last question read with the ones before it in this run of the app (kept in
   * memory only, `sent`, the last three asked), as the server reads a conversation's history (`holdsSplitSecret`). */
  hcRefuseWithEarlier(text) {
    if (this.hcRefuse(text)) return true;
    const earlier = (this.hcNow().sent || []).slice(-3);
    return earlier.length > 0 && this.hcWordRun(earlier.concat([text]).join(' ')) >= 12;
  }

  HC_REFUSED = "That looks like recovery words, a key or money. I didn't show it or send it anywhere. Never share your words, "
    + 'keys or tokens with anyone, here included.';
  HC_ANSWER_MAX = 8192;

  /* One question, numbered (`_hcGen`): a newer question, closing the chat, Foxy put away or the time running out stops
   * this one's puzzle and its post, and whatever comes back for it after that is dropped. */
  hcAsk(question, from, key) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const hasOwn = Object.prototype.hasOwnProperty;
    const hc = this.hcNow();
    const raw = String(question || '').trim().slice(0, 600);
    const starterCanon = (from === 'starter' && hasOwn.call(this.HC_STORED, raw)) ? raw : '';
    const shown = String(starterCanon ? _tx(starterCanon) : raw).trim().slice(0, 600);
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
    // every email address, but ours, leaves as [email] (the website's rule)
    const sent = shown.replace(/[^\s@<>()"']+@[^\s@<>()"']+\.[a-z]{2,}/gi, m => m.toLowerCase() === 'hello@getfoxy.io' ? m : '[email]');
    this._hcGen = (this._hcGen || 0) + 1;
    const gen = this._hcGen;
    const job = { alive: () => this._hcGen === gen, posted: false };
    // which listed question was pressed (`pick`, the comment at the top): a first question by its English text, a
    // suggestion by the server's own key; typed words, or a suggestion with no key, by nothing
    const pick = starterCanon ? 'en:' + starterCanon : (from === 'choice' && this.hcKeyOk(key) ? 'k:' + key : '');
    this.hcSet({ busy: true, status: _tx('Thinking\u2026') });
    let timer = null;
    let mine = false;
    const timeout = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), this.HC_TIMEOUT_MS); });
    this._hcTimer = timer;
    Promise.race([this.hcSend(sent, from, job, pick), timeout]).then((data) => {
      if (!job.alive()) return;
      mine = true;
      if (data && data.answer) {
        if (typeof data.freeLeft === 'number') this.hcSet({ freeLeft: data.freeLeft });
        /* `nextKeys`, one per `next`, kept with its suggestion: only when the list is as long as `next`, and only a plain
         * string of at most 200 characters (`hcKeyOk`); any other is no key, and its suggestion is sent with no `pick` */
        const keys = (Array.isArray(data.next) && Array.isArray(data.nextKeys) && data.nextKeys.length === data.next.length) ? data.nextKeys : null;
        const shownNext = Array.isArray(data.next) ? data.next.map((q, i) => ({ q, k: keys && this.hcKeyOk(keys[i]) ? keys[i] : '' }))
          .filter(o => typeof o.q === 'string' && o.q.trim()).slice(0, 3) : [];
        const next = shownNext.map(o => o.q.slice(0, 200));
        const nextKeys = shownNext.map(o => o.k);
        this.hcAdd({ who: 'foxy', text: String(data.answer).slice(0, this.HC_ANSWER_MAX), next, nextKeys });
      } else {
        const errMsg = (data && typeof data.error === 'string' && data.error) ? data.error : _tx('The chat could not answer just now. Try again in a minute.');
        this.hcAdd({ who: 'foxy', text: String(errMsg).slice(0, 600) });
      }
    }, (e) => {
      // a question already stopped (closed, put away, a newer one) says nothing more, its time-out included
      if (!job.alive()) return;
      mine = true;
      const posted = job.posted;
      // the time is up: nothing more goes out for this question
      this._hcGen += 1;
      /* Asked and not answered in time: the question did go, so the words are not "not reached". Otherwise it never left
       * the phone, and a first question has its stored answer. */
      const timedOut = !!(e && e.message === 'timeout');
      if (posted && timedOut) {
        this.hcAdd({ who: 'foxy', text: _tx('No answer came back in time. Try again in a minute.') });
        return;
      }
      // sent and failed (a 5xx, no connection): the chat did not answer; never sent: it was not reached
      const why = _tx(posted ? 'STORED ANSWER \u00b7 THE CHAT DID NOT ANSWER' : 'STORED ANSWER \u00b7 THE CHAT WAS NOT REACHED');
      const canonKey = starterCanon
        || (hasOwn.call(this.HC_STORED, shown) ? shown : (this.HC_STARTERS.find(k => _tx(k) === shown) || ''));
      const stored = canonKey ? this.HC_STORED[canonKey] : '';
      this.hcAdd(stored
        ? { who: 'foxy', text: _tx(stored), standIn: true, why }
        : { who: 'foxy', text: _tx(posted ? 'The chat could not answer just now. Try again in a minute.'
          : "I can't reach the chat right now. Try again once Foxy is connected."), standIn: !posted, why });
    }).then(() => {
      clearTimeout(timer);
      if (this._hcTimer === timer) this._hcTimer = null;
      if (mine) this.hcSet({ busy: false, status: '' });
    });
  }

  // a suggestion's key, as the server gave it: opaque, never read, never shown; a plain string, 1 to 200 characters
  hcKeyOk(k) { return typeof k === 'string' && k.length > 0 && k.length <= 200; }

  // the app's language as its own engine names it (Web/foxy-i18n.js `lang`): 'en' when there is none or it is odd
  hcLang() {
    const I = typeof window !== 'undefined' ? window.FoxyI18n : null;
    let l = '';
    try { l = I && typeof I.lang === 'function' ? I.lang() : ''; } catch (e) { l = ''; }
    return (typeof l === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(l) && l.length <= 20) ? l : 'en';
  }

  HC_TIMEOUT_MS = 45000;
  HC_BUSY_PAUSE_MS = 1500;

  /* One question to the live chat. Resolves the server's JSON (an answer, or its own words for a refusal); rejects when
   * there was no answer at all (no route, no bridge, a 5xx, the job stopped), which is when the stored answers stand in.
   * The route is asked before anything and again just before the post: WORK OFFLINE chosen, or the route turned
   * unprotected, while the puzzle was being solved, and nothing goes. */
  hcSend(question, from, job, pick) {
    const W = window.FoxyWallet;
    const j = job || { alive: () => true, posted: false };
    if (!W || typeof W.nativeRequest !== 'function') return Promise.reject(new Error('no bridge'));
    const routeOpen = () => (typeof W.routeOpen === 'function' ? !!W.routeOpen() : !!(W.privacy && W.privacy().tor === 'up'));
    const unprotected = () => !!(W.privacy && W.privacy().unprotected);
    if (!routeOpen()) return Promise.reject(new Error('no route'));
    const wasUnprotected = unprotected();
    const circuit = this.hcCircuit();
    const body = { question };
    if (from) body.from = from;
    body.lang = this.hcLang();
    if (typeof pick === 'string' && pick) body.pick = pick;
    const ask = (pow) => {
      if (!j.alive()) return Promise.reject(new Error('stopped'));
      if (!routeOpen() || unprotected() !== wasUnprotected) return Promise.reject(new Error('route changed'));
      j.posted = true;
      return W.nativeRequest({
        endpoint: this.HC_BASE + '/api/chat/ask', method: 'POST', headers: { 'Content-Type': 'application/json' },
        requestBody: pow ? Object.assign({ pow }, body) : body, foxyCircuit: circuit, foxyText: true, foxyNoPace: true,
        // a 429 is not asked again by the wallet: the chat decides (below)
        foxyKeepCircuit: true,
      }).then(raw => JSON.parse(String(raw || '{}').slice(0, 65536)), (e) => {
        if (e && e.status === 428 && e.body && e.body.need === 'pow' && !pow) return this.hcPuzzle(circuit, j).then(ask);
        /* Turned away (429): asked once more, on this circuit (its puzzle is tied to its exit), after a pause, and only
         * if the question is still wanted and the route still open (`ask` checks both again before it posts). */
        if (e && e.status === 429 && !j.retried) {
          j.retried = true;
          return new Promise(go => setTimeout(go, this.HC_BUSY_PAUSE_MS)).then(() => ask(pow));
        }
        // a server that failed is no answer: the stored answers stand in
        if (e && typeof e.status === 'number' && e.status >= 500) throw e;
        if (e && typeof e.status === 'number' && e.status > 0) return Object.assign({ error: '' }, e.body || {});
        throw e;
      });
    };
    return this.hcNow().freeLeft === 0 ? this.hcPuzzle(circuit, j).then(ask) : ask(null);
  }

  hcPuzzle(circuit, job) {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const W = window.FoxyWallet;
    if (!job.alive()) return Promise.reject(new Error('stopped'));
    this.hcSet({ status: _tx('Working out a small puzzle so the chat stays free\u2026') });
    return W.nativeRequest({ endpoint: this.HC_BASE + '/api/chat/challenge', method: 'GET',
      foxyCircuit: circuit, foxyText: true, foxyNoPace: true, foxyKeepCircuit: true })
      .then(raw => JSON.parse(String(raw || '{}').slice(0, 4096)))
      .then(c => this.hcSolve(String(c.challenge || ''), Number(c.difficulty) || 20, job.alive)
        .then(nonce => { if (job.alive()) this.hcSet({ status: _tx('Thinking\u2026') }); return { challenge: c.challenge, nonce }; }));
  }

  /* The website's puzzle (FoxyChat public/pow.js): a decimal nonce such that SHA-256 of the challenge's hex followed by
   * the nonce starts with `difficulty` zero bits. One 64-byte block a try; 20,000 tries a slice, then the screen. */
  hcSolve(challenge, difficulty, alive) {
    const live = typeof alive === 'function' ? alive : () => true;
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
      // at most 24 bits (about 17 million tries): more is a server asking a phone for minutes of work, refused
      if (!/^[0-9a-f]{16,40}$/.test(challenge) || !(difficulty > 0 && difficulty <= this.HC_MAX_BITS)) { no(new Error('puzzle')); return; }
      let nonce = 0;
      const slice = () => {
        if (!live()) { no(new Error('stopped')); return; }
        const end = nonce + 20000;
        for (; nonce < end; nonce++) if (first(challenge + nonce) >= difficulty) { ok(String(nonce)); return; }
        if (nonce > 2 ** (this.HC_MAX_BITS + 4)) { no(new Error('puzzle')); return; }
        setTimeout(slice, 0);
      };
      slice();
    });
  }

  HC_MAX_BITS = 24;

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
        standInText: l.why || _tx('STORED ANSWER \u00b7 THE CHAT WAS NOT REACHED'),
        next: (i === last && !hc.busy && l.next) ? l.next.map((q, k) => ({ q, tap: () => this.hcAsk(q, 'choice', (l.nextKeys || [])[k]) })) : [],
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
