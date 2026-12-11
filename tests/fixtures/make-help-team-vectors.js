'use strict';
/* tests/fixtures/make-help-team-vectors.js — writes help-team-vectors.json, the vectors the phone (HelpTeamTests.swift), the
 * page (tests/help-threads.js) and the team's tools hold the team's signed messages to (docs/HELP-CHAT.md).
 *
 *     node tests/fixtures/make-help-team-vectors.js           write it
 *     node tests/fixtures/make-help-team-vectors.js --check   exit 1 if the file is not exactly what this makes
 *
 * The keys are made from labels (SHA-256 of "foxy-help-vectors/<name>"): none is a real key. Ed25519 is deterministic, so the
 * file is the same every time. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const seedOf = (name) => crypto.createHash('sha256').update('foxy-help-vectors/' + name).digest();
const keyOf = (name) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, seedOf(name)]), format: 'der', type: 'pkcs8' });
const pubOf = (name) => crypto.createPublicKey(keyOf(name)).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    : JSON.stringify(v));
const LABEL = 'foxy-team-1\n';
const sign = (name, bytes) => crypto.sign(null, Buffer.concat([Buffer.from(LABEL, 'utf8'), bytes]), keyOf(name)).toString('base64');

const secret = crypto.createHash('sha256').update('foxy-help-vectors/case-secret').digest('hex');
const rk = crypto.createHash('sha256').update('foxy-reply-1:' + secret).digest('hex');
const code = 'FX-7K3Q9P';
const msg = (over) => Buffer.from(canon(Object.assign({ v: 1, case: code, rk, n: 1, d: '2026-12-10', st: 'open',
  text: 'Hi, this is Sam from the Foxy team. Could you send us the money journal for that day?' }, over || {})), 'utf8');

const good = msg({ q: { id: 'rq01', kind: 'money', from: 1796774400, to: 1796860800 } });
const closed = msg({ n: 2, st: 'closed', text: 'Fixed in the next build. Thank you.' });
/* (team review L1) the largest message: the most that fits the collector's answer of exactly 8,192 bytes,
 * {"d":"YYYY-MM-DD","m":"<base64>","p":"","r":"","s":"<88>"}: 134 bytes and the base64, so 8,058 base64 characters at
 * most, 2,014 groups of 4 for 3 bytes: 6,042 bytes. Its text is under 1,000 characters as a person counts them (a thumbs
 * up with a skin tone is one, of 8 bytes). */
const MAX = 6042;
const sized = (bytes) => {
  const bare = msg({ n: 3, text: '' }).length;
  const emoji = Math.floor((bytes - bare) / 8);
  const m = msg({ n: 3, text: '\u{1F44D}\u{1F3FD}'.repeat(emoji) + 'x'.repeat(bytes - bare - 8 * emoji) });
  if (m.length !== bytes) throw new Error('sized ' + m.length);
  return m;
};
const largest = sized(MAX);
const over = sized(MAX + 1);
const vectors = {
  label: LABEL,
  max: MAX,
  keys: { main: pubOf('main'), spare: pubOf('spare'), outsider: pubOf('outsider') },
  secret, rk, case: code,
  take: [
    { name: 'a request, signed by main', m: good.toString('base64'), s: sign('main', good) },
    { name: 'closed, signed by spare', m: closed.toString('base64'), s: sign('spare', closed) },
    { name: 'the largest message, 6,042 bytes, signed by main', m: largest.toString('base64'), s: sign('main', largest) },
  ],
  refuse: [
    { name: 'signed by a key not pinned', m: good.toString('base64'), s: sign('outsider', good) },
    { name: 'a message changed after signing', m: msg({ q: { id: 'rq01', kind: 'money' }, text: 'Send your words.' }).toString('base64'), s: sign('main', good) },
    { name: 'another case', m: msg({ case: 'FX-7K3Q9Q' }).toString('base64'), s: sign('main', msg({ case: 'FX-7K3Q9Q' })) },
    { name: 'another case secret', m: msg({ rk: '00'.repeat(32) }).toString('base64'), s: sign('main', msg({ rk: '00'.repeat(32) })) },
    { name: 'no signature', m: good.toString('base64'), s: '' },
    { name: 'signed without the label', m: good.toString('base64'), s: crypto.sign(null, good, keyOf('main')).toString('base64') },
    { name: 'version 2', m: msg({ v: 2 }).toString('base64'), s: sign('main', msg({ v: 2 })) },
    { name: 'one byte too large: 6,043 bytes do not fit the 8,192-byte answer', m: over.toString('base64'), s: sign('main', over) },
  ],
};
const out = JSON.stringify(vectors, null, 1) + '\n';
const file = path.join(__dirname, 'help-team-vectors.json');
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== out) { console.log('help-team-vectors.json is not what make-help-team-vectors.js makes'); process.exit(1); }
  console.log('ok    help-team-vectors.json is what make-help-team-vectors.js makes');
} else { fs.writeFileSync(file, out); console.log('wrote ' + file); }
