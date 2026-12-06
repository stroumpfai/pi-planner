"""The SSE routes open a stream only for a channel that exists (security audit #8).

A stream for an ID that names nothing would still hold one of the user's stream
slots and a channel entry, for events that can never come.
"""

import pytest

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize(
    "url", ["/api/v1/projects/no-such-project/events", "/api/v1/teams/no-such-team/events"]
)
async def test_a_stream_for_nothing_is_not_found(client, url):
    resp = await client.get(url)
    assert resp.status_code == 404


@pytest.mark.parametrize(
    "url",
    ["/api/v1/projects/p/events", "/api/v1/teams/t/events", "/api/v1/holiday-calendar-events"],
)
async def test_streams_need_a_signed_in_user(client, url):
    from httpx import ASGITransport, AsyncClient

    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as anon:
        assert (await anon.get(url)).status_code == 401
