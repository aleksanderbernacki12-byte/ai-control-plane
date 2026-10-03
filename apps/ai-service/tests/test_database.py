from ai_service.database import PostgresProbe


async def test_probe_reports_false_when_the_database_is_unreachable() -> None:
    assert await PostgresProbe("postgres://user:password@127.0.0.1:1/db").ping() is False
