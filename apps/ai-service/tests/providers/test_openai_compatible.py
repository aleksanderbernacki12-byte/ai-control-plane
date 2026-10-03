import asyncio
import json
from collections.abc import AsyncIterator, Callable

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
from ai_service.providers.types import Credential, EmbedRequest, GenerateRequest, Message

SECRET = "sk-test-secret-value"
CREDENTIAL = Credential(api_key=SECRET)
REQUEST = GenerateRequest(model="gpt-test", messages=[Message(role="user", content="Hello!")], max_output_tokens=50)

Handler = Callable[[httpx.Request], httpx.Response]


def provider_with(handler: Handler) -> OpenAICompatibleProvider:
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatibleProvider(
        name="openai", base_url="https://llm.test/v1/", timeout_seconds=5, http_client=client
    )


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
        (408, ProviderTimeout),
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


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("7", 7.0),
        ("0.5", 0.5),
        ("Wed, 21 Oct 2026 07:28:00 GMT", None),
        ("inf", None),
        ("nan", None),
        ("-5", None),
        ("1e400", None),
    ],
)
async def test_rate_limits_carry_retry_after_when_it_is_a_number(header: str, expected: float | None) -> None:
    provider = provider_with(lambda request: httpx.Response(429, headers={"retry-after": header}, json={}))
    with pytest.raises(ProviderRateLimited) as raised:
        await provider.generate(REQUEST, CREDENTIAL)
    assert raised.value.retry_after_seconds == expected


async def test_text_that_cannot_be_encoded_becomes_bad_request_without_echo() -> None:
    request = GenerateRequest(model="gpt-test", messages=[Message(role="user", content="a\ud800b")])
    with pytest.raises(ProviderBadRequest) as raised:
        await provider_with(lambda request: httpx.Response(200, json=completion())).generate(request, CREDENTIAL)
    assert str(raised.value).endswith("request contains text that cannot be encoded")
    assert "ud800" not in str(raised.value)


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


async def test_an_echoed_key_is_redacted_from_the_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text=f"invalid header: {request.headers['authorization']}")

    with pytest.raises(ProviderAuthError) as raised:
        await provider_with(handler).generate(REQUEST, CREDENTIAL)
    assert SECRET not in str(raised.value)
    assert "[redacted]" in str(raised.value)


@pytest.mark.parametrize("api_key", [f"{SECRET}\r\nX-Injected: 1", f"{SECRET}\u00e9"])
async def test_a_key_that_cannot_be_a_header_is_rejected_without_echoing_it(api_key: str) -> None:
    provider = provider_with(lambda request: httpx.Response(200, json=completion()))
    with pytest.raises(ProviderAuthError) as raised:
        await provider.generate(REQUEST, Credential(api_key=api_key))
    assert SECRET not in repr(raised.value)
    assert raised.value.__cause__ is None


async def test_a_response_that_trickles_past_the_deadline_becomes_provider_timeout() -> None:
    async def trickle() -> AsyncIterator[bytes]:
        for byte in json.dumps(completion()).encode():
            await asyncio.sleep(0.02)
            yield bytes([byte])

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=trickle())

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleProvider(
        name="openai", base_url="https://llm.test/v1", timeout_seconds=0.2, http_client=client
    )
    with pytest.raises(ProviderTimeout):
        await provider.generate(REQUEST, CREDENTIAL)


async def test_the_default_client_ignores_proxy_and_ca_environment_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HTTPS_PROXY", "http://proxy.invalid:3128")
    provider = OpenAICompatibleProvider(name="openai", base_url="https://llm.test/v1", timeout_seconds=5)
    assert not provider._client.trust_env  # noqa: SLF001
    await provider.aclose()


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


@pytest.mark.parametrize(
    "indices",
    [[0, 0], [0, 5], [1, 2], ["0", "1"]],
    ids=["duplicate", "gap", "shifted", "strings"],
)
async def test_mismatched_embedding_indices_become_provider_unavailable(indices: list[object]) -> None:
    body = {"data": [{"index": index, "embedding": [0.1]} for index in indices]}
    with pytest.raises(ProviderUnavailable):
        await provider_with(lambda request: httpx.Response(200, json=body)).embed(EMBED_REQUEST, CREDENTIAL)


async def test_health_reports_an_undecodable_response_instead_of_raising() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"not gzip", headers={"content-encoding": "gzip"})

    health = await provider_with(handler).health_check(CREDENTIAL)
    assert (health.healthy, health.detail) == (False, "ProviderUnavailable")


@pytest.mark.parametrize(
    "embeddings",
    [
        [[float("nan")], [0.1]],
        [["0.1"], [0.1]],
        [[True], [0.1]],
        [[], []],
        [[0.1, 0.2], [0.1]],
    ],
    ids=["nan", "numeric-string", "bool", "empty-vector", "mismatched-lengths"],
)
async def test_embedding_values_pgvector_could_not_store_are_rejected(embeddings: list[list[object]]) -> None:
    body = {"data": [{"index": index, "embedding": vector} for index, vector in enumerate(embeddings)]}
    # httpx refuses to encode NaN, but a real server can send it, so build the raw JSON here.
    raw = httpx.Response(200, content=json.dumps(body), headers={"content-type": "application/json"})
    with pytest.raises(ProviderUnavailable, match="malformed embeddings response"):
        await provider_with(lambda request: raw).embed(EMBED_REQUEST, CREDENTIAL)


async def test_an_absurdly_large_embedding_number_becomes_provider_unavailable() -> None:
    content = '{"data":[{"index":0,"embedding":[' + "9" * 400 + ']}],"usage":{"prompt_tokens":1}}'
    raw = httpx.Response(200, content=content, headers={"content-type": "application/json"})
    with pytest.raises(ProviderUnavailable, match="malformed embeddings response"):
        await provider_with(lambda request: raw).embed(EmbedRequest(model="embed-test", inputs=["only"]), CREDENTIAL)
