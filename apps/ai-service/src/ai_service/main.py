from fastapi import FastAPI

from ai_service.api import health


def create_app() -> FastAPI:
    app = FastAPI(title="AI plane", version="0.1.0")
    app.include_router(health.router)
    return app


app = create_app()
