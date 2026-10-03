from functools import lru_cache

from pydantic import Field, HttpUrl, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AI_SERVICE_", hide_input_in_errors=True)

    database_url: SecretStr
    internal_service_token: SecretStr = Field(min_length=32)
    openai_base_url: HttpUrl = HttpUrl("https://api.openai.com/v1")
    provider_timeout_seconds: float = Field(default=30, gt=0, le=600)
    enable_mock_provider: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
