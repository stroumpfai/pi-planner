"""The MCP server as a client meets it: the composed app, over HTTP, with auth.

Every other suite tests a part on its own: the tool functions called directly,
the OAuth provider's methods, ScopeHintMiddleware around a fake app. Here the
parts run together, as main() serves them: build_auth() with OAuth on,
FastMCP's Streamable HTTP app at "/", our middleware around it, and MCP
JSON-RPC from a client holding an API key or an OAuth token. That is the layer
a fastmcp/mcp SDK upgrade changes, so it is where these tests pin behaviour
(plan-mcp-update.md §3).

The backend is respx-mocked; the app runs in-process over httpx.ASGITransport.
"""

from __future__ import annotations

import base64
import hashlib
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from unittest.mock import MagicMock
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
import respx
from fastmcp.server.auth import MultiAuth

import mcp_server.server as server
from mcp_server import auth as auth_module
from mcp_server.auth import APIKeyAuthProvider, clear_verify_cache
from mcp_server.config import settings
from mcp_server.oauth_provider import PiPlannerOAuthProvider, ScopeHintMiddleware

OAUTH_BASE = "https://mcp.example.test"
REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback"
ACCEPT = "application/json, text/event-stream"
PROTOCOL_VERSION = "2025-06-18"
TOOL_COUNT = 112

# API keys the mocked backend knows: raw key → (key_id, username, role).
KEYS = {
    "kid_ed.secret": ("kid_ed", "erin", "editor"),
    "kid_rd.secret": ("kid_rd", "rhea", "reader"),
}


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def clean_rate_limiter():
    """Failed-auth counts are per process; one test's failures must not throttle the next."""
    auth_module._failed_auth.clear()
    yield
    auth_module._failed_auth.clear()


@pytest.fixture
def oauth_config(tmp_path):
    return settings.model_copy(
        update={"oauth_base_url": OAUTH_BASE, "oauth_token_storage": str(tmp_path / "tokens.json")}
    )


@pytest.fixture
def revoked() -> set[str]:
    """key_ids the mocked backend has revoked; a test adds to it."""
    return set()


@pytest.fixture
def backend(revoked):
    """The mocked backend, answering the MCP server's key checks from KEYS.

    Its own router rather than conftest's mock_backend: a test here uses only
    some of these routes, and that one fails on any route left uncalled.
    """

    def verify(request: httpx.Request) -> httpx.Response:
        found = KEYS.get(json.loads(request.content)["token"])
        if not found or found[0] in revoked:
            return httpx.Response(401, json={"error": "INVALID_API_KEY"})
        key_id, username, role = found
        return httpx.Response(200, json={"key_id": key_id, "username": username, "role": role})

    def check(request: httpx.Request) -> httpx.Response:
        key_id = json.loads(request.content)["key_id"]
        found = next((v for v in KEYS.values() if v[0] == key_id), None)
        if not found or key_id in revoked:
            return httpx.Response(401, json={"error": "INVALID_API_KEY"})
        return httpx.Response(200, json={"key_id": found[0], "username": found[1], "role": found[2]})

    with respx.mock(base_url="http://test-backend", assert_all_called=False) as mock:
        mock.post("/api/v1/api-keys/admin/verify").mock(side_effect=verify)
        mock.post("/api/v1/api-keys/admin/check").mock(side_effect=check)
        yield mock


@pytest.fixture
def serve(monkeypatch, oauth_config, backend):
    """Start the real Streamable HTTP app, OAuth on, as main() serves it.

    A context manager the test enters itself (`async with serve() as http:`),
    not an async fixture: the app's lifespan holds an anyio task group, which
    must be left from the task that entered it.
    """
    monkeypatch.setattr(settings, "oauth_base_url", OAUTH_BASE)  # the lifespan's startup log reads it
    monkeypatch.setattr(server.mcp, "auth", server.build_auth(oauth_config))

    @asynccontextmanager
    async def running() -> AsyncIterator[httpx.AsyncClient]:
        app = server.mcp.http_app(
            transport="streamable-http", path=server.HTTP_PATH, middleware=server.http_middleware()
        )
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=OAUTH_BASE, follow_redirects=False
            ) as client:
                yield client

    return running


# ---------------------------------------------------------------------------
# MCP over HTTP: a minimal client, so what goes on the wire is in the test
# ---------------------------------------------------------------------------


def _message(response: httpx.Response) -> dict:
    """The JSON-RPC message in a response, whether sent as JSON or as one SSE event."""
    if response.headers.get("content-type", "").startswith("text/event-stream"):
        data = [line[5:].strip() for line in response.text.splitlines() if line.startswith("data:")]
        return json.loads(data[-1])
    return response.json()


async def _post(client: httpx.AsyncClient, token: str, payload: dict, session: str | None = None) -> httpx.Response:
    headers = {"accept": ACCEPT, "authorization": f"Bearer {token}", "mcp-protocol-version": PROTOCOL_VERSION}
    if session:
        headers["mcp-session-id"] = session
    return await client.post(server.HTTP_PATH, json=payload, headers=headers)


async def _open_session(client: httpx.AsyncClient, token: str) -> str:
    r = await _post(client, token, {
        "jsonrpc": "2.0", "id": 0, "method": "initialize",
        "params": {"protocolVersion": PROTOCOL_VERSION, "capabilities": {},
                   "clientInfo": {"name": "pi-planner-tests", "version": "0"}},
    })
    assert r.status_code == 200, r.text
    assert _message(r)["result"]["serverInfo"]["name"] == "pi-planner"
    session = r.headers["mcp-session-id"]
    r = await _post(client, token, {"jsonrpc": "2.0", "method": "notifications/initialized"}, session)
    assert r.status_code == 202, r.text
    return session


async def _request(client: httpx.AsyncClient, token: str, session: str, method: str, params: dict) -> dict:
    r = await _post(client, token, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, session)
    assert r.status_code == 200, r.text
    message = _message(r)
    assert "error" not in message, message
    return message["result"]


# ---------------------------------------------------------------------------
# 1.1 Wiring: what build_auth() and main() put together
# ---------------------------------------------------------------------------


def test_build_auth_without_oauth_is_api_keys_only():
    assert isinstance(server.build_auth(settings.model_copy(update={"oauth_base_url": ""})), APIKeyAuthProvider)


def test_build_auth_with_oauth_tries_oauth_then_api_keys(oauth_config):
    composed = server.build_auth(oauth_config)
    assert isinstance(composed, MultiAuth)
    assert isinstance(composed.server, PiPlannerOAuthProvider)
    assert [type(v) for v in composed.verifiers] == [APIKeyAuthProvider]


def test_main_serves_streamable_http_at_root_behind_the_scope_hint(monkeypatch):
    run = MagicMock()
    monkeypatch.setattr(server.mcp, "run", run)
    server.main()
    kwargs = run.call_args.kwargs
    assert kwargs["transport"] == "streamable-http"
    assert kwargs["path"] == "/"
    assert kwargs["port"] == settings.port
    assert [m.cls for m in kwargs["middleware"]] == [ScopeHintMiddleware]
    assert kwargs["middleware"][0].kwargs == {"scopes": ["editor"]}
    # In-flight tool calls get 8s to finish on shutdown, inside Docker's 10s stop timeout.
    assert kwargs["uvicorn_config"] == {"timeout_graceful_shutdown": 8}


# ---------------------------------------------------------------------------
# 1.2 The auth challenge and discovery, through the composed app
# ---------------------------------------------------------------------------


async def test_unauthenticated_request_is_challenged_with_metadata_and_scope(serve):
    async with serve() as http:
        r = await http.post(server.HTTP_PATH, json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
                            headers={"accept": ACCEPT})
        assert r.status_code == 401
        challenge = r.headers["www-authenticate"]
        assert challenge.startswith("Bearer ")
        assert f'resource_metadata="{OAUTH_BASE}/.well-known/oauth-protected-resource"' in challenge
        # The scope access needs. fastmcp 4 writes it from required_scopes; until 3.x it
        # came from ScopeHintMiddleware as "admin editor" (plan-mcp-update.md §2.3, decision (a)).
        assert 'scope="editor"' in challenge
        assert "admin" not in challenge


async def test_unknown_bearer_is_an_invalid_token(serve):
    async with serve() as http:
        r = await _post(http, "kid_nobody.secret", {"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert r.status_code == 401
        assert 'error="invalid_token"' in r.headers["www-authenticate"]


async def test_reader_key_is_refused_for_insufficient_scope(serve):
    async with serve() as http:
        r = await _post(http, "kid_rd.secret", {"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert r.status_code == 403
        challenge = r.headers["www-authenticate"]
        assert 'error="insufficient_scope"' in challenge
        assert "scope=" in challenge


async def test_discovery_documents_describe_this_server(serve):
    async with serve() as http:
        r = await http.get("/.well-known/oauth-authorization-server")
        assert r.status_code == 200
        metadata = r.json()
        assert metadata["issuer"].rstrip("/") == OAUTH_BASE
        for endpoint in ("authorization_endpoint", "token_endpoint", "registration_endpoint"):
            assert metadata[endpoint].startswith(OAUTH_BASE)
        assert set(metadata["scopes_supported"]) == {"admin", "editor"}

        r = await http.get("/.well-known/oauth-protected-resource")
        assert r.status_code == 200
        resource = r.json()
        assert resource["resource"].rstrip("/") == OAUTH_BASE
        assert [a.rstrip("/") for a in resource["authorization_servers"]] == [OAUTH_BASE]


# ---------------------------------------------------------------------------
# 1.3 A whole MCP conversation with an API key
# ---------------------------------------------------------------------------


async def test_api_key_client_lists_and_calls_tools_as_its_user(serve, backend):
    async with serve() as http:
        backend.get("/api/v1/projects/").mock(
            return_value=httpx.Response(200, json={"data": [{"system_id": "p1", "name": "Alpha"}]})
        )
        session = await _open_session(http, "kid_ed.secret")

        tools = (await _request(http, "kid_ed.secret", session, "tools/list", {}))["tools"]
        assert len(tools) == TOOL_COUNT
        assert "read_list_projects" in {t["name"] for t in tools}

        result = await _request(http, "kid_ed.secret", session, "tools/call",
                                {"name": "read_list_projects", "arguments": {}})
        assert result["isError"] is False
        assert "Alpha" in result["content"][0]["text"]

        # The backend learns who acts, from the verified key, never from the client.
        sent = backend.routes[-1].calls.last.request
        assert sent.headers["X-MCP-Actor"] == "erin"
        assert sent.headers["X-MCP-Key-Id"] == "kid_ed"
        assert sent.headers["Authorization"].startswith("Bearer ")


async def test_invalid_tool_arguments_come_back_as_a_tool_error(serve):
    async with serve() as http:
        session = await _open_session(http, "kid_ed.secret")
        result = await _request(http, "kid_ed.secret", session, "tools/call",
                                {"name": "features_create_feature", "arguments": {"project_id": "not-a-uuid", "title": "x"}})
        assert result["isError"] is True
        assert "validation error" in result["content"][0]["text"]


async def test_health_resource_reads_through_the_protocol(serve, backend):
    async with serve() as http:
        backend.get("/health").mock(return_value=httpx.Response(200, json={"status": "healthy"}))
        session = await _open_session(http, "kid_ed.secret")
        result = await _request(http, "kid_ed.secret", session, "resources/read", {"uri": "health://status"})
        assert json.loads(result["contents"][0]["text"]) == {"status": "healthy", "mcp": "healthy", "backend": "healthy"}


@pytest.mark.parametrize(
    ("answer", "expected"),
    [
        (httpx.Response(200, json={"status": "healthy"}), "healthy"),
        (httpx.Response(503, json={"status": "degraded"}), "degraded"),
        (httpx.Response(500), "unhealthy"),
        (httpx.ConnectError("refused"), "unhealthy"),
    ],
)
async def test_health_follows_the_backend(mock_backend, mock_http_client, answer, expected):
    route = mock_backend.get("/health")
    if isinstance(answer, Exception):
        route.mock(side_effect=answer)
    else:
        route.mock(return_value=answer)
    status = json.loads(await server.health_check(ctx=MagicMock()))
    assert status["status"] == expected
    assert status["backend"] == expected
    assert status["mcp"] == "healthy"


# ---------------------------------------------------------------------------
# 1.4 OAuth end to end over HTTP: register → consent → token → MCP → revoke
# ---------------------------------------------------------------------------


def _pkce() -> tuple[str, str]:
    verifier = base64.urlsafe_b64encode(hashlib.sha256(b"pi-planner-tests").digest()).rstrip(b"=").decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


async def _oauth_tokens(http: httpx.AsyncClient, api_key: str) -> tuple[str, dict]:
    """What Claude.ai does to connect: returns (client_id, token response)."""
    r = await http.post("/register", json={
        "client_name": "Claude", "redirect_uris": [REDIRECT_URI],
        "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
        "token_endpoint_auth_method": "none", "scope": "editor",
    })
    assert r.status_code == 201, r.text
    client_id = r.json()["client_id"]

    verifier, challenge = _pkce()
    r = await http.get("/authorize", params={
        "response_type": "code", "client_id": client_id, "redirect_uri": REDIRECT_URI,
        "code_challenge": challenge, "code_challenge_method": "S256", "state": "st8", "scope": "editor",
    })
    assert r.status_code == 302, r.text
    consent = urlparse(r.headers["location"])
    assert consent.path == "/authorize/consent"
    nonce = parse_qs(consent.query)["nonce"][0]

    r = await http.get("/authorize/consent", params={"nonce": nonce})
    assert r.status_code == 200
    assert "<form" in r.text
    r = await http.post("/authorize/consent", data={"nonce": nonce, "api_key": api_key})
    assert r.status_code == 302, r.text
    back = urlparse(r.headers["location"])
    assert f"{back.scheme}://{back.netloc}{back.path}" == REDIRECT_URI
    query = parse_qs(back.query)
    assert query["state"] == ["st8"]

    r = await http.post("/token", data={
        "grant_type": "authorization_code", "code": query["code"][0], "redirect_uri": REDIRECT_URI,
        "client_id": client_id, "code_verifier": verifier,
    })
    assert r.status_code == 200, r.text
    return client_id, r.json()


async def test_oauth_token_works_on_the_mcp_endpoint_until_its_key_is_revoked(serve, backend, revoked):
    async with serve() as http:
        backend.get("/api/v1/projects/").mock(return_value=httpx.Response(200, json={"data": []}))
        client_id, tokens = await _oauth_tokens(http, "kid_ed.secret")
        access, refresh = tokens["access_token"], tokens["refresh_token"]

        session = await _open_session(http, access)
        result = await _request(http, access, session, "tools/call", {"name": "read_list_projects", "arguments": {}})
        assert result["isError"] is False
        sent = backend.routes[-1].calls.last.request
        assert sent.headers["X-MCP-Actor"] == "erin"
        assert sent.headers["X-MCP-Key-Id"] == "kid_ed"

        # Revoking the API key pasted at consent ends the grant (audit finding #2):
        # the access token stops working and the refresh token can't mint another.
        revoked.add("kid_ed")
        clear_verify_cache()
        r = await _post(http, access, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, session)
        assert r.status_code == 401

        # The refused access token took the whole grant with it, refresh token included.
        # The SDK answers invalid_grant with 401 (RFC 6749 says 400): the refusal is
        # the contract, the status code is the SDK's.
        r = await http.post("/token", data={"grant_type": "refresh_token", "refresh_token": refresh, "client_id": client_id})
        assert r.status_code in (400, 401)
        assert r.json()["error"] == "invalid_grant"
        # A refusal the framework sends without a challenge gets the same scope.
        assert 'scope="editor"' in r.headers["www-authenticate"]


async def test_oauth_refresh_rotates_to_a_working_token(serve, backend):
    async with serve() as http:
        client_id, tokens = await _oauth_tokens(http, "kid_ed.secret")
        r = await http.post("/token", data={
            "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id,
        })
        assert r.status_code == 200, r.text
        rotated = r.json()
        assert rotated["access_token"] != tokens["access_token"]
        assert rotated["refresh_token"] != tokens["refresh_token"]
        await _open_session(http, rotated["access_token"])

