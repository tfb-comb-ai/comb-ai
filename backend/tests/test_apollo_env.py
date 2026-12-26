from __future__ import annotations

import importlib.util
import json
import re
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/apollo_env.py"
spec = importlib.util.spec_from_file_location("apollo_env", SCRIPT)
assert spec and spec.loader
apollo_env = importlib.util.module_from_spec(spec)
spec.loader.exec_module(apollo_env)


@pytest.fixture
def apollo():
    seen: list[tuple[str, dict[str, str]]] = []
    responses: dict[str, dict] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            seen.append((self.path, dict(self.headers)))
            body = responses.get(self.path)
            self.send_response(200 if body is not None else 404)
            self.end_headers()
            if body is not None:
                self.wfile.write(json.dumps(body).encode())

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", responses, seen
    server.shutdown()


def test_properties_namespace(apollo, tmp_path):
    meta, responses, seen = apollo
    responses["/configs/shuzi/default/production"] = {
        "configurations": {"PG_HOST": "db.internal", "METADATA_PASSWORD": "a$b'c"}
    }
    env = {
        "APOLLO_META": meta + "/",
        "APOLLO_APP_ID": "shuzi",
        "APOLLO_NAMESPACE": "production",
    }
    content = apollo_env.render(apollo_env.fetch(env), "production")
    assert "METADATA_PASSWORD='a$b\\'c'\n" in content
    assert "PG_HOST='db.internal'\n" in content

    assert seen[0][0] == "/configs/shuzi/default/production"


def test_txt_namespace_is_written_verbatim(apollo, tmp_path):
    meta, responses, _ = apollo
    original = "PG_HOST=db\nMETADATA_PASSWORD='x\\'y'\n"
    responses["/configs/shuzi/prod/production.env.txt"] = {"configurations": {"content": original}}
    env = {
        "APOLLO_META": meta,
        "APOLLO_APP_ID": "shuzi",
        "APOLLO_CLUSTER": "prod",
        "APOLLO_NAMESPACE": "production.env.txt",
    }
    target = tmp_path / "production.env"
    apollo_env.write_private(target, apollo_env.render(apollo_env.fetch(env), "production.env.txt"))
    assert target.read_text() == original
    assert target.stat().st_mode & 0o777 == 0o600


def test_failures_leave_existing_file(apollo, tmp_path, monkeypatch):
    meta, responses, _ = apollo
    responses["/configs/shuzi/default/empty"] = {"configurations": {}}
    target = tmp_path / "production.env"
    target.write_text("OLD=1\n")
    for namespace in ("missing", "empty"):
        monkeypatch.setenv("APOLLO_META", meta)
        monkeypatch.setenv("APOLLO_APP_ID", "shuzi")
        monkeypatch.setenv("APOLLO_NAMESPACE", namespace)
        assert apollo_env.main(["x", str(target)]) == 1
    assert target.read_text() == "OLD=1\n"


def test_build_exports_fill_only_what_the_environment_does_not_set(apollo, monkeypatch, capsys):

    meta, responses, _ = apollo
    responses["/configs/shuzi/default/application"] = {
        "configurations": {
            "IMAGE_REGISTRY": "harbor.example.com/bigdata",
            "CUBE_IMAGE_REGISTRY": "harbor.example.com/public",
            "BASE_IMAGE_REGISTRY": "",
            "NPM_REGISTRY": "https://npm.example.com/a b",
            "METADATA_PASSWORD": "secret",
        }
    }
    monkeypatch.setenv("APOLLO_META", meta)
    monkeypatch.setenv("APOLLO_APP_ID", "shuzi")
    monkeypatch.delenv("APOLLO_NAMESPACE", raising=False)
    monkeypatch.setenv("CUBE_IMAGE_REGISTRY", "override.example.com/x")
    monkeypatch.delenv("IMAGE_REGISTRY", raising=False)
    monkeypatch.delenv("NPM_REGISTRY", raising=False)
    monkeypatch.delenv("BASE_IMAGE_REGISTRY", raising=False)
    keys = ["IMAGE_REGISTRY", "CUBE_IMAGE_REGISTRY", "BASE_IMAGE_REGISTRY", "NPM_REGISTRY"]
    assert apollo_env.main(["x", "--exports", *keys]) == 0
    out = capsys.readouterr().out
    assert out == (
        "export IMAGE_REGISTRY=harbor.example.com/bigdata\n"
        "export NPM_REGISTRY='https://npm.example.com/a b'\n"
    )

    text = "IMAGE_REGISTRY='harbor.example.com/bigdata'\n# BASE_IMAGE_REGISTRY=x\n"
    got = apollo_env.exports(
        {"content": text}, "p.txt", ["IMAGE_REGISTRY", "BASE_IMAGE_REGISTRY"], {}
    )
    assert got == "export IMAGE_REGISTRY=harbor.example.com/bigdata\n"


def test_backslash_values_are_rejected():
    with pytest.raises(apollo_env.ApolloError, match="METADATA_PASSWORD"):
        apollo_env.render({"METADATA_PASSWORD": "a\\b"}, "application")


def test_构建机上的_python36_也能跑():

    text = SCRIPT.read_text(encoding="utf-8")
    code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    assert "from __future__ import annotations" not in code
    assert "missing_ok" not in code
    assert not re.search(r"(?<![A-Za-z_])(dict|list|tuple|set)\[", code)
    assert ":=" not in code
