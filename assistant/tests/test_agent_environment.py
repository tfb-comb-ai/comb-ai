from dataclasses import replace

from fastapi import FastAPI, Request
from pydantic_ai import Agent
from starlette.requests import Request as RawRequest

from shuzi_assistant.agent import make_model
from shuzi_assistant.auth import Principal
from tests.support.servers import serve


async def test_llm_gateway_receives_each_runs_environment_and_bearer():
    app = FastAPI()
    seen: list[tuple[str | None, str | None]] = []

    @app.post("/api/v1/ai/llm/v1/chat/completions")
    async def completions(request: Request) -> dict:
        seen.append(
            (request.headers.get("authorization"), request.headers.get("x-shuzi-environment"))
        )
        return {
            "id": "reply",
            "object": "chat.completion",
            "created": 1,
            "model": "test-model",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "ok"},
                    "finish_reason": "stop",
                }
            ],
        }

    principal = Principal("default", "u1", "viewer", "u1", "token")
    with serve(app) as url:
        for environment in (None, "test-one", "test-two"):
            model = make_model(url, replace(principal, environment_id=environment), "test-model")
            assert (await Agent(model).run("hello")).output == "ok"
    assert seen == [
        ("Bearer token", None),
        ("Bearer token", "test-one"),
        ("Bearer token", "test-two"),
    ]


def _request(headers: dict[str, str], client: tuple[str, int] | None = ("10.0.0.9", 1)):
    raw = [(k.lower().encode(), v.encode()) for k, v in headers.items()]
    return RawRequest({"type": "http", "headers": raw, "client": client})


def test_in_chat_picks_browser_ip_and_session():
    p = Principal("default", "u1", "viewer", "u1", "token")

    assert p.llm_headers == {"Authorization": "Bearer token"}
    xff = p.in_chat(_request({"X-Forwarded-For": "203.0.113.7, 10.0.0.1"}), "s1")
    assert xff.llm_headers == {
        "Authorization": "Bearer token",
        "X-Shuzi-Session": "s1",
        "X-Shuzi-Client-IP": "203.0.113.7",
    }
    assert xff.platform_headers == {"Authorization": "Bearer token"}
    assert p.in_chat(_request({"X-Real-IP": "198.51.100.2"}), "s1").client_ip == "198.51.100.2"
    assert p.in_chat(_request({}), "s1").client_ip == "10.0.0.9"
    assert p.in_chat(_request({}, client=None), "s1").client_ip is None


async def test_llm_gateway_receives_chat_headers():
    app = FastAPI()
    seen: list[tuple[str | None, str | None]] = []

    @app.post("/api/v1/ai/llm/v1/chat/completions")
    async def completions(request: Request) -> dict:
        seen.append(
            (request.headers.get("x-shuzi-session"), request.headers.get("x-shuzi-client-ip"))
        )
        return {
            "id": "reply",
            "object": "chat.completion",
            "created": 1,
            "model": "test-model",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "ok"},
                    "finish_reason": "stop",
                }
            ],
        }

    principal = Principal("default", "u1", "viewer", "u1", "token")
    with serve(app) as url:
        for p in (principal, replace(principal, chat_session="s1", client_ip="203.0.113.7")):
            assert (await Agent(make_model(url, p, "test-model")).run("hello")).output == "ok"
    assert seen == [(None, None), ("s1", "203.0.113.7")]
