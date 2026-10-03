from typing import Annotated, Protocol

import asyncpg
from fastapi import Depends

from ai_service.config import Settings, get_settings

PING_TIMEOUT_SECONDS = 2


class DatabaseProbe(Protocol):
    async def ping(self) -> bool: ...


class PostgresProbe:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url

    async def ping(self) -> bool:
        try:
            connection = await asyncpg.connect(self._database_url, timeout=PING_TIMEOUT_SECONDS)
            try:
                return bool(await connection.fetchval("select 1", timeout=PING_TIMEOUT_SECONDS) == 1)
            finally:
                await connection.close(timeout=PING_TIMEOUT_SECONDS)
        except OSError, TimeoutError, asyncpg.PostgresError:
            return False


def get_database_probe(settings: Annotated[Settings, Depends(get_settings)]) -> DatabaseProbe:
    return PostgresProbe(settings.database_url.get_secret_value())
