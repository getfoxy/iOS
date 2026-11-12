#!/bin/sh
# check-store-modes.sh — every JavaScript suite of the gate, with the native store's stand-in under every page in each
# of its modes (tests/page-store.js, FOXY_STORE_MODE):
#
#   sh tools/check-store-modes.sh              modes 2 and 3 (what the later builds will run)
#   FOXY_STORE_MODES="1 2 3" sh tools/check-store-modes.sh
#   FOXY_STORE_JOBS=4 sh tools/check-store-modes.sh
#
# A suite whose log has not grown for FOXY_STORE_SILENT seconds (default 300), or that has run for FOXY_STORE_LIMIT
# seconds (default 1800), is killed with everything it started and fails as hung, so the run ends by itself.
#
# tools/check-all.sh runs every suite in mode 1, what ships. The file is the truth in modes 2 and 3 and the doors are in
# force there: a gated action waits for every write made before it to be durable, and the screen hears of money only
# after that. Between the stage-1 build and the stage-2 build other work lands on the wallet with only mode 1 run in full,
# so this is run at every merge that touches the wallet, the app or the shell (docs/STORAGE.md, "How the suites run"),
# not only before the build that changes the constant.
#
# The suites are the gate's own, read from tools/check-all.sh (every `node tests/NAME.js` it runs), so nothing is left
# out by a list kept twice. Each suite's exit status decides; the stand-in fails a suite whose pages broke the rule even
# when its own checks passed. A summary line per mode, then "all store modes pass" or the suites that failed.
cd "$(dirname "$0")/.." || exit 1
MODES="${FOXY_STORE_MODES:-2 3}"
JOBS="${FOXY_STORE_JOBS:-6}"
SUITES="$(grep -E '^check ' tools/check-all.sh | grep -oE 'node tests/[A-Za-z0-9._-]+\.js' | sed 's/^node //' | sort -u)"
# FOXY_STORE_OUT: a folder to keep every suite's log in (else a temporary one, removed at the end)
if [ -n "$FOXY_STORE_OUT" ]; then out="$FOXY_STORE_OUT"; mkdir -p "$out"; else out="$(mktemp -d)"; fi
failed=0
for mode in $MODES; do
  printf '\n== mode %s\n' "$mode"
  # each suite: its exit status, and its last line
  printf '%s\n' $SUITES | xargs -P "$JOBS" -n 1 sh -c '
    mode="$1"; out="$2"; s="$3"; name="$(basename "$s" .js)"
    log="$out/$mode-$name.log"; rm -f "$log.hung"
    silent="${FOXY_STORE_SILENT:-300}"; limit="${FOXY_STORE_LIMIT:-1800}"
    # job control gives the suite its own process group, so one kill reaches its children too
    set -m
    FOXY_STORE_MODE="$mode" node "$s" > "$log" 2>/dev/null < /dev/null &
    pid=$!
    (
      last=-1; quiet=0; spent=0
      while sleep 1; do
        size=$(wc -c < "$log" 2>/dev/null | tr -d " ")
        if [ "$size" = "$last" ]; then quiet=$((quiet + 1)); else quiet=0; last="$size"; fi
        spent=$((spent + 1))
        if [ "$quiet" -ge "$silent" ] || [ "$spent" -ge "$limit" ]; then
          : > "$log.hung"
          # (where the shell could not give it a group of its own, the suite alone)
          kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
          sleep 2
          kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null
          exit 0
        fi
      done
    ) > /dev/null 2>&1 &
    watcher=$!
    wait "$pid" 2>/dev/null
    code=$?
    kill "$watcher" 2>/dev/null
    wait "$watcher" 2>/dev/null
    set +m
    last="$(grep -v "^[[:space:]]*$" "$log" | tail -1 | cut -c1-120)"
    if [ -e "$log.hung" ]; then
      rm -f "$log.hung"
      echo "FAIL $name (HUNG: silent ${silent} s or over ${limit} s): $last"
    elif [ "$code" -ne 0 ]; then echo "FAIL $name (exit $code): $last"; else echo "ok   $name: $last"; fi
  ' sh "$mode" "$out" | sort > "$out/$mode.summary"
  grep '^FAIL' "$out/$mode.summary"
  n="$(grep -c '^ok' "$out/$mode.summary")"; f="$(grep -c '^FAIL' "$out/$mode.summary")"
  printf 'mode %s: %s suites pass, %s fail\n' "$mode" "$n" "$f"
  [ "$f" -eq 0 ] && [ "$n" -gt 0 ] || failed=1
done
if [ -n "$FOXY_STORE_OUT" ]; then echo "logs kept in $out"; else rm -rf "$out"; fi
if [ "$failed" -ne 0 ]; then echo 'store modes FAILED'; exit 1; fi
echo 'all store modes pass'
