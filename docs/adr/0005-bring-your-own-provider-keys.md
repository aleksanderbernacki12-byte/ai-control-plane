# 0005. Customers bring their own provider keys

Status: accepted (2026-10-03)

## Context

Someone must pay the model providers. Reselling tokens means paying before the customer does, building prepaid billing, and carrying the risk that a stolen customer API key runs up a large bill overnight.

## Decision

Each tenant connects its own provider accounts (BYOK). The platform charges for the control layer. Estimated cost is reported as cost on the customer's own provider bill. The platform's own provider accounts are used only for demos, with hard spending caps.

## Consequences

No token cost or credit risk for the platform, and enterprises can keep their existing provider agreements. Cost optimization becomes visible savings on the customer's own bill. Reselling can be added later as another credential type without changing routing.
