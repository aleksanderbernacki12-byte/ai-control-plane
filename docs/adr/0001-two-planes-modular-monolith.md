# 0001. Two planes in a modular monolith

Status: accepted (2026-10-03)

## Context

The platform needs both SaaS logic (tenants, keys, billing metadata) and AI logic (providers, routing, RAG). The proposal fixed NestJS for the first and FastAPI for the second.

## Decision

Build exactly two processes, a NestJS control plane and a FastAPI AI plane, each a modular monolith with enforced module boundaries. The document worker is the AI plane's code with another start command. There are no other services.

## Consequences

Two runtimes cost a solo team double tooling, CI and deployment. That is accepted because the boundary between the planes is clean and the AI ecosystem is Python-first. If the team needs to simplify, merging the planes is the first candidate.
