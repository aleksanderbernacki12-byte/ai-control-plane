#!/usr/bin/env bash
# Lint, formatting, type checks and tests for both planes without Docker.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== control plane (apps/api)"
(cd apps/api && pnpm lint && pnpm exec prettier --check "src/**/*.ts" "test/**/*.ts" && pnpm typecheck && pnpm test && pnpm test:e2e)

echo "== AI plane (apps/ai-service)"
(cd apps/ai-service && uv run ruff check . && uv run ruff format --check . && uv run mypy src tests && uv run pytest -q)
