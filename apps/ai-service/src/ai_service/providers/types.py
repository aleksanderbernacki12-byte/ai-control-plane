from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr

Role = Literal["system", "user", "assistant"]
FinishReason = Literal["stop", "length", "content_filter", "other"]


class FrozenModel(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class Message(FrozenModel):
    role: Role
    content: str


class GenerateRequest(FrozenModel):
    model: str = Field(min_length=1)
    messages: list[Message] = Field(min_length=1)
    max_output_tokens: int | None = Field(default=None, gt=0)


class GenerateResult(FrozenModel):
    text: str
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    finish_reason: FinishReason
    provider_request_id: str | None
    latency_ms: float = Field(ge=0)


class EmbedRequest(FrozenModel):
    model: str = Field(min_length=1)
    inputs: list[str] = Field(min_length=1)


class EmbedResult(FrozenModel):
    vectors: list[list[float]]
    input_tokens: int = Field(ge=0)
    latency_ms: float = Field(ge=0)


class ProviderHealth(FrozenModel):
    healthy: bool
    latency_ms: float = Field(ge=0)
    detail: str | None = None


class Credential(FrozenModel):
    # Only the customer's secret, never a base URL, so a customer cannot point the AI plane
    # at internal addresses (ADR 0009).
    api_key: SecretStr = Field(min_length=1)
