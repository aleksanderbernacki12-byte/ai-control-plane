from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ai_service.config import get_settings
from ai_service.main import create_app


@pytest.fixture(autouse=True)
def fresh_settings() -> Iterator[None]:
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_a_misconfigured_service_fails_at_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AI_SERVICE_DATABASE_URL", raising=False)
    monkeypatch.delenv("AI_SERVICE_INTERNAL_SERVICE_TOKEN", raising=False)
    with pytest.raises(ValidationError), TestClient(create_app()):
        pass


def test_startup_builds_the_provider_registry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_SERVICE_DATABASE_URL", "postgres://unused")
    monkeypatch.setenv("AI_SERVICE_INTERNAL_SERVICE_TOKEN", "t" * 32)
    monkeypatch.setenv("AI_SERVICE_ENABLE_MOCK_PROVIDER", "true")
    app = create_app()
    with TestClient(app):
        assert app.state.providers.names() == ["mock", "openai"]
