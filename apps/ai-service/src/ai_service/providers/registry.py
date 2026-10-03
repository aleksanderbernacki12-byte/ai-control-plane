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
