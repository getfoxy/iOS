#!/bin/sh
# check-all.sh — every check that needs no simulator and no network.
#
#   sh tools/check-all.sh
#
# Smoke, the wallet unit tests, the interleavings, the Tor gate scenarios,
# the seed backup's logic, the NUT-13 vectors and the other spec vectors (tests/vectors),
# and the native seed's Swift tests on this Mac (tools/nativetests: NUT-13,
# BIP-39, the counters and every seed action, no simulator). Without swift they
# say SKIP; FOXY_NATIVE_TESTS=skip skips them where another job runs them.
# FoxyTests (the Xcode unit tests) run after them when FOXY_SIM_UDID names a simulator, and say SKIP when it does not.
# Stops at the first failure (FOXY_KEEP_GOING=1 or --keep-going: runs every stage and lists every failure, below). Simulator tests are in tools/sim; the live
# test-mint run is tools/live.
#
# The integration vectors stage compares this app's protocol vectors with the copies kept
# beside it (tools/integration-vectors.txt lists the pairs). The keeper sets FOXY_LIBS to
# that folder, for example FOXY_LIBS=/path/to/that/folder sh tools/check-all.sh;
# without it the stage says "skipped" and passes, as it does for anyone who has no such folder.
#
# It writes no tracked file. Smoke packs the page into a temporary folder and
# compares what it made with Web/index.html, the joined files and the part
# READMEs in the tree; python3 tools/pack-index.py is what writes them (audit
# finding A8). A smoke check that could not look (IPtProxy or Tor not built
# here, as on CI) says SKIP, and smoke's last lines count them.
#
# A run that skipped a Swift stage (the native tests, or FoxyTests with no FOXY_SIM_UDID) is not a
# pass: it ends "PARTIAL: <stages> skipped" and exits 1, unless FOXY_ALLOW_PARTIAL=1 says a partial
# run is wanted (as on CI, where another job runs them), and then it ends "partial checks pass".
# FOXY_CHECK_DRY=1 names each stage and runs none (to see which would run); it never exits 0.
#
# Each step's exit status decides, not its last line. Piping a step through
# `tail` used to hide it: a test that crashed printed a stack trace's last line
# and this still ended "all checks pass".
# this file, read again at the end to count its stages; FOXY_CHECK_ROOT runs a copy of it from the repository (tools/affected-suites.js --run)
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "${FOXY_CHECK_ROOT:-$(dirname "$0")/..}" || exit 1

# Card software 3.2 is the card the full check runs (the keeper, 2026-11-27: "just do the 3.2 tests during the full check"): every card
# suite runs on a 3.2 card, the model's default for the run. The 2.3, 3.0 and 3.1 runners are kept (flashcard-31-runs.js), not run here.
# The 2.3 and 3.0 suites that only pin those versions' own bytes are not run here (the files are kept: tests/flashcard-30-runs.js, flashcard-model.js, flashcard-vectors.js, flashcard-read23.js ...).
FOXY_CARD_VERSION=3.2
export FOXY_CARD_VERSION

# check NAME LINES COMMAND... — run it, show its last LINES lines, stop if it failed.
# A stage whose log has not grown for FOXY_STAGE_SILENT seconds (default 900, 15 minutes)
# is killed with everything it started and fails as hung. A stage that keeps printing
# is never cut short, however long it runs. A stage that prints only at its end names the
# file it writes meanwhile in STAGE_WATCH, and growth there counts as well.
#
# Keep going (FOXY_KEEP_GOING=1 or --keep-going): no stop at a failure. Every stage runs, the
# `node tests/...` stages (and the integration vectors' tool, which only reads) up to FOXY_JOBS
# (default 4) at a time, and the run ends with one list of every stage that failed and its first
# FAIL lines, and the slowest stages; it exits 1 if any failed. Every node test makes its own
# temporary files (2026-11-24: none writes a fixed path, a tracked file or a port). A stage that
# is not one of those (python, sh, tsc) or is named in SERIAL_STAGES waits for the stages running
# beside it and runs alone; the Swift and simulator stages are last and alone. The four parts of
# the card suites start first (card_runs). The skip and PARTIAL rules are the same in both modes.
#
# The runner canary: two stages run tests/canary-must-fail.js, which fails by design, one beside
# others when keeping going and one alone (SERIAL_STAGES), so both ways a result is read are proved.
# If a canary passes, the run ends at once. The run is RUNNER BROKEN (exit 2), whatever the stages
# said, if a canary passed or left no result, if fewer results were read than stages started, if a
# stage name was started twice, if the stages started and skipped are not, in order, the ones a dry
# pass of this file in the same mode lists, or not, as a set, the ones this file names (its
# `check` and `skip` lines, loops expanded): a stage that silently did not run is never a pass.
KEEP_GOING=""
for arg in "$@"; do
  case "$arg" in
    --keep-going) KEEP_GOING=1 ;;
    *) printf 'check-all: unknown argument %s (only --keep-going)\n' "$arg"; exit 2 ;;
  esac
done
if [ "${FOXY_KEEP_GOING:-}" = "1" ]; then KEEP_GOING=1; fi
JOBS="${FOXY_JOBS:-4}"
case "$JOBS" in ''|*[!0-9]*|0*) printf 'check-all: FOXY_JOBS must be a whole number of 1 or more, not "%s"\n' "$JOBS"; exit 2 ;; esac
# node stages kept alone even when keeping going (one name a line): this runner's own suite times
# stages on the wall clock, which three other suites beside it could push past its marks
SERIAL_STAGES="
the runner itself
runner canary, alone (fails by design)
"
# the stages this run skipped, which keep it from ending "all checks pass"
skipped=""
# the stages that passed but said they skipped part of themselves (a stage with no FOXY_LIBS, say): named at the end, so a
# pass is never read as more than it was (red team 2026-11-22 FSG-H7)
noted=""
# each stage's results (out, code, why, noted, pid) under RUN_DIR/<seq>.*, removed as they are read
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/check-all.XXXXXX")"
seq=0          # stages started
executed=0     # stage results read back (a result is written only after the stage's command ended)
pooled=0       # of them, run beside others
pending=""     # "seq:pid" of the stages started beside others, in start order
canaries=0     # canary stages started
canaries_failed=0  # of them, read back as failed, as they must be
failures=0
CANARY=""
nskip=0
skip() {
  printf '\n== %s\nSKIP: %s\n' "$1" "$2"; skipped="${skipped:+$skipped, }$1"; nskip=$((nskip + 1))
  if [ "${FOXY_CHECK_DRY:-}" != "1" ]; then printf '%s\n' "$1" >> "$RUN_DIR/started"; fi
}
# the results folder goes when the run ends, however it ends
trap 'rm -f "$RUN_DIR/failed" "$RUN_DIR/times" "$RUN_DIR/started"; rmdir "$RUN_DIR" 2>/dev/null' EXIT

# run_stage NAME LINES COMMAND... — runs the stage with RES set to its result prefix, writes
# what it would show to $RES.out, the first FAIL lines to $RES.why, $RES.noted if it skipped
# part of itself, and its exit status (or "hung") to $RES.code last.
run_stage() {
  name="$1"; lines="$2"; shift 2
  silent="${FOXY_STAGE_SILENT:-900}"
  watch="${STAGE_WATCH:-}"
  log="$RES.log"
  began=$(date +%s)
  rm -f "$log.hung"
  # job control gives the stage its own process group, so one kill reaches its children too
  set -m
  "$@" > "$log" 2>/dev/null < /dev/null &
  pid=$!
  printf '%s\n' "$pid" > "$RES.pid"
  (
    last=-1; quiet=0
    while sleep 1; do
      size=$(wc -c < "$log" 2>/dev/null | tr -d ' ')
      # a stage that keeps its own log (STAGE_WATCH) is at work while that one grows
      if [ -n "$watch" ] && [ -e "$watch" ]; then size="$size+$(wc -c < "$watch" 2>/dev/null | tr -d ' ')"; fi
      if [ "$size" = "$last" ]; then quiet=$((quiet + 1)); else quiet=0; last="$size"; fi
      if [ "$quiet" -ge "$silent" ]; then
        : > "$log.hung"
        kill -TERM -- "-$pid" 2>/dev/null
        sleep 2
        kill -KILL -- "-$pid" 2>/dev/null
        exit 0
      fi
    done
  ) > /dev/null 2>&1 &
  watcher=$!
  wait "$pid" 2>/dev/null
  code=$?
  # whatever the stage left running in its group (a child that ignored TERM, a stray server) goes with it
  kill -KILL -- "-$pid" 2>/dev/null
  kill "$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  set +m
  if [ -e "$log.hung" ]; then
    rm -f "$log.hung"
    if [ $((silent % 60)) -eq 0 ]; then span="$((silent / 60)) min"; else span="$silent s"; fi
    { tail -5 "$log"; printf '\n%s HUNG (silent %s)\n' "$name" "$span"; } >> "$RES.out"
    { printf 'HUNG (silent %s); its last lines:\n' "$span"; tail -3 "$log"; } > "$RES.why"
    rm -f "$log"
    printf '%s\n' "$(( $(date +%s) - began ))" > "$RES.secs"
    printf 'hung\n' > "$RES.code"
    pid=""
    return
  fi
  if [ "$code" -ne 0 ]; then
    { grep -E "^(FAIL|THREW|WATCHDOG)|Error" "$log" | head -20; tail -3 "$log"; printf '\n%s FAILED (exit %s)\n' "$name" "$code"; } >> "$RES.out"
    # (indented too: a stage that runs suites, the card parts, says each failed suite's own FAIL lines under its name)
    grep -E "^[[:space:]]*(FAIL|THREW|WATCHDOG)|Error" "$log" | head -8 > "$RES.why"
    if [ ! -s "$RES.why" ]; then tail -3 "$log" > "$RES.why"; fi
  else
    tail -"$lines" "$log" >> "$RES.out"
    if grep -qiE "(^|: )skipped \(|^SKIP" "$log"; then : > "$RES.noted"; fi
  fi
  rm -f "$log"
  printf '%s\n' "$(( $(date +%s) - began ))" > "$RES.secs"
  printf '%s\n' "$code" > "$RES.code"
  pid=""
}

# collect SEQ — show a finished stage's lines and count its result; outside keep-going a failure ends the run
collect() {
  r="$RUN_DIR/$1"
  cname="$(cat "$r.name")"
  if [ -e "$r.code" ]; then ccode="$(cat "$r.code")"; else ccode="lost"; fi
  if [ -e "$r.out" ]; then cat "$r.out"; fi
  if [ "$ccode" != "lost" ]; then executed=$((executed + 1)); fi
  if [ -e "$r.secs" ]; then printf '%s %s\n' "$(cat "$r.secs")" "$cname" >> "$RUN_DIR/times"; fi
  if [ -e "$r.canary" ]; then
    if [ "$ccode" = "0" ]; then
      # a runner that cannot see a failure: nothing after this is worth waiting for
      printf '\nRUNNER BROKEN: the canary stage passed; it fails by design, so this runner is not seeing failures\nnot a pass, whatever the stages said\n'
      rm -f "$r.name" "$r.code" "$r.out" "$r.why" "$r.noted" "$r.pid" "$r.canary" "$r.secs"
      pool_kill
      exit 2
    elif [ "$ccode" = "lost" ]; then
      printf '\nRUNNER BROKEN: the canary stage left no result\n'
    else
      canaries_failed=$((canaries_failed + 1))
      printf '(the canary fails by design: this runner sees a failing stage)\n'
    fi
  elif [ "$ccode" != "0" ]; then
    if [ -z "$KEEP_GOING" ]; then
      rm -f "$r.name" "$r.code" "$r.out" "$r.why" "$r.noted" "$r.pid" "$r.canary" "$r.secs"
      exit 1
    fi
    failures=$((failures + 1))
    {
      if [ "$ccode" = "hung" ] || [ "$ccode" = "lost" ]; then printf -- '- %s (%s)\n' "$cname" "$ccode"; else printf -- '- %s (exit %s)\n' "$cname" "$ccode"; fi
      if [ -e "$r.why" ]; then sed 's/^/      /' "$r.why"; fi
    } >> "$RUN_DIR/failed"
  elif [ -e "$r.noted" ]; then
    noted="${noted:+$noted, }$cname"
  fi
  rm -f "$r.name" "$r.code" "$r.out" "$r.why" "$r.noted" "$r.pid" "$r.canary" "$r.secs"
}

# a stage that may run beside others: `node tests/...` (or the integration vectors' tool, which only reads), alone or after
# `env NAME=value ...`, and not in SERIAL_STAGES
poolable() {
  pname="$1"; shift 2
  if printf '%s\n' "$SERIAL_STAGES" | grep -qxF "$pname"; then return 1; fi
  if [ "$1" = "env" ]; then
    shift
    while [ $# -gt 0 ]; do case "$1" in *=*) shift ;; *) break ;; esac; done
  fi
  [ "$1" = "node" ] || return 1
  case "$2" in tests/*.js|tools/check-integration-vectors.js) return 0 ;; esac
  return 1
}

# pool_reap — show the finished stages at the head of the pool, in the order they were started; sets running
pool_reap() {
  keep=""; running=0; head=1
  for ent in $pending; do
    s="${ent%%:*}"; p="${ent#*:}"
    if [ -e "$RUN_DIR/$s.code" ]; then done_=1
    elif kill -0 "$p" 2>/dev/null; then done_=0
    else sleep 1; if [ -e "$RUN_DIR/$s.code" ]; then done_=1; else done_=lost; fi
    fi
    if [ "$done_" = "0" ]; then running=$((running + 1)); fi
    if [ "$head" = "1" ] && [ "$done_" != "0" ]; then collect "$s"; continue; fi
    head=0
    keep="$keep $ent"
  done
  pending="$keep"
}
pool_drain() {
  while [ -n "$pending" ]; do pool_reap; if [ -n "$pending" ]; then sleep 0.2; fi; done
}
# on an interrupt, the pool's stages (each in its own process group) are stopped too
# (pool_kill: every stage running now, beside others or alone, and its group; their subshells waited for and their files removed)
pool_kill() {
  for ent in $pending; do
    s="${ent%%:*}"
    if [ -e "$RUN_DIR/$s.pid" ]; then kill -TERM -- "-$(cat "$RUN_DIR/$s.pid")" 2>/dev/null; fi
  done
  if [ -n "${pid:-}" ]; then kill -TERM -- "-$pid" 2>/dev/null; fi
  wait 2>/dev/null
  for ent in $pending; do
    s="$RUN_DIR/${ent%%:*}"
    rm -f "$s.name" "$s.code" "$s.out" "$s.why" "$s.noted" "$s.pid" "$s.canary" "$s.secs" "$s.log" "$s.log.hung"
  done
  pending=""
}
pool_stop() {
  pool_kill
  exit 130
}
trap pool_stop INT TERM

check() {
  seq=$((seq + 1))
  RES="$RUN_DIR/$seq"
  if [ "${FOXY_CHECK_DRY:-}" = "1" ]; then printf '\n== %s\nDRY: not run\n' "$1"; return 0; fi
  printf '%s\n' "$1" > "$RES.name"
  printf '%s\n' "$1" >> "$RUN_DIR/started"
  if [ -n "$CANARY" ]; then : > "$RES.canary"; canaries=$((canaries + 1)); fi
  if [ -n "$KEEP_GOING" ] && poolable "$@"; then
    pool_reap
    while [ "$running" -ge "$JOBS" ]; do sleep 0.2; pool_reap; done
    ( printf '\n== %s\n' "$1" > "$RES.out"; run_stage "$@" ) > /dev/null 2>&1 &
    pending="$pending $seq:$!"
    pooled=$((pooled + 1))
    return 0
  fi
  pool_drain
  printf '\n== %s\n' "$1"
  : > "$RES.out"
  run_stage "$@"
  collect "$seq"
}

# the runner canary first, so a runner that cannot see a failure is known before an hour of passes
CANARY=1
check "runner canary (fails by design)" 1 node tests/canary-must-fail.js
check "runner canary, alone (fails by design)" 1 node tests/canary-must-fail.js
CANARY=""
# ---- the stages: tests/check-all-runner.js runs the runner above and the end below around stages of its own ----
# No simulator named: stop now, not after 45 minutes (B4-H17, the keeper's fix list). A full check with FoxyTests skipped was
# read as a pass-with-a-note; it is a failure, up front. FOXY_ALLOW_PARTIAL=1 is the deliberate way to run without one (as on CI,
# where another job runs FoxyTests); a dry run only lists stages and is left alone.
if [ "${FOXY_CHECK_DRY:-}" != "1" ] && [ "${FOXY_ALLOW_PARTIAL:-}" != "1" ]; then
  if [ -z "${FOXY_SIM_UDID:-}" ]; then
    printf '\nFAILED: no simulator is named (FOXY_SIM_UDID is not set), so FoxyTests cannot run and this is not a full check.\nset FOXY_SIM_UDID to a test simulator, or FOXY_ALLOW_PARTIAL=1 to run without FoxyTests on purpose\n'
    exit 1
  elif ! xcrun simctl list devices 2>/dev/null | grep -q "$FOXY_SIM_UDID"; then
    printf '\nFAILED: FOXY_SIM_UDID %s is not a simulator on this Mac, so FoxyTests cannot run and this is not a full check.\n' "$FOXY_SIM_UDID"
    exit 1
  fi
fi

# the tests print the warnings they provoke on purpose to stderr; stdout and the
# exit status carry the verdict
# the joined wallet and app class, and the part READMEs, against their parts
check "joined sources" 1 python3 tools/join-sources.py --check
# from a clean git export of HEAD: the three generated files regenerate byte for
# byte (under a second). It checks the commit, not uncommitted edits.
check "shipped files"  1 sh tools/verify-shipped.sh
# no private key material in the tracked sources (its own self-test first, so a scan that finds nothing is known to look)
check "key scan self-test" 1 sh tools/check-keys.sh --selftest
check "key scan"       1 sh tools/check-keys.sh
check "smoke"          3 python3 tools/smoke.py
check "types"          1 node node_modules/typescript/bin/tsc -p tests/types --pretty false --listEmittedFiles
check "app types"      1 node node_modules/typescript/bin/tsc -p tests/types/tsconfig.app.json --pretty false --listEmittedFiles
check "type-check finds" 1 node tests/type-check-finds.js
# this runner on stages of its own: stop at the first failure, keep going, four at a time, the canary (tests/check-all-runner.js)
check "the runner itself" 1 node tests/check-all-runner.js
# the file → stage map a builder runs before reporting done (tools/affected-suites.js): the stages read are these, --run uses this runner
check "affected suites map" 1 node tests/affected-suites.js
# the card suites on a 3.2 card (tests/flashcard-32-runs.js): a card payment cut at every write the till makes, and Foxy launched
# again on what was saved, and the rest of the card suites. By far the longest stage (67 minutes alone, 2026-11-24), so it is four
# parts (FOXY_RUNS_PART), and keeping going they start here, after the last stage that runs alone (the runner itself; a
# stage that runs alone waits for every one beside it). With FOXY_JOBS=4 the four parts take every slot until the first
# ends (about 15 minutes), and the other node stages start as each part ends; a larger FOXY_JOBS runs them beside the parts
card_runs() {
  for part in 1 2 3 4; do
    # FOXY_CARD_RUNS=elsewhere: another job runs the four parts (CI's cards job, .github/workflows/checks.yml, with its own timeout);
    # here they are SKIPPED, so the run still ends PARTIAL and is no pass unless FOXY_ALLOW_PARTIAL=1 says that job runs them
    if [ "${FOXY_CARD_RUNS:-}" = "elsewhere" ]; then
      skip "flashcard suites on a 3.2 card, part $part of 4" 'FOXY_CARD_RUNS=elsewhere (the cards job runs this part)'
    else
      check "flashcard suites on a 3.2 card, part $part of 4" 1 env FOXY_RUNS_PART=$part/4 node tests/flashcard-32-runs.js
    fi
  done
}
if [ -n "$KEEP_GOING" ]; then card_runs; fi
check "wallet tests"   1 node tests/run.js
check "other units"    1 node tests/units.js
check "two balances"   1 node tests/two-balances.js
check "usd tap"        1 node tests/usd-tap.js
check "interleavings"  1 node tests/interleave.js
check "bridge matrix"  1 node tests/bridge-matrix.js
# every suite runs its pages on the native store's stand-in, the file alone, the doors in force (tests/page-store.js)
check "store page object" 1 node tests/store-page.js
check "store stand-in"   1 node tests/native-store-self.js
check "store doors"      1 node tests/store-doors.js
# a kill at every batch of every write-then-send with a mint
check "store kills"      1 node tests/store-prefix.js
# what an older version left, put in the file by a phone's native side, brought in whole, a kill at every batch
check "store bring in"   1 node tests/store-bring-in.js
# what Build 26 leaves once emptied by a token, asked about at its mint before the file is made (FOXY_BUILD26_WALLET, or the Build 26 commit in this clone)
check "store leftovers"  1 node tests/store-leftovers.js
check "integration vectors" 2 node tools/check-integration-vectors.js
check "integration vectors, checked" 1 node tests/integration-vectors.js
check "gate scenarios" 1 node tests/gate-scenarios.js
check "home first"     1 node tests/home-first.js
check "first run"      1 node tests/first-run.js
check "legal texts"    1 node tests/legal-texts.js
check "diagnostics"    1 node tests/diagnostics-reports.js
check "report a problem" 1 node tests/report-problem.js
check "report a problem: replies" 1 node tests/report-replies.js
check "help threads: team messages, requests, answers" 1 node tests/help-threads.js
check "help inside ASK FOXY" 1 node tests/help-flows.js
check "help team vectors" 1 node tests/fixtures/make-help-team-vectors.js --check
check "return speed: the Ecash ID on a return" 1 node tests/return-speed.js
check "two doors"      1 node tests/two-doors.js
check "scan twice"     1 node tests/scan-twice.js
check "scan cross mint" 1 node tests/scan-cross-mint.js
check "pay from"       1 node tests/pay-from.js
check "tap held mint"  1 node tests/tap-held-mint.js
check "confirmations and pay from, as drawn" 1 node tests/confirm-screens.js
check "attack 11-01"    1 node tests/attack-2026-11-01.js
check "attack 11-01 r2" 1 node tests/attack-2026-11-01-round2.js
check "attack 11-01 r3" 1 node tests/attack-2026-11-01-round3.js
check "attack 11-01 r4" 1 node tests/attack-2026-11-01-round4.js
check "attack 11-01 r5" 1 node tests/attack-2026-11-01-round5.js
check "attack 11-01 r6" 1 node tests/attack-2026-11-01-round6.js
check "attack 11-01 r7" 1 node tests/attack-2026-11-01-round7.js
check "attack 11-01 r8" 1 node tests/attack-2026-11-01-round8.js
check "point of sale red team 11-22" 1 node tests/pos-redteam-2026-11-22.js
check "change twin"    1 node tests/change-twin.js
check "address kept"   1 node tests/onchain-address-kept.js
check "lock key kept"  1 node tests/lock-key-kept.js
check "lock pool seed" 1 node tests/lock-pool-seed.js
check "receive keys"   1 node tests/receive-keys.js
check "refund after kill" 1 node tests/refund-after-kill.js
check "reclaim after kill" 1 node tests/reclaim-kill.js
check "split doors"    1 node tests/split-doors.js
check "split issued"   1 node tests/split-issued.js
check "p2pk round trip" 1 node tests/p2pk-round-trip.js
check "request locks"  1 node tests/request-locks.js
check "request key 24h" 1 node tests/request-key-24h.js
check "step 2 card walk" 1 node tests/step2-card-walk.js
check "step 5 polish"   1 node tests/step5-polish.js
check "proof shapes"   1 node tests/proof-shapes.js
check "vendor pins"    1 node tests/vendor-pins.js
check "offline accept" 1 node tests/offline-accept.js
check "claimed once"   1 node tests/claimed-once.js
check "net of fee"     1 node tests/net-of-fee.js
check "offline connect" 1 node tests/offline-connect.js
check "switch instant" 1 node tests/switch-instant.js
check "offline both"   1 node tests/offline-both.js
check "change leg"     1 node tests/change-leg.js
check "spend offline"  1 node tests/spend-offline.js
check "change recovery" 1 node tests/change-recovery.js
check "audit"          1 node tests/audit.js
check "audit in flight" 1 node tests/audit-in-flight.js
check "waiting screens" 1 node tests/waiting-screens.js
check "fox wait"     1 node tests/fox-wait.js
check "ask-again pace" 1 node tests/ask-again-pace.js
check "send fee check" 1 node tests/send-fee-check.js
check "lnurl fee speed" 1 node tests/lnurl-fee-speed.js
check "long exact set" 1 node tests/long-exact-set.js
check "held swap"      1 node tests/held-swap.js
check "pile merge"     1 node tests/pile-merge.js
check "merge recovery" 1 node tests/pile-merge-recovery.js
check "lost swap ended by its inputs" 1 node tests/neon-swap-inputs.js
check "neon wallet fixes" 1 node tests/neon-wallet-fixes.js
check "merge, store full" 1 node tests/pile-merge-store-full.js
check "kept token"     1 node tests/kept-token.js
check "price terms"    1 node tests/price-terms.js
check "price age"      1 node tests/price-age.js
check "one price (Forge: Flash)" 1 node tests/one-price.js
check "convert on return" 1 node tests/convert-on-return.js
check "sats for dollars" 1 node tests/sats-for-dollars-tap.js
check "hand-over rules" 1 node tests/handover-rules.js
check "forward locked" 1 node tests/forward-locked.js
check "handed-on bound" 1 node tests/handed-on-bound.js
check "offline ui"     1 node tests/offline-ui.js
check "locked send lost" 1 node tests/locked-send-lost.js
check "store full"     1 node tests/store-full.js
check "crossings"      1 node tests/crossings.js
check "circuit warm"   1 node tests/circuit-warm.js
check "away claim"     1 node tests/away-claim.js
check "carry cards"    1 node tests/carry-cards.js
check "offline hostile" 1 node tests/offline-hostile.js
check "counter refusal" 1 node tests/counter-refusal.js
check "mint answers"   1 node tests/mint-answers.js
# A mint's refusal read the same in either NUT error table (CASHU-CONFORMANCE.md "Mint error codes"): every answer a
# released mint gives, then the suites that meet refusals (used counters, a swap lost and found, a refused payment, a
# till's delivery) with the fake mint answering as Nutshell and CDK do since the renumbering, and as Nutshell did before it
check "mint codes"     1 node tests/mint-codes.js
# and one mint answer never ends what this phone holds for somebody (review 2026-11-20, H1, M1, M2)
check "mint answer keeps" 1 node tests/mint-answer-keeps.js
for codes in nutshell cdk nutshell-old cdk-old; do
  check "mint codes $codes: mint answers"    1 env FOXY_MINT_CODES=$codes node tests/mint-answers.js
  check "mint codes $codes: counter refusal" 1 env FOXY_MINT_CODES=$codes node tests/counter-refusal.js
  check "mint codes $codes: held swap"       1 env FOXY_MINT_CODES=$codes node tests/held-swap.js
  check "mint codes $codes: till wallet"     1 env FOXY_MINT_CODES=$codes node tests/till-wallet.js
  check "mint codes $codes: crossings"       1 env FOXY_MINT_CODES=$codes node tests/crossings.js
  check "mint codes $codes: card offline"    1 env FOXY_MINT_CODES=$codes node tests/flashcard-offline.js
done
check "hostile quote"  1 node tests/hostile-quote.js
check "till tip bound" 1 node tests/till-tip-bound.js
check "till lows"      1 node tests/lowsa-till.js
# the till's screens as a keeper and a cashier see them (518 checks, B4-H11 among them; its watchdog is 900 s for a loaded Mac)
check "till screens"   1 node tests/till-ui.js
check "pending invoices and guest till" 1 node tests/pending-guest-till.js
check "price difference" 1 node tests/price-difference.js
check "onchain keypad" 1 node tests/onchain-keypad.js
check "mint busy"      1 node tests/mint-busy.js
check "backup logic"   1 node tests/backup-logic.js
check "card logic"     1 node tests/cards-logic.js
check "pin pad"        1 node tests/pin-pad.js
check "secure foxy on any money" 1 node tests/secure-foxy-dollars.js
check "flashcard model of software 3.1" 1 node tests/flashcard-model-31.js
# 3.1 keeps the 3.0 wire (it answers 03 01): the card libraries' vectors still hold for the app's parsers, the per-load lock keys, AUTH and the tag's address
check "flashcard vectors of software 3.0, kept by 3.1" 1 node tests/flashcard-vectors-30.js
# stand-in answers, no card model: the applet name, which versions are read, an AUTH over another label refused, the seal and PIN key labels
check "flashcard name and labels" 1 node tests/flashcard-select.js
# 3.1 (the card program's D228 to D232): the wait a second a limit, the held taps shorter, and the card never held for the mint
check "flashcard 3.1: the per second limit and the holds" 1 node tests/flashcard-wait-31.js
# 3.2 (the card program's D258): its raised hold and PIN counts and the PIN cap, its payment waits as 3.1's, a 3.1 card unchanged
check "flashcard 3.2: the hold and PIN counts, the payment waits as 3.1" 1 node tests/flashcard-wait-32.js
# 3.3 (the card program's D260): its own held counts and PIN cap; a later version takes the largest known; 3.2 and 3.1 unchanged
check "flashcard 3.3: the hold counts and PIN cap, a later version the largest" 1 node tests/flashcard-wait-33.js
# 3.2: no curve test in the 33-byte form, so the phone is the check: the model, the form probe, F1 there, the loader's own check
check "flashcard 3.2: a C that is no point, the form probe and the loader's check" 1 node tests/flashcard-planted-32.js
check "flashcard: the pickup order, no mint asked while a card is held" 1 node tests/flashcard-pickup.js
check "flashcard: RENEW, RESET, a re-cut and TRANSFER ask no mint while a card is held (3.2)" 1 node tests/flashcard-two-tap.js
# (its four parts run here when not keeping going: card_runs, above)
if [ -z "$KEEP_GOING" ]; then card_runs; fi
# a card set up before the phone kept its record proves its key once at its withdrawal (cardOwnerNeedsProof), and never again (3.2)
check "flashcard: an old card's withdrawal proves it once" 1 node tests/flashcard-old-card-lift.js
check "my cards" 1 node tests/my-cards.js
check "my cards after this phone's own taps, with no new read" 1 node tests/flashcard-seen-after.js
check "not on the card yet keeps the flow's PIN while it is up" 1 node tests/flashcard-not-yet-pin.js
# a recovery copy of a send is not read switched off, and is checked at the mint before anything of it goes on a card (red team 2026-11-20, L1)
check "card delivery copies"  1 node tests/card-delivery-copy.js
check "card copy index"  1 node tests/card-copy-index.js
# with the delivery switch off as shipped, nobody's phone looks, posts or offers any of it (Build 27's read is compared on a 2.3 card only)
check "card delivery switched off" 1 node tests/card-delivery-off.js
# the card held only for its own work: the set-up's read after it, a holder's card set up in three taps with the mint asked between them (2026-11-21)
check "flashcard set-up holds" 1 node tests/flashcard-setup-holds.js
check "flashcard take back, the mint's word" 1 node tests/flashcard-takeback-word.js
check "name card keyboard" 1 node tests/name-keyboard.js
check "flashcard whole C (LOAD_PROOF 04 form, D212)" 1 node tests/flashcard-whole-c.js
check "neon audit: the card speed wins on the host (PERF-CARD-10, 12, 14)" 1 node tests/neon-card-speed.js
check "flashcard owner after a write (no second read)" 1 node tests/flashcard-owner-after.js
# a PIN tap's CLEAR lets the card's keyset table go: the keyset is taught again in the tap, payments on the owner's own phone (Build 29)
check "flashcard change after a CLEAR (table read again, keyset taught)" 1 node tests/flashcard-change-cleared.js
# a card payment's swap sent again on another circuit when the first says nothing for 3 s (Build 29)
check "flashcard swap asked again on another circuit" 1 node tests/flashcard-swap-again.js
check "flashcard spare circuit kept for a till after quiet returns" 1 node tests/flashcard-rtcap.js
check "flashcard withdrawal hold: own loads not proved again, log read, six outputs" 1 node tests/flashcard-withdraw-hold.js
# a card pays a till with no route and makes its own change; any Foxy phone puts it on later (Local design offline-change, keeper 2026-11-21)
check "flashcard offline change" 1 node tests/flashcard-offline-change.js
check "flashcard offline change, screens" 1 node tests/flashcard-offline-change-ui.js
# and its tail, past the openings the card has free: made by the till once online, owed to the card, capped (the keeper, 2026-11-27)
check "flashcard offline change, the tail" 1 node tests/flashcard-offline-tail.js
# money a phone made for a card and could not write, dropped off for the card and put on by any Foxy phone at its next PIN tap (build 3)
check "card drop-off by any phone" 1 node tests/card-handback.js
# who picks up money waiting for a card, and when (the keeper's rules of 2026-11-27): the owner's phone at a connect, a till only where a
# payment needs it (or after it, for a card with no owner), never offline; delivery switch off and on; on the run's 3.2 card
check "card pickup rules: owner, till, no owner, offline (3.2)" 1 node tests/flashcard-dropoff-pickup.js
# the printed-QR claim (Cashu Card 3.3): the shared vectors on the phone and the card model, and the phone's flows on the model's 3.3 stand-in
check "printed-QR claim: the shared vectors" 1 node tests/qr-claim-vectors.js
check "card 3.3 stand-in: the applet's answers (candidate 13)" 1 node tests/card-33-conformance.js
check "printed-QR claim: look, sort, claim, swap, load, refusals, tears, dates" 1 node tests/qr-claim-flows.js
check "GET CHANGE fills a card 3.3: big pieces off, up to 45 small on by the fast PIN load" 1 env FOXY_CARD_VERSION=3.2 node tests/card-get-change-33.js
# card 3.3's change under the PIN: owed change only with the PIN (PICKUP MONEY), the fast load's tag (D267), BEGIN's 6A92 and 6AA0
check "card 3.3 change under the PIN: PICKUP MONEY, the fast load's tag, BEGIN's refusals" 1 env FOXY_CARD_VERSION=3.2 node tests/card-change-pin-33.js
check "card 3.3 paid by its price: the card picks, no balance or piece read, the PIN to pay alone" 1 env FOXY_CARD_VERSION=3.2 node tests/card-pay-price-33.js
# the outside review of Build 31's PIN findings (C2, M9, M12): a PIN for one card never reaches another, no PIN's hex handed to the page
check "card 3.3 PIN on the wire: held to its card, never on the page, openings 8 to 15 given up by hand" 1 node tests/card-pin-wire-33.js
# the outside review of Build 32 (card 3.3 wire): give-up with the grant, one PIN purpose a payment, SELECT's minor, hidden places
check "card 3.3 outside review of Build 32: give-up's grant, one PIN purpose, SELECT's minor, hidden places, PIN once" 1 node tests/card-ext-b32.js
# the printed-QR claim's red team, the till's outputs under the PIN to read (D267), and their limits (the keeper, 2026-12-03)
check "printed-QR claim attacks: race, hide, store, quotes, cpu, queue, drops, fee, till outputs, limits" 1 env FOXY_CARD_VERSION=3.2 node tests/qr-claim-attacks.js
check "printed-QR claim: a stranger's L notes never shown, owed or posted again; only the card's own locked pieces count, once" 1 env FOXY_CARD_VERSION=3.2 node tests/qr-left-attacks.js
check "printed-QR claim: L notes on the card's own phone, bounded by count and bytes, with the work stamp" 1 env FOXY_CARD_VERSION=3.2 node tests/qr-left-flood.js
check "printed-QR pay from the phone: vectors, scan, deposit claimed by the card, refund, cross-mint, kills" 1 env FOXY_CARD_VERSION=3.2 node tests/qr-pay.js
check "printed-QR pay from the phone: the screens" 1 node tests/qr-pay-ui.js
check "printed-QR and card 3.3 calls take the PIN held, as the page gives it; one a lock came after is refused" 1 env FOXY_CARD_VERSION=3.2 node tests/held-pin-runs.js
check "flashcard wrong-unit words" 1 node tests/flashcard-wrong-unit-words.js
check "flashcard first load in whole sets, and the pieces a card pays with" 1 node tests/flashcard-sets.js
check "flashcard change: all of it made by the card up to its free openings, paid with the fewest pieces of change" 1 node tests/flashcard-change-eight.js
# a no-PIN payment whose change the card cannot make all of: the PIN asked as the card is let go, one change tap (the keeper, 2026-11-27)
check "flashcard: the PIN before the change tap, one change tap for a tail" 1 node tests/flashcard-pin-before-change.js
# a card that makes all of a payment's change is held for it: the swap with the card held, its change on in the same sheet (the keeper, 2026-11-27)
check "flashcard: one tap for a payment and its change" 1 node tests/flashcard-hold-through.js
check "flashcard: a card payment's swap raced on two circuits kept ready" 1 node tests/flashcard-swap-race.js
check "the requests raced on two circuits, and those never raced" 1 node tests/swap-race-calls.js
check "the Lightning screens keep the road open, warm only" 1 node tests/lightning-warm.js
check "flashcard: a PIN after a no-PIN change tap goes to the card that refused; card sheets count down (B4-H07, B4-H06)" 1 node tests/flashcard-pin-bound.js
check "tap progress bar" 1 node tests/tap-progress.js
check "tap animations pacing" 1 node tests/tap-anim-pacing.js
check "switch guard"   1 node tests/switch-guard.js
check "transfer quote"  1 node tests/transfer-quote.js
check "pay speed (build 4)" 1 node tests/pay-speed.js
check "instant pay: the NUT-17 socket never makes receiving worse (build 4)" 1 node tests/instant-paid.js
check "transfer dollars" 1 node tests/transfer-dollars.js
check "on-chain flow"  1 node tests/onchain-flow.js
check "on-chain faults"  1 node tests/onchain-faults.js
check "lows-b (red team build 3)" 1 node tests/lows-b.js
check "postfix: tap money (post-fix audit)" 1 node tests/postfix-tap.js
check "audit: tap under the lock (external audit)" 1 node tests/audit-tap-lock.js
check "audit: wallet (external audit)" 1 node tests/audit-wallet.js
check "audit: wallet (outside red team 2)" 1 node tests/audit-wallet-2.js
check "audit: card PIN over the lock (external audit)" 1 node tests/audit-card-pin.js
check "neon audit: page fixes for build 3 (lock, till, ID, receive, melt)" 1 node tests/neon-web-b32.js
check "a card sheet's lost answer holds no PIN through the lock" 1 node tests/card-pin-lost-scope.js
# a rule written twice: every page call that sends a card PIN names its card (only, a flow's card, card:), and the wallet reads it
check "every card PIN names its card" 1 node tests/pin-names-card.js
# a PIN typed for one card never reaches another: SEND > FOXY CARD after TAP AGAIN, cardAdd, cardKeysAsk (re-review N1, N2)
check "a card PIN reaches its card alone" 1 node tests/send-pin-card.js
# SEND > FOXY CARD asks the PIN before the tap (the keeper, 2026-12-02, option B): AUTH, set up with a PIN, unit and mint checked
# before VERIFY_PIN, the PIN bound to the card tapped, and never sent after a lock (Build 30)
check "SEND's PIN before the tap: its checks and the lock" 1 node tests/send-pin-first.js
check "postfix: card flows (post-fix audit)" 1 node tests/postfix-card.js
check "postfix: app races (post-fix audit)" 1 node tests/postfix-js.js
check "on-chain old address" 1 node tests/onchain-old-address.js
check "on-chain watch"  1 node tests/onchain-watch.js
check "on-chain receipt" 1 node tests/onchain-receipt.js
check "on-chain carried" 1 node tests/onchain-carry.js
check "watcher re-arms" 1 node tests/watch-rearm.js
check "held sweep re-arms" 1 node tests/stuck-invoice-rearm.js
check "wallet watch loops" 1 node tests/watch-loop.js
check "address vectors" 1 node tests/address-vectors.js
check "inbox payments"  1 node tests/inbox-payment.js
check "pay this mint"   1 node tests/pay-this-mint.js
check "animated QR"     1 node tests/animated-qr.js
check "receive QR"      1 node tests/receive-qr.js
check "QR readable"     1 node tests/qr-readable.js
check "receive fits"    1 node tests/receive-fits.js
check "tor banner"      1 node tests/tor-banner.js
check "home shield"     1 node tests/home-shield.js
check "home connecting: SECURING YOUR CONNECTION… and MONEY FOUND" 1 node tests/home-connecting.js
check "help chat"       1 node tests/help-chat.js
check "ask foxy local"  1 node tests/ask-foxy-local.js
check "contact stars"   1 node tests/contact-star.js
check "menu section ring" 1 node tests/menu-section-ring.js
check "screen log"      1 node tests/screen-log.js
check "connection diary" 1 node tests/connection-diary.js
check "claim guards"    1 node tests/claim-guards.js
check "screen lock"     1 node tests/screen-lock.js
check "lock inert"      1 node tests/lock-inert.js
check "same-mint invoice" 1 node tests/same-mint-invoice.js
check "deep links"      1 node tests/deep-links.js
check "arrival"         1 node tests/arrival.js
check "amount entry"    1 node tests/amount-entry.js
check "token watch"     1 node tests/token-watch-speed.js
check "array cap"       1 node tests/array-cap.js
check "mint health"    1 node tests/mint-health.js
# Seed Replace past a cashier's payment at a mint gone for good: offered only then, and written off kept (98a-replace-write-off.js)
check "replace write-off" 1 node tests/replace-write-off.js
check "rider lines"    1 node tests/rider-lines.js
check "rider tap"      1 node tests/rider-tap.js
check "price line"     1 node tests/price-line.js
check "tap offer"      1 node tests/tap-offer.js
check "tap: a payment locked to half a key sends no change" 1 node tests/tap-xonly-lock.js
check "tap shake"      1 node tests/tap-shake.js
check "tap nearby"     1 node tests/tap-nearby.js
check "tap held"       1 node tests/tap-held.js
check "tap paused"     1 node tests/tap-paused.js
check "tap settle"     1 node tests/tap-settle.js
check "request paid twice" 1 node tests/request-paid-twice.js
check "tap paid"       1 node tests/tap-paid.js
check "received, at rest" 1 node tests/paid-rest.js
check "received, several" 1 node tests/paid-bulk.js
check "history notes"  1 node tests/history-notes.js
check "history by mint" 1 node tests/history-mint.js
# HISTORY across every mint: one list, its FILTER and its SEARCH (a receipt or a QUICK CODE), on the phone alone
check "history, every mint" 1 node tests/history-find.js
check "find lost money and prove this payment" 1 node tests/find-lost.js
check "find lost money: the keeper's phone test (speed, locked, cards, the wheel)" 1 node tests/find-lost-keeper.js
# a card's HISTORY with the card's receipts of payments made at other phones, each payment once, and display only
check "card history receipts" 1 node tests/card-history-receipts.js
# a payment's QUICK CODE: the same three words on both sides of every kind of payment (tests/fixtures/quick-code-vectors.json)
check "quick code"     1 node tests/quick-code.js
# and the cases a review found the two sides showing different words in (a till's Lightning sale, a payment handed on in part, a killed receive, a leg between mints)
check "quick code cases" 1 node tests/quick-code-cases.js
check "cross online"   1 node tests/cross-mint-online-only.js
check "settle quiet"   1 node tests/settle-quiet.js
check "retry/re-arm"   1 node tests/retry-and-rearm.js
# build 4: the live price one ask at a time, the price line's wait, the claim's slow tries (REL-CONN-36)
check "b4 retry loops" 1 node tests/b4-conn-retry.js
check "tap send away"  1 node tests/tap-send-away.js
check "onion fallback" 1 node tests/onion-fallback.js
# build 4: an onion payment that went and was not answered, an address never reached, and the bridge's wait (REL-CONN-29)
check "b4 onion answer" 1 node tests/b4-conn-onion.js
check "https delivery" 1 node tests/https-delivery.js
check "ecash id"       1 node tests/cashu-id.js
# build 4: the listen's day, and this seed's copies read again when cut or not ended (REL-CONN-33, REL-CONN-56)
check "b4 ecash id reads" 1 node tests/b4-conn-cid.js
check "ecash id, other mints" 1 node tests/cashu-id-choice.js
check "ecash id, screens" 1 node tests/cashu-id-ui.js
check "ecash id, any wallet" 1 node tests/cashu-id-any.js
# an amount no mint issues: no split that never ends, no counter reserved, no row that holds up a launch, no request left marked paid (neon CRIT-01, CRIT-02, HIGH-03)
check "amount no mint issues" 1 node tests/crit-amount-loop.js
check "unclaimed row that cannot be claimed" 1 node tests/crit-unclaimed-poison.js
check "a cut-off claim never sets money aside" 1 node tests/crit-aside-retry.js
check "one request cannot burn counters for ever" 1 node tests/crit-request-burn.js
check "refused request payments never leave a run past the restore gap" 1 node tests/request-burn-run.js
check "ANY WALLET deliveries never leave a run past the restore gap" 1 node tests/cid-pool-burn.js
# one ledger of the counters reserved and not signed, and one budget: a till's card payments, take-backs, requests, ANY WALLET, kills, rotation, upgrade
check "every kind of refused swap together never leaves a run past the restore gap" 1 node tests/counter-ledger.js
check "a refused tap payment is sent back only through the budget" 1 node tests/counter-ledger-tapfund.js
# (one copy on this Mac at a time: a second, from another worktree or run, waits for the first, saying so each minute, so it is never
# called hung for waiting; tests/test-lock.js, and its own suite)
check "a till with no signal takes every card payment, and its catch-up online loses nothing at a kill" 1 node tests/card-offline-free.js
check "a suite that cannot run twice at once waits for the copy running" 1 node tests/machine-lock.js
check "forged payments over days and kills: a restore from the words finds every sat" 1 node tests/request-burn-restore.js
check "a card swap within the mint's array cap" 1 node tests/card-swap-array-cap.js
check "ecash id, drop boxes" 1 node tests/attack-dropbox-2026-11-06.js
check "ecash id, written first" 1 node tests/cashu-id-making.js
# several IDs, a fresh one at every visit: the counter, the classes a listen asks, a restore a thousand deep, the list and its copy
check "ecash ids" 1 node tests/cashu-ids.js
check "ecash ids, screens" 1 node tests/cashu-ids-ui.js
check "contacts search" 1 node tests/contacts-search.js
# a payout from a shop's payment engine: one delivery it made, taken as any Ecash ID payment; changed three ways, refused
check "ecash id, engine shares" 1 node tests/engine-share.js
check "reminder"       1 node tests/remind.js
check "something new: the switch, the first ask, the background run" 1 node tests/something-new.js
check "something new: false alerts (copy marks, mint check before re-send, skip swaps)" 1 node tests/something-new-false-alerts.js
check "something new: a paid invoice made ready is collected in the background once, cuts recovered at the open" 1 node tests/wake-collect.js
check "a receive screen says PAID once, whichever of the history pass and its watch comes first (outside audit #2 NEW-H4)" 1 node tests/paid-once-page.js
check "a paid invoice found at a return: the first question at once, RECEIVED as its claim lands, the rest side by side, said once" 1 node tests/reopen-received.js
check "every field above the keyboard" 1 node tests/keyboard-lift.js
check "amountless"     1 node tests/amountless-invoice.js
check "render parity"  1 node tests/render-parity.js
check "render snapshots" 1 node tests/render-snapshots.js
# every view again under HIDE BALANCE: no balance figure anywhere in what it shows (outside review of Build 32, L11)
check "HIDE BALANCE: no view shows the balance" 1 node tests/render-snapshots.js --hidden
# what a render no longer does: codes kept, HISTORY and LOGS made on their own screens, the books walked once (PERF-APP-08)
check "render speed" 1 node tests/render-speed.js
check "two balances, screens" 1 node tests/two-balances-screens.js
check "mint tiles"     1 node tests/mint-tiles.js
check "mint names"     1 node tests/mint-names.js
check "mint gate"      1 node tests/mint-gate.js
check "mint remove"    1 node tests/mint-remove.js
check "two balances, send quote" 1 node tests/send-quote-first.js
check "two balances, swap" 1 node tests/two-balances-swap.js
check "swap, its requests" 1 node tests/swap-run.js
check "receive in, send in" 1 node tests/default-currency-settings.js
check "swap in dollars" 1 node tests/swap-dollars.js
check "swap asks ahead" 1 node tests/swap-prequote.js
check "dollar taps, two pages" 1 node tests/usd-tap-screens.js
check "seed on the phone, screens" 1 node tests/native-seed-app.js
check "NUT-13 vectors" 1 node tests/nut13-vectors.js
check "spec vectors"   1 node tests/nut-vectors.js
# no wallet path coerces a cashu-ts Amount to a number (it throws in cashu-ts v5)
check "amount coercion" 1 node tests/amount-coercion.js
# cashu-ts's send() only on a wallet built on the seed (4.13.1 changed its path for one built with none)
check "seeded send"    1 node tests/seeded-send.js
# a rule written twice: no send, receive, melt or claim at a mint leaves before its record is written (swapGuard, outputsRecorder, watchReserved, watchLockedOutputs)
check "money record first" 1 node tests/money-record-first.js
check "fuzz"           1 node tests/fuzz-parsers.js
check "bank account"   1 node tests/bank-account.js
# every PASTE reads through the phone, behind iOS's Allow Paste; no paste control of its own (the keeper, 2026-11-24)
check "paste prompt"   1 node tests/paste-prompt.js
check "chosen offline"  1 node tests/chosen-offline.js
check "i18n"           1 node tests/i18n-all.js
check "i18n sweep"     1 node tests/i18n-sweep.js
check "i18n sweep rtl" 1 node tests/i18n-sweep.js --rtl
# suites that no runner ran before (B4-H17, Build 30); each passes (lowsa-card and speed-build3 had stale tests, fixed on b30/tests-fix)
check "lows-a: the card screens (a tile pressed twice opens once, and the rest)" 1 node tests/lowsa-card.js
check "speed: the circuit kept ready for the first receive, the swap sent sooner" 1 node tests/speed-build3.js
check "ecash id, what a stranger's deliveries at an unused mint can make the phone do (red team EID-P2)" 1 node tests/cashu-id-choice-caps.js
check "i18n: the translator's matcher keeps sentences whole and names as they are" 1 node tests/i18n-names.js
check "lows-a: ecash ids after a restore, and taking in" 1 node tests/lowsa-cashu-id.js
check "lows-a: what an ecash id takes in is checked first (EID-S5)" 1 node tests/lowsa-cashu-id-bare.js
check "lows-a: a payment straight to the ecash id key is never lost before its receiver answers" 1 node tests/lowsa-cid-bare-kept.js
check "lows-a: each payment asks for change to a key of its own (TAP-M6)" 1 node tests/lowsa-change-key.js
check "lows-a: change on a dollar payment is read in dollars (TAP-M10)" 1 node tests/lowsa-change-units.js
check "lows-a: a lock key a scan found, asked for again after a relaunch (STR-H5)" 1 node tests/lowsa-lock-key-window.js
check "lows-a: ecash scanned with no route is counted net of the mint's fee (TAP-H10)" 1 node tests/lowsa-offline-scan.js
check "lows-a: a payment posted to an onion, and what its answer means" 1 node tests/lowsa-onion.js
check "lows-a: a bill's shares" 1 node tests/lowsa-split.js
check "lows-a: split a bill's screens" 1 node tests/lowsa-split-screens.js
check "lows-a: app-only Swift, static checks" 1 node tests/lowsa-swift-static.js
check "lows-a: tap to pay" 1 node tests/lowsa-tap.js
check "lows-a: the wallet core" 1 node tests/lowsa-wallet.js
check "a Lightning payment the mint paid whose change could not be restored" 1 node tests/melt-change-held.js
check "the money journal: written before each step, done after, the archive, did-not-go and spent-elsewhere rows, no secrets" 1 node tests/journal.js
check "SEND ALL: each leg written going before it leaves, never sent twice after a kill, no more than ticked, splits, dollars, on chain, invoice" 1 node tests/send-all.js
check "SEND ALL's screens: the pick list, destinations, the confirmation, Face ID first" 1 node tests/send-all-ui.js
check "SEND ALL at two stand-in mints: an address from bitcoin and dollars, tokens each as it is and gathered first" 1 node tests/send-all-mints.js
check "onion: the way to a request's onion opened when its pay screen comes up (S4)" 1 node tests/onion-early.js
check "onion: the way to a request's onion opened the moment PAY is pressed (S1)" 1 node tests/onion-warm.js
check "paste: what is drawn under NAME CARD's field (B3-H12)" 1 node tests/paste-visibility.js
check "an answer that comes late never takes the place of FOXY IS LOCKED" 1 node tests/pin-lock-late.js
check "pre-push hook" 1 node tests/pre-push-hook.js
check "a fee quote that answers after the screen has moved on" 1 node tests/quote-late.js
check "a dense request shown as one still creqB code (S3)" 1 node tests/req-still.js
check "a restore from the words at a mint address written another way" 1 node tests/restore-mint-spelling.js
check "split a bill: the 2026-11-22 review's findings" 1 node tests/split-fixes.js
check "an over-payment made on the other phone's own word" 1 node tests/tap-overpay-word.js
# the Swift and simulator stages run last and alone
pool_drain
# XCTest reports on stderr, which check leaves out: keep its count and any error
native_tests() {
  swift test --package-path tools/nativetests > "$NATIVE_LOG" 2>&1
  code=$?
  grep -E "error:|Executed [0-9]+ tests" "$NATIVE_LOG" | tail -20
  # a failed run keeps its whole log (Local/ is kept out of git), and says where, last, so the failure's lines show it
  if [ "$code" -ne 0 ]; then
    kept="Local/reports/check-all/native-$(date -u +%Y%m%dT%H%M%SZ).log"
    if mkdir -p "Local/reports/check-all" && cp "$NATIVE_LOG" "$kept"; then
      printf 'native Swift log kept: %s\n' "$(pwd)/$kept"
    else
      printf 'native Swift log could not be kept at %s\n' "$(pwd)/$kept"
    fi
  fi
  return $code
}
if [ "${FOXY_NATIVE_TESTS:-}" = "skip" ]; then
  skip "native Swift tests" 'FOXY_NATIVE_TESTS=skip (another job runs swift test --package-path tools/nativetests)'
elif command -v swift >/dev/null 2>&1; then
  NATIVE_LOG="$(mktemp)"
  STAGE_WATCH="$NATIVE_LOG"
  check "native Swift tests" 1 native_tests
  STAGE_WATCH=""
  rm -f "$NATIVE_LOG"
else
  skip "native Swift tests" 'swift is not installed here, so NUT13.swift, BIP39.swift and the counter rules were not tested'
fi
# FoxyTests on the simulator, after the native tests. Only when FOXY_SIM_UDID names a simulator that exists: the first one booted is not
# always one that may have its Foxy replaced (installing the test build does that), so it is never guessed here. The whole of
# FoxyTests runs (about 600 tests, under a minute once built, so no subset is needed); FOXY_CHECK_CLASSES="CardGateTests ..." narrows it.
# Without a simulator the line below says SKIP: a skipped step is a step whose Swift went untested, and the run ends PARTIAL.
FOXY_CHECK_CLASSES="${FOXY_CHECK_CLASSES:-}"
xcode_tests() {
  out="$(FOXY_ONLY="$FOXY_CHECK_CLASSES" sh tools/unit-tests.sh 2>&1)"
  code=$?
  printf '%s\n' "$out" | tail -4
  return $code
}
if [ -z "${FOXY_SIM_UDID:-}" ]; then
  skip "FoxyTests (simulator)" 'FOXY_SIM_UDID not set, FoxyTests not run'
elif ! xcrun simctl list devices 2>/dev/null | grep -q "$FOXY_SIM_UDID"; then
  skip "FoxyTests (simulator)" "FOXY_SIM_UDID $FOXY_SIM_UDID is not a simulator on this Mac, FoxyTests not run"
else
  # tools/unit-tests.sh keeps xcodebuild's output in build/test-dd.log and prints at the end
  STAGE_WATCH="build/test-dd.log"
  check "FoxyTests (simulator)" 4 xcode_tests
  STAGE_WATCH=""
fi
# ---- the end of the run ----
pool_drain
if [ "${FOXY_CHECK_DRY:-}" != "1" ]; then
  # the runner's own checks (above, at the top of this file)
  broken=""
  if [ "$canaries" -lt 1 ] || [ "$canaries_failed" -ne "$canaries" ]; then broken="$canaries canary stage(s) started, $canaries_failed read back as failed"; fi
  if [ "$executed" -ne "$seq" ]; then broken="${broken:+$broken; }$seq stages started but $executed results were read"; fi
  twice=$(sort "$RUN_DIR/started" 2>/dev/null | uniq -d | head -3 | tr '\n' '|')
  if [ -n "$twice" ]; then broken="${broken:+$broken; }started more than once: $twice"; fi
  # a dry pass of this same file, in this same mode, lists the stages it would start and skip, in order
  if [ -n "$KEEP_GOING" ]; then mode="--keep-going"; else mode=""; fi
  FOXY_CHECK_DRY=1 sh "$SELF" $mode 2>/dev/null | sed -n 's/^== //p' > "$RUN_DIR/dry"
  if ! cmp -s "$RUN_DIR/dry" "$RUN_DIR/started"; then
    broken="${broken:+$broken; }the stages started and skipped are not the ones a dry pass lists ($(wc -l < "$RUN_DIR/started" | tr -d ' ') against $(wc -l < "$RUN_DIR/dry" | tr -d ' '))"
  fi
  # and the stages this file names, its check and skip lines with every loop expanded: none of them may have gone unstarted
  awk '
    function nm(line,  n) { if (line ~ /^[ \t]*#/ || !match(line, /(^|[ \t;])(check|skip) "/)) return ""; n = substr(line, RSTART + RLENGTH); sub(/".*$/, "", n); return n }
    inloop { if ($0 ~ /^[ \t]*done[ \t]*$/) { k = split(vals, v, " "); for (i = 1; i <= k; i++) for (j = 1; j <= nb; j++) { n = nm(body[j]); if (n != "") { gsub("\\$" var, v[i], n); print n } } inloop = 0; next } body[++nb] = $0; next }
    /^[ \t]*for [A-Za-z_]+ in [^;]*; do[ \t]*$/ { l = $0; sub(/^[ \t]*for /, "", l); var = l; sub(/ .*/, "", var); vals = l; sub(/^[A-Za-z_]+ in /, "", vals); sub(/; do[ \t]*$/, "", vals); inloop = 1; nb = 0; next }
    { n = nm($0); if (n != "") print n }
  ' "$SELF" | sort -u > "$RUN_DIR/named"
  sort -u "$RUN_DIR/started" > "$RUN_DIR/ran"
  if ! cmp -s "$RUN_DIR/named" "$RUN_DIR/ran"; then
    gone=$(comm -23 "$RUN_DIR/named" "$RUN_DIR/ran" | head -3 | tr '\n' '|')
    extra=$(comm -13 "$RUN_DIR/named" "$RUN_DIR/ran" | head -3 | tr '\n' '|')
    broken="${broken:+$broken; }the stages started are not the ones this file names${gone:+ (never started: $gone)}${extra:+ (not named: $extra)}"
  fi
  rm -f "$RUN_DIR/dry" "$RUN_DIR/named" "$RUN_DIR/ran"
  printf '\nstages run: %s of %s started' "$executed" "$seq"
  if [ -n "$KEEP_GOING" ]; then printf ' (%s beside others, up to %s at a time)' "$pooled" "$JOBS"; fi
  printf ', %s skipped; %s of %s canaries failed, as they must\n' "$nskip" "$canaries_failed" "$canaries"
  if [ -n "$KEEP_GOING" ] && [ -s "$RUN_DIR/times" ]; then
    printf 'slowest stages (seconds): '; sort -rn "$RUN_DIR/times" | head -5 | awk '{ s = $1; $1 = ""; printf "%s%s %s", (NR > 1 ? "; " : ""), substr($0, 2), s } END { print "" }'
  fi
  if [ -n "$broken" ]; then
    printf '\nRUNNER BROKEN: %s\nnot a pass, whatever the stages said\n' "$broken"
    exit 2
  fi
fi
if [ -n "$noted" ]; then printf '\nstages that passed with a part skipped: %s\n' "$noted"; fi
# keep-going: every failure, in one list
if [ "$failures" -gt 0 ]; then
  printf '\nFAILED: %s stage(s)\n' "$failures"
  cat "$RUN_DIR/failed"
  if [ -n "$skipped" ]; then printf '\nPARTIAL as well: %s skipped\n' "$skipped"; fi
  exit 1
fi
# a skipped stage is never "all checks pass" (red team 2026-11-22, FSG-C1)
if [ -n "$skipped" ]; then
  printf '\nPARTIAL: %s skipped\n' "$skipped"
  if [ "${FOXY_ALLOW_PARTIAL:-}" != "1" ]; then
    printf 'not a pass: set FOXY_SIM_UDID to a test simulator, or FOXY_ALLOW_PARTIAL=1 to accept a partial run\n'
    exit 1
  fi
  if [ "${FOXY_CHECK_DRY:-}" = "1" ]; then printf 'dry run: nothing was checked\n'; exit 3; fi
  printf 'partial checks pass (FOXY_ALLOW_PARTIAL=1)\n'
  exit 0
fi
if [ "${FOXY_CHECK_DRY:-}" = "1" ]; then printf '\ndry run: nothing was checked\n'; exit 3; fi
printf '\nall checks pass\n'

