'use strict';
/* canary-must-fail.js — a stage that fails by design. tools/check-all.sh and tools/affected-suites.js run it first and
 * require it to fail: a runner that reads this stage as a pass is not seeing failures, and its "all checks pass" is worth
 * nothing (2026-11-24: a quick pre-run said "0 failures" having run nothing). Never make it pass.
 *
 *     node tests/canary-must-fail.js     (exits 1, always)
 */
console.log('FAIL canary: this stage fails by design, so the runner can show it sees a failure');
process.exit(1);
