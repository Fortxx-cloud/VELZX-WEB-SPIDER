#!/usr/bin/env bash
# Fetch (if needed) and build the unmodified upstream katana binary for this host.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$HERE/upstream/katana"
OUT="$SRC/bin/katana"
PIN="4c88cd24322b6b189a0230ec01bdff0e8554f1cc"

mkdir -p "$HERE/upstream"
if [ ! -d "$SRC/.git" ]; then
  git clone https://github.com/projectdiscovery/katana.git "$SRC"
  git -C "$SRC" checkout --detach "$PIN"
else
  echo "upstream present: $(git -C "$SRC" rev-parse --short HEAD)"
fi

mkdir -p "$SRC/bin"
cd "$SRC"
CGO_ENABLED=1 go build -o "$OUT" ./cmd/katana
"$OUT" -version 2>&1 | tail -3 || true
echo "built: $OUT"