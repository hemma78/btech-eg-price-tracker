#!/usr/bin/env bash
# decrypt-commit-files.sh — decrypt the committed .enc files for verification.
#
#   Reads : config/products.json.enc, data/store.json.enc,
#           data/alerts-outbox.json.enc (when present)
#   Writes: OUTDIR (default: a temp dir under /tmp) with the plaintext
#           filenames — NEVER overwrites the live files.
#
# Key: PRODUCTS_ENCRYPTION_KEY from .env (or from the environment if already
# set — that is how GitHub Actions supplies it from the repo secret).
# A wrong key fails loudly: openssl exits non-zero with "bad decrypt" and
# no valid plaintext is produced.
#
# After decrypting, when the live plaintext exists it verifies sha256
# against it and FAILS on any mismatch.
#
# Usage:
#   ./scripts/decrypt-commit-files.sh                  # -> temp dir, verified
#   ./scripts/decrypt-commit-files.sh /path/to/outdir  # -> that dir, verified
set -euo pipefail
cd "$(dirname "$0")/.."

OUTDIR="${1:-$(mktemp -d /tmp/commit-decrypted.XXXXXX)}"
mkdir -p "$OUTDIR"

if [ -z "${PRODUCTS_ENCRYPTION_KEY:-}" ]; then
  if [ -f .env ]; then
    PRODUCTS_ENCRYPTION_KEY="$(grep '^PRODUCTS_ENCRYPTION_KEY=' .env | cut -d= -f2-)"
    export PRODUCTS_ENCRYPTION_KEY
  fi
fi
if [ -z "${PRODUCTS_ENCRYPTION_KEY:-}" ]; then
  echo "ERROR: PRODUCTS_ENCRYPTION_KEY not set (env or .env)" >&2
  exit 1
fi

decrypt_one() { # $1 = .enc path, $2 = plaintext filename for OUTDIR, $3 = live path (may be empty)
  local enc="$1" name="$2" live="$3"
  if [ ! -f "$enc" ]; then
    echo "SKIP: $enc not found"
    return 0
  fi
  local tmp
  tmp="$(mktemp /tmp/dec-stage.XXXXXX)"
  trap 'rm -f "$tmp"' RETURN
  if ! openssl enc -d -aes-256-cbc -salt -pbkdf2 -iter 100000 -a \
    -pass env:PRODUCTS_ENCRYPTION_KEY \
    -in "$enc" -out "$tmp" 2>/tmp/openssl-decrypt.err; then
    echo "ERROR: decryption failed for $enc (wrong key or corrupt file):" >&2
    cat /tmp/openssl-decrypt.err >&2
    rm -f /tmp/openssl-decrypt.err
    return 1
  fi
  rm -f /tmp/openssl-decrypt.err
  mv "$tmp" "$OUTDIR/$name"
  trap - RETURN
  if [ -n "$live" ] && [ -f "$live" ]; then
    if [ "$(sha256sum "$OUTDIR/$name" | cut -d' ' -f1)" = "$(sha256sum "$live" | cut -d' ' -f1)" ]; then
      echo "OK: $OUTDIR/$name ($(stat -c%s "$OUTDIR/$name") bytes) — VERIFY MATCH vs $live"
    else
      echo "ERROR: VERIFY MISMATCH — $OUTDIR/$name differs from $live" >&2
      return 1
    fi
  else
    echo "OK: $OUTDIR/$name ($(stat -c%s "$OUTDIR/$name") bytes) — VERIFY skipped (no live file)"
  fi
}

decrypt_one config/products.json.enc products.json config/products.json
decrypt_one data/store.json.enc store.json data/store.json
decrypt_one data/alerts-outbox.json.enc alerts-outbox.json data/alerts-outbox.json
echo "DONE: decrypted to $OUTDIR"
