#!/bin/bash
# Runs a command holding the shared Electron lock, first come first served (ARCHITECTURE.md 113).
#   test/electron-lock.sh <command...>     e.g. test/electron-lock.sh ./node_modules/.bin/electron e2e.js
# The lock is the mkdir of /tmp/dot-electron.lock, as before, so older `until mkdir` loops keep working. Waiters also
# drop a ticket (<ms>-<pid>) in /tmp/dot-electron.queue; only the oldest live ticket may take the lock, so a run that
# just released it cannot grab it straight back ahead of the others. test/run-parallel.js does the same in Node.
LOCK=${DOT_LOCK:-/tmp/dot-electron.lock} QUEUE=${DOT_LOCK_QUEUE:-/tmp/dot-electron.queue} # overridable only for its own test
mkdir -p "$QUEUE"
TICKET="$QUEUE/$(perl -MTime::HiRes=time -e 'printf "%d", time() * 1000')-$$"
: > "$TICKET"
held=
cleanup() { rm -f "$TICKET"; [ -n "$held" ] && rmdir "$LOCK" 2>/dev/null; }
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
said=
while :; do
  for t in "$QUEUE"/*; do [ -e "$t" ] && ! kill -0 "${t##*-}" 2>/dev/null && rm -f "$t"; done # tickets of runs that died
  first=$(ls "$QUEUE" | sort | head -n 1)
  if [ "$first" = "${TICKET##*/}" ] && mkdir "$LOCK" 2>/dev/null; then held=1; rm -f "$TICKET"; break; fi
  [ -z "$said" ] && echo "[lock] waiting for $LOCK ($(ls "$QUEUE" | wc -l | tr -d ' ') in the queue)" >&2 && said=1
  sleep 2
done
"$@"
