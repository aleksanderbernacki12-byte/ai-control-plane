# 0009. A native OpenAI-compatible adapter first; no SDK, no LiteLLM yet

Status: accepted (2026-10-03). This refines ARCHITECTURE §4.

## Context

The first real provider must work with OpenAI and, later, with self-hosted models that expose the same Chat Completions and Embeddings API, such as vLLM. We need three things from it:

- exact control over timeouts and retries, because routing decides when to try the next model
- a precise mapping from HTTP failures to our own error types
- tests that need no network and no keys

## Decision

**One adapter, `OpenAICompatibleProvider`, speaks the HTTP API directly with httpx.**
- Each instance has a name and a base URL, configured by the platform operator.
- It never retries on its own. Fallback is the routing engine's job.
- It translates every failure into the provider error types:
  - timeout or 408 → `ProviderTimeout`
  - 429 → `ProviderRateLimited`
  - 5xx or a network failure → `ProviderUnavailable`
  - 401 or 403 → `ProviderAuthError`
  - other 4xx → `ProviderBadRequest`
  - malformed or non-JSON response → `ProviderUnavailable`
  - 3xx → `ProviderBadRequest` (see follow-ups)
  - text that cannot be encoded → `ProviderBadRequest`

**Neither the OpenAI SDK nor LiteLLM is used yet.** LiteLLM may still be used inside a future adapter for APIs that are not OpenAI-compatible, such as Bedrock, as §4 allows.

**`stream` is not part of the provider protocol until streaming is built.** An empty method would be a promise the code cannot keep.

**A customer credential carries only the secret, never a base URL.** If customers could supply endpoints, the AI plane could be made to call addresses inside our own network. Customer endpoints wait for an explicit design that blocks private address ranges.

## Consequences

- There are fewer dependencies, and the adapter can be tested completely against an `httpx.MockTransport`.
- Supporting a self-hosted vLLM is a configuration change: another instance with another base URL.
- We maintain the request and response mapping ourselves, and must follow changes to the OpenAI API.
