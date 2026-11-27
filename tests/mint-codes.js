'use strict';
/* mint-codes.js — a mint's refusal read the same way whichever NUT error table the mint follows.
 *
 *     node tests/mint-codes.js
 *
 * The NUT error codes were renumbered in late 2025 (cashubtc/nuts error_codes.md), and the mints in the field send both
 * tables: Nutshell up to 0.18 and CDK up to 0.14 the old, Nutshell 0.21 and CDK 0.15 on the new, Nutshell 0.19 and 0.20
 * mostly the new. Five numbers mean one thing in the old table and another in the new (11002, 11003, 11004, 11005 and
 * 11012); for those the words decide, and without words the reading that keeps money safe is taken. Every answer below is
 * one a released mint gives, code and words as its source has them (docs/CASHU-CONFORMANCE.md "Mint error codes").
 *
 *   A. every answer read as what it is (`_mintSaid`), and definite only where nothing of the request was done;
 *   B. the wallet's own readings that act on it: used counters, spent, never issued, keyset, quote not paid yet. */
const { load } = require('./harness');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};
const ctx = load({});
const W = ctx.W;
// status: the HTTP status (400 unless said); body: the JSON as it came, for a mint whose words are in `error` (CDK 0.8)
const said = (code, detail, status, body) => {
  const e = new Error(detail);
  if (code !== null) e.code = code;
  e.status = status || 400;
  if (body) e.body = body;
  return W._mintSaid(e);
};

// [who says it, code, words, kind, definite]
const ANSWERS = [
  // Nutshell 0.21 and later, and the NUT table now
  ['Nutshell new', 10001, 'proofs could not be verified', 'not-verified', true],
  // 10001 by its words (review 2026-11-20, H1): "no secret in proofs" is a request made wrong, never "not verified"
  ['Nutshell new', 10001, 'no secret in proofs', 'malformed', true],
  ['Nutshell new', 11001, 'proofs already spent', 'spent', true],
  ['Nutshell new', 11002, 'proofs are pending', 'pending', false],
  ['Nutshell new', 11003, 'outputs already signed', 'signed', true],
  ['Nutshell new', 11004, 'outputs are pending', 'outputs-pending', true],
  ['Nutshell new', 11000, 'inputs (8) - fees (0) vs outputs (9) are not balanced.', 'unbalanced', true],
  ['NUT table new', 11005, 'Transaction is not balanced (inputs != outputs)', 'unbalanced', true],
  ['Nutshell new', 11006, 'Amount must be between 1 and 1000', 'limit', true],
  ['Nutshell new', 11007, 'Duplicate inputs provided', 'duplicate-inputs', true],
  ['Nutshell new', 11008, 'Duplicate outputs provided', 'signed', true],
  ['Nutshell new', 11010, 'Inputs and outputs not of same unit', 'unit', true],
  ['Nutshell new', 11011, 'Amountless invoice is not supported', 'amountless', true],
  ['Nutshell new', 11012, 'Amount in request does not equal invoice', 'pending', false],
  ['Nutshell new', 11013, 'Unit in request is not supported', 'unit', true],
  ['Nutshell new', 12001, 'keyset not found: 00ab', 'keyset-unknown', true],
  ['Nutshell new', 12002, 'keyset is inactive, cannot sign messages', 'keyset-inactive', true],
  ['NUT table new', 12003, 'Keyset has expired', 'keyset-expired', true],
  ['Nutshell new', 20001, 'quote not paid', 'quote-not-paid', true],
  ['Nutshell new', 20002, 'quote already issued', 'quote-issued', true],
  ['Nutshell new', 20005, 'Mint quote already pending', 'quote-pending', false],
  ['Nutshell new', 20006, 'invoice already paid', 'invoice-paid', true],
  ['Nutshell new', 20007, 'quote is expired', 'quote-expired', true],
  ['Nutshell new', 20008, 'Signature for mint request invalid', 'witness', true],
  ['Nutshell new', 11000, 'validation of input spending conditions failed.', 'witness', true],
  ['Nutshell new', 11000, 'Mint quote not found.', 'refused', true],
  ['Nutshell new', 10000, 'Mint has reached maximum balance.', 'refused', true],
  // Nutshell 0.19 and 0.20: the new numbers, with two old ones still on 11003 and 11004
  ['Nutshell 0.19', 11003, 'secret too long', 'malformed', true],
  ['Nutshell 0.20', 11004, 'witness too long', 'malformed', true],
  // Nutshell up to 0.18
  ['Nutshell old', 10002, 'outputs have already been signed before.', 'signed', true],
  ['Nutshell old', 10003, 'proofs could not be verified', 'not-verified', true],
  ['Nutshell old', 11001, 'Token already spent.', 'spent', true],
  ['Nutshell old', 11002, 'inputs (8) - fees (0) vs outputs (9) are not balanced.', 'unbalanced', true],
  ['Nutshell old', 11003, 'secret too long', 'malformed', true],
  ['Nutshell old', 11004, 'no secret in proofs', 'malformed', true],
  ['Nutshell old', 11005, 'inputs have different units.', 'unit', true],
  ['Nutshell old', 11000, 'proofs are pending.', 'pending', false],
  ['Nutshell old', 11000, 'keyset id unknown.', 'keyset-unknown', true],
  ['Nutshell old', 11000, 'keyset id inactive.', 'keyset-inactive', true],
  ['Nutshell old', 11000, 'Mint quote already pending.', 'quote-pending', false],
  ['Nutshell old', 11000, 'Mint quote is not paid yet.', 'quote-not-paid', true],
  ['Nutshell old', 11000, 'Melt quote already paid or pending.', 'quote-pending', false],
  ['Nutshell old', 11000, 'Mint quote already issued.', 'quote-issued', true],
  ['Nutshell old', 11000, 'quote expired', 'quote-expired', true],
  ['Nutshell old', 20001, 'quote not paid', 'quote-not-paid', true],
  // CDK 0.15 and later
  ['CDK new', 10001, 'Token not verified', 'not-verified', true],
  ['CDK new', 10001, 'Could not verify DLEQ proof', 'not-verified', true],
  ['NUT table new', 10001, 'Proof verification failed', 'not-verified', true],
  ['no words that tell', 10001, 'error', 'refused', true],
  ['no words that tell', 10001, 'proofs are pending', 'pending', false],
  ['CDK new', 11001, 'Token Already Spent', 'spent', true],
  ['CDK new', 11002, 'Token Pending', 'pending', false],
  ['CDK new', 11003, 'Blinded Message is already signed', 'signed', true],
  ['CDK new', 11004, 'Outputs are pending', 'outputs-pending', true],
  ['CDK new', 11005, 'Inputs: 8, Outputs: 9, expected_fee: 0. Transaction inputs should equal outputs less fee', 'unbalanced', true],
  ['CDK new', 11005, 'Insufficient funds', 'unbalanced', true],
  ['CDK new', 11013, 'Unit unsupported', 'unit', true],
  ['CDK new', 12001, 'Unknown Keyset', 'keyset-unknown', true],
  ['CDK new', 12002, 'Inactive Keyset', 'keyset-inactive', true],
  ['CDK new', 12003, 'Keyset has expired', 'keyset-expired', true],
  ['CDK new', 20005, 'Quote pending', 'quote-pending', false],
  ['CDK new', 20006, 'Invoice already paid or pending', 'invoice-paid', true],
  ['CDK new', 20008, 'Spending condition locktime not provided', 'witness', true],
  ['CDK new', 50000, 'Concurrent update detected', 'busy', false],
  ['CDK new', 50000, 'Payment backend error', 'unknown', false],
  ['CDK new', 50000, 'Unknown quote', 'unknown', false],
  // CDK up to 0.14
  ['CDK old', 10002, 'Blinded Message is already signed', 'signed', true],
  ['CDK old', 10003, 'Token not verified', 'not-verified', true],
  ['CDK old', 11002, 'Inputs: 8, Outputs: 9, Expected Fee: 0', 'unbalanced', true],
  ['CDK old', 11005, 'Unit unsupported', 'unit', true],
  ['CDK old', 11012, 'Token Pending', 'pending', false],
  ['CDK old', 9999, 'Database error', 'unknown', false],
  ['CDK 0.14', 11002, 'Inputs: 8, Outputs: 9, expected_fee: 0. Transaction inputs should equal outputs less fee', 'unbalanced', true],
  ['Nutshell old', 10000, "unit 'usd' not supported in any keyset.", 'unit', true],
  ['Nutshell old', 11000, 'input amounts less than output.', 'unbalanced', true],
  ['Nutshell new', 11000, 'input amounts (8) less than output amounts (9).', 'unbalanced', true],
  // gonuts (review 2026-11-20, M2, L6): "proof is pending" with 11001, and 20009 for a quote that does not exist
  ['gonuts', 11001, 'proof is pending', 'pending', false],
  ['gonuts', 11001, 'proof already used', 'spent', true],
  ['gonuts', 10003, 'invalid proof', 'not-verified', true],
  ['gonuts', 10003, 'no proofs provided', 'malformed', true],
  ['gonuts', 20009, 'quote does not exist', 'refused', true],
  ['CDK old', 20009, 'Duplicate signature', 'refused', true],
  // Nutshell's "not unpaid" (review 2026-11-20, L5): a quote past unpaid, never one not paid yet
  ['Nutshell', 11000, 'melt quote is not unpaid: PAID', 'invoice-paid', true],
  ['Nutshell', 11000, 'melt quote is not unpaid: PENDING', 'quote-pending', false],
  ['Nutshell', 11000, 'mint quote is not unpaid', 'refused', true],
  ['Nutshell main', 20006, 'melt quote is not unpaid: PAID', 'invoice-paid', true],
  // a number with no words that tell, read the safe way
  ['no words', 11002, 'error', 'pending', false],
  ['no words', 11003, 'error', 'signed', true],
  ['no words', 11004, 'error', 'outputs-pending', true],
  ['no words', 11005, 'error', 'refused', true],
  ['no words', 11012, 'error', 'pending', false],
  ['no words', 77777, 'error', 'unknown', false],
  // no code at all: the words alone
  ['no code', null, 'Token already spent.', 'spent', true],
  ['no code', null, 'The mint answered 400.', '', false],
];

// said with a 5xx (CDK 0.8 answers every refusal 500, its words in `error`; CDK 0.14 answers 500 with 9999 for some): read, never final
ANSWERS.push(
  ['CDK 0.8 (500)', 11001, 'Token Already Spent', 'spent', false, 500],
  ['CDK 0.8 (500)', 11012, 'Token Pending', 'pending', false, 500],
  ['CDK 0.8 (500)', 11002, 'Transaction inputs should equal outputs less fee', 'unbalanced', false, 500],
  ['CDK 0.8 (500, words in error)', 9999, '', 'keyset-inactive', false, 500, { code: 9999, error: 'Inactive Keyset', detail: null }],
  ['CDK 0.14 (500)', 9999, 'Token not verified', 'not-verified', false, 500],
  ['CDK 0.14 (500)', 9999, 'Unknown Keyset', 'keyset-unknown', false, 500],
);

for (const [who, code, words, kind, definite, status, body] of ANSWERS) {
  const r = said(code, words, status, body);
  ok(r.kind === kind && r.definite === definite, 'A: ' + who + ' ' + (code === null ? '(no code)' : code) + ' "' + words + '"',
     r.kind === kind && r.definite === definite ? '' : 'read as ' + r.kind + (r.definite ? ', definite' : ', not definite')
       + '; wanted ' + kind + (definite ? ', definite' : ', not definite'));
}

// B. [who says it, code, words, what each reading should make of it (those not named: false)]
const READINGS = [
  ['Nutshell new', 11002, 'proofs are pending', {}],
  ['CDK new', 11002, 'Token Pending', {}],
  ['CDK old', 11012, 'Token Pending', {}],
  ['Nutshell old', 11000, 'proofs are pending.', {}],
  ['CDK new', 50000, 'Concurrent update detected', {}],
  ['CDK new', 50000, 'Database error', {}],
  ['Nutshell new', 20005, 'Mint quote already pending', {}],
  ['Nutshell new', 11003, 'outputs already signed', { refused: true, signed: true, tillNo: true }],
  ['CDK new', 11003, 'Blinded Message is already signed', { refused: true, signed: true, tillNo: true }],
  ['Nutshell 0.19', 11003, 'secret too long', { refused: true, tillNo: true }],
  ['Nutshell old', 11004, 'no secret in proofs', { refused: true, tillNo: true }],
  ['Nutshell new', 11004, 'outputs are pending', { refused: true, signed: true, tillNo: true }],
  ['CDK new', 10001, 'Token not verified', { refused: true, notIssued: true, tillNo: true }],
  ['Nutshell new', 10001, 'no secret in proofs', { refused: true, tillNo: true }],
  ['CDK new', 10001, 'Could not verify DLEQ proof', { refused: true, notIssued: true, tillNo: true }],
  ['gonuts', 11001, 'proof is pending', {}],
  ['Nutshell', 11000, 'melt quote is not unpaid: PAID', { refused: true, paidOrPending: true, tillNo: true }],
  ['Nutshell', 11000, 'mint quote is not unpaid', { refused: true, tillNo: true }],
  ['Nutshell new', 10001, 'proofs could not be verified', { refused: true, notIssued: true, tillNo: true }],
  ['Nutshell old', 10003, 'proofs could not be verified', { refused: true, notIssued: true, tillNo: true }],
  ['CDK new', 11001, 'Token Already Spent', { refused: true, spent: true, taken: true, tillNo: true }],
  ['Nutshell new', 11001, 'proofs already spent', { refused: true, spent: true, taken: true, tillNo: true }],
  ['Nutshell new', 20002, 'quote already issued', { refused: true, tillNo: true }],
  ['CDK new', 20006, 'Invoice already paid.', { refused: true, paidOrPending: true, tillNo: true }],
  ['CDK new', 12003, 'Keyset has expired', { refused: true, keyset: true, tillNo: true }],
  ['Nutshell old', 11000, 'keyset id inactive.', { refused: true, keyset: true, tillNo: true }],
  ['CDK new', 20001, 'Quote not paid', { refused: true, notPaidYet: true, tillNo: true }],
  ['CDK 0.14 (500)', 9999, 'Token not verified', { keyset: false }, 500],
  ['CDK 0.14 (500)', 9999, 'Unknown Keyset', { keyset: true }, 500],
  ['CDK 0.8 (500)', 11001, 'Token Already Spent', { spent: true, taken: true }, 500],
];
for (const [who, code, words, want, status] of READINGS) {
  const e = new Error(words);
  e.code = code;
  e.status = status || 400;
  const got = W._mintReadings(e);
  const wrong = Object.keys(got).filter((k) => got[k] !== !!want[k]);
  ok(!wrong.length, 'B: ' + who + ' ' + code + ' "' + words + '"', wrong.map((k) => k + ' ' + got[k]).join(', '));
}
/* Nutshell's code 0 on a 400 (review 2026-11-20, L4): any exception it did not name, read by its words alone. Built as the
 * app's bridge builds it: code 0, status 400, the JSON as its body. */
for (const [words, want] of [
  ['failed to acquire database lock', {}],
  ["'NoneType' object has no attribute 'amount'", {}],
  ['UNIQUE constraint failed: promises.b_', { refused: true, signed: true, tillNo: true }],
]) {
  const e = new Error(words);
  e.code = 0; e.status = 400; e.body = { code: 0, detail: words };
  const got = W._mintReadings(e);
  const wrong = Object.keys(got).filter((k) => got[k] !== !!want[k]);
  ok(!wrong.length, 'B: Nutshell code 0 "' + words + '"', wrong.map((k) => k + ' ' + got[k]).join(', '));
}
/* A C the mint could not read as a point (red team 2026-11-26, F1): Nutshell's 400 with code 0 in its exact words, and CDK's 422 from its
 * JSON reader naming an input's C, are a refusal of that request. The same words at 500, code 0 in other words, a 422 naming something
 * else, and no answer are not. */
for (const [who, status, code, body, text, want] of [
  ['Nutshell, no point', 400, 0, { code: 0, detail: 'The public key could not be parsed or is invalid.' }, null, { refused: true, keyUnparsed: true }],
  ['Nutshell, those words at 500', 500, 0, { code: 0, detail: 'The public key could not be parsed or is invalid.' }, null, {}],
  ['Nutshell, code 0 in other words', 400, 0, { code: 0, detail: 'Invalid public key' }, null, {}],
  ['CDK 422, an input’s C', 422, null, null, 'Failed to deserialize the JSON body into the target type: inputs[0].C: malformed public key at line 1 column 300', { refused: true, keyUnparsed: true }],
  ['CDK 422, something else', 422, null, null, 'Failed to deserialize the JSON body into the target type: outputs[0].amount: invalid type', { refused: true }],
]) {
  const e = new Error(body ? body.detail : 'The mint answered ' + status + '.');
  if (code !== null) e.code = code;
  e.status = status; e.body = body;
  if (text) e.text = text;
  const got = W._mintReadings(e);
  // (the readings this is about; a till's own reading of a no, `tillNo`, is left as it was)
  const wrong = ['refused', 'keyUnparsed', 'notIssued', 'spent', 'signed'].filter((k) => got[k] !== !!want[k]);
  ok(!wrong.length, 'B: ' + who, wrong.map((k) => k + ' ' + got[k]).join(', '));
}
// the wallet's own words, with no code: "already" is still this phone having taken it
{
  const got = W._mintReadings(new Error('This till has taken that ecash already.'));
  ok(got.taken === true && got.spent === false, 'B: this phone\u2019s own "taken that ecash already" is still read as taken', JSON.stringify(got));
}

if (failed) { console.log('\n' + failed + ' failed'); process.exit(1); }
console.log('\nall passed');
