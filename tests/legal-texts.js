'use strict';
/* legal-texts.js — the Terms and Privacy texts kept in the app (Web/foxy-legal.js), and their screen.
 *
 *     node tests/legal-texts.js
 *
 *   1  both texts are there and whole: a title, a "Last updated" line under it, the Terms' "AS IS" paragraph, the Privacy
 *      page's opt-out section naming SHARE DIAGNOSTICS, and the closing line naming where the latest version is
 *   2  plain content only: no HTML, no link, no address the app would open (the GitHub page and the email are text)
 *   3  nothing in the file can reach the network or leave the app: no fetch, no request, no window.open, no location
 *   4  the screen: each text opens over everything, scrolls inside itself, says every block, and BACK closes it and
 *      says so; opening one closes the other
 *   5  the texts match the site's pages kept in the repository (tools/legal-source, tools/legal-from-site.py --check),
 *      every run; and also the pages on this Mac where there are some (FOXY_SITE_PAGES, or Local/demo-video/site-pages)
 *   6  words inside <main> in a tag the reader does not handle (a div, a span, em) make --check fail, rather than be
 *      dropped from the app's text without a word
 *   7  a name that is not a text (`constructor`, `__proto__`, `toString`) opens nothing and throws nothing
 *
 * To change the texts: change tools/legal-source/terms/index.html or privacy/index.html as the site has them, then
 * `python3 tools/legal-from-site.py tools/legal-source`, then run this. */
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');

let failed = 0;
let passed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (good || detail === undefined ? '' : ' — ' + detail));
  if (good) passed += 1; else failed += 1;
};

const SRC = fs.readFileSync(path.join(ROOT, 'Web', 'foxy-legal.js'), 'utf8');
const dom = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/' });
const w = dom.window;
const s = w.document.createElement('script');
s.textContent = SRC;
w.document.body.appendChild(s);
const L = w.FoxyLegal;

// ---- 1: both texts, whole ----
ok(!!L && JSON.stringify(L.names()) === '["terms","privacy"]', 'FoxyLegal holds the Terms and the Privacy page', L && L.names().join(','));
const words = (b) => (typeof b[1] === 'string' ? b[1] : b[1].map((r) => (typeof r === 'string' ? r : r[1])).join(''));
for (const [name, title, site] of [['terms', 'TERMS', 'getfoxy.io/terms'], ['privacy', 'PRIVACY', 'getfoxy.io/privacy']]) {
  const blocks = L.blocks(name);
  const text = L.text(name);
  ok(blocks.length > 10 && text.length > 1500, name + ': not empty', blocks.length + ' blocks, ' + text.length + ' characters');
  ok(blocks[0] && blocks[0][0] === 'h1' && L.title(name) === title, name + ': its title, ' + title, L.title(name));
  ok(blocks[1] && /^Last updated: (January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d\d$/.test(words(blocks[1])),
    name + ': a "Last updated" line under the title', blocks[1] && words(blocks[1]));
  const end = blocks[blocks.length - 1];
  ok(end && end[0] === 'end' && words(end) === 'The latest version is at ' + site, name + ': ends with where the latest version is', end && words(end));
  ok(blocks.every((b) => ['h1', 'h2', 'p', 'li', 'end'].indexOf(b[0]) >= 0 && words(b).trim() === words(b) && words(b).length > 0),
    name + ': only headings, paragraphs and list items, none empty');
  // ---- 2: plain content ----
  ok(!/[<>]/.test(text) && !/mailto:|href|https?:\/\//.test(text), name + ': plain text, no HTML and no link');
}
const terms = L.text('terms');
ok(/^THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, .*IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE .* OR OTHER DEALINGS IN THE SOFTWARE\.$/m.test(terms),
  'terms: the "AS IS" paragraph, whole');
ok(/^5\. No warranty$/m.test(terms) && /^6\. Limits on what we owe$/m.test(terms), 'terms: its numbered sections');
const priv = L.blocks('privacy');
const optAt = priv.findIndex((b) => b[0] === 'h2' && words(b) === 'You can opt out at any time');
ok(optAt > 0, 'privacy: the opt-out section');
const optItems = [];
for (let i = optAt + 1; i < priv.length && priv[i][0] === 'li'; i++) optItems.push(words(priv[i]));
ok(optItems.some((t) => /turn off SHARE DIAGNOSTICS/.test(t)) && optItems.some((t) => /Don't keep my questions/.test(t)),
  'privacy: it says how to opt out, in the app (SHARE DIAGNOSTICS) and in the chat', optItems.join(' | '));
ok(/github\.com\/getfoxy\/iOS\/blob\/main\/docs\/PRIVACY\.md/.test(L.text('privacy')) && /hello@getfoxy\.io/.test(L.text('privacy')),
  'privacy: the full policy\'s address and the email are there, as text');

// ---- 3: no way out ----
const code = SRC.replace(/\/\* BEGIN TEXTS[\s\S]*?\/\* END TEXTS \*\//, '').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|window\.open|\.open\(|location|href|messageHandlers|FoxyStore|postMessage|import\(|<a\b/.test(code),
  'the file reaches no network, opens nothing and asks the phone nothing');

// ---- 4: the screen ----
let closed = 0;
ok(L.show('terms', () => { closed += 1; }) === true && L.visible() && L.showing() === 'terms', 'TERMS opens');
let root = w.document.getElementById('foxy-legal');
const body = w.document.getElementById('foxy-legal-text');
ok(!!root && root.style.position === 'fixed' && Number(root.style.zIndex) > 2147483609,
  'over everything, the opening screen too (z-index ' + (root && root.style.zIndex) + ')');
ok(!!body && body.style.overflowY === 'auto' && body.style.minHeight === '0px' && body.style.fontSize === '17px',
  'the text scrolls inside its screen, at the app\'s body size');
ok(root.textContent.indexOf('TERMS') >= 0 && L.blocks('terms').slice(1).every((b) => body.textContent.indexOf(words(b)) >= 0),
  'every block of it is on the screen');
ok(body.querySelectorAll('li').length === L.blocks('terms').filter((b) => b[0] === 'li').length && body.querySelectorAll('b').length > 3,
  'lists as lists, bold as bold');
ok(root.querySelectorAll('a').length === 0, 'no link on it');
L.show('privacy');
ok(w.document.querySelectorAll('#foxy-legal').length === 1 && L.showing() === 'privacy' && closed === 1,
  'opening the other closes the first (and says so)');
w.document.getElementById('foxy-legal-back').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
ok(!w.document.getElementById('foxy-legal') && !L.visible(), 'BACK closes it');
ok(L.show('nothing') === false && !L.visible(), 'a name it does not have opens nothing');

// ---- 4b: Android-aware legal wording (keeper D5 override: both iOS and Android keep and send diagnostics;
// Android adapts iOS-only wording while iOS wording stays unchanged). The platform as the page learns it
// elsewhere (26f-flashcard.js, 26x-something-new.js): FoxyPlatform, else the user agent.
for (const [what, ua, said] of [['Android, by its user agent', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', ''],
                                 ['Android, as the phone says', 'Mozilla/5.0', 'android'],
                                 ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', '']]) {
  const d = new JSDOM('<body></body>', { runScripts: 'dangerously', url: 'https://foxy.test/' });
  Object.defineProperty(d.window.navigator, 'userAgent', { value: ua, configurable: true });
  if (said) d.window.FoxyPlatform = said;
  const sc = d.window.document.createElement('script');
  sc.textContent = SRC;
  d.window.document.body.appendChild(sc);
  d.window.FoxyLegal.show('privacy');
  const t = d.window.document.getElementById('foxy-legal-text').textContent;
  const android = what !== 'iPhone';
  const diag = /SHARE DIAGNOSTICS/.test(t) && /Diagnostics from the app/.test(t);
  ok(diag, what + ': renders Diagnostics text and SHARE DIAGNOSTICS');
  if (android) {
    ok(!/Face ID|iOS|iPhone|Keychain|push server/i.test(t), what + ': zero Face ID / iOS / iPhone / Keychain / push server wording');
    ok(/Android version/.test(t) && /phone's secure storage/.test(t)
      && /no push service and no server of ours/.test(t)
      && !/no server involved/i.test(t)
      && /github\.com\/getfoxy\/android\/blob\/main\/docs\/PRIVACY\.md/.test(t),
      what + ': uses Android version, secure storage, no push service / no server of ours, and getfoxy/android link');
  } else {
    ok(/iOS version/.test(t) && /iPhone's Keychain/.test(t) && /push server/.test(t)
      && /github\.com\/getfoxy\/iOS\/blob\/main\/docs\/PRIVACY\.md/.test(t),
      what + ': iOS wording stays intact');
  }
  ok(/Don't keep my questions/.test(t) && /hello@getfoxy\.io/.test(t), what + ': the rest of the page as it is');
}

// ---- 5: the website's pages: the copies kept in the repository, every run; and this Mac's, where it has them ----
const check = (folder) => {
  try { return { good: true, said: execFileSync('python3', [path.join(ROOT, 'tools', 'legal-from-site.py'), folder, '--check'], { encoding: 'utf8', stdio: 'pipe' }) }; }
  catch (e) { return { good: false, said: String(e.stdout || '') + String(e.stderr || '') || e.message }; }
};
const kept = path.join(ROOT, 'tools', 'legal-source');
ok(fs.existsSync(path.join(kept, 'terms', 'index.html')) && fs.existsSync(path.join(kept, 'privacy', 'index.html')),
  'the site\'s Terms and Privacy pages are kept in the repository (tools/legal-source)');
{
  const r = check(kept);
  ok(r.good, 'the texts match the pages kept in the repository', r.said.trim());
}
const site = process.env.FOXY_SITE_PAGES || path.join(ROOT, '..', '..', '..', 'Local', 'demo-video', 'site-pages');
const siteToo = fs.existsSync(path.join(site, 'terms', 'index.html')) ? site
  : fs.existsSync(path.join(ROOT, 'Local', 'demo-video', 'site-pages', 'terms', 'index.html')) ? path.join(ROOT, 'Local', 'demo-video', 'site-pages') : '';
if (siteToo) {
  const r = check(siteToo);
  ok(r.good, 'and the site pages on this Mac, in ' + siteToo, r.said.trim());
} else {
  console.log('skip  no site pages on this Mac besides the kept ones (FOXY_SITE_PAGES): not compared');
}

// ---- 6: words the reader would drop ----
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-legal-'));
  try {
    for (const name of ['terms', 'privacy']) {
      fs.mkdirSync(path.join(tmp, name));
      fs.copyFileSync(path.join(kept, name, 'index.html'), path.join(tmp, name, 'index.html'));
    }
    ok(check(tmp).good, 'a copy of the kept pages passes as they are');
    const page = path.join(tmp, 'terms', 'index.html');
    const was = fs.readFileSync(page, 'utf8');
    for (const [what, put] of [
      ['a div between blocks', '<div>You give up every right you have.</div>'],
      ['words loose in <main>', 'You give up every right you have.'],
      ['a span inside a paragraph', '<p>Read this: <span>you give up every right you have.</span></p>'],
      ['em inside a list item', '<ul><li><em>You give up every right you have.</em></li></ul>'],
      ['a table', '<table><tr><td>You give up every right you have.</td></tr></table>'],
    ]) {
      fs.writeFileSync(page, was.replace('<h2>8. Contact</h2>', put + '\n<h2>8. Contact</h2>'));
      const r = check(tmp);
      ok(!r.good && /does not take in/.test(r.said) && /give up every right/i.test(r.said),
        '--check fails on ' + what + ', and names the words', r.said.trim().split('\n').slice(0, 2).join(' / '));
    }
    fs.writeFileSync(page, was);
  } finally {
    for (const name of ['terms', 'privacy']) {
      try { fs.unlinkSync(path.join(tmp, name, 'index.html')); fs.rmdirSync(path.join(tmp, name)); } catch (e) {}
    }
    try { fs.rmdirSync(tmp); } catch (e) {}
  }
}

// ---- 7: names that are not texts ----
for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
  let said;
  try { said = L.show(name); } catch (e) { said = 'threw ' + e.message; }
  let rest;
  try { rest = [L.title(name), L.text(name), JSON.stringify(L.blocks(name))].join('|'); } catch (e) { rest = 'threw ' + e.message; }
  ok(said === false && !L.visible() && !w.document.getElementById('foxy-legal') && rest === '||[]',
    'FoxyLegal.show(\'' + name + '\') says false and opens nothing, and its title, text and blocks are empty', said + ' ' + rest);
}

console.log('');
console.log(failed ? failed + ' failed, ' + passed + ' passed' : passed + ' passed, 0 failed');
process.exit(failed ? 1 : 0);
