#!/usr/bin/env bash
# Writes .env from .env.example with a random value for every change-me secret.
# If .env already exists, only the variables it lacks are appended; existing values are never changed.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
trap 'rm -f .env.tmp' EXIT

existing=""
if [[ -e .env ]]; then
  existing=$(cat .env)
  cp .env .env.tmp
  if [[ -s .env.tmp && "$(tail -c1 .env.tmp)" != "" ]]; then
    echo >> .env.tmp
  fi
else
  : > .env.tmp
fi

added=0
while IFS= read -r line; do
  if [[ "$line" == \#* || "$line" != *=* ]]; then
    if [[ -z "$existing" ]]; then
      echo "$line" >> .env.tmp
    fi
    continue
  fi
  name="${line%%=*}"
  if grep -q "^${name}=" <<< "$existing"; then
    continue
  fi
  if [[ "$line" == *=change-me ]]; then
    secret=$(openssl rand -hex 32)
    echo "${name}=${secret}" >> .env.tmp
  else
    echo "$line" >> .env.tmp
  fi
  added=$((added + 1))
done < .env.example

mv .env.tmp .env
echo "wrote .env (${added} variables added)"
