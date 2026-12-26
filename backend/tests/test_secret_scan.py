from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
import yaml

from modules.codebase import mcp_tools, secret_scan, service
from modules.demo import code as demo_code
from modules.demo.scenarios import SCENARIOS

ROOT = Path(__file__).resolve().parents[2]
GH = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
EMB = "emb_" + "Zx9_kQ2-vLm4Np7Rt1Ys3Wu5Ab8Cd0Ef6Gh2Ij4Kl"


def kinds(text: str) -> set[str]:
    return {hit.kind for hit in secret_scan.scan(text)}


@pytest.mark.parametrize(
    ("text", "kind"),
    [
        ("password: hunter2xyz123", "assigned_secret"),
        ("  db_password: s3cr3t-Value!", "assigned_secret"),
        ('client_secret = "AbCd1234EfGh5678"', "assigned_secret"),
        ('app_secret: "a1b2c3d4e5f6"', "assigned_secret"),
        ('db_password="Passw0rd!2026"', "assigned_secret"),
        ('{"clientSecret": "Zq8-Lm4-Np7-Rt1"}', "assigned_secret"),
        ("DB_PASSWORD=hunter2xyz123", "assigned_secret"),
        ("api_key: 'k3y-0123456789'", "assigned_secret"),
        ("password: 'supersecret123'", "assigned_secret"),
        ("Authorization: Bearer abcdEFGH1234ijklMNOP5678qrst", "bearer_token"),
        ('headers = {"Authorization": "Bearer 9f8e7d6c5b4a39281706f5e4d3c2b1a0"}', "bearer_token"),
        ("key = sk-proj-Ab12Cd34Ef56Gh78Ij90Kl12", "openai_key"),
        ("OPENAI=sk-1234567890abcdefghijABCD", "openai_key"),
        (f"token {GH}", "github_token"),
        ("gho_" + "x" * 30 + "1234567890", "github_token"),
        (f"https://bi.example.com/embed?t={EMB}", "embed_token"),
    ],
)
def test_应命中(text: str, kind: str) -> None:
    assert kind in kinds(text), text


@pytest.mark.parametrize(
    "text",
    [
        "password: '{{ secret.db }}'",
        "password: {{secret.db_password}}",
        "client_secret: ${CLIENT_SECRET}",
        "db_password=$DB_PASSWORD",
        "app_secret: ${env:APP_SECRET}",
        "password: <你的密码>",
        "password: …",
        "api_key: 'xxxxxxxxxxxx'",
        "token: '************'",
        "client_secret: your-client-secret-123",
        "password: changeme123",
        "password: [已隐藏：疑似密钥]",
        "password:",
        'password: ""',
        "password: abc12",
        "token: null",
        "secret: true",
        "password_field: pwd12345678",
        "password_column: user_pass_2",
        "token_type: bearer-2026x",
        "secret_name: db-secret-01",
        "SELECT password, token FROM users WHERE id = 1",
        "select u.password from t_user_2026 u",
        '"loginPassword": "Passwort"',
        "password: SecretStr",
        '"invalidToken": "Invalid token. Please sign in again."',
        "token = secrets.token_urlsafe(32)",
        "def sign(payload, private_key: Ed25519PrivateKey, kid: str) -> str:",
        'if token == "abc12345678":',
        "pwd: /home/coder/project",
        "curl -H 'Authorization: Bearer pat_…' https://bi.example.com/api/v1/query",
        'curl -H "Authorization: Bearer $SHUZI_TOKEN"',
        '"Authorization": "Bearer ${env:SHUZI_TOKEN}"',
        "Authorization: Bearer <你的令牌>",
        "Authorization: Bearer YOUR_PERSONAL_ACCESS_TOKEN",
        "class: task-loading-skeleton-wrapper",
        "sk-loading-skeleton-wrapper-extra",
        "ghp_…",
        "/embed?t=emb_…",
    ],
)
def test_不应命中(text: str) -> None:
    assert kinds(text) == set(), text


def test_种类都有中文名() -> None:
    assert set(secret_scan.KINDS) == set(service._SECRET_NAMES)


def _repo_texts() -> list[tuple[str, str]]:

    out: list[tuple[str, str]] = []
    for scene in SCENARIOS:
        for today in (date(2026, 10, 15), date.today()):
            files = demo_code.stamped(demo_code.files(scene, today, "space-x"))
            out += [(f"demo:{scene.key}:{p}", t) for p, t in files.items()]
    for folder in (
        "backend/agent_skills",
        "frontend/public/docs-content",
        "frontend/public/page-kit",
        "backend/tests/ee/fixtures",
        "assistant/tests/fixtures",
    ):
        base = ROOT / folder
        if not base.exists():
            continue
        for path in sorted(base.rglob("*")):
            if path.is_file() and path.suffix in {".md", ".yaml", ".yml", ".json", ".html", ".js"}:
                out.append((str(path.relative_to(ROOT)), path.read_text(encoding="utf-8")))
    return out


def test_现有内容不误报() -> None:
    texts = _repo_texts()
    assert len(texts) > 100
    hits = [(name, h.line, h.kind) for name, text in texts for h in secret_scan.scan(text)]
    assert hits == []


def test_键名像密钥时整条值遮掉() -> None:
    value = {
        "password": "hunter2xyz123",
        "db": {"client_secret": "short1", "app_token": 12345678},
        "password_field": "pwd",
        "secret_ref": "{{ secret.db }}",
        "token": "{{ secret.api }}",
        "name": "监控页",
        "items": [{"api_key": "Plain"}],
    }
    masked = mcp_tools.mask(value)
    assert masked["password"] == mcp_tools.MASK
    assert masked["db"]["client_secret"] == mcp_tools.MASK
    assert masked["db"]["app_token"] == mcp_tools.MASK
    assert masked["items"][0]["api_key"] == mcp_tools.MASK

    assert masked["password_field"] == "pwd"
    assert masked["secret_ref"] == "{{ secret.db }}"
    assert masked["token"] == "{{ secret.api }}"
    assert masked["name"] == "监控页"


def test_不加引号的YAML密码整行遮掉() -> None:
    assert mcp_tools.mask("password: hunter2xyz123") == mcp_tools.MASK


def test_演示定义读出去不被遮() -> None:

    changed = []
    for name, text in _repo_texts():
        if not name.startswith("demo:") or not name.endswith((".yaml", ".yml", ".json")):
            continue
        doc = yaml.safe_load(text)
        if mcp_tools.mask(doc) != doc:
            changed.append(name)
    assert changed == []
