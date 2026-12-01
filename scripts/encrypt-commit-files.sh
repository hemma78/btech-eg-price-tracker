#!/usr/bin/env bash
# encrypt-commit-files.sh — BOUNDARY encryption for the btech-eg-tracker repo.
#
# Encrypts EVERY data file the repo commits, in one step:
#   config/products.json      -> config/products.json.enc
#   data/store.json           -> data/store.json.enc
#   data/alerts-outbox.json   -> data/alerts-outbox.json.enc (only if present)
#
# Cipher: OpenSSL AES-256-CBC + random salt + PBKDF2 (100,000 iterations),
# same as the tested scripts/encrypt-products.sh. Key: PRODUCTS_ENCRYPTION_KEY
# from .env (same value as the GitHub repo secret of the same name), passed
# via the environment (-pass env:...), so it never appears in a process
# list or a log.
#
# BOUNDARY RULE: plaintext files are LEFT UNTOUCHED. The VM checkers, batch
# scripts, sweeper and crons keep reading plaintext and never see
# encryption. Only the .enc files are ever committed/pushed.
#
# After encrypting each file the script immediately verifies it by
# decrypting to a temp file and comparing sha256 with the plaintext.
# If ANY file fails to encrypt or verify: exit non-zero, push nothing.
#
# Usage: ./scripts/encrypt-commit-files.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "ERROR: .env not found (PRODUCTS_ENCRYPTION_KEY lives there)" >&2
  exit 1
fi
PRODUCTS_ENCRYPTION_KEY="$(grep '^PRODUCTS_ENCRYPTION_KEY=' .env | cut -d= -f2-)"
export PRODUCTS_ENCRYPTION_KEY
if [ -z "${PRODUCTS_ENCRYPTION_KEY:-}" ]; then
  echo "ERROR: PRODUCTS_ENCRYPTION_KEY is empty or missing in .env" >&2
  exit 1
fi

encrypt_one() { # $1 = plaintext path, $2 = .enc path
  local plain="$1" enc="$2"
  if [ ! -f "$plain" ]; then
    echo "SKIP: $plain not found (nothing to encrypt)"
    return 0
  fi
  local tmp
  tmp="$(mktemp /tmp/enc-verify.XXXXXX)"
  trap 'rm -f "$tmp"' RETURN
  openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -a \
    -pass env:PRODUCTS_ENCRYPTION_KEY \
    -in "$plain" -out "$enc"
  # Verify immediately: decrypt the fresh .enc to temp, sha256 must match.
  if ! openssl enc -d -aes-256-cbc -salt -pbkdf2 -iter 100000 -a \
    -pass env:PRODUCTS_ENCRYPTION_KEY \
    -in "$enc" -out "$tmp" 2>/dev/null; then
    echo "ERROR: verification decrypt failed for $enc" >&2
    return 1
  fi
  if [ "$(sha256sum "$tmp" | cut -d' ' -f1)" != "$(sha256sum "$plain" | cut -d' ' -f1)" ]; then
    echo "ERROR: verification MISMATCH for $enc (decrypted bytes differ from $plain)" >&2
    return 1
  fi
  echo "OK: $enc written ($(stat -c%s "$enc") bytes) — verified byte-identical on decrypt; $plain untouched"
}

encrypt_one config/products.json config/products.json.enc
encrypt_one data/store.json data/store.json.enc
encrypt_one data/alerts-outbox.json data/alerts-outbox.json.enc
echo "DONE: all committed data files encrypted + verified."
