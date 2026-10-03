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
