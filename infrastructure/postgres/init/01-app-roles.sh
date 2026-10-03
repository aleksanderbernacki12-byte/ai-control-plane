#!/bin/bash
# Runs once, when the data volume is first created. In production these roles are created outside the container.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v api_password="$API_DB_PASSWORD" -v ai_password="$AI_DB_PASSWORD" <<'SQL'
CREATE ROLE api_app LOGIN PASSWORD :'api_password';
CREATE ROLE ai_app LOGIN PASSWORD :'ai_password';
SQL
