from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import httpx
import pytest

from core.settings import get_settings
from modules.governance import signup


@pytest.fixture(autouse=True)
def _no_console(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:

    _console(monkeypatch, "")
    yield
    get_settings.cache_clear()


def _console(monkeypatch: pytest.MonkeyPatch, url: str) -> None:
    monkeypatch.setenv("CONSOLE_BASE_URL", url)
    get_settings.cache_clear()


def _answer(monkeypatch: pytest.MonkeyPatch, response: Any) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake_post(url: str, **kw: Any) -> httpx.Response:
        calls.append({"url": url, **kw})
        if isinstance(response, Exception):
            raise response
        return response

    monkeypatch.setattr(signup.httpx, "post", fake_post)
    return calls


def test_success_true_passes(monkeypatch: pytest.MonkeyPatch) -> None:

    calls = _answer(
        monkeypatch, httpx.Response(200, json={"success": True, "hostname": "x.example"})
    )
    assert signup._siteverify("s", "t", "1.2.3.4") is True
    assert calls[0]["url"] == signup.SITEVERIFY
    assert calls[0]["data"] == {"secret": "s", "response": "t", "remoteip": "1.2.3.4"}
    assert calls[0]["timeout"] == signup.SITEVERIFY_TIMEOUT


@pytest.mark.parametrize("body", [{"success": False}, {"success": "true"}, {}])
def test_anything_else_fails(monkeypatch: pytest.MonkeyPatch, body: dict[str, Any]) -> None:
    _answer(monkeypatch, httpx.Response(200, json=body))
    assert signup._siteverify("s", "t", "") is False


@pytest.mark.parametrize(
    "response",
    [
        httpx.ConnectError("unreachable"),
        httpx.ReadTimeout("slow"),
        httpx.Response(502, text="<html>bad gateway</html>"),
        httpx.Response(200, json=["not", "an", "object"]),
    ],
)
def test_unverifiable_raises(monkeypatch: pytest.MonkeyPatch, response: Any) -> None:
    _answer(monkeypatch, response)
    with pytest.raises((httpx.HTTPError, ValueError)):
        signup._siteverify("s", "t", "")


def test_hostname_must_match_console(monkeypatch: pytest.MonkeyPatch) -> None:
    _console(monkeypatch, "https://bi.example.com/")
    _answer(monkeypatch, httpx.Response(200, json={"success": True, "hostname": "evil.example"}))
    assert signup._siteverify("s", "t", "") is False
    _answer(monkeypatch, httpx.Response(200, json={"success": True}))
    assert signup._siteverify("s", "t", "") is False
    _answer(monkeypatch, httpx.Response(200, json={"success": True, "hostname": "bi.example.com"}))
    assert signup._siteverify("s", "t", "") is True


def test_test_secret_skips_hostname(monkeypatch: pytest.MonkeyPatch) -> None:

    _console(monkeypatch, "https://bi.example.com/")
    _answer(monkeypatch, httpx.Response(200, json={"success": True, "hostname": "example.com"}))
    assert signup._siteverify("1x0000000000000000000000000000000AA", "t", "") is True
