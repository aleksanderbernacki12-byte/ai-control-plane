from httpx import ASGITransport, AsyncClient

from ai_service.config import Settings, get_settings
from ai_service.database import get_database_probe
from ai_service.main import create_app

TOKEN = "t" * 32


class FakeProbe:
    def __init__(self, healthy: bool) -> None:
        self.healthy = healthy
        self.calls = 0

    async def ping(self) -> bool:
        self.calls += 1
        return self.healthy


def client_for(healthy: bool = True, probe: FakeProbe | None = None) -> AsyncClient:
    probe = probe or FakeProbe(healthy)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        database_url="postgres://unused", internal_service_token=TOKEN
    )
    app.dependency_overrides[get_database_probe] = lambda: probe
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def test_livez_needs_no_token() -> None:
    async with client_for() as client:
        response = await client.get("/livez")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_health_rejects_a_missing_token() -> None:
    async with client_for() as client:
        response = await client.get("/internal/health")
    assert response.status_code == 401


async def test_health_rejects_a_wrong_token() -> None:
    async with client_for() as client:
        response = await client.get("/internal/health", headers={"Authorization": "Bearer " + "x" * 32})
    assert response.status_code == 401


async def test_health_reports_the_database_up() -> None:
    async with client_for(healthy=True) as client:
        response = await client.get("/internal/health", headers={"Authorization": f"Bearer {TOKEN}"})
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "checks": {"database": "up"}}


async def test_health_reports_the_database_down_as_503() -> None:
    async with client_for(healthy=False) as client:
        response = await client.get("/internal/health", headers={"Authorization": f"Bearer {TOKEN}"})
    assert response.status_code == 503
    assert response.json() == {"status": "degraded", "checks": {"database": "down"}}


async def test_unauthenticated_request_never_calls_the_probe() -> None:
    probe = FakeProbe(healthy=True)
    async with client_for(probe=probe) as client:
        response = await client.get("/internal/health")
    assert response.status_code == 401
    assert probe.calls == 0
