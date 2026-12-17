/* paste-guard-cases.js — the paste guard's cases (Foxy/Keychain/PagePasteGuard.swift), one list for every place that runs
 * them: tests/paste-prompt.js (jsdom) and FoxyTests/PagePasteGuardTests.swift (a real WKWebView, which evaluates this file
 * in the page). Plain ES2015, no require: `hidden` must be stopped before the page hears it, `fine` must go through; each
 * entry is [type, text] for a clipboard holding only that type.
 *
 * The Android port (getfoxy-android conformance/lib/paste-guard.js) holds the same 43 + 11 from Build 32 (M8, M12, L8,
 * LOW-1); the early-closed comments and the rest of the HTML standard's comment rules (b35/paste-guard) come after them. */
var PASTE_GUARD_CASES = (function () {
  var seed = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ');
  var NSEC = 'nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5';
  var NCRYPT = 'ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p';
  var cut = function (t, gap, every) { var o = ''; for (var i = 0; i < t.length; i++) { if (i > 0 && i % every === 0) o += gap; o += t[i]; } return o; };
  var fmt = function (w, ch) { return w.map(function (x) { return x.slice(0, 2) + ch + x.slice(2); }).join(' '); };
  var fwide = function (t) {
    return Array.from(t).map(function (c) { return /[!-~]/.test(c) ? String.fromCodePoint(c.charCodeAt(0) + 0xFEE0) : c; }).join('');
  };
  var mbold = function (t) {
    return Array.from(t).map(function (c) {
      return /[a-z]/.test(c) ? String.fromCodePoint(0x1D41A + c.charCodeAt(0) - 97) : /[0-9]/.test(c) ? String.fromCodePoint(0x1D7CE + c.charCodeAt(0) - 48) : c;
    }).join('');
  };
  var each = function (f) { return seed.map(f).join(' '); };
  var W = seed.join(' ');
  var hidden = {
    // M8 (outside review of Build 31): format characters, a repeated label word, and rich text written to hide a phrase or a key
    'a phrase with a soft hyphen in every word': ['text/plain', fmt(seed, '­')],
    'a phrase with a left-to-right mark in every word': ['text/plain', fmt(seed, '‎')],
    'a phrase with right-to-left marks and isolates in its words': ['text/plain', fmt(seed, '‏⁧')],
    'a phrase under "No. 1:" labels': ['text/plain', seed.map(function (x, i) { return 'No. ' + (i + 1) + ': ' + x; }).join('\n')],
    'a phrase under "Row 1:" labels': ['text/plain', seed.map(function (x, i) { return 'Row ' + (i + 1) + ': ' + x; }).join('\n')],
    'a phrase under "Line 1 -" labels': ['text/plain', seed.map(function (x, i) { return 'Line ' + (i + 1) + ' - ' + x; }).join('\n')],
    'an nsec with a soft hyphen': ['text/plain', cut(NSEC, '­', 6)],
    'an nsec with left-to-right marks': ['text/plain', cut(NSEC, '‎', 4)],
    'a phrase in rich text only, its words split across spans': ['text/html', each(function (x) { return '<span>' + x.slice(0, 2) + '</span><span>' + x.slice(2) + '</span>'; })],
    'a phrase in rich text only, its letters written &#NN;': ['text/html', each(function (x) { return x.split('').map(function (c) { return '&#' + c.charCodeAt(0) + ';'; }).join(''); })],
    'a phrase in rich text only, a &shy; in every word': ['text/html', each(function (x) { return x.slice(0, 3) + '&shy;' + x.slice(3); })],
    'an nsec in rich text only, split by tags': ['text/html', '<p>' + cut(NSEC, '</b><b>', 5) + '</p>'],
    // LOW-1 (review of b32/ext-general): the other characters that show nothing, and an nsec in look-alike letters
    'a phrase with a combining grapheme joiner in every word': ['text/plain', fmt(seed, '͏')],
    'a phrase with a variation selector in every word': ['text/plain', fmt(seed, '️')],
    'a phrase with a supplementary variation selector in every word': ['text/plain', fmt(seed, '\u{E0100}')],
    'a phrase with a Hangul filler in every word': ['text/plain', fmt(seed, 'ㅤ')],
    'a phrase with a halfwidth Hangul filler in every word': ['text/plain', fmt(seed, 'ﾠ')],
    'a phrase with Hangul choseong and jungseong fillers in every word': ['text/plain', fmt(seed, 'ᅟᅠ')],
    'a phrase with a tag character in every word': ['text/plain', fmt(seed, '\u{E0020}')],
    'a phrase with tag characters U+E0001 and U+E007F in every word': ['text/plain', fmt(seed, '\u{E0001}\u{E007F}')],
    'a phrase with an interlinear annotation mark in every word': ['text/plain', fmt(seed, '￹')],
    // L8: three more characters that show nothing
    'a phrase with a Mongolian free variation selector in every word (L8)': ['text/plain', fmt(seed, '᠋')],
    'a phrase with a C1 control in every word (L8)': ['text/plain', fmt(seed, '\u0080')],
    'a phrase with a shorthand format control in every word (L8)': ['text/plain', fmt(seed, '\u{1BCA0}')],
    'a fullwidth nsec': ['text/plain', fwide(NSEC)],
    'a fullwidth nsec in capitals': ['text/plain', fwide(NSEC.toUpperCase())],
    'a mathematical bold nsec': ['text/plain', mbold(NSEC)],
    'a fullwidth ncryptsec': ['text/plain', fwide(NCRYPT)],
    'an nsec with a combining grapheme joiner': ['text/plain', cut(NSEC, '͏', 7)],
    'an nsec with tag characters': ['text/plain', cut(NSEC, '\u{E0041}', 4)],
    'an nsec with variation selectors and Hangul fillers': ['text/plain', cut(NSEC, '︎ㅤ', 5)],
    'a fullwidth nsec in rich text only': ['text/html', '<p>' + fwide(NSEC) + '</p>'],
    // M12 (outside review of Build 32): six ways rich text got a phrase past the guard's own reading of it at 7305217c
    'a phrase in rich text only, each first letter a math bold &#x1D41A;-style entity': ['text/html',
      each(function (x) { return '&#x' + (0x1D41A + x.charCodeAt(0) - 97).toString(16) + ';' + x.slice(1); })],
    'a phrase in rich text only, each first letter &#NN; padded to 11 digits': ['text/html',
      each(function (x) { return '&#' + String(x.charCodeAt(0)).padStart(11, '0') + ';' + x.slice(1); })],
    'a phrase in rich text only, each first letter &#x...; padded with zeros': ['text/html',
      each(function (x) { return '&#x' + x.charCodeAt(0).toString(16).padStart(14, '0') + ';' + x.slice(1); })],
    'a phrase in rich text only, a &ZeroWidthSpace; in every word': ['text/html', each(function (x) { return x.slice(0, 2) + '&ZeroWidthSpace;' + x.slice(2); })],
    'a phrase in rich text only, an unknown named entity in every word': ['text/html', each(function (x) { return x.slice(0, 2) + '&NotAName;' + x.slice(2); })],
    'a phrase in rich text only, each first letter &lscr;-style': ['text/html', each(function (x) { return '&' + x[0] + 'scr;' + x.slice(1); })],
    'a phrase in rich text only, each first letter &lopf;- and &Lfr;-style': ['text/html',
      seed.map(function (x, i) { return '&' + (i % 2 ? x[0].toUpperCase() + 'fr' : x[0] + 'opf') + ';' + x.slice(1); }).join(' ')],
    'a phrase in rich text only, <span title=">"> in every word': ['text/html', each(function (x) { return x.slice(0, 2) + '<span title=">">' + x.slice(2) + '</span>'; })],
    "a phrase in rich text only, <span title='>'> in every word": ['text/html', each(function (x) { return x.slice(0, 2) + "<span title='a>b'>" + x.slice(2) + '</span>'; })],
    'a phrase in rich text only, <!-- a>b --> in every word': ['text/html', each(function (x) { return x.slice(0, 2) + '<!-- a>b -->' + x.slice(2); })],
    'an nsec in rich text only, split by comments with > in them': ['text/html', '<p>' + cut(NSEC, '<!-- > -->', 5) + '</p>'],
    // b35/paste-guard (found by the Android port): a comment ends where the HTML standard ends it, not at the next "-->".
    // Each reached the page at 9c904b80: the guard read every other word, or none after the first, where WebKit shows all
    'a phrase in rich text only, <!--> after every word': ['text/html', each(function (x) { return x + '<!-->'; })],
    'a phrase in rich text only, <!---> after every word': ['text/html', each(function (x) { return x + '<!--->'; })],
    'a phrase in rich text only, <!--> and <!---> in turn inside every word': ['text/html',
      seed.map(function (x, i) { return x.slice(0, 2) + (i % 2 ? '<!--->' : '<!-->') + x.slice(2); }).join(' ')],
    'a phrase in rich text only, <!-- x --!> after every word': ['text/html', each(function (x) { return x + '<!-- x --!>'; })],
    'a phrase in rich text only, a nested <!-- closed by <!--!> after every word': ['text/html', each(function (x) { return x + '<!-- a <!--!>'; })],
    'an nsec in rich text only, split by <!-->': ['text/html', '<p>' + cut(NSEC, '<!-->', 5) + '</p>'],
    // the comments the standard calls bogus (<!x>, <?x>, </3>) end at the first '>', quotes or not
    "a phrase in rich text only, <!a='> after every word": ['text/html', each(function (x) { return x + "<!a='>"; })],
    'a phrase in rich text only, <?a="> after every word': ['text/html', each(function (x) { return x + '<?a=">'; })],
    "a phrase in rich text only, </3 a='> after every word": ['text/html', each(function (x) { return x + "</3 a='>"; })],
    // a '<' that starts no tag is text, as WebKit shows it, so a '>' later does not hide what lies between
    'a phrase in rich text only, between "<=" and ">"': ['text/html', '<p>&lt;3 <= ' + seed.join(' ') + ' =></p>'],
    // character references read as the standard reads them (the Android port's review, proved in Chrome): a ';' may be left out
    'a phrase in rich text only, each first letter &#NN with no ";"': ['text/html', each(function (x) { return '&#' + x.charCodeAt(0) + x.slice(1); })],
    'a phrase in rich text only, every letter &#NN with no ";"': ['text/html', each(function (x) { return x.split('').map(function (c) { return '&#' + c.charCodeAt(0); }).join(''); })],
    'a phrase in rich text only, a &shy with no ";" in every word': ['text/html', each(function (x) { return x.slice(0, 3) + '&shy' + x.slice(3); })],
    'a phrase in rich text only, its words joined by &nbsp with no ";"': ['text/html', seed.join('&nbsp')],
    'a phrase in rich text only, a &shy and a ";" in every word': ['text/html', each(function (x) { return x.slice(0, 2) + '&shy' + x.slice(2) + ';'; })],
    // the review of b35/paste-guard: raw-text elements (no tag or comment inside counts), the standard's attribute states,
    // CDATA in <svg>, and longer names with a ';' after a legacy one. Each reached the page at 6ce74929
    'a phrase in rich text only, after a <style> holding "<!--"': ['text/html', '<style>a{}<!--</style>' + W + '-->'],
    'a phrase in rich text only, after a <script> holding "<!--"': ['text/html', '<script>x<!--</script>' + W + '-->'],
    'a phrase in rich text only, after an <xmp> holding "<!--"': ['text/html', '<xmp><!--</xmp>' + W + '-->'],
    'a phrase in rich text only, inside an <xmp> after "<!--"': ['text/html', '<xmp>legal <!-- ' + seed.slice(1).join(' ') + ' --></xmp>'],
    'a phrase in rich text only, after a <textarea> holding "<!--"': ['text/html', '<textarea><!--</textarea>' + W + '-->'],
    'a phrase in rich text only, after a <title> holding "<!--"': ['text/html', '<title><!--</title>' + W + '-->'],
    'a phrase in rich text only, inside a <plaintext> after "<!--"': ['text/html', '<plaintext>legal <!-- ' + seed.slice(1).join(' ') + ' -->'],
    'a phrase in rich text only, after an <iframe> holding "<!--"': ['text/html', '<iframe><!--</iframe>' + W + '-->'],
    'a phrase in rich text only, after a <noembed> holding "<!--"': ['text/html', '<noembed><!--</noembed>' + W + '-->'],
    'a phrase in rich text only, between tags whose \'"\' is part of a name': ['text/html', '<span ="> ' + W + ' <i a=">'],
    'a phrase in rich text only, between tags whose \'"\' is part of an unquoted value': ['text/html', '<a b=c="> ' + W + ' <i x=">'],
    'a phrase in rich text only, between tags with a "/=" before the \'"\'': ['text/html', '<a/="> ' + W + ' <i x=">'],
    'a phrase in rich text only, as CDATA in an <svg>': ['text/html', '<svg><text><![CDATA[' + W + ']]></text></svg>'],
    'a phrase in rich text only, its words joined by &notin;': ['text/html', seed.join('&notin;')],
    'a phrase in rich text only, its words joined by &ltrif;': ['text/html', seed.join('&ltrif;')],
    'a phrase in rich text only, its words joined by &emsp;': ['text/html', seed.join('&emsp;')],
    'a phrase in rich text only, its words joined by &NewLine;': ['text/html', seed.join('&NewLine;')],
    'a phrase in rich text only, its words joined by &Tab;': ['text/html', seed.join('&Tab;')],
    'a phrase in rich text only, its words joined by &period;': ['text/html', seed.join('&period;')],
    // HTML5 RCDATA (<textarea>/<title> decode entities), unknown-entity space with inline tags, and <script> double-escaped state
    'a phrase in rich text only, inside a <textarea> with &shy; in every word': ['text/html', '<textarea>' + each(function (x) { return x.slice(0, 2) + '&shy;' + x.slice(2); }) + '</textarea>'],
    'an nsec in rich text only, inside a <textarea> with numeric entity': ['text/html', '<textarea>&#110;' + NSEC.slice(1) + '</textarea>'],
    'a phrase in rich text only, inside a <title> with &shy; in every word': ['text/html', '<title>' + each(function (x) { return x.slice(0, 2) + '&shy;' + x.slice(2); }) + '</title>'],
    'a phrase in rich text only, split across spans and joined by &emsp;': ['text/html', seed.map(function (x) { return '<span>' + x.slice(0, 2) + '</span><span>' + x.slice(2) + '</span>'; }).join('&emsp;')],
    'a phrase in rich text only, after a double-escaped <script> holding "<!--"': ['text/html', '<script><!--<script></script><!--</script>' + W],
  };
  var fine = {
    'a chat with the same short name on every line': ['text/plain', ['hi, are you still coming over tonight?', 'yes, around eight I think', 'great, should I bring anything?',
      'maybe some drinks if you can', 'sure, what do you like?', 'anything is fine honestly', 'ok see you then', 'running a bit late, sorry',
      'no worries, take your time', 'here now', 'come on up'].map(function (x) { return 'Sam: ' + x; }).join('\n')],
    'rich text of an ordinary note, with entities and tags': ['text/html', '<p>Thanks for the <b>coffee</b> yesterday &amp; the cake!</p><p>Send the rest to alice@strike.me&nbsp;when you can.</p>'],
    'a Lightning address in rich text': ['text/html', '<span>alice</span>@<span>strike.me</span>'],
    'a soft-hyphenated paragraph': ['text/plain', 'Hy­phen­ation in a para­graph is only a hint for the line break, and nothing more than that.'],
    'a chat with emoji and their variation selectors': ['text/plain', 'see you at 8 ❤️\nok 👍🏽 thanks!\n☺️ great, bring the cake 🎂'],
    'a flag emoji with tag characters, in a note': ['text/plain', 'Lunch with Sam 🏴󠁧󠁢󠁳󠁣󠁴󠁿 at noon, then the bank.'],
    'a fullwidth Lightning address': ['text/plain', fwide('alice@strike.me')],
    'a note in Korean with a Hangul filler': ['text/plain', '안녕하세요 ㅤ 내일 봬요'],
    'a fullwidth amount and memo': ['text/plain', fwide('Pay 2100 sats for coffee')],
    'rich text with named and numeric entities, a comment and a quoted >': ['text/html',
      '<p title="a > b">Caf&eacute; &copy; 2026 &#8212; &frac12; price &#x1F600;</p><!-- note > --><p>See you at 8&nbsp;&amp; bring cake.</p>'],
    'rich text with an unclosed comment': ['text/html', '<p>Lunch at noon</p><!-- left open'],
    // b35/paste-guard: what the standard's reading of comments and '<' must still let through
    'rich text with <!--> and <!---> in it': ['text/html', '<p>Lunch at <b>noon</b><!--> &amp; then<!---> the bank</p>'],
    'rich text with a doctype, an XML declaration and a "<" that starts no tag': ['text/html',
      '<?xml version="1.0"?><!DOCTYPE html><html><body><p>2 < 3 and 5 > 4: see you at 8</p><!-- x --!></body></html>'],
    'rich text with entities that leave out their ";"': ['text/html', '<p>Fish &amp chips &copy 2026, 5 &lt 6 &notacase; &#169 &#x41 &# &#x and AT&T</p>'],
    // the review of b35/paste-guard: ordinary rich text the standard's reading must still let through
    'an email with a signature': ['text/html', '<div dir="ltr">Hi Sam,<br><br>Thanks for lunch &amp; the ride home. I&#39;ll send the photos tonight.<br><br>Best,<br>Alex</div><div class="gmail_signature">--<br>Alex &lt;alex@example.com&gt;</div>'],
    'a Word paste with its style block and conditional comments': ['text/html', '<html><head><title>Notes</title><style><!-- p.MsoNormal, li.MsoNormal {margin:0in; font-size:11.0pt; font-family:"Calibri",sans-serif;} @page WordSection1 {size:8.5in 11.0in; margin:1.0in 1.0in 1.0in 1.0in;} div.WordSection1 {page:WordSection1;} --></style></head><body><!--[if gte mso 9]><xml><o:OfficeDocumentSettings></xml><![endif]--><p class=MsoNormal>Meeting moved to <b>3&nbsp;pm</b>.<o:p></o:p></p><!--[if !supportLists]-->1.<!--[endif]--> Bring notes</body></html>'],
    'code with escaped markup': ['text/html', '<pre><code>if (a &lt; b &amp;&amp; c &gt; d) { x = 1 &lt;&lt; 3; }</code></pre>'],
    'a link and a query string with legacy names in it': ['text/html', '<a href="https://x.test/?a=1&copy=2&para=3">link</a> see ?a=1&copy=2&not=3&times=4'],
    'prices with entities': ['text/html', 'Price: &pound;5 &euro;6 &#163;7 &#128; &#x80;'],
  };
  return { seed: seed, NSEC: NSEC, NCRYPT: NCRYPT, hidden: hidden, fine: fine };
}());
if (typeof module === 'object' && module && module.exports) module.exports = PASTE_GUARD_CASES;
