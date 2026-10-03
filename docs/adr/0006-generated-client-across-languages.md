# 0006. Generate the TypeScript client from the AI plane's OpenAPI schema

Status: accepted (2026-10-03)

## Context

The control plane calls the AI plane. Hand-written shared types across TypeScript and Python drift silently.

## Decision

FastAPI publishes its OpenAPI schema. `packages/ai-client` is generated from it, and CI fails if the generated client is out of date. Public API types stay in the control plane.

## Consequences

The Python models are the single source of truth for the internal contract, and a contract change shows up as a TypeScript compile error.
