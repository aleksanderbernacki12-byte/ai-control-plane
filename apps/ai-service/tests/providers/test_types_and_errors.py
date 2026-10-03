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
def test_each_error_says_whether_another_model_may_be_tried(error_type: type[ProviderError], retryable: bool) -> None:
    error = error_type("openai", "boom")
    assert error.retryable is retryable
    assert error.provider == "openai"
    assert str(error) == "openai: boom"


def test_rate_limit_keeps_the_retry_after_hint() -> None:
    assert ProviderRateLimited("openai", "slow down", retry_after_seconds=7.0).retry_after_seconds == 7.0


def test_an_empty_api_key_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Credential(api_key="")
