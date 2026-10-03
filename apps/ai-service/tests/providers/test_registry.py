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
