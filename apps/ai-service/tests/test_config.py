import pytest
from pydantic import ValidationError

from ai_service.config import Settings


def test_short_service_token_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Settings(database_url="postgres://unused", internal_service_token="too-short")


def test_settings_read_the_prefixed_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_SERVICE_DATABASE_URL", "postgres://ai_app:secret@postgres:5432/control_plane")
    monkeypatch.setenv("AI_SERVICE_INTERNAL_SERVICE_TOKEN", "t" * 32)
    settings = Settings()
    assert settings.database_url.get_secret_value().startswith("postgres://ai_app")
    assert settings.internal_service_token.get_secret_value() == "t" * 32
