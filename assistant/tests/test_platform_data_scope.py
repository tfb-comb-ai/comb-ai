from __future__ import annotations

import asyncio
import json

import httpx

from shuzi_assistant.auth import Principal
from shuzi_assistant.platform import PlatformClient

ME = Principal(tenant_id="t", actor_id="u", role="member", display_name="", token="tok")


def ask(models: list[str], tables: list[str]):
    bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        bodies.append(body)
        out: dict = {"scopes": {m: "all" for m in body["model_ids"]}}
        if body.get("table_ids"):
            out["tables"] = {t: ("table:ok" if t != "t_no" else None) for t in body["table_ids"]}
        return httpx.Response(200, json=out)

    async def go():
        client = PlatformClient("http://platform", transport=httpx.MockTransport(handler))
        try:
            return await client.data_scope(ME, "space-1", models, tables)
        finally:
            await client.aclose()

    scopes, found = asyncio.run(go())
    return bodies, scopes, found


def test_only_tables_no_models():
    bodies, scopes, tables = ask([], ["t_ok", "t_no"])
    assert bodies == [{"model_ids": [], "table_ids": ["t_ok", "t_no"]}]
    assert scopes == {} and tables == {"t_ok": "table:ok", "t_no": None}


def test_no_tables_means_no_table_ids_field():
    bodies, scopes, tables = ask(["m1"], [])
    assert bodies == [{"model_ids": ["m1"]}]
    assert scopes == {"m1": "all"} and tables == {}


def test_models_and_tables_are_batched_by_fifty_each():
    models = [f"m{i}" for i in range(51)]
    tables = [f"t{i}" for i in range(120)]
    bodies, scopes, found = ask(models, tables)
    assert [len(b["model_ids"]) for b in bodies] == [50, 1, 0]
    assert [len(b.get("table_ids", [])) for b in bodies] == [50, 50, 20]
    assert set(scopes) == set(models) and set(found) == set(tables)
