# Phase 3: Provider Abstraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI plane can call any model through one internal `AIProvider` protocol, with normalized results and errors.
- A deterministic `MockProvider` and a native `OpenAICompatibleProvider` (httpx) are both fully tested without network or keys.
- A registry, built at startup, owns the providers.
- A misconfigured service now fails at boot.

**Architecture:** ARCHITECTURE.md §4 and ADR 0009.
- **Location:** everything lives in `apps/ai-service/src/ai_service/providers/`.
- **Credentials:** a call receives the customer's credential, which holds only the secret.
- **Failures:** every failure becomes a `ProviderError` subclass with a `retryable` flag. Routing uses that flag in phase 4.
- **Not yet:** no endpoint exposes providers. That comes in phase 6.

**Tech Stack:** Python 3.14, Pydantic v2, httpx (`MockTransport` in tests), FastAPI lifespan, pytest with asyncio, mypy strict, ruff.

**Conventions:**
- **Repository:** `/Users/aleksanderbernacki/ai-control-plane`, branch `phase-3-providers`.
- **Commits:** messages in English, short, and say *why*. Each ends with the session's `Co-Authored-By` line. Stage files explicitly. Create new commits only.
- **Checks:** after every change, run `uv run pytest -q && uv run mypy src tests && uv run ruff check . && uv run ruff format --check .` in `apps/ai-service`. Run `uv run ruff format .` if the format check fails.
- **Comments:** only where the reason is not obvious.

**Deliberately not in phase 3:**
- streaming
- routing (phase 4)
- the credential vault and `/internal/ai/generate` (phase 6)
- cost estimation
- customer-supplied endpoints (ADR 0009)

---

## File structure

```text
apps/ai-service/
  pyproject.toml                         httpx moves from dev to runtime dependencies
  Dockerfile                             PATH puts the venv first
  src/ai_service/config.py               openai_base_url, provider_timeout_seconds, enable_mock_provider
  src/ai_service/database.py             STEP_TIMEOUT_SECONDS (renamed, explained)
  src/ai_service/main.py                 lifespan: validate settings, build and close the registry
  src/ai_service/providers/__init__.py   (empty)
  src/ai_service/providers/types.py      Message, GenerateRequest/Result, EmbedRequest/Result, ProviderHealth, Credential
  src/ai_service/providers/errors.py     ProviderError and its five subclasses
  src/ai_service/providers/base.py       AIProvider protocol
  src/ai_service/providers/mock.py       MockProvider
  src/ai_service/providers/openai_compatible.py   OpenAICompatibleProvider
  src/ai_service/providers/registry.py   ProviderRegistry, UnknownProvider, build_registry
  tests/providers/__init__.py            (empty)
  tests/providers/test_types_and_errors.py
  tests/providers/test_mock.py
  tests/providers/test_openai_compatible.py
  tests/providers/test_registry.py
  tests/providers/test_openai_live.py    skipped unless OPENAI_API_KEY and model variables are set
  tests/test_lifespan.py
docker-compose.yml                       AI_SERVICE_ENABLE_MOCK_PROVIDER for the dev stack
README.md, ARCHITECTURE.md, docs/superpowers/plans/phase-1-followups.md
```

---

### Task 1: Normalized types, errors and the protocol

**Files:**
- Create: `apps/ai-service/src/ai_service/providers/__init__.py` (empty), `types.py`, `errors.py`, `base.py`
- Create: `apps/ai-service/tests/providers/__init__.py` (empty)
- Test: `apps/ai-service/tests/providers/test_types_and_errors.py`

- [ ] **Step 1: Write the failing tests**

```python
import pytest
from pydantic import ValidationError

from ai_service.providers.errors import (
    ProviderAuthError,
    ProviderBadRequest,
    ProviderError,
    ProviderRateLimited,
    ProviderTimeout,
    ProviderUnavailable,
)
from ai_service.providers.types import Credential, GenerateRequest, Message


def test_a_request_needs_at_least_one_message() -> None:
    with pytest.raises(ValidationError):
        GenerateRequest(model="any", messages=[])


def test_max_output_tokens_must_be_positive() -> None:
    with pytest.raises(ValidationError):
        GenerateRequest(model="any", messages=[Message(role="user", content="hi")], max_output_tokens=0)


def test_unknown_fields_are_rejected() -> None:
    with pytest.raises(ValidationError):
        Message.model_validate({"role": "user", "content": "hi", "name": "x"})


def test_a_credential_never_shows_its_secret() -> None:
    credential = Credential(api_key="sk-very-secret")
    assert "sk-very-secret" not in repr(credential)
    assert "sk-very-secret" not in str(credential.model_dump())


@pytest.mark.parametrize(
    ("error_type", "retryable"),
    [
        (ProviderTimeout, True),
        (ProviderUnavailable, True),
        (ProviderRateLimited, True),
        (ProviderAuthError, False),
        (ProviderBadRequest, False),
    ],
)
def test_each_error_says_whether_another_model_may_be_tried(
    error_type: type[ProviderError], retryable: bool
) -> None:
    error = error_type("openai", "boom")
    assert error.retryable is retryable
    assert error.provider == "openai"
    assert str(error) == "openai: boom"


def test_rate_limit_keeps_the_retry_after_hint() -> None:
    assert ProviderRateLimited("openai", "slow down", retry_after_seconds=7.0).retry_after_seconds == 7.0
```

Run in `apps/ai-service`: `uv run pytest tests/providers -q`
Expected: collection fails with `ModuleNotFoundError: No module named 'ai_service.providers'`.

- [ ] **Step 2: Implement the modules**

`src/ai_service/providers/types.py`:

```python
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr

Role = Literal["system", "user", "assistant"]
FinishReason = Literal["stop", "length", "content_filter", "other"]


class FrozenModel(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class Message(FrozenModel):
    role: Role
    content: str


class GenerateRequest(FrozenModel):
    model: str = Field(min_length=1)
    messages: list[Message] = Field(min_length=1)
    max_output_tokens: int | None = Field(default=None, gt=0)


class GenerateResult(FrozenModel):
    text: str
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    finish_reason: FinishReason
    provider_request_id: str | None
    latency_ms: float = Field(ge=0)


class EmbedRequest(FrozenModel):
    model: str = Field(min_length=1)
    inputs: list[str] = Field(min_length=1)


class EmbedResult(FrozenModel):
    vectors: list[list[float]]
    input_tokens: int = Field(ge=0)
    latency_ms: float = Field(ge=0)


class ProviderHealth(FrozenModel):
    healthy: bool
    latency_ms: float = Field(ge=0)
    detail: str | None = None


class Credential(FrozenModel):
    # Only the customer's secret, never a base URL, so a customer cannot point the AI plane at internal addresses (ADR 0009).
    api_key: SecretStr
```

`src/ai_service/providers/errors.py`:

```python
from typing import ClassVar


class ProviderError(Exception):
    # Routing reads `retryable` to decide whether the next model may be tried.
    retryable: ClassVar[bool] = False

    def __init__(self, provider: str, message: str) -> None:
        super().__init__(f"{provider}: {message}")
        self.provider = provider


class ProviderTimeout(ProviderError):
    retryable = True


class ProviderUnavailable(ProviderError):
    retryable = True


class ProviderRateLimited(ProviderError):
    retryable = True

    def __init__(self, provider: str, message: str, retry_after_seconds: float | None = None) -> None:
        super().__init__(provider, message)
        self.retry_after_seconds = retry_after_seconds


class ProviderAuthError(ProviderError):
    retryable = False


class ProviderBadRequest(ProviderError):
    retryable = False
```

`src/ai_service/providers/base.py`:

```python
from typing import Protocol

from ai_service.providers.types import (
    Credential,
    EmbedRequest,
    EmbedResult,
    GenerateRequest,
    GenerateResult,
    ProviderHealth,
)


class AIProvider(Protocol):
    name: str

    async def generate(self, request: GenerateRequest, credential: Credential) -> GenerateResult: ...

    async def embed(self, request: EmbedRequest, credential: Credential) -> EmbedResult: ...

    async def health_check(self, credential: Credential) -> ProviderHealth: ...

    async def aclose(self) -> None: ...
```

- [ ] **Step 3: Run the checks**

Run: `uv run pytest -q && uv run mypy src tests && uv run ruff check . && uv run ruff format --check .`
Expected: all pass, with 10 new tests (19 in total).

- [ ] **Step 4: Commit**

```bash
git add apps/ai-service/src/ai_service/providers apps/ai-service/tests/providers
git commit -m "Give every provider the same request, result and error vocabulary"
```

---

### Task 2: MockProvider

**Files:**
- Create: `apps/ai-service/src/ai_service/providers/mock.py`
- Test: `apps/ai-service/tests/providers/test_mock.py`

- [ ] **Step 1: Write the failing tests**

```python
import pytest

from ai_service.providers.base import AIProvider
from ai_service.providers.errors import ProviderRateLimited
from ai_service.providers.mock import MockProvider
from ai_service.providers.types import Credential, EmbedRequest, GenerateRequest, Message

CREDENTIAL = Credential(api_key="unused")


def ask(text: str, model: str = "small", max_output_tokens: int | None = None) -> GenerateRequest:
    return GenerateRequest(
        model=model,
        messages=[Message(role="system", content="be brief"), Message(role="user", content=text)],
        max_output_tokens=max_output_tokens,
    )


def test_it_satisfies_the_provider_protocol() -> None:
    provider: AIProvider = MockProvider()
    assert provider.name == "mock"


async def test_it_echoes_the_last_message_deterministically() -> None:
    provider = MockProvider()
    first = await provider.generate(ask("hello there"), CREDENTIAL)
    second = await provider.generate(ask("hello there"), CREDENTIAL)
    assert first.text == "echo: hello there"
    assert first.finish_reason == "stop"
    assert (first.input_tokens, first.output_tokens) == (4, 3)
    assert first.provider_request_id == second.provider_request_id


async def test_it_stops_at_max_output_tokens() -> None:
    result = await MockProvider().generate(ask("one two three four", max_output_tokens=2), CREDENTIAL)
    assert result.text == "echo: one"
    assert (result.output_tokens, result.finish_reason) == (2, "length")


async def test_it_raises_a_scripted_failure_for_a_model() -> None:
    failure = ProviderRateLimited("mock", "scripted", retry_after_seconds=1.0)
    provider = MockProvider(failures={"flaky": failure})
    with pytest.raises(ProviderRateLimited) as raised:
        await provider.generate(ask("hi", model="flaky"), CREDENTIAL)
    assert raised.value is failure
    assert (await provider.generate(ask("hi", model="steady"), CREDENTIAL)).text == "echo: hi"


async def test_it_embeds_deterministically_with_the_configured_dimensions() -> None:
    provider = MockProvider(embedding_dimensions=4)
    result = await provider.embed(EmbedRequest(model="embed", inputs=["a cat", "a dog"]), CREDENTIAL)
    again = await provider.embed(EmbedRequest(model="embed", inputs=["a cat"]), CREDENTIAL)
    assert [len(vector) for vector in result.vectors] == [4, 4]
    assert result.vectors[0] != result.vectors[1]
    assert again.vectors[0] == result.vectors[0]
    assert result.input_tokens == 4


async def test_it_is_always_healthy() -> None:
    assert (await MockProvider().health_check(CREDENTIAL)).healthy is True
```

Run: `uv run pytest tests/providers/test_mock.py -q`
Expected: FAIL with `ModuleNotFoundError: No module named 'ai_service.providers.mock'`.

- [ ] **Step 2: Implement it in `src/ai_service/providers/mock.py`**

```python
import hashlib
import time

from ai_service.providers.errors import ProviderError
from ai_service.providers.types import (
    Credential,
    EmbedRequest,
    EmbedResult,
    GenerateRequest,
    GenerateResult,
    ProviderHealth,
)

DEFAULT_EMBEDDING_DIMENSIONS = 8


def word_count(text: str) -> int:
    return len(text.split())


def elapsed_ms(started: float) -> float:
    return (time.perf_counter() - started) * 1000


class MockProvider:
    """Deterministic and free; scripted failures let routing and fallback be tested without a network."""

    def __init__(
        self,
        name: str = "mock",
        failures: dict[str, ProviderError] | None = None,
        embedding_dimensions: int = DEFAULT_EMBEDDING_DIMENSIONS,
    ) -> None:
        self.name = name
        self._failures = failures or {}
        self._embedding_dimensions = embedding_dimensions

    def _raise_scripted_failure(self, model: str) -> None:
        if model in self._failures:
            raise self._failures[model]

    async def generate(self, request: GenerateRequest, credential: Credential) -> GenerateResult:
        started = time.perf_counter()
        self._raise_scripted_failure(request.model)
        words = f"echo: {request.messages[-1].content}".split()
        finish_reason: Literal["stop", "length"] = "stop"
        if request.max_output_tokens is not None and len(words) > request.max_output_tokens:
            words = words[: request.max_output_tokens]
            finish_reason = "length"
        text = " ".join(words)
        fingerprint = hashlib.sha256(request.model_dump_json().encode()).hexdigest()[:12]
        return GenerateResult(
            text=text,
            input_tokens=sum(word_count(message.content) for message in request.messages),
            output_tokens=len(words),
            finish_reason=finish_reason,
            provider_request_id=f"mock-{fingerprint}",
            latency_ms=elapsed_ms(started),
        )

    async def embed(self, request: EmbedRequest, credential: Credential) -> EmbedResult:
        started = time.perf_counter()
        self._raise_scripted_failure(request.model)
        vectors = [
            [byte / 255 for byte in hashlib.shake_256(text.encode()).digest(self._embedding_dimensions)]
            for text in request.inputs
        ]
        return EmbedResult(
            vectors=vectors,
            input_tokens=sum(word_count(text) for text in request.inputs),
            latency_ms=elapsed_ms(started),
        )

    async def health_check(self, credential: Credential) -> ProviderHealth:
        return ProviderHealth(healthy=True, latency_ms=0.0)

    async def aclose(self) -> None:
        return None
```

Add `from typing import Literal` to the imports.

- [ ] **Step 3: Run the checks**

Run: `uv run pytest -q && uv run mypy src tests && uv run ruff check . && uv run ruff format --check .`
Expected: all pass, with 6 new tests (25 in total).

- [ ] **Step 4: Commit**

```bash
git add apps/ai-service/src/ai_service/providers/mock.py apps/ai-service/tests/providers/test_mock.py
git commit -m "Add a free, deterministic provider that can also fail on demand"
```

---

### Task 3: OpenAI-compatible text generation

**Files:**
- Create: `apps/ai-service/src/ai_service/providers/openai_compatible.py`
- Modify: `apps/ai-service/pyproject.toml` (move httpx to runtime dependencies)
- Test: `apps/ai-service/tests/providers/test_openai_compatible.py`

- [ ] **Step 1: Make httpx a runtime dependency**

Run in `apps/ai-service`: `uv remove --dev httpx && uv add httpx`
Expected: `httpx` is listed under `[project] dependencies`, and `uv.lock` is updated.

- [ ] **Step 2: Write the failing tests**

```python
import json
from collections.abc import Callable

import httpx
import pytest

from ai_service.providers.base import AIProvider
from ai_service.providers.errors import (
    ProviderAuthError,
    ProviderBadRequest,
    ProviderError,
    ProviderRateLimited,
    ProviderTimeout,
    ProviderUnavailable,
)
from ai_service.providers.openai_compatible import OpenAICompatibleProvider
from ai_service.providers.types import Credential, GenerateRequest, Message

SECRET = "sk-test-secret-value"
CREDENTIAL = Credential(api_key=SECRET)
REQUEST = GenerateRequest(model="gpt-test", messages=[Message(role="user", content="Hello!")], max_output_tokens=50)

Handler = Callable[[httpx.Request], httpx.Response]


def provider_with(handler: Handler) -> OpenAICompatibleProvider:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider(name="openai", base_url="https://llm.test/v1/", timeout_seconds=5, http_client=client)


def completion(content: str | None = "Hi!", finish_reason: str = "stop") -> dict[str, object]:
    return {
        "id": "chatcmpl-123",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": finish_reason}],
        "usage": {"prompt_tokens": 9, "completion_tokens": 3, "total_tokens": 12},
    }


def test_it_satisfies_the_provider_protocol() -> None:
    provider: AIProvider = provider_with(lambda request: httpx.Response(200, json=completion()))
    assert provider.name == "openai"


async def test_it_sends_the_request_and_normalizes_the_answer() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=completion())

    result = await provider_with(handler).generate(REQUEST, CREDENTIAL)

    assert str(seen[0].url) == "https://llm.test/v1/chat/completions"
    assert seen[0].headers["authorization"] == f"Bearer {SECRET}"
    assert json.loads(seen[0].content) == {
        "model": "gpt-test",
        "messages": [{"role": "user", "content": "Hello!"}],
        "max_completion_tokens": 50,
    }
    assert (result.text, result.input_tokens, result.output_tokens) == ("Hi!", 9, 3)
    assert (result.finish_reason, result.provider_request_id) == ("stop", "chatcmpl-123")
    assert result.latency_ms >= 0


async def test_it_leaves_out_max_tokens_when_not_set() -> None:
    bodies: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json=completion())

    await provider_with(handler).generate(REQUEST.model_copy(update={"max_output_tokens": None}), CREDENTIAL)
    assert "max_completion_tokens" not in bodies[0]


@pytest.mark.parametrize(
    ("finish_reason", "expected"),
    [("stop", "stop"), ("length", "length"), ("content_filter", "content_filter"), ("tool_calls", "other")],
)
async def test_it_maps_finish_reasons(finish_reason: str, expected: str) -> None:
    provider = provider_with(lambda request: httpx.Response(200, json=completion(finish_reason=finish_reason)))
    assert (await provider.generate(REQUEST, CREDENTIAL)).finish_reason == expected


async def test_a_missing_content_becomes_empty_text() -> None:
    provider = provider_with(lambda request: httpx.Response(200, json=completion(content=None)))
    assert (await provider.generate(REQUEST, CREDENTIAL)).text == ""


@pytest.mark.parametrize(
    ("status", "error_type"),
    [
        (401, ProviderAuthError),
        (403, ProviderAuthError),
        (429, ProviderRateLimited),
        (400, ProviderBadRequest),
        (404, ProviderBadRequest),
        (500, ProviderUnavailable),
        (503, ProviderUnavailable),
    ],
)
async def test_it_maps_http_failures(status: int, error_type: type[ProviderError]) -> None:
    body = {"error": {"message": "something went wrong"}}
    provider = provider_with(lambda request: httpx.Response(status, json=body))
    with pytest.raises(error_type) as raised:
        await provider.generate(REQUEST, CREDENTIAL)
    assert SECRET not in str(raised.value)
    assert str(status) in str(raised.value)


@pytest.mark.parametrize(("header", "expected"), [("7", 7.0), ("0.5", 0.5), ("Wed, 21 Oct 2026 07:28:00 GMT", None)])
async def test_rate_limits_carry_retry_after_when_it_is_a_number(header: str, expected: float | None) -> None:
    provider = provider_with(lambda request: httpx.Response(429, headers={"retry-after": header}, json={}))
    with pytest.raises(ProviderRateLimited) as raised:
        await provider.generate(REQUEST, CREDENTIAL)
    assert raised.value.retry_after_seconds == expected


async def test_a_timeout_becomes_provider_timeout() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(ProviderTimeout):
        await provider_with(handler).generate(REQUEST, CREDENTIAL)


async def test_a_connection_failure_becomes_provider_unavailable() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    with pytest.raises(ProviderUnavailable):
        await provider_with(handler).generate(REQUEST, CREDENTIAL)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(200, text="not json"),
        httpx.Response(200, json=["not", "an", "object"]),
        httpx.Response(200, json={"id": "x", "choices": []}),
    ],
)
async def test_a_malformed_answer_becomes_provider_unavailable(response: httpx.Response) -> None:
    with pytest.raises(ProviderUnavailable):
        await provider_with(lambda request: response).generate(REQUEST, CREDENTIAL)
```

Run: `uv run pytest tests/providers/test_openai_compatible.py -q`
Expected: FAIL with `ModuleNotFoundError: No module named 'ai_service.providers.openai_compatible'`.

- [ ] **Step 3: Implement generation in `src/ai_service/providers/openai_compatible.py`**

```python
import time
from typing import Any

import httpx

from ai_service.providers.errors import (
    ProviderAuthError,
    ProviderBadRequest,
    ProviderRateLimited,
    ProviderTimeout,
    ProviderUnavailable,
)
from ai_service.providers.types import Credential, FinishReason, GenerateRequest, GenerateResult

ERROR_DETAIL_LIMIT = 200
FINISH_REASONS: dict[str, FinishReason] = {"stop": "stop", "length": "length", "content_filter": "content_filter"}


def elapsed_ms(started: float) -> float:
    return (time.perf_counter() - started) * 1000


def finish_reason_of(value: object) -> FinishReason:
    return FINISH_REASONS.get(value, "other") if isinstance(value, str) else "other"


def retry_after_seconds(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after")
    if value is None:
        return None
    try:
        return float(value)
    except ValueError:
        return None


class OpenAICompatibleProvider:
    """Speaks the OpenAI Chat Completions and Embeddings API; never retries, because fallback is routing's job."""

    def __init__(
        self,
        name: str,
        base_url: str,
        timeout_seconds: float,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.name = name
        self._base_url = base_url.rstrip("/")
        self._timeout_seconds = timeout_seconds
        self._client = http_client or httpx.AsyncClient()

    async def generate(self, request: GenerateRequest, credential: Credential) -> GenerateResult:
        body: dict[str, Any] = {
            "model": request.model,
            "messages": [message.model_dump() for message in request.messages],
        }
        if request.max_output_tokens is not None:
            body["max_completion_tokens"] = request.max_output_tokens
        started = time.perf_counter()
        payload = await self._post("/chat/completions", body, credential)
        try:
            choice = payload["choices"][0]
            usage = payload.get("usage") or {}
            return GenerateResult(
                text=choice["message"].get("content") or "",
                input_tokens=usage.get("prompt_tokens", 0),
                output_tokens=usage.get("completion_tokens", 0),
                finish_reason=finish_reason_of(choice.get("finish_reason")),
                provider_request_id=payload.get("id"),
                latency_ms=elapsed_ms(started),
            )
        except (KeyError, IndexError, TypeError, AttributeError, ValueError) as error:
            raise ProviderUnavailable(self.name, "malformed chat completion response") from error

    async def aclose(self) -> None:
        await self._client.aclose()

    @staticmethod
    def _headers(credential: Credential) -> dict[str, str]:
        return {"Authorization": f"Bearer {credential.api_key.get_secret_value()}"}

    async def _post(self, path: str, body: dict[str, Any], credential: Credential) -> dict[str, Any]:
        try:
            response = await self._client.post(
                f"{self._base_url}{path}", json=body, headers=self._headers(credential), timeout=self._timeout_seconds
            )
        except httpx.TimeoutException as error:
            raise ProviderTimeout(self.name, f"no response within {self._timeout_seconds} s") from error
        except httpx.TransportError as error:
            raise ProviderUnavailable(self.name, f"connection failed: {type(error).__name__}") from error
        self._raise_for_status(response)
        try:
            payload = response.json()
        except ValueError as error:
            raise ProviderUnavailable(self.name, "response was not JSON") from error
        if not isinstance(payload, dict):
            raise ProviderUnavailable(self.name, "response was not a JSON object")
        return payload

    def _raise_for_status(self, response: httpx.Response) -> None:
        if response.is_success:
            return
        status = response.status_code
        detail = f"HTTP {status}: {response.text[:ERROR_DETAIL_LIMIT]}"
        if status in (401, 403):
            raise ProviderAuthError(self.name, detail)
        if status == 429:
            raise ProviderRateLimited(self.name, detail, retry_after_seconds=retry_after_seconds(response))
        if status >= 500:
            raise ProviderUnavailable(self.name, detail)
        raise ProviderBadRequest(self.name, detail)
```

If mypy rejects `FINISH_REASONS.get(value, "other")` because of the `str` narrowing, keep the behaviour and adjust only the typing.

- [ ] **Step 4: Run the checks**

Run: `uv run pytest -q && uv run mypy src tests && uv run ruff check . && uv run ruff format --check .`
Expected: all pass, with 23 new tests (48 in total).

- [ ] **Step 5: Commit**

```bash
git add apps/ai-service/pyproject.toml apps/ai-service/uv.lock apps/ai-service/src/ai_service/providers/openai_compatible.py apps/ai-service/tests/providers/test_openai_compatible.py
git commit -m "Call OpenAI-compatible chat models directly and translate every failure into our errors"
```

---

### Task 4: OpenAI-compatible embeddings and health

**Files:**
- Modify: `apps/ai-service/src/ai_service/providers/openai_compatible.py`
- Modify: `apps/ai-service/tests/providers/test_openai_compatible.py`

- [ ] **Step 1: Add the failing tests to `tests/providers/test_openai_compatible.py`**

Extend the `types` import with `EmbedRequest`, then append:

```python
EMBED_REQUEST = EmbedRequest(model="embed-test", inputs=["first", "second"])


async def test_it_embeds_in_input_order() -> None:
    bodies: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        assert str(request.url) == "https://llm.test/v1/embeddings"
        return httpx.Response(
            200,
            json={
                "data": [{"index": 1, "embedding": [0.3, 0.4]}, {"index": 0, "embedding": [0.1, 0.2]}],
                "usage": {"prompt_tokens": 4, "total_tokens": 4},
            },
        )

    result = await provider_with(handler).embed(EMBED_REQUEST, CREDENTIAL)
    assert bodies[0] == {"model": "embed-test", "input": ["first", "second"], "encoding_format": "float"}
    assert result.vectors == [[0.1, 0.2], [0.3, 0.4]]
    assert result.input_tokens == 4


async def test_an_embedding_count_mismatch_becomes_provider_unavailable() -> None:
    body = {"data": [{"index": 0, "embedding": [0.1]}], "usage": {"prompt_tokens": 1}}
    with pytest.raises(ProviderUnavailable):
        await provider_with(lambda request: httpx.Response(200, json=body)).embed(EMBED_REQUEST, CREDENTIAL)


async def test_embedding_failures_use_the_same_error_mapping() -> None:
    with pytest.raises(ProviderAuthError):
        await provider_with(lambda request: httpx.Response(401, json={})).embed(EMBED_REQUEST, CREDENTIAL)


async def test_health_is_good_when_the_models_list_answers() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"data": []})

    health = await provider_with(handler).health_check(CREDENTIAL)
    assert health.healthy is True
    assert (seen[0].method, str(seen[0].url)) == ("GET", "https://llm.test/v1/models")


@pytest.mark.parametrize(
    ("handler", "detail"),
    [
        (lambda request: httpx.Response(401, json={}), "ProviderAuthError"),
        (lambda request: httpx.Response(503, json={}), "ProviderUnavailable"),
    ],
)
async def test_health_reports_failures_instead_of_raising(handler: Handler, detail: str) -> None:
    health = await provider_with(handler).health_check(CREDENTIAL)
    assert (health.healthy, health.detail) == (False, detail)


async def test_health_reports_a_timeout_instead_of_raising() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    health = await provider_with(handler).health_check(CREDENTIAL)
    assert (health.healthy, health.detail) == (False, "ProviderTimeout")
```

Run: `uv run pytest tests/providers/test_openai_compatible.py -q`
Expected: the new tests FAIL with `AttributeError`, because `embed` and `health_check` do not exist yet.

- [ ] **Step 2: Implement both methods**

Extend the imports in `openai_compatible.py` with `ProviderError` from errors, and with `EmbedRequest`, `EmbedResult` and `ProviderHealth` from types. Then add these methods to the class, after `generate`:

```python
    async def embed(self, request: EmbedRequest, credential: Credential) -> EmbedResult:
        started = time.perf_counter()
        payload = await self._post(
            "/embeddings", {"model": request.model, "input": request.inputs, "encoding_format": "float"}, credential
        )
        try:
            items = sorted(payload["data"], key=lambda item: item["index"])
            vectors = [[float(value) for value in item["embedding"]] for item in items]
            usage = payload.get("usage") or {}
            result = EmbedResult(vectors=vectors, input_tokens=usage.get("prompt_tokens", 0), latency_ms=elapsed_ms(started))
        except (KeyError, TypeError, AttributeError, ValueError) as error:
            raise ProviderUnavailable(self.name, "malformed embeddings response") from error
        if len(result.vectors) != len(request.inputs):
            raise ProviderUnavailable(self.name, "embedding count does not match the inputs")
        return result

    async def health_check(self, credential: Credential) -> ProviderHealth:
        started = time.perf_counter()
        try:
            await self._get("/models", credential)
        except ProviderError as error:
            return ProviderHealth(healthy=False, latency_ms=elapsed_ms(started), detail=type(error).__name__)
        return ProviderHealth(healthy=True, latency_ms=elapsed_ms(started))
```

Extract the shared HTTP handling so that `_post` and a new `_get` use the same failure translation:

```python
    async def _post(self, path: str, body: dict[str, Any], credential: Credential) -> dict[str, Any]:
        return await self._send("POST", path, credential, body)

    async def _get(self, path: str, credential: Credential) -> dict[str, Any]:
        return await self._send("GET", path, credential, None)

    async def _send(
        self, method: str, path: str, credential: Credential, body: dict[str, Any] | None
    ) -> dict[str, Any]:
        try:
            response = await self._client.request(
                method,
                f"{self._base_url}{path}",
                json=body,
                headers=self._headers(credential),
                timeout=self._timeout_seconds,
            )
        except httpx.TimeoutException as error:
            raise ProviderTimeout(self.name, f"no response within {self._timeout_seconds} s") from error
        except httpx.TransportError as error:
            raise ProviderUnavailable(self.name, f"connection failed: {type(error).__name__}") from error
        self._raise_for_status(response)
        try:
            payload = response.json()
        except ValueError as error:
            raise ProviderUnavailable(self.name, "response was not JSON") from error
        if not isinstance(payload, dict):
            raise ProviderUnavailable(self.name, "response was not a JSON object")
        return payload
```

Delete the previous body of `_post`. `httpx` sends no body when `json=None`.

- [ ] **Step 3: Run the checks**

Run: `uv run pytest -q && uv run mypy src tests && uv run ruff check . && uv run ruff format --check .`
Expected: all pass, with 7 new tests (55 in total).

- [ ] **Step 4: Commit**

```bash
git add apps/ai-service/src/ai_service/providers/openai_compatible.py apps/ai-service/tests/providers/test_openai_compatible.py
git commit -m "Embed and health-check through the same adapter and failure mapping"
```

---

### Task 5: Registry, settings and the startup lifecycle

**Files:**
- Create: `apps/ai-service/src/ai_service/providers/registry.py`
- Modify: `apps/ai-service/src/ai_service/config.py`, `src/ai_service/main.py`, `src/ai_service/database.py`, `Dockerfile`
- Modify: `docker-compose.yml`
- Test: `apps/ai-service/tests/providers/test_registry.py`, `apps/ai-service/tests/test_lifespan.py`

- [ ] **Step 1: Write the failing tests**

`tests/providers/test_registry.py`:

```python
import pytest

from ai_service.config import Settings
from ai_service.providers.mock import MockProvider
from ai_service.providers.registry import ProviderRegistry, UnknownProvider, build_registry


class ClosingProvider(MockProvider):
    def __init__(self, name: str) -> None:
        super().__init__(name=name)
        self.closed = False

    async def aclose(self) -> None:
        self.closed = True


def test_it_finds_providers_by_name() -> None:
    first, second = MockProvider(name="a"), MockProvider(name="b")
    registry = ProviderRegistry([first, second])
    assert registry.get("b") is second
    assert registry.names() == ["a", "b"]


def test_an_unknown_name_is_a_clear_error() -> None:
    with pytest.raises(UnknownProvider, match="nope"):
        ProviderRegistry([MockProvider()]).get("nope")


def test_two_providers_may_not_share_a_name() -> None:
    with pytest.raises(ValueError, match="mock"):
        ProviderRegistry([MockProvider(), MockProvider()])


async def test_closing_the_registry_closes_every_provider() -> None:
    providers = [ClosingProvider("a"), ClosingProvider("b")]
    await ProviderRegistry(list(providers)).aclose()
    assert all(provider.closed for provider in providers)


async def test_the_mock_provider_is_only_registered_when_enabled() -> None:
    plain = build_registry(Settings(database_url="postgres://unused", internal_service_token="t" * 32))
    with_mock = build_registry(
        Settings(database_url="postgres://unused", internal_service_token="t" * 32, enable_mock_provider=True)
    )
    try:
        assert plain.names() == ["openai"]
        assert with_mock.names() == ["mock", "openai"]
    finally:
        await plain.aclose()
        await with_mock.aclose()
```

`tests/test_lifespan.py`:

```python
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_service.config import get_settings
from ai_service.main import create_app


@pytest.fixture(autouse=True)
def fresh_settings() -> Iterator[None]:
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_a_misconfigured_service_fails_at_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AI_SERVICE_DATABASE_URL", raising=False)
    monkeypatch.delenv("AI_SERVICE_INTERNAL_SERVICE_TOKEN", raising=False)
    with pytest.raises(ValidationError), TestClient(create_app()):
        pass


def test_startup_builds_the_provider_registry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_SERVICE_DATABASE_URL", "postgres://unused")
    monkeypatch.setenv("AI_SERVICE_INTERNAL_SERVICE_TOKEN", "t" * 32)
    monkeypatch.setenv("AI_SERVICE_ENABLE_MOCK_PROVIDER", "true")
    app = create_app()
    with TestClient(app):
        assert app.state.providers.names() == ["mock", "openai"]
```

Run: `uv run pytest tests/providers/test_registry.py tests/test_lifespan.py -q`
Expected: FAIL, because `ai_service.providers.registry` does not exist and the settings fields are missing.

- [ ] **Step 2: Add the provider settings to `src/ai_service/config.py`**

Add `HttpUrl` to the pydantic import and these fields to `Settings`:

```python
    openai_base_url: HttpUrl = HttpUrl("https://api.openai.com/v1")
    provider_timeout_seconds: float = Field(default=30, gt=0, le=600)
    enable_mock_provider: bool = False
```

- [ ] **Step 3: Implement `src/ai_service/providers/registry.py`**

```python
from ai_service.config import Settings
from ai_service.providers.base import AIProvider
from ai_service.providers.mock import MockProvider
from ai_service.providers.openai_compatible import OpenAICompatibleProvider


class UnknownProvider(LookupError):
    pass


class ProviderRegistry:
    def __init__(self, providers: list[AIProvider]) -> None:
        self._providers: dict[str, AIProvider] = {}
        for provider in providers:
            if provider.name in self._providers:
                raise ValueError(f"two providers are named {provider.name}")
            self._providers[provider.name] = provider

    def get(self, name: str) -> AIProvider:
        try:
            return self._providers[name]
        except KeyError:
            raise UnknownProvider(f"no provider named {name}") from None

    def names(self) -> list[str]:
        return sorted(self._providers)

    async def aclose(self) -> None:
        for provider in self._providers.values():
            await provider.aclose()


def build_registry(settings: Settings) -> ProviderRegistry:
    providers: list[AIProvider] = [
        OpenAICompatibleProvider(
            name="openai",
            base_url=str(settings.openai_base_url),
            timeout_seconds=settings.provider_timeout_seconds,
        )
    ]
    if settings.enable_mock_provider:
        providers.append(MockProvider())
    return ProviderRegistry(providers)
```

- [ ] **Step 4: Add the lifespan in `src/ai_service/main.py`**

Replace the file with:

```python
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from ai_service.api import health
from ai_service.config import get_settings
from ai_service.providers.registry import build_registry


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Reading the settings here makes a misconfigured service fail at boot instead of passing /livez.
    registry = build_registry(get_settings())
    app.state.providers = registry
    try:
        yield
    finally:
        await registry.aclose()


def create_app() -> FastAPI:
    app = FastAPI(title="AI plane", version="0.1.0", lifespan=lifespan)
    app.include_router(health.router)
    return app


app = create_app()
```

The existing health tests use `httpx.ASGITransport`, which does not run the lifespan, so they keep working unchanged.

- [ ] **Step 5: Clear the small follow-ups**

In `src/ai_service/database.py`, rename `PING_TIMEOUT_SECONDS` to `STEP_TIMEOUT_SECONDS` everywhere. Put this comment above the constant:

```python
# Applies to each step (connect, query, close) separately, so one ping can take up to three times this long.
```

In `apps/ai-service/Dockerfile`, add after the last `RUN uv sync …` line:

```dockerfile
ENV PATH="/app/.venv/bin:$PATH"
```

In `docker-compose.yml`, add to the `ai-service` service's `environment`:

```yaml
      AI_SERVICE_ENABLE_MOCK_PROVIDER: "true"
```

- [ ] **Step 6: Run the checks, then the container**

Run in `apps/ai-service`: `uv run pytest -q && uv run mypy src tests && uv run ruff check . && uv run ruff format --check .`
Expected: all pass, with 7 new tests (62 in total).

Run from the repository root:

```bash
docker compose up -d --build --wait ai-service
docker compose exec ai-service python -c "import ai_service, sys; print(sys.executable)"
```
Expected: the service is healthy, and the path printed is `/app/.venv/bin/python`.

- [ ] **Step 7: Commit**

```bash
git add apps/ai-service/src apps/ai-service/tests apps/ai-service/Dockerfile docker-compose.yml
git commit -m "Build the provider registry at startup so a misconfigured AI plane fails at boot"
```

---

### Task 6: Optional live check and documentation

**Files:**
- Create: `apps/ai-service/tests/providers/test_openai_live.py`
- Modify: `README.md`, `ARCHITECTURE.md`, `docs/superpowers/plans/phase-1-followups.md`

- [ ] **Step 1: Write the opt-in live test**

```python
import os

import pytest

from ai_service.providers.openai_compatible import OpenAICompatibleProvider
from ai_service.providers.types import Credential, EmbedRequest, GenerateRequest, Message

API_KEY = os.environ.get("OPENAI_API_KEY")
CHAT_MODEL = os.environ.get("OPENAI_LIVE_CHAT_MODEL")
EMBEDDING_MODEL = os.environ.get("OPENAI_LIVE_EMBEDDING_MODEL")

pytestmark = pytest.mark.skipif(
    not (API_KEY and CHAT_MODEL), reason="set OPENAI_API_KEY and OPENAI_LIVE_CHAT_MODEL to call the real API"
)


async def test_a_real_chat_completion_comes_back_normalized() -> None:
    provider = OpenAICompatibleProvider(name="openai", base_url="https://api.openai.com/v1", timeout_seconds=60)
    try:
        result = await provider.generate(
            GenerateRequest(
                model=CHAT_MODEL or "",
                messages=[Message(role="user", content="Reply with the single word: ok")],
                max_output_tokens=64,
            ),
            Credential(api_key=API_KEY or ""),
        )
    finally:
        await provider.aclose()
    assert result.input_tokens > 0
    assert result.provider_request_id


@pytest.mark.skipif(not EMBEDDING_MODEL, reason="set OPENAI_LIVE_EMBEDDING_MODEL to test embeddings")
async def test_a_real_embedding_comes_back_normalized() -> None:
    provider = OpenAICompatibleProvider(name="openai", base_url="https://api.openai.com/v1", timeout_seconds=60)
    try:
        result = await provider.embed(
            EmbedRequest(model=EMBEDDING_MODEL or "", inputs=["hello"]), Credential(api_key=API_KEY or "")
        )
    finally:
        await provider.aclose()
    assert len(result.vectors) == 1 and len(result.vectors[0]) > 0
```

Run: `uv run pytest -q`
Expected: everything passes, and the 2 live tests are reported as skipped.

- [ ] **Step 2: Update the docs**

Add these sentences to the end of `README.md`'s `## Develop` section:

```markdown
The AI plane's provider adapters are tested against fake HTTP servers, so no API keys are needed. To check the OpenAI adapter against the real API (costs a few cents), run in `apps/ai-service`:
`OPENAI_API_KEY=… OPENAI_LIVE_CHAT_MODEL=… [OPENAI_LIVE_EMBEDDING_MODEL=…] uv run pytest tests/providers/test_openai_live.py`
```

Change the README status line to `Phase 3 of 8 (provider abstraction) is done.`

In `ARCHITECTURE.md` §4, add `async def aclose(self) -> None: ...` as the last line of the protocol block. Add one bullet:

```markdown
- **The registry:** `ProviderRegistry` holds the configured providers by name and is built at startup. A misconfigured AI plane therefore fails at boot. The mock provider is only registered when `AI_SERVICE_ENABLE_MOCK_PROVIDER` is true, as in the dev stack.
```

In `docs/superpowers/plans/phase-1-followups.md`:
- Delete the three AI plane bullets that this phase resolved: settings at startup, `PING_TIMEOUT_SECONDS`, and the image `PATH`.
- Add a section `## From phase 3`:

```markdown
- Provider error messages include up to 200 characters of the provider's error body. That body may quote parts of the request, so decide in phase 6 whether provider error details reach logs only, or are trimmed further, before content-logging rules apply.
- Customer-supplied endpoints (a customer's own vLLM, Azure deployment names) need an explicit design that blocks private address ranges before a credential may carry a URL (ADR 0009).
- Token counts come from the provider's `usage`; when a provider omits it, the counts are 0. Usage tracking in phase 7 should mark such records as estimated.
```

- [ ] **Step 3: Run the full check**

Run from the repository root: `scripts/check.sh; echo "exit $?"`
Expected: `exit 0`.

- [ ] **Step 4: Commit**

```bash
git add apps/ai-service/tests/providers/test_openai_live.py README.md ARCHITECTURE.md docs/superpowers/plans/phase-1-followups.md
git commit -m "Offer an opt-in live check of the OpenAI adapter and document the provider layer"
```

---

## Done when

- `scripts/check.sh` exits 0. The AI plane has 62 passing tests and 2 skipped live tests, and the control plane is unchanged.
- `MockProvider` and `OpenAICompatibleProvider` both satisfy `AIProvider`, which mypy checks through typed assignment in the tests.
- Every HTTP failure, timeout and connection failure maps to a `ProviderError` with the right `retryable` flag.
- Error messages never contain the customer's key.
- The rebuilt `ai-service` container is healthy, its `python` is the venv interpreter, and a missing setting stops the service at startup.
