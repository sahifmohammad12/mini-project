#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION=v0.43.1
DEST="${HCMV_KUBO_BIN:-$ROOT/.kubo/bin/ipfs}"
# SHA-256 digests from the official GitHub v0.43.1 release asset metadata.
case "$(uname -m)" in
  x86_64) ARCH=amd64; SHA=3f2bf974ab2a3ec6d997fac7d8cb46f59983a7cddd0b55ef998e6ce379155fb2 ;;
  aarch64|arm64) ARCH=arm64; SHA=e09237abadd9578d7a73dd2e2b718848b78437cb56e48cc9742b23ce9ebac829 ;;
  *) echo "Unsupported Kubo architecture" >&2; exit 1 ;;
esac
[[ "$(uname -s)" == Linux ]] || { echo "Use Linux/WSL for the managed installer" >&2; exit 1; }
ARCHIVE="kubo_${VERSION}_linux-${ARCH}.tar.gz"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# Prefer the official release; the IPFS distribution site serves the same pinned artifact.
if ! curl --fail --location --silent --show-error --connect-timeout 15 --max-time 240 \
  "https://github.com/ipfs/kubo/releases/download/$VERSION/$ARCHIVE" -o "$TMP/$ARCHIVE"; then
  curl --fail --location --silent --show-error --connect-timeout 15 --max-time 240 \
    "https://dist.ipfs.tech/kubo/$VERSION/$ARCHIVE" -o "$TMP/$ARCHIVE"
fi
printf '%s  %s\n' "$SHA" "$TMP/$ARCHIVE" | sha256sum --check --strict
tar -xzf "$TMP/$ARCHIVE" -C "$TMP" kubo/ipfs
mkdir -p "$(dirname "$DEST")"
install -m 0755 "$TMP/kubo/ipfs" "$DEST"
"$DEST" version
