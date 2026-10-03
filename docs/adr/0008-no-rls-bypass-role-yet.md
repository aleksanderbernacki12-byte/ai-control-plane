# 0008. No RLS-bypassing role yet; API keys are found through one narrow function

Status: accepted (2026-10-03). This refines ADR 0004.

## Context

ADR 0004 planned a separate `BYPASSRLS` connection role for cross-tenant platform-admin work. Phase 2 needs only two operations that cross the tenant boundary.

- **Creating a tenant.** The tenant does not exist yet, so no tenant context can be set for it.
- **Authenticating an API key.** Row-level security hides the key row until the key's tenant is known, and that tenant is only known after the lookup.

A role that bypasses RLS can read every tenant's data. The API process would hold its credentials permanently, for two narrow needs.

## Decision

- **Creating a tenant:**
  1. The platform admin generates the new tenant's id in the application.
  2. It sets `app.tenant_id` to that id.
  3. It inserts the tenant and its first `owner` API key inside that context.

  Row-level security checks pass because the new rows belong to the context's tenant.
- **Authenticating an API key:**
  - A `SECURITY DEFINER` function, `control.find_api_key(key_id)`, owned by the migration owner, returns the one row with that public key id.
  - Only `api_app` may execute it, and it can do nothing else.
  - The secret is compared in application code: HMAC-SHA256 with a pepper, compared in constant time.
- **No `BYPASSRLS` role exists until a feature truly needs cross-tenant reads.** A tenant overview for the platform admin or usage reports would qualify. When one is needed, prefer another narrow `SECURITY DEFINER` function over a general bypass role.

## Consequences

- Every query the API makes, including platform-admin writes, is subject to row-level security.
- A bug in the API can at worst reach the current tenant's rows, or look up a single key row by its public id.
- Listing all tenants is not possible yet. That is acceptable until there is a screen that needs it.
