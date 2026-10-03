# 0002. Background jobs in Postgres, not Redis

Status: accepted (2026-10-03)

## Context

The proposal used BullMQ (Node) and Celery (Python) on Redis, while also saying Redis must not be a permanent store. The two queues use incompatible formats. Jobs vanish if Redis restarts without persistence, and writing a document row plus a Redis job is a dual write that can half-fail.

## Decision

Use Procrastinate (a Postgres-backed queue) in the AI plane for document jobs. Enqueue in the same transaction as the domain row. Put job execution behind a small `JobRunner` interface. Redis keeps only rate limits, cache and short locks. Add pg-boss in Node only if the control plane ever needs jobs.

## Consequences

Job throughput is bounded by Postgres, which is ample for this stage. Temporal can replace `JobRunner` when durable multi-step workflows are needed.
