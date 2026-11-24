#!/usr/bin/env bash
# Cross-compile Leafnote for Linux, Windows and macOS.
set -euo pipefail

mkdir -p bin
for os in linux windows darwin; do
  for arch in amd64 arm64; do
    ext=""
    [ "$os" = "windows" ] && ext=".exe"
    out="bin/leafnote-${os}-${arch}${ext}"
    echo "Building ${os}/${arch} -> ${out}"
    CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" \
      go build -ldflags "-s -w" -o "$out" .
  done
done

echo "Done. Binaries are in ./bin"
