#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="${1:-$here/../../agent-vault-starter}"
if [ ! -d "$src/wit/deps" ]; then
  git clone https://github.com/Terminal-3/agent-vault-starter.git "$src"
fi
rm -rf "$here/wit/deps"
cp -r "$src/wit/deps" "$here/wit/deps"
echo "vendored wit/deps from $src"
