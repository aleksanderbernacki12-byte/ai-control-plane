#!/usr/bin/env bash
# Writes .env from .env.example with a fresh random value for every secret.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -e .env ]]; then
  echo ".env already exists; remove it first to regenerate" >&2
  exit 1
fi
while IFS= read -r line; do
  if [[ "$line" == *=change-me ]]; then
    echo "${line%=change-me}=$(openssl rand -hex 32)"
  else
    echo "$line"
  fi
done < .env.example > .env
echo "wrote .env"
