from __future__ import annotations

import io
import json
import shutil
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient

from core.settings import get_settings
from modules.governance import agent_skills, ai_clients
from modules.governance.tokens import issue_token
from tests.editions import MULTI_TENANT

BASE = "https://shuzi.example.com"
MCP = f"{BASE}/api/v1/mcp"
SKILLS = [
    "shuzi-analyze",
    "shuzi-edit-model",
    "shuzi-edit-report",
    "shuzi-explore-model",
    "shuzi-find-report",
    "shuzi-run-query",
    "shuzi-start",
]


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("CONSOLE_BASE_URL", BASE)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def unconfigured(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("CONSOLE_BASE_URL", "")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _zip(data: bytes) -> dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


def test_claude_code_package_is_a_local_marketplace(configured: None) -> None:
    name, data = ai_clients.package("claude-code", BASE)
    version = ai_clients.version()
    assert name == f"shuzi-claude-code-{version}.zip"
    files = _zip(data)
    top = "shuzi-claude-code/"
    market = json.loads(files[top + ".claude-plugin/marketplace.json"])
    assert market["name"] == "shuzi" and market["owner"]["name"]
    assert market["plugins"] == [
        {
            "name": "shuzi",
            "source": "./plugins/shuzi",
            "version": version,
            "description": ai_clients.DESCRIPTION,
        }
    ]
    plugin = top + "plugins/shuzi/"
    manifest = json.loads(files[plugin + ".claude-plugin/plugin.json"])
    assert manifest["name"] == "shuzi" and manifest["version"] == version
    assert manifest["displayName"] == ai_clients.TITLE
    assert manifest["homepage"] == BASE and manifest["icon"] == "./logo.png"
    assert files[plugin + "logo.png"] == agent_skills.LOGO.read_bytes()

    assert json.loads(files[plugin + ".mcp.json"]) == {
        "mcpServers": {"shuzi": {"type": "http", "url": MCP}}
    }
    for skill in SKILLS:
        assert files[plugin + f"skills/{skill}/SKILL.md"].startswith(
            b"---\nname: " + skill.encode()
        )
    readme = files[top + "README.md"].decode()
    assert "/plugin marketplace add ./shuzi-claude-code" in readme
    assert "/plugin install shuzi@shuzi" in readme and "headers" in readme
    assert "只给 AI 客户端（MCP）" in readme
    assert all(n.startswith(top) for n in files)


def test_claude_skill_zips_have_the_skill_folder_at_the_top(configured: None) -> None:
    _name, data = ai_clients.package("claude", BASE)
    files = _zip(data)
    top = "shuzi-claude/"
    assert files[top + "logo.png"] == agent_skills.LOGO.read_bytes()
    for skill in SKILLS:
        inner = _zip(files[top + f"skills/{skill}.zip"])
        assert f"{skill}/SKILL.md" in inner
        assert all(n.startswith(f"{skill}/") for n in inner)
    guide = files[top + "README.md"].decode()
    assert MCP in guide
    assert "Add custom connector" in guide and "Customize → Skills" in guide


def test_doubao_package_is_a_plugin_pointing_at_this_deployment(configured: None) -> None:

    import struct

    _name, data = ai_clients.package("doubao", BASE)
    files = _zip(data)
    plugin = json.loads(files["plugin.json"])
    assert (
        plugin["name"] == "comb-ai"
        and plugin["extensions"]["com.doubao"]["displayName"]["zh"] == "梳子 AI"
    )

    assert plugin["version"] == ai_clients.version().split("+")[0]
    assert len(plugin["version"].split(".")) == 3

    assert len(data) <= 16 << 20 and sum(map(len, files.values())) <= 16 << 20
    assert max(map(len, files.values())) <= 2 << 20 and len(files) <= 1024 and len(SKILLS) <= 10

    assert json.loads(files["mcp.json"]) == {
        "mcpServers": {"comb-ai": {"type": "streamable-http", "url": MCP}}
    }
    assert set(plugin["extensions"]["com.doubao"]["mcpServers"]) == {"comb-ai"}
    icon = files["com.doubao/assets/icon.png"]
    assert struct.unpack(">II", icon[16:24]) == (512, 512) and len(icon) <= 500 * 1024
    display = agent_skills.display()
    assert set(display) == set(SKILLS)
    for skill in SKILLS:
        text = files[f"skills/{skill}/SKILL.md"].decode()
        meta = yaml.safe_load(text.split("---")[1])["metadata"]
        assert meta["display_name"] == display[skill]["display_name"]
        assert len(meta["display_name"]) <= 128 and len(meta["display_description"]) <= 1024
        assert meta["version"]
    assert not any(n.startswith("com.doubao/auth") for n in files)
    assert "pat_" not in data.decode("latin-1")


def test_packages_are_byte_for_byte_reproducible(configured: None) -> None:
    for client in ai_clients.PACKAGE_KINDS:
        assert ai_clients.package(client, BASE) == ai_clients.package(client, BASE), client


def _copy_skills(tmp: Path) -> Path:
    root = tmp / "agent_skills"
    shutil.copytree(agent_skills.ROOT, root)
    return root


def test_version_follows_skill_content(
    configured: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = _copy_skills(tmp_path)
    monkeypatch.setattr(agent_skills, "ROOT", root)
    monkeypatch.setenv("SHUZI_VERSION", "v1.2.13")
    get_settings.cache_clear()
    before = ai_clients.version()
    assert before.startswith("1.2.13+") and len(before.split("+")[1]) == 8
    assert ai_clients.version() == before, "技能没变版本不变"
    skill = root / "shuzi-run-query" / "SKILL.md"
    skill.write_text(skill.read_text("utf-8") + "\n多一行\n", "utf-8")
    assert ai_clients.version() != before, "技能内容变了版本要变"

    monkeypatch.setenv("SHUZI_VERSION", "v1.2.22+15")
    get_settings.cache_clear()
    assert ai_clients.version().startswith("1.2.22+") and ai_clients.version().count("+") == 1
    monkeypatch.setenv("SHUZI_VERSION", "")
    get_settings.cache_clear()
    assert ai_clients.version().startswith("0.0.0+")


def test_each_skill_has_a_version_that_follows_its_content(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    root = _copy_skills(tmp_path)
    before = {s.name: s.version for s in agent_skills.skills(root)}
    assert all(len(v) == 8 for v in before.values())
    assert {s.name: s.version for s in agent_skills.skills(root)} == before
    skill = root / "shuzi-run-query" / "SKILL.md"
    skill.write_text(skill.read_text("utf-8") + "\n多一行\n", "utf-8")
    after = {s.name: s.version for s in agent_skills.skills(root)}
    assert after["shuzi-run-query"] != before["shuzi-run-query"]
    assert {k: v for k, v in after.items() if k != "shuzi-run-query"} == {
        k: v for k, v in before.items() if k != "shuzi-run-query"
    }

    import datetime

    assert agent_skills.stamp(root, datetime.date(2030, 1, 2)) == ["shuzi-run-query"]
    stamped = {s.name: s for s in agent_skills.skills(root)}
    assert stamped["shuzi-run-query"].updated == "2030-01-02"
    assert (
        stamped["shuzi-find-report"].updated
        == agent_skills.recorded()["shuzi-find-report"]["updated"]
    )

    monkeypatch.setattr(agent_skills, "ROOT", root)
    inner = _zip(agent_skills.skill_zip(root / "shuzi-run-query"))["shuzi-run-query/SKILL.md"]
    head = inner.decode().split("\n---\n", 1)[0]
    assert head.endswith(f'metadata:\n  version: "{after["shuzi-run-query"]}"')
    assert (
        inner.decode().split("\n---\n", 1)[1] == skill.read_text("utf-8").split("\n---\n", 1)[1]
    ), "正文不动"
    skill.write_text(skill.read_text("utf-8").replace("---\n", "---\nmetadata:\n", 1), "utf-8")
    with pytest.raises(agent_skills.SkillError, match="metadata"):
        agent_skills.skills(root)


def test_recorded_skill_versions_match_the_content() -> None:

    stale = [s.name for s in agent_skills.skills() if s.updated is None]
    assert not stale, f"改了技能请跑 python scripts/build_agent_skills.py --stamp：{stale}"
    assert set(agent_skills.recorded()) == {s.name for s in agent_skills.skills()}


def test_claude_package_rejects_descriptions_over_200(
    configured: None, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    assert all(len(s.description) <= 200 for s in agent_skills.skills())
    root = _copy_skills(tmp_path)
    skill = root / "shuzi-run-query" / "SKILL.md"
    text = skill.read_text("utf-8")
    skill.write_text(text.replace("description: ", "description: " + "长" * 200, 1), "utf-8")
    monkeypatch.setattr(agent_skills, "ROOT", root)
    with pytest.raises(agent_skills.SkillError, match="200"):
        ai_clients.package("claude", BASE)

    ai_clients.package("doubao", BASE)


def test_server_identity_only_with_a_configured_base(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CONSOLE_BASE_URL", "")
    get_settings.cache_clear()
    try:
        assert ai_clients.server_identity() is None
        monkeypatch.setenv("CONSOLE_BASE_URL", BASE + "/console")
        get_settings.cache_clear()
        assert ai_clients.server_identity() == {
            "title": "梳子 AI",
            "websiteUrl": BASE,
            "icons": [
                {
                    "src": f"{BASE}/api/v1/integrations/ai-clients/logo.png",
                    "mimeType": "image/png",
                    "sizes": ["256x256"],
                }
            ],
        }
    finally:
        get_settings.cache_clear()


def test_logo_is_a_256_png() -> None:
    data = agent_skills.LOGO.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    assert int.from_bytes(data[16:20], "big") == 256 and int.from_bytes(data[20:24], "big") == 256


def _client() -> TestClient:
    from apps.api.main import create_app

    return TestClient(create_app(), raise_server_exceptions=False)


def _auth(tenant: str = "default") -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id="viewer", role="viewer", tenant_id=tenant)
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.integration
def test_routes(configured: None) -> None:
    client = _client()

    logo = client.get("/api/v1/integrations/ai-clients/logo.png")
    assert logo.status_code == 200 and logo.headers["content-type"] == "image/png"
    assert logo.headers["cache-control"] == "public, max-age=86400"
    assert logo.content == agent_skills.LOGO.read_bytes()

    assert client.get("/api/v1/integrations/ai-clients").status_code == 401
    assert client.get("/api/v1/integrations/ai-clients/package?client=claude").status_code == 401
    info = client.get("/api/v1/integrations/ai-clients", headers=_auth())
    assert info.status_code == 200, info.text
    body = info.json()
    assert body["version"] == ai_clients.version()
    assert body["base_url"] == BASE and body["base_url_configured"] is True
    assert body["mcp_url"] == MCP
    assert body["assistant_mcp_url"] == f"{BASE}/api/v1/assistant/mcp"
    assert body["logo_url"] == f"{BASE}/api/v1/integrations/ai-clients/logo.png"
    assert [s["name"] for s in body["skills"]] == SKILLS
    kinds = {c["kind"]: c for c in body["clients"]}
    assert list(kinds) == ["doubao", "claude", "claude-code", "chatgpt"]
    assert kinds["chatgpt"]["package_filename"] is None
    assert kinds["doubao"]["package_filename"] == f"shuzi-doubao-{body['version']}.zip"
    doubao = {s["key"]: s["value"] for s in kinds["doubao"]["snippets"]}
    assert doubao["mcp_url"] == MCP and doubao["stdio_command"] == "npx"
    assert doubao["stdio_env"] == "SHUZI_AUTH=Bearer pat_…"
    code = {s["key"]: s["value"] for s in kinds["claude-code"]["snippets"]}
    assert code["plugin_install"] == "/plugin install shuzi@shuzi"

    assert "步骤" not in info.text

    package = client.get(
        "/api/v1/integrations/ai-clients/package", params={"client": "claude-code"}, headers=_auth()
    )
    assert package.status_code == 200 and package.headers["content-type"] == "application/zip"
    assert (
        package.headers["content-disposition"]
        == f'attachment; filename="shuzi-claude-code-{body["version"]}.zip"'
    )
    assert package.content == ai_clients.package("claude-code", BASE)[1]
    unknown = client.get(
        "/api/v1/integrations/ai-clients/package", params={"client": "chatgpt"}, headers=_auth()
    )
    assert unknown.status_code == 422

    if MULTI_TENANT:
        other = client.get("/api/v1/integrations/ai-clients", headers=_auth("other_tenant"))
        assert other.status_code == 403


@pytest.mark.integration
def test_info_falls_back_to_the_request_origin(unconfigured: None) -> None:
    client = _client()
    body = client.get(
        "/api/v1/integrations/ai-clients",
        headers={**_auth(), "X-Forwarded-Proto": "https", "X-Forwarded-Host": "bi.corp:8443"},
    ).json()
    assert body["base_url"] == "https://bi.corp:8443" and body["base_url_configured"] is False
    assert body["oauth_enabled"] is False
    assert body["mcp_url"] == "https://bi.corp:8443/api/v1/mcp"


def _rpc(client: TestClient, method: str, params: dict | None = None) -> dict:
    response = client.post(
        "/api/v1/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        headers=_auth(),
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


@pytest.mark.integration
def test_mcp_server_info_carries_the_icon_only_when_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    meta_key = "io.modelcontextprotocol/serverInfo"
    modern = {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}}
    monkeypatch.setenv("CONSOLE_BASE_URL", "")
    get_settings.cache_clear()
    try:
        client = _client()
        init = _rpc(client, "initialize", {"protocolVersion": "2025-06-18"})
        assert init["serverInfo"] == {"name": "shuzi", "version": "1.0"}
        assert init["_meta"][meta_key] == {"name": "shuzi", "version": "1.0"}
        assert _rpc(client, "server/discover", modern)["_meta"][meta_key] == {
            "name": "shuzi",
            "version": "1.0",
        }

        monkeypatch.setenv("CONSOLE_BASE_URL", BASE)
        get_settings.cache_clear()
        icon = {
            "src": f"{BASE}/api/v1/integrations/ai-clients/logo.png",
            "mimeType": "image/png",
            "sizes": ["256x256"],
        }
        expected = {
            "name": "shuzi",
            "version": "1.0",
            "title": "梳子 AI",
            "websiteUrl": BASE,
            "icons": [icon],
        }
        init = _rpc(client, "initialize", {"protocolVersion": "2025-06-18"})
        assert init["serverInfo"] == expected
        assert init["_meta"][meta_key] == expected
        assert _rpc(client, "server/discover", modern)["_meta"][meta_key] == expected
        listed = _rpc(client, "tools/list", modern)
        assert listed["_meta"][meta_key] == expected and "serverInfo" not in listed
    finally:
        get_settings.cache_clear()
