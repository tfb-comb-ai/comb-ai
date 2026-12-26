from __future__ import annotations

import importlib.util
import json
import threading
from collections import deque
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/cube_deploy_target.py"
SECRET = "private-cube-model-secret-must-not-leak"
TARGET = {
    "version": "1.7.50",
    "cube_image": "docker.1ms.run/cubejs/cube:v1.7.50-jdk@sha256:" + "a" * 64,
    "cubestore_image": "docker.1ms.run/cubejs/cubestore:v1.7.50@sha256:" + "b" * 64,
}
PENDING = {"error": {"code": "CONFLICT", "params": {"target_version": "1.7.50"}}}


def _load():
    assert SCRIPT.is_file(), "缺少等待滚动任务排空后读取正式部署目标的脚本"
    spec = importlib.util.spec_from_file_location("cube_deploy_target_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@contextmanager
def _server(replies):
    remaining = deque(replies)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            assert self.path == "/api/v1/internal/cube/target-version"
            assert self.headers["X-Cube-Model-Secret"] == SECRET
            status, body = remaining.popleft() if len(remaining) > 1 else remaining[0]
            if status is None:
                self.close_connection = True
                return
            self.send_response(status)
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/api/v1/internal/cube/target-version"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def _run(monkeypatch, replies, *, wait=0.2, poll=0.01):
    module = _load()
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    with _server(replies) as url:
        monkeypatch.setattr(module, "TARGET_URL", url)
        return module.main(["--wait-seconds", str(wait), "--poll-seconds", str(poll)])


def test_409等待远程试点和本机排空完成后只输出新目标(monkeypatch, capsys) -> None:
    assert _run(monkeypatch, [(409, PENDING), (200, TARGET)]) == 0
    output = capsys.readouterr()
    assert output.out == f"{TARGET['cube_image']} {TARGET['cubestore_image']} 1.7.50\n"
    assert SECRET not in output.out + output.err


def test_已看到升级等待后连接失败不能回退旧版本(monkeypatch, capsys) -> None:
    assert _run(monkeypatch, [(409, PENDING), (None, {})]) == 1
    output = capsys.readouterr()
    assert output.out == "" and SECRET not in output.err


def test_等待超时必须停止部署而不是回退旧镜像(monkeypatch, capsys) -> None:

    assert _run(monkeypatch, [(409, PENDING)], wait=1, poll=5) == 1
    output = capsys.readouterr()
    assert output.out == "" and "超时" in output.err


def test_仅首次连接拒绝表示新安装API尚不可用(monkeypatch, capsys) -> None:
    module = _load()
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    with _server([(200, TARGET)]) as url:
        pass
    monkeypatch.setattr(module, "TARGET_URL", url)
    assert module.main([]) == 2
    output = capsys.readouterr()
    assert output.out == "" and SECRET not in output.err


@pytest.mark.parametrize("status", [301, 401, 403, 404, 500])
def test_认证失败或其他HTTP错误必须停止且不泄露返回内容(monkeypatch, capsys, status) -> None:
    assert _run(monkeypatch, [(status, {"private": SECRET})]) == 1
    output = capsys.readouterr()
    assert output.out == "" and SECRET not in output.err


@pytest.mark.parametrize(
    "body",
    [
        None,
        [],
        {**TARGET, "version": SECRET},
        {**TARGET, "cube_image": "cubejs/cube:latest"},
        {**TARGET, "cubestore_image": TARGET["cubestore_image"] + "\ncommand"},
        {**TARGET, "version": "1.7.8"},
    ],
)
def test_非法响应不能变成默认版本或shell输入(monkeypatch, capsys, body) -> None:
    assert _run(monkeypatch, [(200, body)]) == 1
    output = capsys.readouterr()
    assert output.out == "" and SECRET not in output.err


def test_缺内部密钥必须失败而非视为新安装(monkeypatch, capsys) -> None:
    module = _load()
    monkeypatch.delenv("CUBEJS_API_SECRET", raising=False)
    assert module.main([]) == 1
    assert capsys.readouterr().out == ""


def test_等待中的升级取消退回旧目标不能被当成目标就绪(monkeypatch, capsys) -> None:
    old = {
        "version": "1.7.8",
        "cube_image": "cubejs/cube:v1.7.8-jdk@sha256:" + "a" * 64,
        "cubestore_image": "cubejs/cubestore:v1.7.8@sha256:" + "b" * 64,
    }
    assert _run(monkeypatch, [(409, PENDING), (200, old)]) == 1
    assert capsys.readouterr().out == ""


@pytest.mark.parametrize(
    "conflict",
    [
        {},
        {"error": {"code": "CANCELLED", "params": {"target_version": "1.7.50"}}},
        {"error": {"code": "CONFLICT", "params": {"target_version": SECRET}}},
        {"error": {"code": "CONFLICT", "params": {"target_version": "1.7.8"}}},
    ],
)
def test_409结构非法或等待目标被替换必须停止(monkeypatch, capsys, conflict) -> None:
    assert _run(monkeypatch, [(409, PENDING), (409, conflict), (200, TARGET)]) == 1
    output = capsys.readouterr()
    assert output.out == "" and SECRET not in output.err


def test_镜像仓库带端口也认(monkeypatch, capsys) -> None:

    harbor = "10.0.0.56:8045/shuzi"
    body = {
        "version": "1.7.50",
        "cube_image": f"{harbor}/cubejs/cube:v1.7.50-jdk@sha256:" + "a" * 64,
        "cubestore_image": f"{harbor}/cubejs/cubestore:v1.7.50@sha256:" + "b" * 64,
    }
    assert _run(monkeypatch, [(200, body)]) == 0
    assert capsys.readouterr().out.split() == [
        body["cube_image"],
        body["cubestore_image"],
        "1.7.50",
    ]
