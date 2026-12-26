#!/bin/sh
# Starts Email on a Mac or on Linux:  sh start.sh
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
node=$(command -v node || true)
# Where Node lies when this window does not know it yet.
for one in /usr/local/bin/node /opt/homebrew/bin/node; do [ -z "$node" ] && [ -x "$one" ] && node=$one; done
if [ -z "$node" ]; then
  printf '\n  Email needs Node.js, and this computer does not have it.\n  Get the newest one marked LTS from https://nodejs.org/en/download, install it, then start Email again.\n\n'
  exit 1
fi
exec "$node" "$here/scripts/email.mjs" "$@"
