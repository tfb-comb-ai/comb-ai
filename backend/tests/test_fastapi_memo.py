from __future__ import annotations

import sys
from typing import Annotated

import pytest
from fastapi import APIRouter, Depends, FastAPI, HTTPException
from fastapi.dependencies import utils
from fastapi.testclient import TestClient


def who() -> str:
    return "原来的"


def nested(name: Annotated[str, Depends(who)]) -> str:
    return name


router = APIRouter()


@router.get("/direct")
def direct(name: Annotated[str, Depends(who)]) -> str:
    return name


@router.get("/deep")
def deep(name: Annotated[str, Depends(nested)]) -> str:
    return name


def ask(app: FastAPI | None = None, path: str = "/direct") -> str:
    if app is None:
        app = FastAPI()
        app.include_router(router)
    response = TestClient(app).get(path)
    assert response.status_code == 200, response.text
    return response.json()


def test_second_app_does_not_parse_again(monkeypatch: pytest.MonkeyPatch) -> None:
    ask()
    parsed: list[object] = []
    original = utils.get_typed_signature

    def counting(call):  # type: ignore[no-untyped-def]
        parsed.append(call)
        return original(call)

    monkeypatch.setattr(utils, "get_typed_signature", counting)
    assert ask() == "原来的"
    assert parsed == []


def test_dependency_overrides_stay_in_their_app() -> None:
    ask()
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[who] = lambda: "覆盖的"
    assert ask(app) == ask(app, "/deep") == "覆盖的"
    assert ask() == ask(path="/deep") == "原来的"


def test_routes_and_route_dependencies_stay_in_their_app() -> None:
    def deny() -> None:
        raise HTTPException(403)

    guarded = FastAPI()
    guarded.include_router(router, dependencies=[Depends(deny)])
    guarded.add_api_route("/extra", lambda: "只在这个应用里")
    client = TestClient(guarded)
    assert client.get("/direct").status_code == 403
    assert client.get("/extra").json() == "只在这个应用里"

    plain = FastAPI()
    plain.include_router(router)
    assert ask(plain) == "原来的"
    assert TestClient(plain).get("/extra").status_code == 404


@pytest.mark.parametrize("path", ["/direct", "/deep"])
def test_monkeypatched_dependency_takes_effect(monkeypatch: pytest.MonkeyPatch, path: str) -> None:
    assert ask(path=path) == "原来的"
    with monkeypatch.context() as patch:
        patch.setattr(sys.modules[__name__], "who", lambda: "换掉的")
        assert ask(path=path) == "换掉的"
    assert ask(path=path) == "原来的"
