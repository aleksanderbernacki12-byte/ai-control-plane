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
