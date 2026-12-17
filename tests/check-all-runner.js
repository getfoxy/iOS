'use strict';
/* check-all-runner.js — tools/check-all.sh's runner, on stages of its own: the runner part of the real file (above its
 * "the stages" line) and its end (from "the end of the run"), with made-up stages between, in a temporary folder.
 *
 *   - by default the run stops at the first failure;
 *   - keeping going (--keep-going or FOXY_KEEP_GOING=1) runs every stage, `node tests/...` stages up to FOXY_JOBS at a
 *     time and never more, any other stage alone, and ends with one list of every failure and its first FAIL lines;
 *   - the canary: a run whose canary passes, has no canary, or started fewer stages than the file names is RUNNER BROKEN;
 *   - a hung stage, a stage that skipped part of itself, and a skipped stage are read as before.
 *
 *     node tests/check-all-runner.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let failed = 0;
const ok = (good, what, said) => { console.log((good ? 'ok   ' : 'FAIL ') + what); if (!good) { failed += 1; if (said) console.log('     ' + String(said).split('\n').slice(-25).join('\n     ')); } };

const real = fs.readFileSync(path.join(ROOT, 'tools', 'check-all.sh'), 'utf8');
const STAGES = '# ---- the stages:';
const END = '# ---- the end of the run ----';
const at1 = real.indexOf(STAGES), at2 = real.indexOf(END);
ok(at1 > 0 && at2 > at1, 'check-all.sh has the two lines this suite cuts it at');
const head = real.slice(0, at1), tail = real.slice(at2);
ok(/check "runner canary \(fails by design\)" 1 node tests\/canary-must-fail\.js/.test(head), 'the canary is a stage of the runner part');
ok(spawnSync(process.execPath, [path.join(ROOT, 'tests', 'canary-must-fail.js')]).status === 1, 'and the canary fails when run');

// the real file: no stage that runs alone comes after the card suites' parts start, before the Swift stages (it would wait for them)
{
  const early = real.indexOf('if [ -n "$KEEP_GOING" ]; then card_runs; fi');
  const swift = real.indexOf('# the Swift and simulator stages run last and alone');
  const serial = (/SERIAL_STAGES="\n([^"]*)"/.exec(real) || ['', ''])[1].split('\n').filter(Boolean);
  const lone = real.slice(early, swift).split('\n').map((l) => /^\s*check "([^"]+)"\s+\d+\s+(.*)$/.exec(l)).filter(Boolean)
    .filter(([, name, cmd]) => serial.includes(name) || !/^(env (\S+=\S* )+)?node (tests\/\S+\.js|tools\/check-integration-vectors\.js)\b/.test(cmd));
  ok(early > 0 && swift > early, 'check-all.sh starts the card parts early when keeping going, before the Swift stages');
  ok(lone.length === 0, 'and no stage after them runs alone (it would wait for all four parts)', lone.map((m) => m[1]).join(', '));
}

/* a stage: node tests/<name>.js — it marks itself running in RUNDIR while it works, so the most at once is known */
const stageJs = `
const fs = require('fs'), path = require('path');
const [ms, code, say] = [Number(process.argv[2] || 0), Number(process.argv[3] || 0), process.argv[4] || ''];
const dir = process.env.RUNDIR, me = path.join(dir, 'running-' + process.pid);
fs.writeFileSync(me, '');
const now = fs.readdirSync(dir).filter((f) => f.startsWith('running-')).length;
fs.appendFileSync(path.join(dir, 'most'), now + '\\n');
fs.appendFileSync(path.join(dir, 'order'), path.basename(process.argv[1]) + ':' + (process.argv[5] || '') + '\\n');
setTimeout(() => { fs.unlinkSync(me); if (say) console.log(say.replace(/\\|/g, '\\n')); console.log(code ? 'FAIL the end' : 'all passed'); process.exit(code); }, ms);
`;
/* a stage that is not node tests/: it notes how many node stages ran beside it */
const aloneJs = `
const fs = require('fs'), path = require('path');
const dir = process.env.RUNDIR;
const beside = fs.readdirSync(dir).filter((f) => f.startsWith('running-')).length;
fs.appendFileSync(path.join(dir, 'alone'), beside + '\\n');
setTimeout(() => { console.log('alone done'); process.exit(0); }, 300);
`;

/* the outer run's settings are not this suite's (a keeping-going check-all with FOXY_ALLOW_PARTIAL=1 runs it) */
const CLEAN = { FOXY_KEEP_GOING: '', FOXY_CHECK_DRY: '', FOXY_JOBS: '', FOXY_ALLOW_PARTIAL: '', FOXY_STAGE_SILENT: '', FOXY_CHECK_ROOT: '' };
function run(stages, { args = [], env = {}, canary = 'fail', headEdit = (h) => h } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-runner-'));
  const rundir = path.join(dir, 'run');
  fs.mkdirSync(path.join(dir, 'tools'));
  fs.mkdirSync(path.join(dir, 'tests'));
  fs.mkdirSync(rundir);
  fs.writeFileSync(path.join(dir, 'tools', 'check-all.sh'), headEdit(head) + stages + '\n' + tail);
  fs.writeFileSync(path.join(dir, 'tests', 'canary-must-fail.js'), canary === 'fail' ? fs.readFileSync(path.join(ROOT, 'tests', 'canary-must-fail.js')) : "console.log('all passed');\n");
  fs.writeFileSync(path.join(dir, 'tests', 'stage.js'), stageJs);
  fs.writeFileSync(path.join(dir, 'tools', 'alone.js'), aloneJs);
  const t0 = Date.now();
  // (a runner that loops for ever fails here, not hangs this suite: FOXY_JOBS=0 did, before it was refused)
  const r = spawnSync('sh', [path.join(dir, 'tools', 'check-all.sh'), ...args], {
    encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: Object.assign({}, process.env, CLEAN, { RUNDIR: rundir }, env),
  });
  const ms = Date.now() - t0;
  const read = (f) => { try { return fs.readFileSync(path.join(rundir, f), 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const res = { code: r.status, out: r.stdout + r.stderr, ms, most: Math.max(0, ...read('most').map(Number)), order: read('order'), alone: read('alone').map(Number) };
  fs.rmSync(dir, { recursive: true, force: true });
  return res;
}
const st = (name, ms, code, say, tag) => `check "${name}" 1 node tests/stage.js ${ms} ${code} '${say || ''}' ${tag || name}`;

// 1. by default: the first failure ends the run, as before
{
  const s = [st('A', 50, 0), st('B', 50, 1, 'FAIL b went wrong'), st('C', 50, 1, 'FAIL c went wrong'), st('D', 50, 0)].join('\n');
  const r = run(s);
  ok(r.code === 1, 'by default a failure ends the run with exit 1', r.out);
  ok(/B FAILED \(exit 1\)/.test(r.out) && /FAIL b went wrong/.test(r.out), 'and shows the stage that failed with its FAIL line', r.out);
  ok(!/== C/.test(r.out) && !/== D/.test(r.out), 'and runs nothing after it', r.out);
  ok(r.most <= 1, 'one stage at a time', r.most);
  ok(/the canary fails by design/.test(r.out), 'the canary ran first and failed, as it must', r.out);
}

// 2. keeping going: every stage runs, every failure is listed at the end, with its first FAIL lines
for (const how of [{ args: ['--keep-going'] }, { env: { FOXY_KEEP_GOING: '1' } }]) {
  const which = how.args ? '--keep-going' : 'FOXY_KEEP_GOING=1';
  const s = [st('A', 50, 0), st('B', 50, 1, 'FAIL b went wrong|FAIL b again'), st('C', 50, 3, 'FAIL c went wrong'), st('D', 50, 0)].join('\n');
  const r = run(s, how);
  ok(r.code === 1, which + ': the run ends with exit 1', r.out);
  ok(/== D/.test(r.out) && /stages run: 6 of 6 started/.test(r.out), which + ': every stage ran, both canaries too', r.out);
  const list = r.out.slice(r.out.indexOf('FAILED: 2 stage(s)'));
  ok(r.out.includes('FAILED: 2 stage(s)'), which + ': one list names the two failures', r.out);
  ok(/- B \(exit 1\)\n\s+FAIL b went wrong\n\s+FAIL b again/.test(list) && /- C \(exit 3\)\n\s+FAIL c went wrong/.test(list), which + ': each with its exit and first FAIL lines', list);
  ok(!/- (A|D|runner canary)/.test(list), which + ': and no stage that passed (nor the canary)', list);
  ok(!/all checks pass/.test(r.out), which + ': never "all checks pass"', r.out);
}

// 3. keeping going: node tests/ stages up to FOXY_JOBS at a time, shown in the order they started; a passing run passes
{
  const s = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n, i) => st(n, i === 0 ? 2600 : 800, 0)).join('\n');
  const r = run(s, { args: ['--keep-going'] });
  ok(r.code === 0 && /all checks pass/.test(r.out), 'a run with no failure passes', r.out);
  ok(r.most === 4, 'four stages at a time by default, never more (' + r.most + ')', r.order.join(' '));
  ok(r.ms < 6000, 'eight stages of about a second each take well under eight seconds (' + r.ms + ' ms)');
  const shown = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n) => r.out.indexOf('== ' + n + '\n'));
  ok(shown.every((v, i) => v > 0 && (i === 0 || v > shown[i - 1])), 'and each stage is shown in the order it started, the slow first one first', r.out);
  const slow = (/slowest stages \(seconds\): (.*)/.exec(r.out) || ['', ''])[1].split('; ').map((x) => /^(.*) (\d+)$/.exec(x)).filter(Boolean);
  ok(slow.length === 5 && slow.every((x, i) => i === 0 || +x[2] <= +slow[i - 1][2]) && slow.some((x) => x[1] === 'A' && +x[2] === +slow[0][2]),
    'and names the five slowest stages, slowest first, with their seconds (A, the slow one, among the first)', r.out);
  ok(/9 beside others, up to 4 at a time/.test(r.out), 'the end says how many ran beside others (the eight and the canary)', r.out);
  const two = run(s, { args: ['--keep-going'], env: { FOXY_JOBS: '2' } });
  ok(two.code === 0 && two.most === 2, 'FOXY_JOBS=2: two at a time (' + two.most + ')', two.out);
}

// 4. a stage that is not node tests/ waits for the pool and runs alone, as does one named in SERIAL_STAGES
{
  const s = [st('A', 600, 0), st('B', 600, 0), 'check "alone" 1 node tools/alone.js', st('C', 600, 0), st('D', 600, 0),
    'check "env alone" 1 env X=1 node tools/alone.js', st('E', 50, 0), 'check "fox" 1 env FOXY_MINT_CODES=cdk node tests/stage.js 600 0 x fox'].join('\n');
  const r = run(s, { args: ['--keep-going'] });
  ok(r.code === 0 && r.alone.length === 2 && r.alone.every((n) => n === 0), 'node tools/ stages (but the vectors tool) and any other run with no stage beside them', r.alone.join(',') + '\n' + r.out);
  ok(r.most >= 2, 'while node tests/ stages, env NAME=value ones too, run beside each other', r.most);
  const lone = run([st('A', 600, 0), st('B', 600, 0), st('C', 600, 0)].join('\n'), {
    args: ['--keep-going'], headEdit: (h) => h.replace('SERIAL_STAGES="\n', 'SERIAL_STAGES="\nB\n'),
  });
  ok(lone.code === 0 && lone.most === 1, 'a stage named in SERIAL_STAGES runs alone (' + lone.most + ')', lone.out);
}

// 5. the canary: a canary that passes, no canary at all, or fewer stages started than the file names
{
  const s = [st('A', 50, 0), st('B', 50, 0)].join('\n');
  for (const args of [[], ['--keep-going']]) {
    const w = args.length ? 'keeping going' : 'by default';
    const r = run(s, { args, canary: 'pass' });
    ok(r.code === 2 && /RUNNER BROKEN: the canary stage passed/.test(r.out) && !/all checks pass/.test(r.out), w + ': a canary that passes is RUNNER BROKEN, exit 2', r.out);
  }
  const none = run(s, { headEdit: (h) => h.replace(/^check "runner canary.*$/mg, ':') });
  ok(none.code === 2 && /RUNNER BROKEN: 0 canary stage\(s\) started/.test(none.out), 'a run with no canary is RUNNER BROKEN', none.out);
  // (L9) a canary that passes ends the run at once: nothing after it is started
  const early = run(s, { canary: 'pass' });
  ok(early.code === 2 && !/== A/.test(early.out) && early.order.length === 0, 'by default a canary that passes ends the run before any other stage', early.out);
  const fewer = run(s + '\nif false; then\n  check "never" 1 node tests/stage.js 1 0\nfi', { args: ['--keep-going'] });
  ok(fewer.code === 2 && /never started: never\|/.test(fewer.out), 'a run that never starts a stage its file names is RUNNER BROKEN, and names it', fewer.out);
  // (L1) a stage of a loop that does not run, with the loop's other stages: the slack the old count had
  const loop = 'for v in x y z; do\n  check "loop $v" 1 node tests/stage.js 1 0\ndone\n';
  const lone = run(s + '\n' + loop, { args: ['--keep-going'] });
  ok(lone.code === 0, 'a loop whose stages all run passes', lone.out);
  const lost = run(s + '\n' + loop.replace('check', 'if [ "$v" != y ]; then check').replace('stage.js 1 0', 'stage.js 1 0; fi'), { args: ['--keep-going'] });
  ok(lost.code === 2 && /never started: loop y\|/.test(lost.out), 'one stage of a loop that does not run is RUNNER BROKEN, by name', lost.out);
  const twice = run(s + '\n' + st('A', 10, 0), { args: ['--keep-going'] });
  ok(twice.code === 2 && /started more than once: A\|/.test(twice.out), 'a stage name started twice is RUNNER BROKEN', twice.out);
  // a run that takes another way than a dry pass of the same file (here: a stage only when not dry)
  const odd = run(s + '\nif [ "${FOXY_CHECK_DRY:-}" != 1 ]; then\n  check "X" 1 node tests/stage.js 1 0\n  check "Y" 1 node tests/stage.js 1 0\nelse\n  check "Y" 1 node tests/stage.js 1 0\n  check "X" 1 node tests/stage.js 1 0\nfi', {});
  ok(odd.code === 2 && /not the ones a dry pass lists/.test(odd.out), 'stages started in another order than a dry pass lists is RUNNER BROKEN', odd.out);
  const ok0 = run(s, { args: ['--keep-going'] });
  ok(ok0.code === 0 && /2 of 2 canaries failed, as they must/.test(ok0.out), 'and a whole run with both canaries failing passes', ok0.out);
  ok(/== runner canary, alone \(fails by design\)\nFAIL canary/.test(ok0.out), 'one canary runs alone, so the serial way a result is read is proved too', ok0.out);
}

// 6. a hung stage is a failure in the list; a stage that skipped part of itself is named; a skipped stage is PARTIAL
{
  const s = [st('A', 50, 0), st('slow', 6000, 0), st('B', 50, 1, 'FAIL b'), st('half', 50, 0, 'SKIP: no FOXY_LIBS'), st('C', 50, 0)].join('\n');
  const r = run(s, { args: ['--keep-going'], env: { FOXY_STAGE_SILENT: '2' } });
  ok(r.code === 1 && /- slow \(hung\)\n\s+HUNG \(silent 2 s\)/.test(r.out) && /- B \(exit 1\)/.test(r.out), 'keeping going: a hung stage is listed as hung with the failures', r.out);
  ok(/== C/.test(r.out) && /stages that passed with a part skipped: half/.test(r.out), 'the others still run, and a part skipped is named', r.out);
  const p = run([st('A', 50, 0), "skip \"sim\" 'no simulator'"].join('\n'), { args: ['--keep-going'] });
  ok(p.code === 1 && /PARTIAL: sim skipped/.test(p.out), 'keeping going: a skipped stage is still PARTIAL, exit 1', p.out);
  const pa = run([st('A', 50, 0), "skip \"sim\" 'no simulator'"].join('\n'), { args: ['--keep-going'], env: { FOXY_ALLOW_PARTIAL: '1' } });
  ok(pa.code === 0 && /partial checks pass/.test(pa.out), 'and FOXY_ALLOW_PARTIAL=1 accepts it, as before', pa.out);
  const pf = run([st('A', 50, 1, 'FAIL a'), "skip \"sim\" 'no simulator'"].join('\n'), { args: ['--keep-going'], env: { FOXY_ALLOW_PARTIAL: '1' } });
  ok(pf.code === 1 && /PARTIAL as well: sim skipped/.test(pf.out), 'a failure with a skip fails, and names the skip too', pf.out);
  const bad = run(st('A', 50, 0), { args: ['--keep-gong'] });
  ok(bad.code === 2 && /unknown argument --keep-gong/.test(bad.out), 'a misspelt argument is refused, not read as the default', bad.out);
  const dry = run(st('A', 50, 0), { args: ['--keep-going'], env: { FOXY_CHECK_DRY: '1' } });
  ok(dry.code === 3 && /DRY: not run/.test(dry.out) && dry.order.length === 0, 'a dry run runs nothing and never passes', dry.out);
}

// B4-H17: with no simulator named a full check fails at once, loudly, and does not end "PARTIAL"; FOXY_ALLOW_PARTIAL=1 and a dry run are left alone
{
  const from = real.indexOf('\n', at1) + 1, upto = real.indexOf('\n# the tests print', from);
  const pre = real.slice(from, upto);
  ok(/FOXY_SIM_UDID/.test(pre) && /exit 1/.test(pre), 'check-all.sh has a refusal for no simulator ahead of its stages', pre);
  const n = run(pre + '\n' + st('A', 50, 0), { env: { FOXY_SIM_UDID: '' } });
  ok(n.code === 1 && /FAILED: no simulator is named/.test(n.out) && !/^PARTIAL: /m.test(n.out) && n.order.length === 0, 'no simulator named: exit 1 at once, FAILED, no stage run, not PARTIAL', n.out);
  const x = run(pre + '\n' + st('A', 50, 0), { env: { FOXY_SIM_UDID: 'no-such-simulator-0000' } });
  ok(x.code === 1 && /is not a simulator on this Mac/.test(x.out) && x.order.length === 0, 'a simulator id this Mac does not have is refused the same way', x.out);
  const a = run(pre + '\n' + st('A', 50, 0), { env: { FOXY_SIM_UDID: '', FOXY_ALLOW_PARTIAL: '1' } });
  ok(a.code === 0 && a.order.length === 1, 'FOXY_ALLOW_PARTIAL=1 runs without one, on purpose', a.out);
  const d = run(pre + '\n' + st('A', 50, 0), { env: { FOXY_SIM_UDID: '', FOXY_CHECK_DRY: '1' } });
  ok(d.code === 3 && /DRY: not run/.test(d.out), 'a dry run is not refused', d.out);
}

// L2: the card runner says each suite as it starts, so check-all's silence watch sees the stage at work through a long suite
{
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'flashcard-30-runs.js'), 'card-cancel'], { encoding: 'utf8', env: Object.assign({}, process.env, { FOXY_RUNS_VERSION: '3.1' }) });
  const out = r.stdout || '';
  ok(r.status === 0 && out.indexOf('start card-cancel') >= 0 && out.indexOf('start card-cancel') < out.indexOf('ok    card-cancel'), 'the card runner says a suite as it starts, before its result', out);
}
// L4: FOXY_JOBS must be a whole number of 1 or more
for (const bad of ['0', '-1', 'abc', '2x']) {
  const r = run(st('A', 10, 0), { args: ['--keep-going'], env: { FOXY_JOBS: bad } });
  ok(r.code === 2 && /FOXY_JOBS must be a whole number/.test(r.out), 'FOXY_JOBS=' + bad + ' is refused, not looped on', r.out);
}
// L6: a stage that leaves a child behind which ignores TERM: the child is killed with the stage's group
{
  const mark = 'foxy-runner-orphan-' + process.pid;
  const r = run('check "leaves one" 1 sh -c "sh -c \'trap \\"\\" TERM; exec -a ' + mark + ' sleep 30\' & echo started"', { args: ['--keep-going'] });
  const left = spawnSync('pgrep', ['-f', mark], { encoding: 'utf8' }).stdout.trim();
  ok(r.code === 0 && left === '', 'a child left running by a stage is killed with the stage', left + '\n' + r.out);
  if (left) spawnSync('kill', ['-KILL'].concat(left.split('\n')));
}
// L7: an interrupt keeping going stops every stage and leaves nothing in TMPDIR
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-runner-int-'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-runner-'));
  fs.mkdirSync(path.join(dir, 'tools')); fs.mkdirSync(path.join(dir, 'tests')); fs.mkdirSync(path.join(dir, 'run'));
  fs.writeFileSync(path.join(dir, 'tools', 'check-all.sh'), head + [st('A', 20000, 0), st('B', 20000, 0), st('C', 20000, 0)].join('\n') + '\n' + tail);
  fs.writeFileSync(path.join(dir, 'tests', 'canary-must-fail.js'), fs.readFileSync(path.join(ROOT, 'tests', 'canary-must-fail.js')));
  fs.writeFileSync(path.join(dir, 'tests', 'stage.js'), stageJs);
  const { spawn } = require('child_process');
  const child = spawn('sh', [path.join(dir, 'tools', 'check-all.sh'), '--keep-going'], { env: Object.assign({}, process.env, CLEAN, { RUNDIR: path.join(dir, 'run'), TMPDIR: tmp }), stdio: 'ignore' });
  const t0 = Date.now();
  const until = (f, ms) => { while (!f() && Date.now() - t0 < ms) spawnSync('sleep', ['0.2']); };
  until(() => fs.readdirSync(path.join(dir, 'run')).filter((f) => f.startsWith('running-')).length >= 3, 10000);
  const was = fs.readdirSync(path.join(dir, 'run')).filter((f) => f.startsWith('running-')).length;
  process.kill(child.pid, 'SIGTERM');
  until(() => child.exitCode !== null || child.signalCode !== null, 15000);
  spawnSync('sleep', ['1']);
  const pids = fs.readdirSync(path.join(dir, 'run')).filter((f) => f.startsWith('running-')).map((f) => Number(f.slice(8)));
  const alive = pids.filter((p) => { try { process.kill(p, 0); return true; } catch (e) { return false; } });
  ok(was === 3 && alive.length === 0, 'an interrupt keeping going stops the stages running beside each other', was + ' running, ' + alive.length + ' left');
  ok(fs.readdirSync(tmp).length === 0, 'and leaves nothing in TMPDIR', fs.readdirSync(tmp).join(' '));
  alive.forEach((p) => { try { process.kill(p, 'SIGKILL'); } catch (e) {} });
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(tmp, { recursive: true, force: true });
}

// S1a: a failed native Swift run keeps its whole log in Local/reports/check-all/native-<UTC>.log and says where; a pass keeps none
{
  const m = /\nnative_tests\(\) \{\n[\s\S]*?\n\}\n/.exec(real);
  ok(!!m, 'check-all.sh has its native_tests function');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-runner-native-'));
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'swift'), '#!/bin/sh\necho "the whole swift log, line one"\necho "error: a test broke"\nexit "${FAKE_SWIFT_CODE:-0}"\n', { mode: 0o755 });
  const run = (code) => spawnSync('/bin/sh', ['-c', (m ? m[0] : '') + '\nNATIVE_LOG="$(mktemp)"\nnative_tests; c=$?\nrm -f "$NATIVE_LOG"\nexit $c\n'],
    { cwd: dir, encoding: 'utf8', env: Object.assign({}, process.env, { PATH: bin + ':' + process.env.PATH, FAKE_SWIFT_CODE: String(code) }) });
  const keptDir = path.join(dir, 'Local', 'reports', 'check-all');
  const passed = run(0);
  ok(passed.status === 0 && !fs.existsSync(keptDir), 'a passing native run keeps no log', passed.stdout);
  const broke = run(1);
  const kept = fs.existsSync(keptDir) ? fs.readdirSync(keptDir) : [];
  ok(broke.status === 1 && kept.length === 1 && /^native-\d{8}T\d{6}Z\.log$/.test(kept[0]), 'a failed native run keeps its log as native-<UTC>.log in Local/reports/check-all', broke.stdout + kept.join(' '));
  ok(kept.length === 1 && /the whole swift log, line one/.test(fs.readFileSync(path.join(keptDir, kept[0]), 'utf8')), 'and the kept log is the whole log, not only the error lines');
  const last = broke.stdout.trim().split('\n').pop();
  ok(kept.length === 1 && last.includes(path.join('Local', 'reports', 'check-all', kept[0])), 'and the run says the kept path last, so the failure lines show it', broke.stdout);
  fs.rmSync(dir, { recursive: true, force: true });
}

// L2b (last, as it waits on timers the spawnSync runs above would hold up): the card runner says every beat that a long suite is still running, so a suite longer than the silence limit is not read as hung
const beatDone = new Promise((finish) => {
  const { runSuite } = require('./flashcard-30-runs.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-runner-beat-'));
  const f = path.join(dir, 'slow-suite.js');
  fs.writeFileSync(f, "setTimeout(() => { console.log('slow done'); process.exit(3); }, 1300);\n");
  const said = [];
  runSuite(f, process.env, 300, (l) => said.push(l)).then((r) => {
    const beats = said.filter((l) => /slow-suite still running \(\d+ s\)/.test(l)).length;
    ok(beats >= 3 && r.status === 3 && /slow done/.test(r.stdout), 'the card runner says a suite is still running every beat while it runs, and keeps its exit and output', beats + ' beats, exit ' + r.status + '\n' + said.join('\n'));
    const n = said.length;
    setTimeout(() => {
      ok(said.length === n, 'and says nothing more once the suite has ended', said.slice(n).join('\n'));
      fs.rmSync(dir, { recursive: true, force: true });
      finish();
    }, 700);
  });
});

beatDone.then(() => {
  console.log(failed ? '\n' + failed + ' FAILED' : '\nall passed');
  process.exit(failed ? 1 : 0);
});
