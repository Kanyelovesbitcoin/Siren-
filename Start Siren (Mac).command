#!/bin/bash
# Double-click this file to start Siren on a Mac.
# It checks that Node is installed, then bin/siren.js does the rest.

finish() {
  echo
  read -n 1 -s -r -p "  Press any key to close this."
  echo
  exit "$1"
}

here="$(cd "$(dirname "$0")" && pwd)"
if [ ! -f "$here/bin/siren.js" ]; then
  echo
  echo "  Some of Siren's files are missing"
  echo
  echo "  What to do: open the ZIP file you downloaded again, then double-click"
  echo "  Start Siren inside the new folder. Keep all the files together."
  finish 1
fi
cd "$here" || finish 1

# Node is often installed in a place a double-clicked file doesn't look in.
if ! command -v node >/dev/null 2>&1; then
  export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
fi
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
fi

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Siren needs Node first"
  echo
  echo "  Node is a free program that runs Siren. This Mac doesn't have it yet."
  echo
  echo "  What to do:"
  echo "    1. Open https://nodejs.org"
  echo "    2. Click the button to get Node, then open the file it downloads"
  echo "    3. Keep clicking Continue until it is done"
  echo "    4. Double-click Start Siren again"
  echo
  read -n 1 -s -r -p "  Press any key and I'll open nodejs.org for you."
  echo
  open "https://nodejs.org"
  exit 1
fi

export SIREN_DOUBLE_CLICK=1
node bin/siren.js "$@"
code=$?
finish "$code"
