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
