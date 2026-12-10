  /* ---- Recovery words are never sent (Build 33; `wordsHeld` below) -----------------------------------------------------
   *
   * The English recovery list, the 2,048 words of Foxy/Keychain/bip39-english.txt (tests/report-problem.js holds the two
   * the same). The page makes and checks no words (that is the phone's): this list is here only so a report or a help
   * chat question holding a phrase is never sent, whichever screen made it. Split into its set the first time it is
   * needed. */
  var PROBLEM_WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve '
    + 'acid acoustic acquire across act action actor actress actual adapt add addict address adjust admit adult '
    + 'advance advice aerobic affair afford afraid again age agent agree ahead aim air airport aisle alarm album '
    + 'alcohol alert alien all alley allow almost alone alpha already also alter always amateur amazing among amount '
    + 'amused analyst anchor ancient anger angle angry animal ankle announce annual another answer antenna antique '
    + 'anxiety any apart apology appear apple approve april arch arctic area arena argue arm armed armor army around '
    + 'arrange arrest arrive arrow art artefact artist artwork ask aspect assault asset assist assume asthma athlete '
    + 'atom attack attend attitude attract auction audit august aunt author auto autumn average avocado avoid awake '
    + 'aware away awesome awful awkward axis baby bachelor bacon badge bag balance balcony ball bamboo banana banner '
    + 'bar barely bargain barrel base basic basket battle beach bean beauty because become beef before begin behave '
    + 'behind believe below belt bench benefit best betray better between beyond bicycle bid bike bind biology bird '
    + 'birth bitter black blade blame blanket blast bleak bless blind blood blossom blouse blue blur blush board boat '
    + 'body boil bomb bone bonus book boost border boring borrow boss bottom bounce box boy bracket brain brand brass '
    + 'brave bread breeze brick bridge brief bright bring brisk broccoli broken bronze broom brother brown brush '
    + 'bubble buddy budget buffalo build bulb bulk bullet bundle bunker burden burger burst bus business busy butter '
    + 'buyer buzz cabbage cabin cable cactus cage cake call calm camera camp can canal cancel candy cannon canoe '
    + 'canvas canyon capable capital captain car carbon card cargo carpet carry cart case cash casino castle casual '
    + 'cat catalog catch category cattle caught cause caution cave ceiling celery cement census century cereal '
    + 'certain chair chalk champion change chaos chapter charge chase chat cheap check cheese chef cherry chest '
    + 'chicken chief child chimney choice choose chronic chuckle chunk churn cigar cinnamon circle citizen city civil '
    + 'claim clap clarify claw clay clean clerk clever click client cliff climb clinic clip clock clog close cloth '
    + 'cloud clown club clump cluster clutch coach coast coconut code coffee coil coin collect color column combine '
    + 'come comfort comic common company concert conduct confirm congress connect consider control convince cook cool '
    + 'copper copy coral core corn correct cost cotton couch country couple course cousin cover coyote crack cradle '
    + 'craft cram crane crash crater crawl crazy cream credit creek crew cricket crime crisp critic crop cross crouch '
    + 'crowd crucial cruel cruise crumble crunch crush cry crystal cube culture cup cupboard curious current curtain '
    + 'curve cushion custom cute cycle dad damage damp dance danger daring dash daughter dawn day deal debate debris '
    + 'decade december decide decline decorate decrease deer defense define defy degree delay deliver demand demise '
    + 'denial dentist deny depart depend deposit depth deputy derive describe desert design desk despair destroy '
    + 'detail detect develop device devote diagram dial diamond diary dice diesel diet differ digital dignity dilemma '
    + 'dinner dinosaur direct dirt disagree discover disease dish dismiss disorder display distance divert divide '
    + 'divorce dizzy doctor document dog doll dolphin domain donate donkey donor door dose double dove draft dragon '
    + 'drama drastic draw dream dress drift drill drink drip drive drop drum dry duck dumb dune during dust dutch '
    + 'duty dwarf dynamic eager eagle early earn earth easily east easy echo ecology economy edge edit educate effort '
    + 'egg eight either elbow elder electric elegant element elephant elevator elite else embark embody embrace '
    + 'emerge emotion employ empower empty enable enact end endless endorse enemy energy enforce engage engine '
    + 'enhance enjoy enlist enough enrich enroll ensure enter entire entry envelope episode equal equip era erase '
    + 'erode erosion error erupt escape essay essence estate eternal ethics evidence evil evoke evolve exact example '
    + 'excess exchange excite exclude excuse execute exercise exhaust exhibit exile exist exit exotic expand expect '
    + 'expire explain expose express extend extra eye eyebrow fabric face faculty fade faint faith fall false fame '
    + 'family famous fan fancy fantasy farm fashion fat fatal father fatigue fault favorite feature february federal '
    + 'fee feed feel female fence festival fetch fever few fiber fiction field figure file film filter final find '
    + 'fine finger finish fire firm first fiscal fish fit fitness fix flag flame flash flat flavor flee flight flip '
    + 'float flock floor flower fluid flush fly foam focus fog foil fold follow food foot force forest forget fork '
    + 'fortune forum forward fossil foster found fox fragile frame frequent fresh friend fringe frog front frost '
    + 'frown frozen fruit fuel fun funny furnace fury future gadget gain galaxy gallery game gap garage garbage '
    + 'garden garlic garment gas gasp gate gather gauge gaze general genius genre gentle genuine gesture ghost giant '
    + 'gift giggle ginger giraffe girl give glad glance glare glass glide glimpse globe gloom glory glove glow glue '
    + 'goat goddess gold good goose gorilla gospel gossip govern gown grab grace grain grant grape grass gravity '
    + 'great green grid grief grit grocery group grow grunt guard guess guide guilt guitar gun gym habit hair half '
    + 'hammer hamster hand happy harbor hard harsh harvest hat have hawk hazard head health heart heavy hedgehog '
    + 'height hello helmet help hen hero hidden high hill hint hip hire history hobby hockey hold hole holiday hollow '
    + 'home honey hood hope horn horror horse hospital host hotel hour hover hub huge human humble humor hundred '
    + 'hungry hunt hurdle hurry hurt husband hybrid ice icon idea identify idle ignore ill illegal illness image '
    + 'imitate immense immune impact impose improve impulse inch include income increase index indicate indoor '
    + 'industry infant inflict inform inhale inherit initial inject injury inmate inner innocent input inquiry insane '
    + 'insect inside inspire install intact interest into invest invite involve iron island isolate issue item ivory '
    + 'jacket jaguar jar jazz jealous jeans jelly jewel job join joke journey joy judge juice jump jungle junior junk '
    + 'just kangaroo keen keep ketchup key kick kid kidney kind kingdom kiss kit kitchen kite kitten kiwi knee knife '
    + 'knock know lab label labor ladder lady lake lamp language laptop large later latin laugh laundry lava law lawn '
    + 'lawsuit layer lazy leader leaf learn leave lecture left leg legal legend leisure lemon lend length lens '
    + 'leopard lesson letter level liar liberty library license life lift light like limb limit link lion liquid list '
    + 'little live lizard load loan lobster local lock logic lonely long loop lottery loud lounge love loyal lucky '
    + 'luggage lumber lunar lunch luxury lyrics machine mad magic magnet maid mail main major make mammal man manage '
    + 'mandate mango mansion manual maple marble march margin marine market marriage mask mass master match material '
    + 'math matrix matter maximum maze meadow mean measure meat mechanic medal media melody melt member memory '
    + 'mention menu mercy merge merit merry mesh message metal method middle midnight milk million mimic mind minimum '
    + 'minor minute miracle mirror misery miss mistake mix mixed mixture mobile model modify mom moment monitor '
    + 'monkey monster month moon moral more morning mosquito mother motion motor mountain mouse move movie much '
    + 'muffin mule multiply muscle museum mushroom music must mutual myself mystery myth naive name napkin narrow '
    + 'nasty nation nature near neck need negative neglect neither nephew nerve nest net network neutral never news '
    + 'next nice night noble noise nominee noodle normal north nose notable note nothing notice novel now nuclear '
    + 'number nurse nut oak obey object oblige obscure observe obtain obvious occur ocean october odor off offer '
    + 'office often oil okay old olive olympic omit once one onion online only open opera opinion oppose option '
    + 'orange orbit orchard order ordinary organ orient original orphan ostrich other outdoor outer output outside '
    + 'oval oven over own owner oxygen oyster ozone pact paddle page pair palace palm panda panel panic panther paper '
    + 'parade parent park parrot party pass patch path patient patrol pattern pause pave payment peace peanut pear '
    + 'peasant pelican pen penalty pencil people pepper perfect permit person pet phone photo phrase physical piano '
    + 'picnic picture piece pig pigeon pill pilot pink pioneer pipe pistol pitch pizza place planet plastic plate '
    + 'play please pledge pluck plug plunge poem poet point polar pole police pond pony pool popular portion position '
    + 'possible post potato pottery poverty powder power practice praise predict prefer prepare present pretty '
    + 'prevent price pride primary print priority prison private prize problem process produce profit program project '
    + 'promote proof property prosper protect proud provide public pudding pull pulp pulse pumpkin punch pupil puppy '
    + 'purchase purity purpose purse push put puzzle pyramid quality quantum quarter question quick quit quiz quote '
    + 'rabbit raccoon race rack radar radio rail rain raise rally ramp ranch random range rapid rare rate rather '
    + 'raven raw razor ready real reason rebel rebuild recall receive recipe record recycle reduce reflect reform '
    + 'refuse region regret regular reject relax release relief rely remain remember remind remove render renew rent '
    + 'reopen repair repeat replace report require rescue resemble resist resource response result retire retreat '
    + 'return reunion reveal review reward rhythm rib ribbon rice rich ride ridge rifle right rigid ring riot ripple '
    + 'risk ritual rival river road roast robot robust rocket romance roof rookie room rose rotate rough round route '
    + 'royal rubber rude rug rule run runway rural sad saddle sadness safe sail salad salmon salon salt salute same '
    + 'sample sand satisfy satoshi sauce sausage save say scale scan scare scatter scene scheme school science '
    + 'scissors scorpion scout scrap screen script scrub sea search season seat second secret section security seed '
    + 'seek segment select sell seminar senior sense sentence series service session settle setup seven shadow shaft '
    + 'shallow share shed shell sheriff shield shift shine ship shiver shock shoe shoot shop short shoulder shove '
    + 'shrimp shrug shuffle shy sibling sick side siege sight sign silent silk silly silver similar simple since sing '
    + 'siren sister situate six size skate sketch ski skill skin skirt skull slab slam sleep slender slice slide '
    + 'slight slim slogan slot slow slush small smart smile smoke smooth snack snake snap sniff snow soap soccer '
    + 'social sock soda soft solar soldier solid solution solve someone song soon sorry sort soul sound soup source '
    + 'south space spare spatial spawn speak special speed spell spend sphere spice spider spike spin spirit split '
    + 'spoil sponsor spoon sport spot spray spread spring spy square squeeze squirrel stable stadium staff stage '
    + 'stairs stamp stand start state stay steak steel stem step stereo stick still sting stock stomach stone stool '
    + 'story stove strategy street strike strong struggle student stuff stumble style subject submit subway success '
    + 'such sudden suffer sugar suggest suit summer sun sunny sunset super supply supreme sure surface surge surprise '
    + 'surround survey suspect sustain swallow swamp swap swarm swear sweet swift swim swing switch sword symbol '
    + 'symptom syrup system table tackle tag tail talent talk tank tape target task taste tattoo taxi teach team tell '
    + 'ten tenant tennis tent term test text thank that theme then theory there they thing this thought three thrive '
    + 'throw thumb thunder ticket tide tiger tilt timber time tiny tip tired tissue title toast tobacco today toddler '
    + 'toe together toilet token tomato tomorrow tone tongue tonight tool tooth top topic topple torch tornado '
    + 'tortoise toss total tourist toward tower town toy track trade traffic tragic train transfer trap trash travel '
    + 'tray treat tree trend trial tribe trick trigger trim trip trophy trouble truck true truly trumpet trust truth '
    + 'try tube tuition tumble tuna tunnel turkey turn turtle twelve twenty twice twin twist two type typical ugly '
    + 'umbrella unable unaware uncle uncover under undo unfair unfold unhappy uniform unique unit universe unknown '
    + 'unlock until unusual unveil update upgrade uphold upon upper upset urban urge usage use used useful useless '
    + 'usual utility vacant vacuum vague valid valley valve van vanish vapor various vast vault vehicle velvet vendor '
    + 'venture venue verb verify version very vessel veteran viable vibrant vicious victory video view village '
    + 'vintage violin virtual virus visa visit visual vital vivid vocal voice void volcano volume vote voyage wage '
    + 'wagon wait walk wall walnut want warfare warm warrior wash wasp waste water wave way wealth weapon wear weasel '
    + 'weather web wedding weekend weird welcome west wet whale what wheat wheel when where whip whisper wide width '
    + 'wife wild will win window wine wing wink winner winter wire wisdom wise wish witness wolf woman wonder wood '
    + 'wool word work world worry worth wrap wreck wrestle wrist write wrong yard year yellow you young youth zebra '
    + 'zero zone zoo';

  /* ---- Recovery words in a text: the one detector (review R1) --------------------------------------------------------
   *
   * Used by every check that keeps words from leaving: the report's bundle (08q-problem.js `problemBuild`, on the
   * person's words, each answer, and all of them joined), the report screen's and the help chat's refusals
   * (26x-help-chat.js `hcRefuse`, through FoxyWallet.wordsHeld). True when the text holds recovery words:
   *
   *   1  the text made plain: NFKC (full-width letters become plain ones), invisible and format characters taken out (zero
   *      width spaces and joiners, the soft hyphen, direction marks), accents taken off, Greek and Cyrillic letters that
   *      look Latin read as Latin, words in CamelCase split, all in lower case;
   *   2  split on anything that is not a letter; a run of letters that is list words run together ("legalwinnerthank") is
   *      read as those words when three or more cover it exactly (the fewest that do);
   *   3  fillers dropped, so they never break a phrase apart: the number words to twenty-four, ordinals, "row", "line",
   *      "word", "and", "plus", "then", "next" and the like;
   *   4  refused when any 16 words in a row hold 10 different list words, or 12 list words counting repeats (a phrase
   *      with a word twice), or any 13 in a row hold 11 (eleven words of a phrase with a word twice). The nine list words most common in ordinary Foxy questions ("card", "phone", "payment",
   *      "that", "what", "you", "only", "this", "can") are not counted: with them, about one ordinary paragraph in fifty
   *      was taken for words; without them, fewer than one in two hundred, and no question the help chat knows;
   *   5  and the chat server's own rule (FoxyChat src/secrets.js `longestWordRun`): twelve in a row, where a word counts
   *      by its first four letters, as metal plates keep them.
   * Eleven of twelve words are caught (a twelfth is found by trying the 2,048). */
  var WORDS_WINDOW = 16;
  var WORDS_DISTINCT = 10;
  var WORDS_TOTAL = 12;
  var WORDS_NEAR = 11;
  var WORDS_NEAR_IN = 13;
  var WORDS_RUN = 12;
  var WORDS_FILLERS = ('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen '
    + 'seventeen eighteen nineteen twenty first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth '
    + 'st nd rd th row rows column col line no nr num number word words and plus then next').split(' ');
  var WORDS_COMMON = 'card phone payment that what you only this can'.split(' ');
  var WORDS_INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;
  var WORDS_LOOKALIKE = { '\u0430': 'a', '\u0432': 'b', '\u0435': 'e', '\u043A': 'k', '\u043C': 'm', '\u043D': 'h',
    '\u043E': 'o', '\u0440': 'p', '\u0441': 'c', '\u0442': 't', '\u0443': 'y', '\u0445': 'x', '\u0456': 'i',
    '\u0458': 'j', '\u0455': 's', '\u0501': 'd', '\u04CF': 'l', '\u0261': 'g', '\u03B1': 'a', '\u03B2': 'b',
    '\u03B5': 'e', '\u03B9': 'i', '\u03BA': 'k', '\u03BD': 'v', '\u03BF': 'o', '\u03C1': 'p', '\u03C4': 't',
    '\u03C5': 'u', '\u03C7': 'x' };
  var wordsSet = null;
  var wordsPre = null;
  var wordsFill = null;
  var wordsCommon = null;
  function wordsReady() {
    if (wordsSet) return;
    wordsSet = {}; wordsPre = {}; wordsFill = {}; wordsCommon = {};
    PROBLEM_WORDS.split(' ').forEach(function (w) { wordsSet[w] = true; wordsPre[w.slice(0, 4)] = true; });
    WORDS_FILLERS.forEach(function (w) { wordsFill[w] = true; });
    WORDS_COMMON.forEach(function (w) { wordsCommon[w] = true; });
  }
  function wordsPlain(text) {
    var t = String(text == null ? '' : text);
    try { t = t.normalize('NFKC'); } catch (e) { /* an engine with no normalize: as it is */ }
    t = t.replace(WORDS_INVISIBLE, '');
    try { t = t.normalize('NFD').replace(/[\u0300-\u036F]/g, ''); } catch (e) { /* as it is */ }
    return t.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
      .replace(/[\u0261\u0370-\u03FF\u0400-\u052F]/g, function (c) { return WORDS_LOOKALIKE[c] || c; });
  }
  // a run of letters that is list words run together: the fewest list words that cover it exactly, three or more; or null
  function wordsApart(w) {
    var n = w.length;
    if (n < 9 || n > 400) return null;
    var best = [0], from = [-1];
    for (var j = 1; j <= n; j++) { best.push(Infinity); from.push(-1); }
    for (var i = 0; i < n; i++) {
      if (best[i] === Infinity) continue;
      for (var l = 3; l <= 8 && i + l <= n; l++) {
        if (wordsSet[w.slice(i, i + l)] === true && best[i] + 1 < best[i + l]) { best[i + l] = best[i] + 1; from[i + l] = i; }
      }
    }
    if (best[n] === Infinity || best[n] < 3) return null;
    var out = [];
    for (var k = n; k > 0; k = from[k]) out.unshift(w.slice(from[k], k));
    return out;
  }
  function wordsHeld(text) {
    wordsReady();
    var plain = wordsPlain(text);
    var raw = plain.split(/[^a-z]+/).filter(Boolean);
    // 5: the chat server's rule, on the words as written
    var run = 0;
    for (var r = 0; r < raw.length; r++) {
      var w = raw[r];
      run = (wordsSet[w] === true || (w.length >= 4 && w.length <= 9 && wordsPre[w.slice(0, 4)] === true)) ? run + 1 : 0;
      if (run >= WORDS_RUN) return true;
    }
    // 2, 3: words run together read apart, fillers dropped
    var t = [];
    raw.forEach(function (x) {
      var parts = wordsSet[x] === true ? [x] : (wordsApart(x) || [x]);
      parts.forEach(function (p) { if (wordsFill[p] !== true) t.push(p); });
    });
    // 4: any 16 in a row
    var listed = t.map(function (x) { return wordsSet[x] === true && wordsCommon[x] !== true; });
    for (var i = 0; i < t.length; i++) {
      if (!listed[i]) continue;
      var seen = {}, d = 0, all = 0, near = 0;
      for (var k = i; k < t.length && k < i + WORDS_WINDOW; k++) {
        if (!listed[k]) continue;
        all += 1;
        if (k < i + WORDS_NEAR_IN) near += 1;
        if (seen[t[k]] !== true) { seen[t[k]] = true; d += 1; }
      }
      if (d >= WORDS_DISTINCT || all >= WORDS_TOTAL || near >= WORDS_NEAR) return true;
    }
    return false;
  }
