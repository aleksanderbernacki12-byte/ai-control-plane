# 0007. PII rules fail closed while detection is a placeholder

Status: accepted (2026-10-03)

## Context

Policies such as "PII must not leave the EU" depend on PII detection, which starts as a placeholder.

## Decision

A policy condition on PII treats "not detected" or "detector unavailable" as "contains PII" and applies the strict branch. In general, any policy input the platform cannot determine resolves to the strictest effect.

## Consequences

Some requests are routed more strictly than necessary until detection exists. That is the safe direction: a governance product that fails open gives false assurance.
