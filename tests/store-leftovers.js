'use strict';
/* store-leftovers.js: what the previous version left that its mint can say is done with, asked before the file is made.
 *
 *     node tests/store-leftovers.js            the cases, and the fixture the Swift runs against
 *     node tests/store-leftovers.js --write    the same, writing tests/fixtures/leftovers.json afresh
 *
 * Most people empty the previous version's wallet by sending a token. Its store is then left holding the sent token's
 * text (`foxy.cashu.outtoken`, and the note in `foxy.txmeta`), the invoices the receive screen made
 * (`foxy.cashu.quotes`) and history. The launch asks each one's mint (Foxy/WebStore/WebStore.swift `Leftovers`,
 * StoreLaunch.swift `LeftoverCheck`): what is live comes into the new file as a bring-in round, which the page brings in
 * (build/wallet/09-bring-in.js); what is done with is left; an answer that is not clear is the stop, nothing written.
 *
 * Here the native side's half is in JavaScript, written to give the same bytes as the Swift (`leftovers` below), and the
 * old store is made by Build 26's own wallet (the file FOXY_BUILD26_WALLET names, or `git show 34b338a6:Web/foxy-wallet.js`)
 * on a test mint, as a phone emptied in Build 26 holds it:
 *
 *   - the token claimed, its invoice run out: the wallet opens and nothing is brought;
 *   - the token not claimed: it comes into the file, and is taken back from it;
 *   - an invoice paid and not collected: it comes into the file, and the wallet collects it;
 *   - an invoice still open: it comes in, since it can still be paid after the launch;
 *   - the mint not answering, or answering what cannot be read: the stop, nothing written;
 *   - a kill at every batch of the bring-in, relaunched from the file: the token taken back once, never twice;
 *   - the money now beside a leftover (a piece in a pile): the stop, as before, nothing asked.
 *
 * tests/fixtures/leftovers.json holds each case's old store, the mint's answers and the native side's verdict and round,
 * and FoxyTests (LeftoversTests) holds the Swift to the same.
 */
const store = require('./page-store');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { loadReal, fakeMint, nativePhone, PHONE_WORDS, noBooks } = require('./harness');

const ROOT = path.join(__dirname, '..');
const BUILD26 = '34b338a6';
const MINT = 'https://m.test';
const FIXTURE = path.join(__dirname, 'fixtures', 'leftovers.json');
const UPGRADE_ROWS = path.join(__dirname, 'fixtures', 'upgrade-rows.json');
const BRING = 'foxy.store.bringin', BROUGHT = 'foxy.store.broughtin';

let failed = 0, passed = 0;
const ok = (good, name, detail) => {
  if (!good || process.env.FOXY_VERBOSE) console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
  if (!good) failed += 1; else passed += 1;
};
const settle = async (n) => { for (let i = 0; i < (n || 300); i++) await new Promise((r) => setTimeout(r, 0)); };

/* ---- the native side, in JavaScript: WebStore.swift's `moneyLike` and `Leftovers` --------------------------------- */

const EMPTY = ['', '[]', '{}', 'null', '""', '0'];
const NOT_WALLET = ['foxy.schema', 'foxy.counter.v1.sentToPhone', 'foxy.seed.v1.toPhone'];
const LISTED = new Set(['foxy.seed.v1', 'foxy.cashu.held', 'foxy.cashu.melting', 'foxy.cashu.swaps', 'foxy.cashu.move',
  'foxy.cashu.onchain.out', 'foxy.cashu.unitswap', 'foxy.cashu.convert', 'foxy.cashu.carry', 'foxy.cashu.outtoken',
  'foxy.req.unclaimed', 'foxy.flashcard.owed', 'foxy.flashcard.taken', 'foxy.flashcard.swaps',
  'foxy.cid.inbox', 'foxy.cid.offers', 'foxy.till.outbox', 'foxy.till.inbox', 'foxy.till.sales',
  'foxy.store.bringin', 'foxy.store.broughtleft']);
/* Listed keys judged entry by entry, or taken off (WebStore.swift `byEntry`, `offList`; red team 2026-11-22). */
const BY_ENTRY = new Set(['foxy.cashu.onchain.out', 'foxy.flashcard.kept', 'foxy.flashcard.swaps', 'foxy.till.outbox']);
const OFF_LIST = new Set(['foxy.cashu.convert', 'foxy.till.sales']);
const ALWAYS = new Set([...LISTED].filter((k) => !BY_ENTRY.has(k) && !OFF_LIST.has(k)));
const NEVER = new Set(['foxy.cashu.log', 'foxy.cashu.audit', 'foxy.cashu.quarantine']);
const KEYS = { outtoken: 'foxy.cashu.outtoken', quotes: 'foxy.cashu.quotes', quotesOld: 'foxy.cashu.quotes.old', txmeta: 'foxy.txmeta', log: 'foxy.cashu.log' };
const LEFT = new Set([KEYS.outtoken, KEYS.quotes, KEYS.quotesOld, KEYS.txmeta]);
const SKIPPED = new Set(['foxy.schema', 'foxy.seed.v1', 'foxy.seed.v1.toPhone', 'foxy.counter.v1.sentToPhone', 'foxy.price.last',
  'foxy.price.line', 'foxy.intro.seen', 'foxy.intro.day', 'foxy.mint.health']);
const GRACE = 300;

const parse = (t) => { try { return JSON.parse(t); } catch (e) { return undefined; } };
const walletName = (k) => { const n = k.indexOf('flash.') === 0 ? 'foxy.' + k.slice(6) : k; return n.indexOf('foxy.') === 0 && NOT_WALLET.indexOf(n) < 0 ? n : null; };
const isPile = (n) => n === 'foxy.cashu.proofs' || n.indexOf('foxy.cashu.proofs.') === 0;
const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : 0);
const blank = (v) => v === null || v === '' || v === 0 || (Array.isArray(v) && !v.length) || (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function holdsPiece(v, d) {
  if (d > 14) return false;
  if (typeof v === 'string') {
    if (/^cashu[AB]/.test(v)) return true;
    if (v.length > 1 && (v[0] === '{' || v[0] === '[')) { const inner = parse(v); if (inner !== undefined && typeof inner === 'object' && inner !== null) return holdsPiece(inner, d + 1); }
    return false;
  }
  if (Array.isArray(v)) return v.some((x) => holdsPiece(x, d + 1));
  if (isMap(v)) {
    if (typeof v.secret === 'string' && typeof v.C === 'string') return true;
    return Object.keys(v).some((k) => holdsPiece(v[k], d + 1));
  }
  return false;
}
function quoteMayBeMoney(e, ms) {
  if (!isMap(e)) return e !== null;
  if (e.unclaimed !== undefined || e.outputs !== undefined || (Array.isArray(e.tillLocked) && e.tillLocked.length > 0)) return true;
  const x = num(e.expiry);
  return !(x > 0) || x * 1000 > ms;
}
function moneyLike(name, value, ms) {
  if (NEVER.has(name)) return false;
  const p = parse(value);
  if (isPile(name) || ALWAYS.has(name)) {
    if (EMPTY.indexOf(value) >= 0) return false;
    if (p === undefined) return value.trim() !== '';
    return !blank(p);
  }
  if (name === KEYS.quotes || name === KEYS.quotesOld) {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    return p.some((e) => quoteMayBeMoney(e, ms));
  }
  if (name === 'foxy.cashu.onchain') {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    return p.some((r) => {
      if (!isMap(r)) return r !== null;
      if (Math.max(num(r.at), num(r.shown)) > ms - 7 * 86400000) return true;
      return r.privkey !== undefined && num(r.paid) > Math.max(num(r.issued), num(r.seenIssued));
    });
  }
  if (name === KEYS.txmeta) {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!isMap(p)) return !blank(p);
    return Object.keys(p).some((h) => isMap(p[h]) && typeof p[h].token === 'string' && p[h].token !== '');
  }
  // something in a record's field: anything but absent, null or an empty list (WebStore.holds)
  const holds = (v) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length);
  if (name === 'foxy.cashu.onchain.out') {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    // (PAID with its change's outputs still on it: carried, build 3)
    return p.some((r) => (isMap(r) ? holds(r.proofs) || String(typeof r.state === 'string' ? r.state : '').toUpperCase() !== 'PAID' : r !== null));
  }
  if (name === 'foxy.flashcard.kept') {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    return p.some((r) => (isMap(r) ? typeof r.state !== 'string' || r.state === 'kept' || r.state === 'posting' : r !== null));
  }
  if (name === 'foxy.flashcard.swaps') {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    // (the card's own change with no signature awaited: carried, build 3)
    return p.some((r) => (isMap(r) ? (r.asked !== undefined && r.asked !== null) : r !== null));
  }
  if (name === 'foxy.till.outbox') {
    // money while a row is not sent (the wallet's `!r.sentAt`) or is stranded; a sent row's proofs are the keeper's
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    return p.some((r) => (isMap(r) ? !r.sentAt || (r.stranded !== undefined && r.stranded !== null && r.stranded !== false && r.stranded !== 0) : r !== null));
  }
  if (name === 'foxy.cid.outbox') {
    if (p === undefined) return EMPTY.indexOf(value) < 0;
    if (!Array.isArray(p)) return !blank(p);
    return p.some((r) => (isMap(r) ? r.state !== 'collected' && r.state !== 'back' : r !== null));
  }
  return holdsPiece(p === undefined ? value : p, 0);
}

function mintAddress(v) {
  if (typeof v !== 'string') return null;
  let u; try { u = new URL(v); } catch (e) { return null; }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname) return null;
  return v.replace(/\/+$/, '');
}

/* A token's parts (mint and secrets), read with the page's own library: a second reader beside the Swift's own. */
let CT = null;
function tokenParts(text) {
  const t = String(text).trim();
  if (!/^cashu[AB]/.test(t)) return null;
  let d; try { d = CT.getTokenMetadata(t); } catch (e) { return null; }
  const mint = mintAddress(d && d.mint);
  const proofs = (d && d.incompleteProofs) || [];
  if (!mint || !proofs.length) return null;
  if (proofs.some((p) => typeof p.secret !== 'string' || !p.secret)) return null;
  return [{ mint, secrets: proofs.map((p) => p.secret) }];
}
function quoteAsk(e) {
  if (!isMap(e) || typeof e.quote !== 'string' || !e.quote || e.quote.length > 256) return null;
  const mint = mintAddress(e.mint);
  if (!mint || holdsPiece(e, 0)) return null;
  return 'quote|' + mint + '|' + e.quote;
}
const tokenAsk = (p) => 'token|' + p.mint + '|' + p.secrets.join(',');

function checkable(name, value, ms) {
  const p = parse(value);
  if (!LEFT.has(name) || p === undefined) return false;
  if (name === KEYS.outtoken) {
    if (!isMap(p) || typeof p.token !== 'string' || !tokenParts(p.token)) return false;
    const rest = Object.assign({}, p); delete rest.token;
    return !holdsPiece(rest, 0);
  }
  if (name === KEYS.quotes || name === KEYS.quotesOld) return Array.isArray(p) && p.every((e) => !quoteMayBeMoney(e, ms) || quoteAsk(e) !== null);
  if (name === KEYS.txmeta) return isMap(p) && Object.keys(p).every((h) => !(isMap(p[h]) && typeof p[h].token === 'string' && p[h].token) || !!tokenParts(p[h].token));
  return false;
}

/* JSON text of a string in ASCII, as StoreScript.jsonString writes it. */
function ascii(s) {
  let o = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7e && c !== 0x22 && c !== 0x5c && c !== 0x3c && c !== 0x3e && c !== 0x26) { o += s[i]; continue; }
    if (c === 0x22) o += '\\"'; else if (c === 0x5c) o += '\\\\'; else if (c === 0x0a) o += '\\n'; else if (c === 0x0d) o += '\\r'; else if (c === 0x09) o += '\\t';
    else o += '\\u' + c.toString(16).padStart(4, '0');
  }
  return o + '"';
}
/* WebStore.splitList: a JSON list cut at its top-level commas, each entry's text as written. */
function splitList(v) {
  const t = v.trim();
  if (t[0] !== '[') return null;
  const inner = t.slice(1, -1);
  if (!inner.trim()) return [];
  const out = []; let depth = 0, q = false, start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) { if (c === '\\') { i++; continue; } if (c === '"') q = false; continue; }
    if (c === '"') q = true; else if (c === '[' || c === '{') depth++; else if (c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { out.push(inner.slice(start, i).trim()); start = i + 1; }
  }
  out.push(inner.slice(start).trim());
  return out;
}
function splitMap(v) {
  const t = v.trim();
  const parts = splitList('[' + t.slice(1, -1) + ']');
  if (!parts) return null;
  return parts.map((p) => {
    let i = 1; for (; i < p.length; i++) { if (p[i] === '\\') { i++; continue; } if (p[i] === '"') break; }
    const keyText = p.slice(0, i + 1);
    return { key: JSON.parse(keyText), keyText, value: p.slice(i + 1).replace(/^\s*:/, '').trim() };
  });
}
const byBytes = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

function storeOf(items) {
  const by = new Map();
  for (const [k, v] of items) {
    const ours = k.indexOf('foxy.') === 0;
    const name = walletName(k);
    if (!name || name.indexOf('foxy.store.') === 0 || SKIPPED.has(name) || EMPTY.indexOf(v) >= 0) continue;
    if (by.has(name) && by.get(name).ours && !ours) continue;
    by.set(name, { v, ours });
  }
  const rows = [...by.keys()].sort(byBytes).map((k) => [k, by.get(k).v]);
  const h = crypto.createHash('sha256');
  const add = (s) => { const b = Buffer.from(s, 'utf8'); const len = Buffer.alloc(8); len.writeBigUInt64BE(BigInt(b.length)); h.update(len); h.update(Buffer.from([0])); h.update(b); };
  rows.forEach((r) => { add(r[0]); add(r[1]); });
  return { rows, print: h.digest().subarray(0, 16).toString('hex') };
}
const rowOf = (s, k) => { const r = s.rows.find((x) => x[0] === k); return r ? r[1] : null; };

/* Rows a new file is given that are not money by the record (WebStore.swift, `Leftovers.kept`): the carried ones with
 * something in them (a cashier code while its sales are listened for), and invoices whose own record says they ran out,
 * which no mint has settled while the record is there. */
const CARRIED_SINCE_2 = ['foxy.flashcard.cards', 'foxy.flashcard.loaded', 'foxy.flashcard.seen', 'foxy.till.sales', 'foxy.cashu.quarantine'];
const CARRIED_SINCE_3 = ['foxy.cashu.onchain.out', 'foxy.flashcard.swaps', 'foxy.shops', 'foxy.shop.runs', 'foxy.till.issued', 'foxy.till.tips.jobs',
  'foxy.till.tips.carry'];
const CARRIED = new Set(['foxy.till.passes', 'foxy.req.lockkeys', 'foxy.flashcard.lifted', 'foxy.flashcard.due', 'foxy.cid.recover',
  'foxy.cid.shown', 'foxy.cid.ids', 'foxy.cid.any'].concat(CARRIED_SINCE_2, CARRIED_SINCE_3));
/* The Ecash ID's rows (`Leftovers.carriedCid`): a version 1 mark from local builds before they were carried is owed them too (F2). */
const CARRIED_CID = ['foxy.cid.shown', 'foxy.cid.ids', 'foxy.cid.any'];
/* The carried rows a file whose `carried` meta is `mark` still lacks (WebStore.swift, `Leftovers.carriedOwed`). */
const CARRIED_VERSION = 3;
function carriedOwed(mark, print) {
  if (!print) return new Set();
  if (mark === CARRIED_VERSION + ':' + print) return new Set();
  if (mark === '2:' + print) return new Set(CARRIED_SINCE_3);
  if (mark === print) return new Set(CARRIED_SINCE_2.concat(CARRIED_SINCE_3, CARRIED_CID));
  return new Set(CARRIED);
}
function kept(name, value, ms) {
  const p = parse(value);
  if (p === undefined) return false;
  if (name === KEYS.quotes || name === KEYS.quotesOld) return Array.isArray(p) && p.some((e) => !!quoteAsk(e));
  if (name === 'foxy.till.passes') return Array.isArray(p) && p.some((r) => isMap(r) && num(r.exp) + 7 * 86400 > ms / 1000);
  // build 3: a PAID payout that still names its change's outputs; a card's swap row with the card's own change
  if (name === 'foxy.cashu.onchain.out') return Array.isArray(p) && p.some((r) => isMap(r) && String(typeof r.state === 'string' ? r.state : '').toUpperCase() === 'PAID'
    && r.outputs !== undefined && r.outputs !== null && !(Array.isArray(r.outputs) && !r.outputs.length));
  if (name === 'foxy.flashcard.swaps') return Array.isArray(p) && p.some((r) => isMap(r) && r.change !== undefined && r.change !== null);
  return CARRIED.has(name) && !blank(p);
}

/* What the look finds in one store: 'money', 'leftovers' or 'history', and the keys. */
function look(items, ms) {
  const money = new Set(), left = new Set(), light = new Set();
  for (const [k, v] of items) {
    const name = walletName(k);
    if (!name) continue;
    if (!moneyLike(name, v, ms)) { if (kept(name, v, ms)) light.add(name); continue; }
    if (checkable(name, v, ms)) left.add(name); else money.add(name);
  }
  left.forEach((n) => light.delete(n));
  light.forEach((n) => left.add(n));
  return { kind: money.size ? 'money' : left.size ? 'leftovers' : 'history', money: [...money].sort(), leftovers: [...left].sort() };
}

function asksOf(s, ms) {
  const out = [];
  const add = (a) => { if (out.indexOf(a) < 0) out.push(a); };
  const addToken = (t) => (tokenParts(t) || []).forEach((p) => add(tokenAsk(p)));
  for (const [name, value] of s.rows) {
    if (!moneyLike(name, value, ms)) continue;
    const p = parse(value);
    if (name === KEYS.outtoken && isMap(p) && typeof p.token === 'string') addToken(p.token);
    if ((name === KEYS.quotes || name === KEYS.quotesOld) && Array.isArray(p)) p.forEach((e) => { if (quoteMayBeMoney(e, ms)) { const a = quoteAsk(e); if (a) add(a); } });
    if (name === KEYS.txmeta && isMap(p)) Object.keys(p).sort().forEach((h) => { if (isMap(p[h]) && typeof p[h].token === 'string' && p[h].token) addToken(p[h].token); });
  }
  const extra = [];
  [KEYS.quotes, KEYS.quotesOld].forEach((k) => {
    const l = parse(rowOf(s, k) || 'null');
    (Array.isArray(l) ? l : []).forEach((e) => { if (!quoteMayBeMoney(e, ms)) { const a = quoteAsk(e); if (a && out.indexOf(a) < 0 && extra.indexOf(a) < 0) extra.push(a); } });
  });
  return { needed: out, extra };
}

function quoteFacts(s, a) {
  const f = { outputs: false, expiry: 0 };
  [KEYS.quotes, KEYS.quotesOld].forEach((k) => {
    const l = parse(rowOf(s, k) || 'null');
    (Array.isArray(l) ? l : []).forEach((e) => { if (quoteAsk(e) === a) { if (e.outputs !== undefined || (Array.isArray(e.tillLocked) && e.tillLocked.length > 0)) f.outputs = true; f.expiry = Math.max(f.expiry, num(e.expiry)); } });
  });
  return f;
}
function tokenVerdict(ys, states) {
  if (!ys.length) return null;
  let all = true;
  for (const y of ys) {
    const st = states[y.toLowerCase()];
    if (st === 'SPENT') continue;
    if (st === 'UNSPENT' || st === 'PENDING') { all = false; continue; }
    return null;
  }
  return all ? 'done' : 'live';
}
function quoteVerdict(o, f, nowS) {
  let st = typeof o.state === 'string' ? o.state.toUpperCase() : null;
  if (st === null && typeof o.paid === 'boolean') st = o.paid ? (o.issued === true ? 'ISSUED' : 'PAID') : 'UNPAID';
  if (st === 'ISSUED') return f.outputs ? 'live' : 'done';
  if (st === 'PAID') return 'live';
  if (st === 'UNPAID') { const said = num(o.expiry); const x = said > 0 ? said : f.expiry; return x > 0 && x + GRACE < nowS ? 'done' : 'live'; }
  return null;
}

function roundOf(s, verdicts, ms, at) {
  const tokenLive = (t) => (tokenParts(t) || []).some((p) => verdicts[tokenAsk(p)] === 'live');
  const items = []; const hashes = new Set();
  for (const [name, value] of s.rows) {
    if (name === KEYS.outtoken) {
      const o = parse(value);
      if (!moneyLike(name, value, ms) || !isMap(o) || typeof o.token !== 'string' || !tokenLive(o.token)) continue;
      items.push([name, value]);
      if (typeof o.hash === 'string' && o.hash) hashes.add(o.hash);
    } else if (name === KEYS.quotes || name === KEYS.quotesOld) {
      const texts = splitList(value); if (!texts) continue;
      const kept = texts.filter((t) => { const e = parse(t); const a = e !== undefined ? quoteAsk(e) : null; return !!a && verdicts[a] === 'live'; });
      if (kept.length) items.push([name, kept.length === texts.length ? value : '[' + kept.join(',') + ']']);
    } else if (name === KEYS.txmeta) {
      const entries = splitMap(value); if (!entries) continue;
      const kept = entries.filter((e) => { const m = parse(e.value); return isMap(m) && typeof m.token === 'string' && m.token && tokenLive(m.token); });
      kept.forEach((e) => hashes.add(e.key));
      if (kept.length) items.push([name, kept.length === entries.length ? value : '{' + kept.map((e) => e.keyText + ':' + e.value).join(',') + '}']);
    } else if (CARRIED.has(name) && !moneyLike(name, value, ms) && kept(name, value, ms)) {
      items.push([name, value]);
    }
  }
  if (!items.length) return null;
  const logText = rowOf(s, KEYS.log);
  if (hashes.size && logText) {
    const kept = (splitList(logText) || []).filter((t) => { const e = parse(t); return isMap(e) && typeof e.hash === 'string' && hashes.has(e.hash); });
    if (kept.length) items.push([KEYS.log, '[' + kept.join(',') + ']']);
  }
  items.sort((a, b) => byBytes(a[0], b[0]));
  return '{"fp":"' + s.print + '","at":' + at + ',"items":[' + items.map((r) => '[' + ascii(r[0]) + ',' + ascii(r[1]) + ']').join(',') + ']}';
}
const recordOf = (rounds) => (rounds.length ? '{"rounds":[' + rounds.join(',') + ']}' : null);

/* The launch's check against a mint's `handle` (null: a mint that does not answer). Answers { unclear } or
 * { verdicts, record }, and what the mint was asked and said, for the fixture. */
const yOf = (secret) => CT.hashToCurve(new Uint8Array(Buffer.from(String(secret), 'utf8'))).toHex(true);
function check(items, handle, ms) {
  const s = storeOf(items);
  const both = asksOf(s, ms);
  const asks = both.needed;
  const verdicts = {}; const said = { checkstate: {}, quotes: {} };
  const silent = new Set();
  for (const a of asks.concat(both.extra)) {
    const [kind, mint, rest] = [a.split('|')[0], a.split('|')[1], a.split('|').slice(2).join('|')];
    const extra = asks.indexOf(a) < 0;
    if (extra && silent.has(mint)) continue;
    if (!handle) { if (extra) { silent.add(mint); continue; } return { unclear: 'no answer', s, asks, said }; }
    if (kind === 'token') {
      const ys = rest.split(',').map(yOf);
      const r = handle({ url: mint + '/v1/checkstate', method: 'POST', body: JSON.stringify({ Ys: ys }) });
      const status = Number(r.split('\n')[0]); const body = parse(r.split('\n').slice(1).join('\n'));
      if (!(status >= 200 && status < 300) || !isMap(body) || !Array.isArray(body.states)) return { unclear: 'answer', s, asks, said };
      const states = {};
      body.states.forEach((e) => { if (isMap(e) && typeof e.Y === 'string' && typeof e.state === 'string') { states[e.Y.toLowerCase()] = e.state; said.checkstate[e.Y.toLowerCase()] = e.state; } });
      const v = tokenVerdict(ys, states);
      if (!v) return { unclear: 'not every piece', s, asks, said };
      verdicts[a] = v;
    } else {
      const r = handle({ url: mint + '/v1/mint/quote/bolt11/' + encodeURIComponent(rest), method: 'GET' });
      const status = Number(r.split('\n')[0]); const body = parse(r.split('\n').slice(1).join('\n'));
      const v = status >= 200 && status < 300 && isMap(body) ? quoteVerdict(body, quoteFacts(s, a), ms / 1000) : null;
      if (isMap(body) && status >= 200 && status < 300) said.quotes[rest] = body;
      if (!v) { if (extra) { silent.add(mint); continue; } return { unclear: 'answer ' + status, s, asks, said }; }
      verdicts[a] = v;
    }
  }
  const at = Math.floor(ms / 1000);
  const round = roundOf(s, verdicts, ms, at);
  return { s, asks, verdicts, said, round, record: recordOf(round ? [round] : []) };
}

/* ---- Build 26 makes the old store ---------------------------------------------------------------------------- */

let wallet26 = process.env.FOXY_BUILD26_WALLET || '';
let made26 = '';
function build26Path() {
  if (wallet26) return wallet26;
  try {
    const text = execFileSync('git', ['show', BUILD26 + ':Web/foxy-wallet.js'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    made26 = path.join(require('os').tmpdir(), 'foxy-build26-wallet-' + process.pid + '.js');
    fs.writeFileSync(made26, text);
    wallet26 = made26;
    return wallet26;
  } catch (e) {
    return '';
  }
}

/* A page on `o.words`, its mint `o.mint` (made on its window when none), its store `o.storage`; Build 26's wallet with
 * `o.build26`. `net.down`: no answer from the mint. */
function page(o) {
  const phone = nativePhone({ words: o.words || PHONE_WORDS });
  if (o.phone) { phone.counters = o.phone.counters; phone.locks = o.phone.locks; }
  let mint = o.mint || null;
  const net = { down: false };
  const actions = [];
  const answer = (w, id, text, err) => setTimeout(() => w.FoxyWallet && w.FoxyWallet._scanResult(id, text, err), 0);
  store.setMode(o.build26 ? 0 : 3);
  // the stand-in's options are taken by a page on the native store only (Build 26's runs on WebKit's own)
  if (!o.build26) store.next(o.killAt ? { killAt: o.killAt } : {});
  if (o.build26) process.env.FOXY_WALLET_JS = build26Path();
  let ctx;
  try {
    ctx = loadReal({
      storage: o.storage,
      bridge: (w, m) => {
        actions.push(m.action);
        if (m.action === 'cashuIdInboxOpen') return answer(w, m.id, '1');
        if (m.action === 'mintRequest') return net.down ? answer(w, m.id, null, 'the mint did not answer') : answer(w, m.id, mint.handle(m));
        if (m.action === 'log') return undefined;
        const got = phone.answer(w, m);
        if (!got) return m.id ? answer(w, m.id, null, 'not in this test') : undefined;
        return Promise.resolve(got).then((r) => answer(w, m.id, r[0], r[1]));
      },
      before: (w) => { phone.attach(w); if (!mint) mint = fakeMint(w, Object.assign({ p2pk: true }, o.mintOpts || {})); },
    });
  } finally {
    delete process.env.FOXY_WALLET_JS;
  }
  ctx.W._nodeProbeDelay = [86400000, 86400000];
  if (!CT) CT = ctx.window.CashuTS;
  Object.assign(ctx, { mint, phone, net, actions, native: ctx.window.__foxyNative ? ctx.window.__foxyNative() : null });
  return ctx;
}
const every = (ctx) => { const o = {}; for (let i = 0; i < ctx.storage.length; i++) { const k = ctx.storage.key(i); o[k] = ctx.storage.getItem(k); } return o; };
const read = (ctx, k, d) => { try { const v = JSON.parse(ctx.storage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };

/* A piece spent at the mint behind the wallet's back: a token's pieces melted for a 2-sat invoice, no change asked. */
function spendAtMint(mint, proofs) {
  const q = JSON.parse(mint.handle({ url: MINT + '/v1/melt/quote/bolt11', method: 'POST',
    body: JSON.stringify({ request: 'lnbc20n1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq', unit: 'sat' }) }).split('\n').slice(1).join('\n'));
  const r = mint.handle({ url: MINT + '/v1/melt/bolt11', method: 'POST', body: JSON.stringify({ quote: q.quote, inputs: proofs, outputs: [] }) });
  if (!/^200/.test(r)) throw new Error('the test could not spend the pieces: ' + r);
}

/* A Build 26 wallet emptied by sending a token: 1,000 sat claimed from an invoice, all of it sent as a token, and an
 * invoice for 500 made after (the receive screen makes one). `o.paid`: that invoice paid at the mint and not collected
 * (the phone was closed first). `o.claimed`: the token claimed by its receiver. Answers the old store as WebKit holds it. */
async function emptied26(o) {
  const b = page({ build26: true, mintOpts: { quotesUnpaid: true } });
  noBooks(b, 'Build 26, making the old store');
  await b.W.connect(MINT, { remember: true });
  const inv = await b.W.invoice(1000, '');
  b.mint.payQuote(inv.hash);
  await b.W.claim(inv.hash);
  const bal = Number(await b.W.balanceSats());
  const sent = await b.W.sendToken(bal, { unit: 'sat' });
  const later = await b.W.invoice(500, '');
  if (o.paid) b.mint.payQuote(later.hash);
  // MY CASHU ID opened in Build 26: the phone listens for payments to it from then on (`foxy.cid.shown`)
  if (o.idShown) { await b.W.cashuIdMine(); await b.W.cashuIdShown(); }
  await settle(100);
  if (o.claimed) spendAtMint(b.mint, b.W.tokenInfo(sent.token).proofs.map((p) => ({ id: p.id, amount: Number(p.amount), secret: p.secret, C: p.C })));
  const items = Object.keys(every(b)).sort().map((k) => [k, b.storage.getItem(k)]);
  return { items, mint: b.mint, phone: b.phone, token: sent.token, sent, quote: later.hash, balance: bal };
}

/* The new wallet, its file as the launch made it (`record`: the bring-in record, or nothing), connected. */
async function newWallet(w, record, more) {
  const file = record ? { [BRING]: record } : {};
  const c = page(Object.assign({ storage: file, mint: w.mint, phone: w.phone }, more || {}));
  await c.W.connect(MINT, { remember: true });
  return c;
}

/* ---- the cases ------------------------------------------------------------------------------------------------- */

async function main() {
  if (!build26Path()) {
    console.log('FAIL  Build 26\'s wallet is not here: set FOXY_BUILD26_WALLET, or run in a clone that has commit ' + BUILD26);
    process.exit(1);
  }
  const fixture = { about: 'tests/store-leftovers.js: old stores Build 26 left after emptying by a token, what their mint said, and what the launch makes of them (Foxy/WebStore/WebStore.swift Leftovers; FoxyTests LeftoversTests)', cases: [] };
  /* Each case as the fixture keeps it: the store's own reserve (three quarters of a megabyte of one letter, which the
   * print and every round leave out) cut to its first 64 characters. */
  const keep = (name, all, ms, c) => fixture.cases.push({
    name, now: ms, items: all.map(([k, v]) => [k, k === 'foxy.store.reserve' ? v.slice(0, 64) : v]), kind: look(all, ms).kind, leftovers: look(all, ms).leftovers, print: c.s.print,
    asks: c.asks.length, extra: asksOf(c.s, ms).extra.length,
    mintAnswers: Object.keys(c.said.checkstate).length || Object.keys(c.said.quotes).length || c.unclear === undefined ? c.said : null,
    unclear: c.unclear !== undefined, verdicts: c.verdicts ? Object.keys(c.verdicts).sort().map((k) => c.verdicts[k]) : null,
    record: c.record === undefined ? null : c.record,
  });

  // 00. build 3's carried rows, both halves (the on-chain payout and the card's swaps; the shops, sale keys and tips): a
  //     version-2 mark is owed all seven, and the Swift's own sets say the same
  {
    const seven = ['foxy.cashu.onchain.out', 'foxy.flashcard.swaps', 'foxy.shops', 'foxy.shop.runs', 'foxy.till.issued',
      'foxy.till.tips.jobs', 'foxy.till.tips.carry'];
    const owed = carriedOwed('2:ab', 'ab');
    ok(owed.size === 7 && seven.every((k) => owed.has(k)), 'a version-2 mark is owed all seven of build 3\'s rows', [...owed].join(','));
    ok(seven.every((k) => carriedOwed('ab', 'ab').has(k)) && CARRIED_SINCE_2.every((k) => carriedOwed('ab', 'ab').has(k)), 'a version-1 mark is owed since 2 and since 3');
    ok(carriedOwed('3:ab', 'ab').size === 0, 'version 3 is owed nothing');
    const swift = fs.readFileSync(path.join(__dirname, '..', 'Foxy', 'WebStore', 'WebStore.swift'), 'utf8');
    const setOf = (name) => { const m = swift.match(new RegExp('static let ' + name + ': Set<String> = \\[([^\\]]*)\\]')); return m ? new Set(m[1].match(/"[^"]+"/g).map((q) => q.slice(1, -1))) : null; };
    const s3 = setOf('carriedSince3'), s2 = setOf('carriedSince2');
    ok(s3 && s3.size === 7 && seven.every((k) => s3.has(k)), 'WebStore.swift carriedSince3 is the seven', s3 && [...s3].join(','));
    ok(s2 && s2.size === CARRIED_SINCE_2.length && CARRIED_SINCE_2.every((k) => s2.has(k)), 'WebStore.swift carriedSince2 is the model\'s');
    ok(/static let carriedVersion = 3\b/.test(swift), 'WebStore.swift carries at version 3');
  }

  // 0. rows Build 26 keeps once they are finished, and rows still holding money (tests/fixtures/upgrade-rows.json, which
  //    FoxyTests UpgradeRowsTests reads too): each read as the Swift reads it (red team 2026-11-22)
  {
    const v = JSON.parse(fs.readFileSync(UPGRADE_ROWS, 'utf8'));
    for (const r of v.rows) {
      ok(moneyLike(r.key, r.value, v.now) === r.money, 'upgrade rows: ' + r.why + ' (' + r.key + ') is ' + (r.money ? '' : 'not ') + 'money');
      if (r.carried !== undefined) ok(kept(r.key, r.value, v.now) === r.carried, 'upgrade rows: ' + r.why + ' (' + r.key + ') is ' + (r.carried ? '' : 'not ') + 'carried');
    }
  }

  // 1. the token claimed, the invoice after it run out: the wallet opens, nothing brought
  {
    const w = await emptied26({ claimed: true });
    const ms = Date.now() + 2 * 3600 * 1000;
    const l = look(w.items, Date.now());
    ok(l.kind === 'leftovers' && l.leftovers.join() === [KEYS.outtoken, KEYS.quotes, KEYS.txmeta].join(),
      'Build 26 emptied by a token holds only leftovers: the last token, the invoice and the note', JSON.stringify(l));
    const c = check(w.items, w.mint.handle, ms);
    ok(!c.unclear && c.record === null, 'claimed: the mint says the token is spent, nothing comes into the file', JSON.stringify(c.verdicts));
    keep('claimed, the invoice run out', w.items, ms, c);
    const n = await newWallet(w, c.record);
    ok(!n.W.bringInWaiting(), 'claimed: the wallet opens with nothing to bring in');
    ok(Number(await n.W.balanceSats()) === 0 && !n.W.lastToken(), 'claimed: no balance, no token');
  }

  // 1b. the token claimed, the invoice still open: it comes in, since it can still be paid after the launch
  {
    const w = await emptied26({ claimed: true });
    const ms = Date.now();
    const c = check(w.items, w.mint.handle, ms);
    const round = c.record && JSON.parse(c.record).rounds[0];
    ok(!c.unclear && round && round.items.map((i) => i[0]).join() === KEYS.quotes, 'claimed, invoice open: only the invoice comes in',
      round && round.items.map((i) => i[0]).join());
    keep('claimed, the invoice still open', w.items, ms, c);
    const n = await newWallet(w, c.record);
    const r = await n.W.bringIn();
    ok(r.done && r.invoices === 1 && r.tokens === 0, 'claimed, invoice open: brought in, said as one invoice', JSON.stringify(r));
    ok(read(n, KEYS.quotes, []).some((q) => q.quote === w.quote), 'claimed, invoice open: the wallet watches it');
    w.mint.payQuote(w.quote);
  }

  // 2. the token not claimed: it comes into the file and is taken back from it
  {
    const w = await emptied26({});
    const ms = Date.now() + 2 * 3600 * 1000;
    const c = check(w.items, w.mint.handle, ms);
    const round = c.record && JSON.parse(c.record).rounds[0];
    const keys = round ? round.items.map((i) => i[0]).join() : '';
    ok(!c.unclear && keys === [KEYS.log, KEYS.outtoken, KEYS.txmeta].join(), 'unclaimed: the token, its note and its entry come in', keys);
    keep('unclaimed', w.items, ms, c);
    const n = await newWallet(w, c.record);
    ok(n.W.bringInWaiting(), 'unclaimed: the record waits for a route');
    const r = await n.W.bringIn();
    await settle(50);
    ok(r.done && r.tokens === 1 && r.invoices === 0, 'unclaimed: brought in, said as one token', JSON.stringify(r));
    const last = n.W.lastToken() || {};
    ok(last.token === w.token, 'unclaimed: the last token is the one sent');
    const hash = last.hash;
    ok(n.W.tagsFor(hash).token === w.token, 'unclaimed: its note holds it, so its entry offers it back');
    const entry = read(n, KEYS.log, []).filter((e) => e.hash === hash);
    ok(entry.length === 1 && entry[0].brought === true && entry[0].dir === 'out', 'unclaimed: its entry is there, brought, never counted');
    ok(Number(await n.W.balanceSats()) === 0, 'unclaimed: nothing is added to the balance by the bring-in');
    const back = await n.W.takeBackToken(w.token);
    await settle(50);
    ok(Number(await n.W.balanceSats()) === w.balance, 'unclaimed: taken back, the balance is the token\'s', JSON.stringify(back));
    let twice = null;
    try { await n.W.takeBackToken(w.token); } catch (e) { twice = e; }
    ok(twice !== null && Number(await n.W.balanceSats()) === w.balance, 'unclaimed: taken back once, never twice');
    ok(n.native.violations.length === 0, 'unclaimed: nothing left before its write was durable', n.native.violations.join('; '));
    // the app says so once (build/app/06-wallet-boot-and-restore.js `broughtInSay`)
    const said = sayOf(r);
    ok(/^Foxy brought in what the previous version left on this phone: an ecash token you sent that nobody has claimed yet\. You can take it back from your history\.$/.test(said),
      'unclaimed: the words said once', said);
    // the round over a wallet that made a token of its own since (its last token, its note): only the brought one is said
    const own = await newWallet(w, c.record);
    const inv = await own.W.invoice(300, '');
    w.mint.payQuote(inv.hash);
    await own.W.claim(inv.hash);
    const mine = await own.W.sendToken(300, { unit: 'sat' });
    await settle(50);
    const o = await own.W.bringIn();
    await settle(50);
    ok(o.done && o.tokens === 1 && (own.W.lastToken() || {}).token === mine.token && own.W.tagsFor((own.W.lastToken() || {}).hash).token === mine.token,
      'unclaimed: over a wallet with a token of its own, that one is never said as brought, and stays its last token', JSON.stringify(o));
    ok(Object.values(read(own, KEYS.txmeta, {})).some((m) => m && m.token === w.token), 'unclaimed: and the brought token is on its note, offered back from its entry');
    // and a last token of its own that says less than the brought one: the brought fields join it, its token stays, unsaid
    const lean = await newWallet(w, c.record, { storage: { [BRING]: c.record, [KEYS.outtoken]: JSON.stringify({ token: mine.token, hash: 'mine-1' }) } });
    const l = await lean.W.bringIn();
    ok(l.done && l.tokens === 1 && (lean.W.lastToken() || {}).token === mine.token, 'unclaimed: a last token of the wallet\'s own, merged with the brought one, is not said as brought', JSON.stringify(l));
  }

  // 3. an invoice paid and not collected: it comes in, and the wallet collects it
  {
    const w = await emptied26({ claimed: true, paid: true });
    const ms = Date.now() + 2 * 3600 * 1000;
    const c = check(w.items, w.mint.handle, ms);
    const round = c.record && JSON.parse(c.record).rounds[0];
    ok(!c.unclear && round && round.items.map((i) => i[0]).join() === KEYS.quotes, 'paid invoice: only it comes in, its token spent',
      round && round.items.map((i) => i[0]).join());
    keep('a paid invoice not collected', w.items, ms, c);
    const n = await newWallet(w, c.record);
    // the app's own handler of a route, as it runs when Tor is up: the bring-in, the words, and the invoice asked about
    const app = await onRoute(n);
    ok(!n.W.bringInWaiting(), 'paid invoice: brought in');
    ok(Number(await n.W.balanceSats()) === 500, 'paid invoice: collected into the balance with nothing else asked', String(await n.W.balanceSats()));
    ok(!read(n, KEYS.quotes, []).some((q) => q.quote === w.quote), 'paid invoice: and off the list');
    ok(app.said.length === 1 && /an invoice that can still be paid or collected\.$/.test(app.said[0]), 'paid invoice: the words said once', JSON.stringify(app.said));
  }

  // 4. the mint does not answer, or answers what cannot be read: the stop, nothing written
  {
    const w = await emptied26({});
    const ms = Date.now() + 2 * 3600 * 1000;
    const c = check(w.items, null, ms);
    ok(!!c.unclear && c.record === undefined, 'mint offline: not clear, the stop', c.unclear);
    keep('the mint offline', w.items, ms, c);
    const odd = check(w.items, (m) => (/checkstate/.test(m.url) ? '200\n{"states":[{"Y":"02","state":"SPENT"}]}' : w.mint.handle(m)), ms);
    ok(!!odd.unclear, 'a mint that leaves a piece out of its answer: not clear, the stop', odd.unclear);
    const down = check(w.items, () => '503\n{"detail":"busy"}', ms);
    ok(!!down.unclear, 'a mint that answers 503: not clear, the stop', down.unclear);
  }

  // 5. money now beside a leftover: the stop as before, nothing asked
  {
    const w = await emptied26({});
    const items = w.items.concat([['foxy.cashu.proofs.' + MINT, '[{"amount":8,"secret":"s1","C":"02aa","id":"00aa"}]']]);
    const l = look(items, Date.now());
    ok(l.kind === 'money' && l.money.join() === 'foxy.cashu.proofs.' + MINT, 'a piece in a pile beside the leftovers: money, the stop', JSON.stringify(l));
    // and a token this cannot read in the last token: money
    const bad = w.items.map(([k, v]) => (k === KEYS.outtoken ? [k, JSON.stringify(Object.assign(JSON.parse(v), { token: 'cashuBo2FteBtodHRwczovL20uZXhhbXBsZQ' }))] : [k, v]));
    ok(look(bad, Date.now()).kind === 'money', 'a token that cannot be read whole: money, the stop');
    // and an invoice that names no mint
    const noMint = w.items.map(([k, v]) => (k === KEYS.quotes ? [k, JSON.stringify(JSON.parse(v).map((q) => { const c = Object.assign({}, q); delete c.mint; return c; }))] : [k, v]));
    ok(look(noMint, Date.now()).kind === 'money', 'an invoice that names no mint: money, the stop');
  }

  // 6. a kill at every batch of the bring-in, relaunched from the file: the token taken back once, never twice
  {
    const w = await emptied26({});
    const c = check(w.items, w.mint.handle, Date.now() + 2 * 3600 * 1000);
    const whole = await newWallet(w, c.record);
    const from = whole.native.batches.length;
    await whole.W.bringIn();
    await settle(100);
    const total = whole.native.batches.length;
    ok(total > from, 'kills: the bring-in is a batch of its own', from + ' to ' + total);
    let kills = 0;
    for (let n = 0; n <= total; n++) {
      for (const lose of [false, true]) {
        const k = page({ storage: { [BRING]: c.record }, mint: w.mint, phone: w.phone, killAt: { n, lose } });
        let done = false;
        (async () => { await k.W.connect(MINT, { remember: true }); await k.W.bringIn(); })().then(() => { done = true; }, () => { done = true; });
        for (let i = 0; i < 4000 && !done && !k.native.killed; i++) await new Promise((r) => setTimeout(r, 0));
        await settle(50);
        if (!k.native.killed) continue;
        kills += 1;
        const found = k.native.kill();
        const back = page({ storage: Object.fromEntries(found.file), mint: w.mint, phone: w.phone });
        const name = 'killed at batch ' + n + (lose ? ' with the answer lost' : '');
        ok(!(back.storage.getItem(BRING) !== null && back.storage.getItem(BROUGHT) !== null), name + ': the record or the done mark, never both');
        await back.W.connect(MINT, { remember: true });
        if (back.W.bringInWaiting()) await back.W.bringIn();
        await settle(50);
        ok((back.W.lastToken() || {}).token === w.token, name + ': the token is there to take back');
      }
    }
    console.log('the bring-in killed at every batch and relaunched ' + kills + ' times');
    ok(kills >= 2, 'kills: killed at least at the bring-in\'s own batch', String(kills));
    const taker = await newWallet(w, c.record);
    await taker.W.bringIn();
    await taker.W.takeBackToken(w.token);
    await settle(50);
    ok(Number(await taker.W.balanceSats()) === w.balance, 'kills: the token is taken back once at the end', String(await taker.W.balanceSats()));
  }

  // 7. the Ecash ID shown in Build 26: the new file is given when it came into use, and listens for it (red team 2026-11-22, EID-S7.2)
  {
    const w = await emptied26({ claimed: true, idShown: true });
    const ms = Date.now() + 2 * 3600 * 1000;
    const shown = (w.items.find((i) => i[0] === 'foxy.cid.shown') || [])[1];
    ok(!!shown, 'ID shown: Build 26 noted when its Ecash ID came into use', String(shown));
    const c = check(w.items, w.mint.handle, ms);
    const round = c.record && JSON.parse(c.record).rounds[0];
    const keys = round ? round.items.map((i) => i[0]) : [];
    ok(!c.unclear && keys.indexOf('foxy.cid.shown') >= 0 && keys.every((k) => /^foxy\.cid\./.test(k)), 'ID shown: only the Ecash ID’s rows come into the file', keys.join());
    keep('claimed, the Ecash ID shown', w.items, ms, c);
    const n = await newWallet(w, c.record);
    const r = await n.W.bringIn();
    await settle(50);
    ok(r.done && n.storage.getItem('foxy.cid.shown') === shown, 'ID shown: brought in as it was', JSON.stringify([r.done, n.storage.getItem('foxy.cid.shown')]));
    const from = n.actions.length;
    await n.W.cashuIdListen();
    ok(n.actions.slice(from).indexOf('cashuIdInboxOpen') >= 0, 'ID shown: and the new wallet listens for payments to its ID', n.actions.slice(from).join());
    // without the rows (as before): a file that is not told listens for nothing
    const bare = await newWallet(w, null);
    const from2 = bare.actions.length;
    await bare.W.cashuIdListen();
    ok(bare.actions.slice(from2).indexOf('cashuIdInboxOpen') < 0, 'ID shown: a file not given them would not have listened', bare.actions.slice(from2).join());
  }

  // the fixture: written with --write, otherwise each frozen case run again through the stand-in and compared
  if (process.argv.includes('--write')) {
    fs.writeFileSync(FIXTURE, JSON.stringify(fixture, null, 1) + '\n');
    console.log('wrote ' + path.relative(ROOT, FIXTURE) + ' (' + fixture.cases.length + ' cases)');
  } else {
    const frozen = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    ok(frozen.cases.length >= 5, 'the fixture holds the cases', String(frozen.cases.length));
    for (const f of frozen.cases) {
      const handle = f.mintAnswers ? replay(f.mintAnswers) : null;
      const c = check(f.items, handle, f.now);
      ok(look(f.items, f.now).kind === f.kind && c.s.print === f.print && c.asks.length === f.asks && asksOf(c.s, f.now).extra.length === f.extra,
        f.name + ' (frozen): the look, the print and the questions');
      ok(!!c.unclear === f.unclear && (c.record === undefined ? null : c.record) === f.record, f.name + ' (frozen): the verdict and the record, byte for byte');
    }
  }
  if (made26) { try { fs.unlinkSync(made26); } catch (e) {} }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

/* A mint that answers as the fixture says it did: a piece's state by its Y (a Y it was not asked about is unspent, as a
 * mint answers), an invoice's state by its id. */
function replay(said) {
  return (m) => {
    const p = new URL(m.url).pathname;
    if (p === '/v1/checkstate') {
      const Ys = JSON.parse(m.body).Ys;
      return '200\n' + JSON.stringify({ states: Ys.map((Y) => ({ Y, state: said.checkstate[Y.toLowerCase()] || 'UNSPENT', witness: null })) });
    }
    const id = decodeURIComponent(p.split('/').pop());
    return said.quotes[id] ? '200\n' + JSON.stringify(said.quotes[id]) : '400\n{"detail":"quote not found","code":20007}';
  };
}

/* The app's handler of a route coming up (06-wallet-boot-and-restore.js `claimWhenRouteReturns`), run on the page with
 * the app's own `broughtInSay` and nothing else of the app: what it said, once its work is done. */
async function onRoute(ctx) {
  const src = fs.readFileSync(path.join(ROOT, 'build', 'app', '06-wallet-boot-and-restore.js'), 'utf8');
  const body = (name) => {
    const at = src.indexOf('  ' + name + '() {');
    return src.slice(at + name.length + 6, src.indexOf('\n  }\n', at));
  };
  const said = [];
  const app = {
    said,
    toast: (t) => said.push(t),
    refreshBalance: () => {}, loadHistory: () => {},
    broughtInSay(r) { return sayOf(r, this); },
  };
  // eslint-disable-next-line no-new-func
  app.bringInNow = function () { return new Function('window', body('bringInNow')).call(this, ctx.window); };
  // eslint-disable-next-line no-new-func
  new Function('window', body('claimWhenRouteReturns')).call(app, ctx.window);
  if (app._routeWork) await app._routeWork;
  await settle(200);
  return app;
}

/* The app's words for a bring-in (06-wallet-boot-and-restore.js `broughtInSay`), run on its own. */
function sayOf(r, app) {
  const src = fs.readFileSync(path.join(ROOT, 'build', 'app', '06-wallet-boot-and-restore.js'), 'utf8');
  const at = src.indexOf('  broughtInSay(r) {');
  const end = src.indexOf('\n  }\n', at);
  const body = src.slice(at + '  broughtInSay(r) {'.length, end);
  let said = null;
  // eslint-disable-next-line no-new-func
  const f = new Function('r', body);
  f.call({ toast: (t) => { said = t; if (app) app.toast(t); } }, r);
  return said;
}

main().catch((e) => { console.log('THREW ' + ((e && e.stack) || e)); process.exit(1); });
