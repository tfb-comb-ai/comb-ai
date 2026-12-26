from starlette.requests import Request

from apps.api.middleware import channel_of


def _request(path: str, **headers: str) -> Request:
    return Request(
        {
            "type": "http",
            "path": path,
            "headers": [(k.replace("_", "-").encode(), v.encode()) for k, v in headers.items()],
        }
    )


def test_渠道_助手_外部MCP_个人访问令牌_页面() -> None:
    assert channel_of(_request("/api/v1/mcp", x_shuzi_via="assistant")) == "assistant"
    assert channel_of(_request("/api/v1/mcp", authorization="Bearer pat_x")) == "mcp"
    assert channel_of(_request("/api/v1/query", authorization="Bearer pat_x")) == "api"
    assert channel_of(_request("/api/v1/query", authorization="Bearer eyJ")) == "web"
