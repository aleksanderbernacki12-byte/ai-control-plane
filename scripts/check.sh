#!/usr/bin/env bash
# Lint, formatting, type checks and tests for both planes. Needs Docker for the integration tests.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== database for integration tests"
docker compose up -d --wait postgres
docker compose run --rm migrate

echo "== control plane (apps/api)"
(cd apps/api && pnpm lint && pnpm exec prettier --check "src/**/*.ts" "test/**/*.ts" && pnpm typecheck && pnpm test && pnpm test:e2e && pnpm test:integration)

echo "== AI plane (apps/ai-service)"
(cd apps/ai-service && uv run ruff check . && uv run ruff format --check . && uv run mypy src tests && uv run pytest -q)
