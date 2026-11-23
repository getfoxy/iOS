// tools/hooks/pre-push, run in a throwaway repository whose check-all and unit-tests are stand-ins that only say they ran:
// with a test simulator named (FOXY_SIM_UDID) and FOXY_PUSH_SWIFT=1, FoxyTests run once, inside check-all, and
// tools/unit-tests.sh is not run a second time (red team 2026-11-23); with FOXY_PUSH_SWIFT=1 and no simulator, nothing is pushed.
//
//   node tests/pre-push-hook.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let failed = 0;
const ok = (good, name, detail) => {
  console.log((good ? 'ok    ' : 'FAIL  ') + name + (detail ? ' — ' + detail : ''));
  if (!good) failed += 1;
};

const hook = path.join(__dirname, '..', 'tools', 'hooks', 'pre-push');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foxy-pre-push-'));
try {
  fs.mkdirSync(path.join(dir, 'tools'));
  const runs = path.join(dir, 'runs.txt');
  fs.writeFileSync(path.join(dir, 'tools', 'check-all.sh'), 'echo check-all >> "' + runs + '"\necho "all green"\n');
  fs.writeFileSync(path.join(dir, 'tools', 'unit-tests.sh'), 'echo unit-tests >> "' + runs + '"\necho "tests passed"\n');
  spawnSync('git', ['init', '-q', dir]);
  const push = (env) => {
    try { fs.unlinkSync(runs); } catch (e) { /* none yet */ }
    const r = spawnSync('sh', [hook], { cwd: dir, env: Object.assign({}, process.env, { FOXY_SIM_UDID: '', FOXY_PUSH_SWIFT: '' }, env), encoding: 'utf8' });
    const ran = fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').trim().split('\n') : [];
    return { code: r.status, ran, out: (r.stdout || '') + (r.stderr || '') };
  };

  const both = push({ FOXY_SIM_UDID: '00000000-0000-0000-0000-000000000000', FOXY_PUSH_SWIFT: '1' });
  ok(both.code === 0 && JSON.stringify(both.ran) === '["check-all"]',
     'a simulator named and FOXY_PUSH_SWIFT=1: check-all runs FoxyTests, and unit-tests.sh is not run again', JSON.stringify(both.ran));
  ok(/FoxyTests ran inside check-all/.test(both.out), 'and the hook says where they ran');

  const sim = push({ FOXY_SIM_UDID: '00000000-0000-0000-0000-000000000000' });
  ok(sim.code === 0 && JSON.stringify(sim.ran) === '["check-all"]', 'a simulator named alone: check-all only', JSON.stringify(sim.ran));

  const none = push({ FOXY_PUSH_SWIFT: '1', FOXY_TEST_SIM_NAME: 'No Such Simulator ' + process.pid });
  ok(none.code === 1 && !none.ran.includes('unit-tests'), 'FOXY_PUSH_SWIFT=1 with no simulator: nothing pushed, unit-tests.sh not run',
     JSON.stringify({ code: none.code, ran: none.ran }));
} finally {
  // the throwaway repository, by its own path (made above)
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n' + (failed ? failed + ' pre-push-hook check(s) failed' : 'all pre-push-hook checks pass'));
process.exit(failed ? 1 : 0);
