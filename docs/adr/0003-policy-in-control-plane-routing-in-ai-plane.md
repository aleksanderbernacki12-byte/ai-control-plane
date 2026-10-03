# 0003. Policy in the control plane, routing in the AI plane

Status: accepted (2026-10-03)

## Context

Policies are tenant configuration, owned by the control plane. Routing needs live provider health and latency, which the AI plane measures. Routing must always happen after policy filtering.

## Decision

The policy engine runs in the control plane and produces a `PolicyDecision` that includes the allowed candidate models with their catalog data. The control plane sends it, with the tenant's routing profile and credential references, in one `POST /internal/ai/generate` call. The routing engine chooses only among those candidates. The AI plane never calls the control plane.

## Consequences

Dependencies run one way, so the planes stay loosely coupled. The routing engine is a pure function of its inputs and live health, which keeps it easy to test. Candidate lists are small (tens of models), so sending them per request is cheap.
