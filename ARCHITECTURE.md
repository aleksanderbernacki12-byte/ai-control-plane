# Architecture

This document describes the target architecture of the AI Control Plane and the decisions behind it. Decisions with lasting consequences are also recorded as ADRs in `docs/adr/`.

The platform sits between companies and AI model providers. It decides what each AI request is allowed to do (policy), which model serves it (routing) and what it cost (usage). It records every decision (audit). Calling several model APIs is not the product. The product is the policy engine, routing engine, cost control, governance, security, observability and enterprise RAG built on top of them.

## 1. System overview

The system is a modular monolith split into exactly two processes, because they have different runtimes and needs:

- **Control plane** (`apps/api`, TypeScript, NestJS). It handles traditional SaaS logic and is the only public API.
- **AI plane** (`apps/ai-service`, Python, FastAPI). It handles AI-specific logic. It is reachable only from the control plane over an internal network.

A third process, the **document worker**, runs the same Python code base with a different start command.

```mermaid
flowchart LR
    client[Customer app / SDK] -->|HTTPS + API key| api
    subgraph public[Public]
        api[Control plane<br/>NestJS]
    end
    subgraph internal[Internal network only]
        ai[AI plane<br/>FastAPI]
        worker[Document worker<br/>same Python code]
        pg[(PostgreSQL + pgvector<br/>schemas: control, ai)]
        redis[(Redis<br/>rate limits, cache)]
    end
    api -->|service token| ai
    api --> pg
    api --> redis
    ai --> pg
    worker --> pg
    ai -->|customer's own keys| providers[OpenAI / Anthropic / Google /<br/>Azure / Bedrock / local models]
```

**Customers bring their own provider keys (BYOK).** Each tenant connects its own provider accounts, and the platform charges for the control layer. The platform carries no token cost and no credit risk. "Cost" in this system means the estimated cost on the customer's own provider bill. The platform's own provider accounts are used only for demos, with hard spending caps. See ADR 0005.

### Repository layout

```text
apps/
  api/                 NestJS control plane
    src/modules/       one folder per module: tenants, api-keys, auth, policies, catalog,
                       routing-profiles, credentials, usage, audit, chat, platform-admin, health
  ai-service/          FastAPI AI plane + document worker (uv project)
    src/ai_service/    api, providers, routing, credentials, secrets, documents, rag, jobs, telemetry
packages/
  ai-client/           TypeScript client generated from the AI plane's OpenAPI schema
db/
  migrations/          plain SQL migrations (dbmate), one ordered history for both schemas
config/
  catalog.example.yaml model catalog seed: providers, models, capabilities, prices
docs/
  adr/                 architecture decision records
infrastructure/postgres/init/   creates the application roles on first database start
scripts/   create-env.sh and check.sh
docker-compose.yml     the whole stack: docker compose up
```

**Why this differs from the original proposal:** modules live inside the app that runs them, not in a shared top-level `services/` folder. A top-level `services/` folder suggests independently deployed services, which this modular monolith avoids. `worker/`, `web/` and `terraform/` are added when there is code to put in them. Hand-written `shared-types` across TypeScript and Python would drift, so the TypeScript client is generated from FastAPI's OpenAPI schema instead (ADR 0006).

## 2. Control plane

**Stack:** NestJS, TypeScript in strict mode, Kysely as a typed SQL query builder (types generated from the database) and pino for structured logs.

**What it owns:**
- tenants, users and memberships, roles (RBAC) and API keys
- policies, routing profiles, the model catalog and provider credential metadata
- usage records and audit logs
- the public API (`/v1/*`) and the admin APIs

Each concern is one NestJS module with its own controller, service and repository. Modules talk through exported services only, never through each other's tables. Circular module imports fail the build.

There are two kinds of administration:
- **Platform admin** (`/platform/*`) is for the operator of the platform: tenants, the model catalog and providers. It is authenticated with a platform admin key from the environment.
- **Tenant admin** (`/v1/admin/*`) is for a customer managing its own policies, routing profiles, credentials, API keys and usage. It is authenticated with a tenant API key that has the `admin` role.

The original proposal used `/admin/*` for both. Splitting them keeps a customer's admin key from ever reaching another tenant.

User login (OIDC, later SAML) comes when the web app exists. Until then every caller is an API key with a role. This keeps phase 2 small without blocking it later, because roles and memberships are modelled from the start.

## 3. AI plane

**Stack:** FastAPI, Pydantic v2, async SQLAlchemy Core on asyncpg, structlog, and Procrastinate for jobs.

**What it owns:**
- the routing engine
- the provider adapters
- the credential vault for provider keys
- the document pipeline and RAG
- embeddings
- live provider health and latency measurements

It never sees API keys, tenants' policies or billing. It receives everything it needs in each internal request.

Internal endpoints require a service token and are reachable only on the internal Docker network:

| Endpoint | Purpose |
|---|---|
| `POST /internal/ai/generate` | Route within the given constraints, execute, and return the normalized result with usage |
| `POST /internal/ai/route` | Same routing without executing. Used for debugging and "explain this decision" |
| `POST /internal/ai/embed` | Embeddings through the same provider layer |
| `POST /internal/ai/retrieve` | RAG retrieval for a knowledge base |
| `PUT /internal/credentials/{id}` | Store or rotate a tenant's provider key (encrypted here, never returned) |
| `GET /livez` | Container liveness only. No token and no details |
| `GET /internal/health` | Dependency health (database now, providers later) |

The control plane calls the AI plane. The AI plane never calls the control plane. This one-way dependency is what keeps the two loosely coupled.

## 4. Provider abstraction

Business logic depends only on the internal `AIProvider` protocol, never on a vendor SDK or on LiteLLM:

```python
class AIProvider(Protocol):
    name: str
    async def generate(self, request: GenerateRequest, credential: Credential) -> GenerateResult: ...
    async def embed(self, request: EmbedRequest, credential: Credential) -> EmbedResult: ...
    async def health_check(self, credential: Credential) -> ProviderHealth: ...
    async def aclose(self) -> None: ...
```

- **No `stream` yet:** it joins the protocol when streaming is built (ADR 0009).
- **Capabilities come from the model catalog**, not from the provider.
- **A `Credential` carries only the customer's secret**, never a base URL, so customers cannot point the AI plane at internal addresses (ADR 0009).

- **Implementations:**
  - `MockProvider`: deterministic and free, used by all tests and local development.
  - `OpenAICompatibleProvider`: speaks the OpenAI Chat Completions and Embeddings API with httpx. It serves OpenAI and, with another base URL, self-hosted models such as vLLM (ADR 0009).
  - Later: `AnthropicProvider`, `GoogleProvider`, `AzureOpenAIProvider` and `BedrockProvider`.
- **LiteLLM** may be used inside an adapter as a transport library. It is never imported outside `providers/`, and it is not run as a separate proxy server. Removing it means rewriting one adapter file.
- **Cost estimation is not part of the provider.** Prices come from the model catalog (section 8). `estimate_cost` is a pure function of catalog prices and token counts, so a provider changing prices is a catalog update, not a code change.
- **Normalized types:** `GenerateResult` holds the normalized output, token usage, finish reason and provider request id. Provider response formats never leave the adapter.
- **The registry:** `ProviderRegistry` holds the configured providers by name and is built at startup. A misconfigured AI plane therefore fails at boot. The mock provider is only registered when `AI_SERVICE_ENABLE_MOCK_PROVIDER` is true, as in the dev stack.
- **Safety in every adapter call:** every call has a hard deadline (`asyncio.timeout`), keys are checked to be header-safe and redacted from upstream error text, and the default HTTP client ignores proxy and CA environment variables.

## 5. Routing engine

The routing engine chooses one model, plus ordered fallbacks, from the candidates the policy engine allowed. It is a pipeline of small, registered components, not an if/else chain:

```mermaid
flowchart LR
    c[Candidates from<br/>PolicyDecision] --> f1[Filter: capability]
    f1 --> f2[Filter: context length]
    f2 --> f3[Filter: provider health]
    f3 --> s[Score: weighted sum of<br/>cost, latency, quality]
    s --> d[RoutingDecision:<br/>model, fallbacks, reasons]
```

- **Filters** remove candidates that cannot serve the request. Examples are a missing capability, a context window that is too small, an unhealthy provider and a tenant rate limit that has been hit.
- **Scorers** each return a normalized 0–1 score. The profile's weights combine them. Version 1 has cost, latency (a moving average measured by the AI plane) and quality (a tier from the catalog).
- **Routing profile** (tenant configuration, sent with each request): the weights, preferred providers, an explicit fallback chain and a pinned model when the caller does not ask for `auto`.
- **Extensibility:** new filters and scorers are classes registered by name. Profiles refer to them by name.
- **Explainability:** every decision returns the chosen model, its fallbacks and the reason each other candidate was filtered out or ranked lower. The reasons are stored with the request.
- **Fallback:** if the chosen model fails with a retryable error (timeout, 408, 429, 5xx, network failure or malformed response), the next fallback is tried within the same policy constraints. Each attempt is recorded.

The routing engine is a pure function of its inputs plus live health data, which makes it straightforward to unit test.

## 6. Policy engine

The policy engine runs in the control plane before routing. It turns a tenant's policies and the request's attributes into a `PolicyDecision`:

```ts
interface PolicyDecision {
  allowedProviders: string[];        // after deny rules
  allowedRegions: string[];          // intersection of all matching rules
  maxCostPerRequest: Money | null;   // minimum of all matching rules
  requiresPrivateEndpoint: boolean;
  contentLogging: "off" | "metadata_only" | "full_encrypted";
  candidates: ModelSpec[];           // catalog models that satisfy all of the above
  reasons: string[];                 // which rules matched and what each contributed
}
```

**Policies are data.** A policy is a list of rules. Each rule has a condition and effects:
- Conditions can test data classification, task, API key, department tag and detected PII.
- Effects can allow or deny providers, restrict regions, cap cost, require a private endpoint or set content logging.

The rules are combined by fixed, documented rules: deny beats allow, region sets intersect, cost caps take the minimum and boolean requirements OR together. Evaluation order therefore does not change the result.

**Fail closed:** if no candidate is left, the request is rejected with `policy_denied` and the reasons. It is never sent to a default model.

**PII.** Detection is a placeholder until it is built. A rule that depends on PII, such as "PII must not leave the EU", treats "not detected yet" as "contains PII" and applies the strict branch. A governance product that fails open on a missing detector would give false assurance. See ADR 0007.

**Cost caps.** Output length is unknown before a call, so `maxCostPerRequest` is enforced by computing the largest `max_tokens` the budget allows for each candidate, using its catalog prices and the estimated input tokens. A candidate that cannot fit even a minimal response is filtered out.

## 7. Multi-tenancy

**Every tenant-owned table has `tenant_id`.** Isolation is enforced twice:

1. **In code.** Every repository method takes a `TenantContext` and filters on it.
2. **In the database.** Postgres row-level security (RLS) is enabled on every tenant-owned table, with the policy `tenant_id = control.current_tenant_id()`, which reads `app.tenant_id` and returns null when it is unset, so no rows match. Each request runs in a transaction that sets `app.tenant_id` with `set_config(…, true)`, which is scoped to that transaction. The application roles do not have `BYPASSRLS`, so a forgotten `WHERE` clause returns nothing instead of another tenant's rows.

**There is no role that bypasses RLS** (ADR 0008):
- Creating a tenant runs inside the new tenant's own context.
- API-key authentication finds the key row through one narrow `SECURITY DEFINER` function, `control.find_api_key`.
- If a feature ever needs cross-tenant reads, it gets another narrow function, not a general bypass role.

**Organization and tenant are one concept** (`tenants`). The original model had both Organization and Tenant. Without a concrete need for several tenants per organization, two concepts only add joins and ways to get isolation wrong. Workspaces inside a tenant can be added later as a child table.

**Tenant isolation tests run against real Postgres, never mocks.** They create two tenants and assert that every read and write path for tenant A returns nothing of tenant B. This holds for both services.

## 8. Database

There is one PostgreSQL 18 instance with pgvector. Each service owns one schema and writes only to its own:

| Schema | Owner | Tables |
|---|---|---|
| `control` | control plane | tenants, users, memberships, roles, api_keys, policies, routing_profiles, providers, models (catalog), credential_refs, ai_requests, usage_records, audit_logs, request_contents |
| `ai` | AI plane | provider_credentials (encrypted), knowledge_bases, documents, document_chunks, embeddings, provider_health, procrastinate jobs |

- **Migrations** are plain SQL files run by dbmate (`db/migrations/`). There is one ordered history for both schemas and one tool, independent of either language. The database is the source of truth for types: Kysely types are generated from it, and the Python side declares SQLAlchemy Core tables that match.
- **Model catalog** (`control.models`): provider, model id, region, deployment kind (public, private endpoint or local), capabilities (chat, embeddings, JSON mode, tools, vision), context window, quality tier, input and output price per million tokens, and currency. It is seeded from `config/catalog.example.yaml` and edited through the platform admin API. No model names or prices live in code.
- **Requests and content are separate.** `ai_requests` stores metadata only: tenant, key, trace id, task, classification, policy and routing decisions, model, status, latency, tokens, estimated cost and error code. Prompt and output text go to `request_contents` only when the tenant's policy says so, and then encrypted. The original proposal had an `AIResponse` table holding output text, which would have logged content by default.
- **Usage cannot be lost on a crash.** An `ai_requests` row is written as `pending` before the internal call and completed afterwards, keyed by `request_id`. `usage_records` and `audit_logs` are written in the same transaction as the completion. If the control plane crashes in between, the `pending` row shows exactly what to reconcile. A reconciliation job comes later.

The full entity list and columns live in the migrations. The entity-relationship diagram below shows ownership:

```mermaid
erDiagram
    TENANT ||--o{ MEMBERSHIP : has
    USER ||--o{ MEMBERSHIP : has
    TENANT ||--o{ API_KEY : issues
    TENANT ||--o{ POLICY : defines
    TENANT ||--o{ ROUTING_PROFILE : defines
    TENANT ||--o{ CREDENTIAL_REF : owns
    PROVIDER ||--o{ MODEL : offers
    TENANT ||--o{ AI_REQUEST : makes
    AI_REQUEST ||--o| REQUEST_CONTENT : "only if policy allows"
    AI_REQUEST ||--|| USAGE_RECORD : produces
    TENANT ||--o{ AUDIT_LOG : records
    TENANT ||--o{ KNOWLEDGE_BASE : owns
    KNOWLEDGE_BASE ||--o{ DOCUMENT : contains
    DOCUMENT ||--o{ DOCUMENT_CHUNK : splits_into
    DOCUMENT_CHUNK ||--|| EMBEDDING : has
```

**Redis** holds only data that may be lost: rate-limit counters, a short cache and short-lived locks. It is never the only copy of anything. If Redis is down, rate limiting falls back to a per-process in-memory limiter, which is a documented weaker guarantee, instead of failing every request.

**Jobs live in Postgres** (Procrastinate), not in Redis. A document row and its processing job are written in one transaction, so an upload can never be stored without its job, or the other way round. The original proposal used BullMQ and Celery on Redis. That is two incompatible queue formats, and jobs would disappear if Redis restarted. Job execution sits behind a small `JobRunner` interface, so durable workflows (Temporal) can replace it later without touching the pipeline steps. See ADR 0002.

## 9. RAG

RAG lives in the AI plane, split into three parts that do not import each other's internals:

- **Ingestion** is the document pipeline. Each step is an idempotent job that moves the document's status forward:

  ```text
  UPLOADED → validate → security scan (placeholder) → extract text → classify →
  PII detection (placeholder) → chunk → embed → index → READY   (any step → FAILED with reason)
  ```

  Files are stored through a `BlobStore` interface: a local volume in development, S3-compatible storage later.
- **Retrieval** sits behind a `Retriever` protocol. `VectorRetriever` uses pgvector, and `HybridRetriever` (vector plus Postgres full-text) comes later. Elasticsearch, OpenSearch, Qdrant, Pinecone or Weaviate become new `Retriever` implementations without changes elsewhere. Endpoints never query vectors directly.
- **Generation** builds a grounded prompt from retrieved chunks and sends it through the normal routing and policy path, with citations.

**Embedding dimensions are not hard-coded.** Each knowledge base fixes its embedding model when it is created. Embeddings are stored untyped, and creating a knowledge base creates a partial HNSW index for that base's dimension (`WHERE knowledge_base_id = …`). This also solves the filtered-search recall problem, because a query only ever searches its own knowledge base's index.

**Retrieval enforces tenant isolation (RLS) and the knowledge base's access rules.** Respecting the permissions of source systems (SharePoint ACLs and similar) is a later phase. The design keeps an `acl` column on documents for it.

## 10. Security

| Concern | Design |
|---|---|
| Tenant isolation | Code filters plus Postgres RLS (section 7), tested against real Postgres |
| RBAC | Roles on memberships and API keys: `owner`, `admin`, `developer`, `viewer`. A NestJS guard checks the required role per route |
| API keys | Format `acp_live_<16 hex key id>_<43 base64url secret>`. Only `HMAC-SHA256(pepper, secret)` is stored, looked up by key id through `control.find_api_key` and compared in constant time. bcrypt is not used, because the keys are long random secrets that must be checked fast on every request. Shown once at creation. Revocation is immediate |
| Provider credentials | Owned by the AI plane. Envelope encryption: AES-256-GCM with a key per credential, wrapped by a key-encryption key from `SecretsProvider`. Stored with a key version so keys can be rotated. Never logged, never returned, never sent between services |
| Secrets | A `SecretsProvider` interface: `EnvSecretsProvider` for development, then Azure Key Vault, AWS Secrets Manager or HashiCorp Vault |
| Internal API | Internal Docker network only, plus a service token checked on every call. "Not exposed publicly" alone is not enough |
| Rate limiting | Per API key and per tenant, in Redis, with the fallback described in section 8 |
| Validation | Every public request is validated with a schema (zod schemas in NestJS, Pydantic in FastAPI). Unknown fields are rejected |
| Audit | An append-only `audit_logs` table for every security-relevant action: key created or revoked, policy changed, credential rotated, request denied by policy |
| PII | Fail closed (section 6) |

## 11. Observability

**Each public request gets a `request_id`.** It carries `tenant_id` and a W3C `traceparent`. All three are propagated to the AI plane and included in every log line of both services.

**Each AI request is logged with this metadata:**
- provider, model and region
- latency, broken down by policy, routing and provider
- input and output tokens and estimated cost
- the policy decision and routing decision (with reasons) and fallback attempts
- status and error code

**Content is never in logs.** Prompt and output text are stored only as described in section 8. Logs carry metadata only.

**OpenTelemetry:** both services create spans with the OpenTelemetry SDK from the start, with the exporter off by default. Pointing it at a collector is configuration only.

## 12. Request lifecycle

```mermaid
sequenceDiagram
    participant C as Client
    participant API as Control plane
    participant R as Redis
    participant PG as Postgres
    participant AI as AI plane
    participant P as Provider (customer's key)
    C->>API: POST /v1/chat (API key)
    API->>API: 1. authenticate key, 2. resolve tenant
    API->>R: 3. rate limit
    API->>API: 4. validate request
    API->>PG: load policies, routing profile, catalog (cached)
    API->>API: 5–6. policy engine → PolicyDecision with candidates
    API->>PG: ai_requests row (pending)
    API->>AI: POST /internal/ai/generate (decision, profile, credential refs)
    AI->>AI: 7–8. routing engine scores candidates, selects model
    AI->>P: 9. execute via provider adapter (fallback on retryable error)
    P-->>AI: response
    AI-->>API: 10. normalized result, tokens, cost, routing reasons
    API->>PG: 11–12. complete request, usage record, audit event (one transaction)
    API-->>C: 13. normalized response
```

Normalized response (`/v1/chat`):

```json
{
  "id": "req_…",
  "model": "…",
  "provider": "…",
  "output": "…",
  "usage": { "input_tokens": 100, "output_tokens": 50, "total_tokens": 150 },
  "cost": { "estimated": 0.0042, "currency": "USD", "billed_to": "customer_provider_account" },
  "routing": { "strategy": "auto", "reason": "lowest cost model satisfying policy", "fallbacks_tried": 0 },
  "policy": { "applied": ["eu-only", "max-cost-0.20"] }
}
```

**Streaming** (server-sent events) is designed in but built after the non-streaming path:
- The AI plane streams events, and the control plane pipes them through.
- A client disconnect cancels the provider call.
- Usage arrives in the final event and is recorded exactly like a non-streaming request.

## 13. Future scaling

The first deployment is the whole `docker compose` stack on one EU server (Hetzner), at roughly €15–30 a month. Managed services come when paying customers require them. The design allows each step without a rewrite:

- **More traffic:** run several instances of either service behind a load balancer. Both are stateless; state lives in Postgres and Redis.
- **Heavy document processing:** run more worker processes. Jobs are already in a queue.
- **Durable multi-step workflows:** replace `JobRunner` with Temporal.
- **Vector scale:** add a dedicated vector store as a new `Retriever`.
- **Enterprise requirements:** managed Postgres, a cloud secrets manager (`SecretsProvider`), private deployment of the whole stack in a customer's VPC, and SSO through OIDC or SAML.
- **Compliance (SOC 2, ISO 27001):** the audit log, encryption, isolation tests and content-logging controls are the groundwork.

The routing engine, policy engine, cost logic and evaluation are separate modules with pure core functions. Each can grow, be benchmarked and be tested on its own.

## Implementation phases

Each phase ends with passing tests, type checks and a short note of decisions made:

1. Repository skeleton, NestJS API, FastAPI service, Postgres with pgvector, Redis and Docker Compose. Verify that everything starts.
2. Tenants, users, API keys, basic authentication and migrations, with tenant isolation tests.
3. Provider abstraction: `MockProvider` first, then `OpenAIProvider`.
4. Routing engine v1, scoring on cost, latency and capability.
5. Policy engine, with routing always running after policy filtering.
6. `POST /v1/chat` through the full request lifecycle.
7. Usage tracking, cost tracking and audit logs.
8. Document ingestion, pgvector and basic RAG.

After phase 8: streaming, evaluation and benchmarking, hybrid retrieval, OpenTelemetry export, user login and the web app.
