from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from ai_service.api import health
from ai_service.config import get_settings
from ai_service.providers.registry import build_registry


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Reading the settings here makes a misconfigured service fail at boot instead of passing /livez.
    registry = build_registry(get_settings())
    app.state.providers = registry
    try:
        yield
    finally:
        await registry.aclose()


def create_app() -> FastAPI:
    app = FastAPI(title="AI plane", version="0.1.0", lifespan=lifespan)
    app.include_router(health.router)
    return app


app = create_app()
