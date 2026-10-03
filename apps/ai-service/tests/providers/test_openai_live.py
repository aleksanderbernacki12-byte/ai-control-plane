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
