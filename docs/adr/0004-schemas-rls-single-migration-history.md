# 0004. One database, a schema per service, RLS and one migration history

Status: accepted (2026-10-03)

## Context

Both services use one Postgres instance. Sharing tables would couple them, and tenant isolation must not depend on every query remembering a `WHERE tenant_id`.

## Decision

The control plane owns schema `control` and the AI plane owns schema `ai`; neither writes to the other's schema. Every tenant-owned table has `tenant_id` and row-level security keyed on `app.tenant_id`, set with `SET LOCAL` per transaction by application roles without `BYPASSRLS`. Migrations are plain SQL run by dbmate in one ordered history. Kysely types are generated from the database.

## Consequences

One migration tool independent of either language, and isolation enforced by the database as well as the code. Cross-tenant platform-admin work needs a separate `BYPASSRLS` role, used only by that module. Organization and Tenant are merged into one concept until there is a need for both.
