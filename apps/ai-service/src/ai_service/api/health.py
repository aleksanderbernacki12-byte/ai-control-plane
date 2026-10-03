from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel

from ai_service.database import DatabaseProbe, get_database_probe
from ai_service.security import require_service_token

router = APIRouter()

CheckState = Literal["up", "down"]


class HealthReport(BaseModel):
    status: Literal["ok", "degraded"]
    checks: dict[str, CheckState]


@router.get("/livez")
def livez() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/internal/health", dependencies=[Depends(require_service_token)])
async def health(response: Response, database: Annotated[DatabaseProbe, Depends(get_database_probe)]) -> HealthReport:
    checks: dict[str, CheckState] = {"database": "up" if await database.ping() else "down"}
    healthy = all(state == "up" for state in checks.values())
    if not healthy:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return HealthReport(status="ok" if healthy else "degraded", checks=checks)
