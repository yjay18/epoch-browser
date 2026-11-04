#!/bin/bash
# Runs a command holding the shared Electron lock, first come first served (ARCHITECTURE.md 113).
#   test/electron-lock.sh <command...>     e.g. test/electron-lock.sh ./node_modules/.bin/electron e2e.js
# The lock is the mkdir of /tmp/dot-electron.lock, as before, so older `until mkdir` loops keep working. Waiters also
# drop a ticket (<ms>-<pid>) in /tmp/dot-electron.queue; only the oldest live ticket may take the lock, so a run that
# just released it cannot grab it straight back ahead of the others. test/run-parallel.js does the same in Node.
LOCK=${DOT_LOCK:-/tmp/dot-electron.lock} QUEUE=${DOT_LOCK_QUEUE:-/tmp/dot-electron.queue}
cap=
if [ -n "${DOT_LOCK_MAX_MIN:-}" ]; then
  cap=$(perl -e '$n = shift; die "DOT_LOCK_MAX_MIN must be positive minutes\n" unless $n =~ /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/ && $n > 0; print $n * 60' "$DOT_LOCK_MAX_MIN") || exit 2
fi
mkdir -p "$QUEUE" || exit 1
TICKET="$QUEUE/$(perl -MTime::HiRes=time -e 'printf "%d", time() * 1000')-$$"
: > "$TICKET"
held= child= timer=
cleanup() {
  [ -n "$timer" ] && kill -KILL -- "-$timer" 2>/dev/null
  [ -n "$child" ] && kill -KILL -- "-$child" 2>/dev/null
  rm -f "$TICKET"
  if [ -n "$held" ]; then rm -f "$LOCK/owner"; rmdir "$LOCK" 2>/dev/null; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
trap 'exit 124' USR1
said=
while :; do
  for t in "$QUEUE"/*; do [ -e "$t" ] && ! kill -0 "${t##*-}" 2>/dev/null && rm -f "$t"; done # tickets of runs that died
  first=$(ls "$QUEUE" | sort | head -n 1)
  if [ "$first" = "${TICKET##*/}" ]; then
    owner= started=
    if [ -d "$LOCK" ]; then
      [ -f "$LOCK/owner" ] && read -r owner started < "$LOCK/owner"
      stale=
      case "$owner" in
        ''|*[!0-9]*|0) perl -e 'exit !(-d $ARGV[0] && time - (stat($ARGV[0]))[9] > 10)' "$LOCK" && stale=1 ;;
        *) ! kill -0 "$owner" 2>/dev/null && stale=1 ;;
      esac
      if [ -n "$stale" ]; then
        rm -f "$LOCK/owner"
        rmdir "$LOCK" 2>/dev/null && echo "[lock] reclaimed stale lock $LOCK" >&2
      fi
    fi
    if mkdir "$LOCK" 2>/dev/null; then
      held=1
      printf '%s %s\n' "$$" "$(perl -MTime::HiRes=time -e 'printf "%d", time() * 1000')" > "$LOCK/owner" || exit 1
      rm -f "$TICKET"; break
    fi
  fi
  [ -z "$said" ] && echo "[lock] waiting for $LOCK ($(ls "$QUEUE" | wc -l | tr -d ' ') in the queue)" >&2 && said=1
  sleep 2
done
# Job control gives the command (and its descendants) a process group we can stop together.
set -m
"$@" &
child=$!
if [ -n "$cap" ]; then
  (
    perl -MTime::HiRes=sleep -e 'sleep shift' "$cap"
    echo "[lock] wall-clock timeout after $DOT_LOCK_MAX_MIN minutes; killing process group" >&2
    # Ask the wrapper to exit 124; also kill directly in case the wrapper is stopped.
    kill -USR1 "$$" 2>/dev/null
    kill -KILL -- "-$child" 2>/dev/null
  ) &
  timer=$!
fi
wait "$child"
status=$?
exit "$status"
