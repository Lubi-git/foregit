#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
session_launcher="$script_dir/foregit-session.sh"

if [ -n "${CHYMERAL_BIN:-}" ]; then
  chymeral_bin=$CHYMERAL_BIN
elif command -v chymeral >/dev/null 2>&1; then
  chymeral_bin=$(command -v chymeral)
else
  echo "Foregit could not find Chymeral. Set CHYMERAL_BIN to its executable path." >&2
  exit 1
fi

if [ ! -x "$session_launcher" ]; then
  echo "Foregit session launcher is not executable: $session_launcher" >&2
  exit 1
fi

export CHYMERAL_SHELL=$session_launcher
: "${CHYMERAL_FORCE_X11:=1}"
export CHYMERAL_FORCE_X11
exec "$chymeral_bin" "$@"
