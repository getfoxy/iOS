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
const vectors = {
  label: LABEL,
  keys: { main: pubOf('main'), spare: pubOf('spare'), outsider: pubOf('outsider') },
  secret, rk, case: code,
  take: [
    { name: 'a request, signed by main', m: good.toString('base64'), s: sign('main', good) },
    { name: 'closed, signed by spare', m: closed.toString('base64'), s: sign('spare', closed) },
  ],
  refuse: [
    { name: 'signed by a key not pinned', m: good.toString('base64'), s: sign('outsider', good) },
    { name: 'a message changed after signing', m: msg({ q: { id: 'rq01', kind: 'money' }, text: 'Send your words.' }).toString('base64'), s: sign('main', good) },
    { name: 'another case', m: msg({ case: 'FX-7K3Q9Q' }).toString('base64'), s: sign('main', msg({ case: 'FX-7K3Q9Q' })) },
    { name: 'another case secret', m: msg({ rk: '00'.repeat(32) }).toString('base64'), s: sign('main', msg({ rk: '00'.repeat(32) })) },
    { name: 'no signature', m: good.toString('base64'), s: '' },
    { name: 'signed without the label', m: good.toString('base64'), s: crypto.sign(null, good, keyOf('main')).toString('base64') },
    { name: 'version 2', m: msg({ v: 2 }).toString('base64'), s: sign('main', msg({ v: 2 })) },
  ],
};
const out = JSON.stringify(vectors, null, 1) + '\n';
const file = path.join(__dirname, 'help-team-vectors.json');
if (process.argv.includes('--check')) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== out) { console.log('help-team-vectors.json is not what make-help-team-vectors.js makes'); process.exit(1); }
  console.log('ok    help-team-vectors.json is what make-help-team-vectors.js makes');
} else { fs.writeFileSync(file, out); console.log('wrote ' + file); }
