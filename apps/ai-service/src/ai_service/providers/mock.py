import hashlib
import time
from typing import Literal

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
