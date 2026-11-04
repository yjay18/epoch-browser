#!/bin/bash
# Shared Node lock/leases for any Electron command (ARCHITECTURE.md 113).
#   test/electron-lock.sh ./node_modules/.bin/electron e2e.js
exec node "$(dirname "$0")/electron-lock.js" "$@"
