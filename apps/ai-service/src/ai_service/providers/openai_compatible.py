import asyncio
import math
import time
from typing import Any

import httpx

from ai_service.providers.errors import (
    ProviderAuthError,
    ProviderBadRequest,
    ProviderError,
    ProviderRateLimited,
    ProviderTimeout,
    ProviderUnavailable,
)
from ai_service.providers.types import (
    Credential,
    EmbedRequest,
    EmbedResult,
    FinishReason,
    GenerateRequest,
    GenerateResult,
    ProviderHealth,
)

ERROR_DETAIL_LIMIT = 200
FINISH_REASONS: dict[str, FinishReason] = {"stop": "stop", "length": "length", "content_filter": "content_filter"}


def elapsed_ms(started: float) -> float:
    return (time.perf_counter() - started) * 1000


def vector_of(embedding: object) -> list[float]:
    if not isinstance(embedding, list) or not embedding:
        raise ValueError("embedding must be a non-empty list")
    for value in embedding:
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
            raise ValueError("embedding values must be finite numbers")
    return [float(value) for value in embedding]


def finish_reason_of(value: object) -> FinishReason:
    return FINISH_REASONS.get(value, "other") if isinstance(value, str) else "other"


def retry_after_seconds(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after")
    if value is None:
        return None
    try:
        seconds = float(value)
    except ValueError:
        return None
    return seconds if math.isfinite(seconds) and seconds >= 0 else None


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
        # trust_env=False: proxy and CA environment variables must not be able to reroute provider traffic and keys.
        self._client = http_client or httpx.AsyncClient(trust_env=False)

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

    async def embed(self, request: EmbedRequest, credential: Credential) -> EmbedResult:
        started = time.perf_counter()
        payload = await self._post(
            "/embeddings", {"model": request.model, "input": request.inputs, "encoding_format": "float"}, credential
        )
        try:
            items = sorted(payload["data"], key=lambda item: item["index"])
            vectors = [vector_of(item["embedding"]) for item in items]
            if len({len(vector) for vector in vectors}) > 1:
                raise ValueError("embeddings differ in length")
            usage = payload.get("usage") or {}
            result = EmbedResult(
                vectors=vectors, input_tokens=usage.get("prompt_tokens", 0), latency_ms=elapsed_ms(started)
            )
            indices = [item["index"] for item in items]
        except (KeyError, TypeError, AttributeError, ValueError, OverflowError) as error:
            raise ProviderUnavailable(self.name, "malformed embeddings response") from error
        # A count check alone would accept duplicate or shifted indices and pair vectors with the wrong inputs.
        if indices != list(range(len(request.inputs))):
            raise ProviderUnavailable(self.name, "embedding indices do not match the inputs")
        return result

    async def health_check(self, credential: Credential) -> ProviderHealth:
        started = time.perf_counter()
        try:
            await self._get("/models", credential)
        except ProviderError as error:
            return ProviderHealth(healthy=False, latency_ms=elapsed_ms(started), detail=type(error).__name__)
        return ProviderHealth(healthy=True, latency_ms=elapsed_ms(started))

    async def aclose(self) -> None:
        await self._client.aclose()

    def _headers(self, credential: Credential) -> dict[str, str]:
        api_key = credential.api_key.get_secret_value()
        # httpx and h11 quote a rejected header value, key included, in their exception messages.
        if not (api_key.isascii() and api_key.isprintable()):
            raise ProviderAuthError(self.name, "API key contains characters not allowed in an HTTP header")
        return {"Authorization": f"Bearer {api_key}"}

    async def _post(self, path: str, body: dict[str, Any], credential: Credential) -> dict[str, Any]:
        return await self._send("POST", path, credential, body)

    async def _get(self, path: str, credential: Credential) -> dict[str, Any]:
        return await self._send("GET", path, credential, None)

    async def _send(
        self, method: str, path: str, credential: Credential, body: dict[str, Any] | None
    ) -> dict[str, Any]:
        headers = self._headers(credential)
        try:
            # httpx timeouts apply per phase and per read, so a server that trickles bytes would never time out.
            async with asyncio.timeout(self._timeout_seconds):
                response = await self._client.request(
                    method, f"{self._base_url}{path}", json=body, headers=headers, timeout=self._timeout_seconds
                )
        except (httpx.TimeoutException, TimeoutError) as error:
            raise ProviderTimeout(self.name, f"no response within {self._timeout_seconds} s") from error
        except UnicodeEncodeError:
            raise ProviderBadRequest(self.name, "request contains text that cannot be encoded") from None
        except (httpx.TransportError, httpx.DecodingError) as error:
            raise ProviderUnavailable(self.name, f"connection failed: {type(error).__name__}") from error
        self._raise_for_status(response, credential)
        try:
            payload = response.json()
        except ValueError as error:
            raise ProviderUnavailable(self.name, "response was not JSON") from error
        if not isinstance(payload, dict):
            raise ProviderUnavailable(self.name, "response was not a JSON object")
        return payload

    def _raise_for_status(self, response: httpx.Response, credential: Credential) -> None:
        if response.is_success:
            return
        status = response.status_code
        # Some OpenAI-compatible servers echo the Authorization header back in their error body.
        body = response.text.replace(credential.api_key.get_secret_value(), "[redacted]")
        detail = f"HTTP {status}: {body[:ERROR_DETAIL_LIMIT]}"
        if status in (401, 403):
            raise ProviderAuthError(self.name, detail)
        if status == 408:
            raise ProviderTimeout(self.name, detail)
        if status == 429:
            raise ProviderRateLimited(self.name, detail, retry_after_seconds=retry_after_seconds(response))
        if status >= 500:
            raise ProviderUnavailable(self.name, detail)
        raise ProviderBadRequest(self.name, detail)
