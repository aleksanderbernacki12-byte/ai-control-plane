#!/usr/bin/env bash
# Writes .env from .env.example with a fresh random value for every secret.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ -e .env ]]; then
  echo ".env already exists; remove it first to regenerate" >&2
  exit 1
fi
trap 'rm -f .env.tmp' EXIT
while IFS= read -r line; do
  if [[ "$line" == *=change-me ]]; then
    secret=$(openssl rand -hex 32)
    echo "${line%=change-me}=$secret"
  else
    echo "$line"
  fi
done < .env.example > .env.tmp
mv .env.tmp .env
echo "wrote .env"
