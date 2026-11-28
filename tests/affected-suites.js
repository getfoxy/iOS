'use strict';
/* affected-suites.js — tools/affected-suites.js, the file → stage map a builder runs before reporting done:
 *   - it reads every stage check-all.sh runs (the same names, in the same order, as a dry run of it lists);
 *   - a changed function is found in its file and the stages whose test names it are listed;
 *   - a tests/ helper reaches every stage that requires it, at any depth; a Swift file, the Swift stages;
 *   - --run runs the stages through check-all's own runner with its canary, and fails when one fails.
 *
 *     node tests/affected-suites.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const A = require('../tools/affected-suites.js');
let failed = 0;
const ok = (good, what, said) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) { failed += 1; if (said !== undefined) console.log('     ' + String(said).split('\n').slice(-20).join('\n     ')); } };
const text = fs.readFileSync(path.join(ROOT, 'tools', 'check-all.sh'), 'utf8');
const stages = A.stagesOf(text);

// 1. the stages are check-all's: a dry run names the same ones in the same order (its canary is the runner's, not a stage)
{
  // (keeping going: the card suites' four parts are listed where they are defined, card_runs, and run there)
  const dry = spawnSync('sh', ['tools/check-all.sh', '--keep-going'], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_CHECK_DRY: '1', FOXY_SIM_UDID: '', FOXY_NATIVE_TESTS: '', FOXY_KEEP_GOING: '' }) });
  const named = [];
  const re = /\n== (.+)\nDRY: not run/g;
  let m;
  while ((m = re.exec(dry.stdout))) named.push(m[1]);
  const ours = stages.map((s) => s.name).filter((n) => n !== 'FoxyTests (simulator)');
  ok(named[0] === 'runner canary (fails by design)' && named[1] === 'runner canary, alone (fails by design)', 'a dry run starts with the two canaries', named.slice(0, 2).join(' | '));
  ok(JSON.stringify(named.slice(2)) === JSON.stringify(ours), 'the stages read are the ones check-all runs, in its order (' + ours.length + ')',
    named.slice(2).filter((n) => !ours.includes(n)).concat(ours.filter((n) => !named.includes(n))).join(' | '));
  ok(stages.filter((s) => /^mint codes cdk-old: /.test(s.name)).length === 6, 'the mint-codes loop is read once for each of its values');
  ok(stages.filter((s) => /^flashcard suites on a 3\.2 card, part [1-4] of 4$/.test(s.name)).length === 4, 'and the card suites as their four parts');
  ok(stages.find((s) => s.name === 'mint codes cdk: held swap').cmd === 'env FOXY_MINT_CODES=cdk node tests/held-swap.js', 'with its value put in the command');
  ok(stages.every((s) => s.files.length || /native_tests|xcode_tests/.test(s.cmd)), 'every stage but the two Swift ones has a file it runs');
}

// 2. finding the function a changed line is in
{
  const src = [
    'function outer(a) {',        // 0
    '  const x = 1;',             // 1
    '  function inner(b) {',      // 2
    '    return b + x;',          // 3
    '  }',                        // 4
    '  return inner(a);',         // 5
    '}',                          // 6
    'class P {',                  // 7
    '  async payThis(w, amt) {',  // 8
    '    if (amt) {',             // 9
    '      w.go();',              // 10
    '    }',                      // 11
    '  }',                        // 12
    '}',                          // 13
    'const DOORS = {',            // 14
    "  _onNameAgain: 'x',",       // 15
    "  amount: 3,",               // 16
    '};',                         // 17
    'W.cardWriteMost = (n) => n;' // 18
  ];
  const at = (i) => [...A.enclosing(src, [i])].join(',');
  ok(at(3) === 'inner,outer', 'a line in a nested function is that function, and the one holding it', at(3));
  ok(at(5) === 'outer' && at(1) === 'outer', 'a line beside it is the outer one', at(5));
  ok(at(10) === 'payThis', 'a line in a method, under an if, is the method', at(10));
  ok(at(8) === 'payThis', 'a changed definition line is its own function', at(8));
  ok(at(15) === '_onNameAgain' && at(16) === '', 'a distinctive key a line sets counts, a plain one does not', at(15) + '/' + at(16));
  ok(at(18) === 'cardWriteMost', 'W.name = (...) => is a definition', at(18));
  ok(A.defName('    if (x) {') === null && A.defName('  } catch (e) {') === null, 'if and catch are not functions');
}

// 3. a change at a known commit: the store doors' new hooks reach the suites that name them and the fixed stages
{
  const r = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'c2ff56d6~1', 'build/wallet/98z-store-doors.js'], { cwd: ROOT, encoding: 'utf8' });
  const out = r.stdout;
  ok(r.status === 0, 'the map runs', r.stderr);
  // (that commit added _onNameAgain and _onPasteAgain; b31/paste-prompt removed the paste control and _onPasteAgain with it, so the
  // change since that base, read against the tree, is the one key still there)
  ok(/functions: .*_onNameAgain/.test(out), 'the change since the base is read: the key added', out.split('\n').slice(0, 3).join('\n'));
  for (const n of ['store doors', 'joined sources', 'shipped files', 'smoke', 'types']) ok(new RegExp('^  ' + n + '  \\[', 'm').test(out), 'it lists ' + n, out);
  ok(!/^ {2}two balances {2}\[/m.test(out), 'and not a suite that names neither the file nor its changes', out);
}

// 4. a tests/ helper reaches every stage that requires it; a Swift file, the Swift stages; a generated file, its checks
{
  const { why } = A.affected(['tests/harness.js'], 'HEAD', stages);
  const viaHarness = stages.filter((s) => s.files.some((f) => /require\(['"]\.\/harness['"]\)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))));
  ok(viaHarness.length > 50 && viaHarness.every((s) => why.has(s.name)), 'tests/harness.js reaches every stage whose file requires it (' + viaHarness.length + ')');
  ok(why.has('wallet tests') && [...why.get('wallet tests')].some((r) => /requires tests\/harness\.js/.test(r)), 'also through a module that requires it', why.get('wallet tests') && [...why.get('wallet tests')].join('; '));
  const sw = A.affected(['Foxy/Keychain/NUT13.swift'], 'HEAD', stages).why;
  ok(sw.has('native Swift tests') && sw.has('FoxyTests (simulator)'), 'a Swift file of the native package: both Swift stages');
  const sw2 = A.affected(['Foxy/Views/Nothing.swift'], 'HEAD', stages).why;
  ok(!sw2.has('native Swift tests') && sw2.has('FoxyTests (simulator)'), 'another Swift file of the app: FoxyTests only');
  const gen = A.affected(['Web/foxy-wallet.js'], 'HEAD', stages).why;
  ok(gen.has('shipped files') && gen.has('joined sources') && gen.size === 3, 'a generated file is read through its checks, not by its name (' + gen.size + ')', [...gen.keys()].join(', '));
}

// 4b. the card suites: each is a file of the one card part that runs it (the card runner starts them by name)
{
  const card = require('./flashcard-30-runs.js');
  const parts = stages.filter((st) => /^flashcard suites on a 3\.2 card, part \d of 4$/.test(st.name));
  const where = card.RUN.map((n) => parts.filter((st) => st.files.includes('tests/' + n + '.js')).map((st) => st.name));
  ok(parts.length === 4 && where.every((w) => w.length === 1), 'every one of the ' + card.RUN.length + ' card suites is a file of exactly one card part',
    card.RUN.filter((n, i) => where[i].length !== 1).join(', '));
  for (const suite of ['hostile-mint', 'flashcard-claims']) {
    const r = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', 'tests/' + suite + '.js'], { cwd: ROOT, encoding: 'utf8' });
    ok(r.status === 0 && /^ {2}flashcard suites on a 3\.2 card, part \d of 4 {2}\[/m.test(r.stdout), 'a change to tests/' + suite + '.js lists its card part', r.stdout);
  }
}
// 4c. nothing covers the change: NOT CHECKED, exit 3, unless --allow-empty
{
  const note = 'docs/no-such' + '-note.md'; // in pieces, so that this suite does not name it and cover it
  const r = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', note, '--run'], { cwd: ROOT, encoding: 'utf8' });
  ok(r.status === 3 && /NOT CHECKED: no check-all stage covers these files/.test(r.stdout), 'a change no stage covers is NOT CHECKED, exit 3, --run or not', r.stdout);
  const a = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', note, '--allow-empty'], { cwd: ROOT, encoding: 'utf8' });
  ok(a.status === 0, '--allow-empty accepts it', a.stdout);
}
// 4d. a changed constant at the top of a part (in no function): its name and every function of that part of the build using it
{
  const f = 'build/wallet/08a-flashcard.js';
  const L = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
  const i = L.findIndex((l) => /CARD_RECORD_OUT_MOST = /.test(l));
  const users = new Set();
  fs.readdirSync(path.join(ROOT, 'build', 'wallet')).filter((x) => x.endsWith('.js')).forEach((x) => {
    const ls = fs.readFileSync(path.join(ROOT, 'build', 'wallet', x), 'utf8').split('\n');
    const at = []; ls.forEach((l, k) => { if (/\bCARD_RECORD_OUT_MOST\b/.test(l) && k !== (x === '08a-flashcard.js' ? i : -1)) at.push(k); });
    A.enclosing(ls, at).forEach((n) => users.add(n));
  });
  const names = A.namesFromChange(f, L, L, [i], []);
  ok(i > 0 && names.includes('CARD_RECORD_OUT_MOST') && users.size > 0 && [...users].every((u) => names.includes(u)),
    'a changed top-level constant maps to its name and the functions that use it (' + [...users].join(', ') + ')', names.join(', '));
  const note = ['  /* A note: only: true, card = the one = held up', '   * anyCard: true says the PIN is for whatever card */', '  var FOXY_ZZ_LIMIT = 3;'];
  const got = A.namesFromChange('build/wallet/zz-none.js', note, note, [0, 1], []);
  ok(got.length === 0, 'a changed comment line at the top sets nothing (no words of it are read as names)', got.join(', '));
}
// 4f. a changed function of build/ that only the general checks "cover" (joins, smoke, types, renders): NOT CHECKED (re-review N4)
{
  const env = (fns) => Object.assign({}, process.env, { FOXY_AFFECTED_FNS: JSON.stringify(fns) });
  const f = 'build/app/26v-card-tap-log.js';
  const step = 'fcTapLog' + 'Step'; // (in pieces, so that this suite does not name it)
  const r = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', f], { cwd: ROOT, encoding: 'utf8', env: env({ [f]: [step] }) });
  ok(r.status === 3 && /NOT CHECKED: no stage that runs code names[\s\S]*26v-card-tap-log\.js: fcTapLog/.test(r.stdout), 'a changed function only the general checks cover is NOT CHECKED, exit 3', r.stdout.split('\n').slice(-4).join(' / '));
  const a = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', f, '--allow-empty'], { cwd: ROOT, encoding: 'utf8', env: env({ [f]: [step] }) });
  ok(a.status === 0, 'and --allow-empty accepts it', a.stdout.split('\n').slice(-3).join(' / '));
  const w = 'build/wallet/21a-flashcard.js';
  const c = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', w], { cwd: ROOT, encoding: 'utf8', env: env({ [w]: ['cardWrite'] }) });
  ok(c.status === 0 && !/NOT CHECKED/.test(c.stdout), 'a changed function suites name is covered', c.stdout.split('\n').slice(-3).join(' / '));
}
// 4g. a changed row inside a table that spans lines maps to the table and its users (re-review N5)
{
  const f = 'build/wallet/08a-flashcard.js';
  const L = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
  const i = L.findIndex((l) => /^\s+dleq: '1a',/.test(l));
  const got = A.namesFromChange(f, L, L, [i], []);
  ok(i > 0 && got.includes('CARD_INS') && got.length > 1, 'a row of CARD_INS maps to CARD_INS and the functions that use it (' + got.length + ')', got.slice(0, 5).join(', '));
}
// 4h. a closure maps to the method that holds it, and is covered through it (re-review R6)
{
  const f = 'build/app/26f-flashcard.js';
  const L = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
  const i = L.findIndex((l) => /const goIn = \(u2\) =>/.test(l));
  const got = A.namesFromChange(f, L, L, [i + 1], []);
  ok(i > 0 && got.includes('goIn') && got.includes('fcAmountNext'), 'a line in the closure goIn maps to goIn and fcAmountNext, the method holding it', got.join(', '));
  const u = A.affected([f], 'HEAD', stages, { [f]: ['goIn'] }).untested;
  ok(!u[f], 'and a change to it alone is covered through its holder, not NOT CHECKED for want of a test naming a closure', JSON.stringify(u));
}
// 4i. a change to what every money call runs (the guard's own parts) maps to every suite that loads the wallet (re-review R6)
{
  const w = 'build/wallet/03-seed-counters-logs.js';
  const r = spawnSync(process.execPath, ['tools/affected-suites.js', '--base', 'HEAD', w, '--names'], { cwd: ROOT, encoding: 'utf8',
    env: Object.assign({}, process.env, { FOXY_AFFECTED_FNS: JSON.stringify({ [w]: ['recordIsOpen'] }) }) });
  const names = r.stdout.split('\n');
  ok(r.status === 0 && names.includes('amount coercion') && names.includes('locked send lost') && names.length > 150,
    'a change to recordIsOpen lists every suite that loads the wallet, amount coercion and locked send lost among them (' + names.length + ')', r.stdout.slice(-200));
}
// 4e. the default base is where the branch began, and the output says which base it used and why
{
  const r = spawnSync(process.execPath, ['tools/affected-suites.js', '--allow-empty'], { cwd: ROOT, encoding: 'utf8' });
  ok(r.status === 0 && /^changed since [0-9a-f]{12}|^changed since HEAD/.test(r.stdout) && /\((where this branch began|its merge base with|nothing older found)/.test(r.stdout), 'the default base is named with its reason', r.stdout.split('\n')[0]);
}

// 5. --run: the stages run through check-all's runner, its canary first; a failing stage fails the run
{
  // the file named in pieces, so that this suite does not name it and is not itself among the stages run
  const pins = 'tests/vendor' + '-pins.js';
  const r = spawnSync(process.execPath, ['tools/affected-suites.js', pins, '--run'], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_AFFECTED_RUN: '' }) });
  ok(r.status === 0 && /== runner canary/.test(r.stdout) && /== vendor pins/.test(r.stdout) && !/== affected suites map/.test(r.stdout) && /2 of 2 canaries failed, as they must/.test(r.stdout) && /all checks pass/.test(r.stdout),
    '--run runs the canary and the stage, and passes', r.stdout);
  // a stage that fails, in a throwaway copy of the repository's tools and the one test
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-affected-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'tools'));
    fs.mkdirSync(path.join(dir, 'tests'));
    fs.copyFileSync(path.join(ROOT, 'tools', 'affected-suites.js'), path.join(dir, 'tools', 'affected-suites.js'));
    fs.copyFileSync(path.join(ROOT, 'tests', 'canary-must-fail.js'), path.join(dir, 'tests', 'canary-must-fail.js'));
    fs.writeFileSync(path.join(dir, 'tools', 'check-all.sh'), text.replace(/(# ---- the stages:[^\n]*\n)/,
      '$1check "breaks" 1 node tests/breaks.js\ncheck "also breaks" 1 node tests/also-breaks.js\n'));
    fs.writeFileSync(path.join(dir, 'tests', 'breaks.js'), "console.log('FAIL broken on purpose'); process.exit(1);\n");
    fs.writeFileSync(path.join(dir, 'tests', 'also-breaks.js'), "console.log('FAIL this too'); process.exit(1);\n");
    fs.mkdirSync(path.join(dir, 'tools', 'nativetests'));
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const f = spawnSync(process.execPath, ['tools/affected-suites.js', 'tests/breaks.js', 'tests/also-breaks.js', '--base', 'HEAD', '--run'], { cwd: dir, encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_AFFECTED_RUN: '' }) });
    const nested = spawnSync(process.execPath, ['tools/affected-suites.js', 'tests/breaks.js', '--base', 'HEAD', '--run'], { cwd: dir, encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_AFFECTED_RUN: '1' }) });
    ok(nested.status === 2 && /--run inside --run refused/.test(nested.stderr), 'a --run inside a --run is refused, so the map can never run itself for ever', nested.stderr);
    ok(f.status === 1 && /FAILED: 2 stage\(s\)/.test(f.stdout) && /- breaks \(exit 1\)\n\s+FAIL broken on purpose/.test(f.stdout) && /- also breaks/.test(f.stdout),
      'a failing stage fails --run, and every failure is listed', f.stdout + f.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
process.exit(failed ? 1 : 0);
