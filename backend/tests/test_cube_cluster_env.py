from __future__ import annotations

import importlib.util
import re
import stat
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/cube_cluster_env.py"
READER_PASSWORD = 'r$e:a/d@er pw"x'


def _load():
    spec = importlib.util.spec_from_file_location("cube_cluster_env_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _repo(tmp_path: Path, *, cube_env: str, api_env: str = 'CUBE_URL="http://cube:4000"\n') -> Path:
    (tmp_path / "cube").mkdir()
    for name, content in (("cube/.env", cube_env), ("cube/api.env", api_env)):
        path = tmp_path / name
        path.write_text(content)
        path.chmod(0o600)
    return tmp_path


BOOTSTRAPPED = (
    'CUBEJS_API_SECRET="cube-secret-at-least-32-bytes-long-0000"\n'
    'CUBE_PG_HOST="10.20.30.40"\n'
    'CUBE_PG_PORT="5432"\n'
    'CUBE_PG_DATABASE="shuzi_snapshots"\n'
    'CUBE_READER_USER="shuzi_snapshot_reader"\n'
    'CUBE_READER_PASSWORD="r$$e:a/d@er pw\\"x"\n'
    'CUBE_IMAGE="docker.1ms.run/cubejs/cube:v1.7.8-jdk@sha256:' + "a" * 64 + '"\n'
)


def _run(repo: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(repo)], capture_output=True, text=True, check=False
    )


def test_补齐代理密钥_快照库只读连接_镜像站_两份文件同一个代理密钥(tmp_path: Path) -> None:
    repo = _repo(tmp_path, cube_env=BOOTSTRAPPED)
    result = _run(repo)
    assert result.returncode == 0, result.stdout + result.stderr
    module = _load()
    cube = module.read_env(repo / "cube/.env")
    api = module.read_env(repo / "cube/api.env")
    secret = api["CUBE_AGENT_SECRET"]
    assert len(secret) >= 32 and cube["CUBE_AGENT_SECRET"] == secret
    url = urlsplit(api["CUBE_NODE_DB_URL"])
    assert (url.hostname, url.port, url.path) == ("10.20.30.40", 5432, "/shuzi_snapshots")
    assert unquote(url.username) == "shuzi_snapshot_reader"
    assert unquote(url.password) == READER_PASSWORD
    assert api["CUBE_IMAGE_MIRROR"] == "docker.1ms.run"

    assert api["CUBE_URL"] == "http://cube:4000"
    assert cube["CUBE_READER_PASSWORD"] == READER_PASSWORD
    assert stat.S_IMODE((repo / "cube/api.env").stat().st_mode) == 0o600

    assert secret not in result.stdout and "pw" not in result.stdout
    assert "CUBE_AGENT_SECRET" in result.stdout


def test_已有的不改_再跑一遍什么都不变(tmp_path: Path) -> None:
    existing = "existing-agent-secret-at-least-32-bytes!"
    repo = _repo(
        tmp_path,
        cube_env=BOOTSTRAPPED + f"CUBE_AGENT_SECRET='{existing}'\n",
        api_env='CUBE_NODE_DB_URL="postgresql://custom@db.example/snap"\n',
    )
    assert _run(repo).returncode == 0
    first = {name: (repo / name).read_text() for name in ("cube/.env", "cube/api.env")}
    module = _load()
    api = module.read_env(repo / "cube/api.env")
    assert api["CUBE_AGENT_SECRET"] == existing
    assert api["CUBE_NODE_DB_URL"] == "postgresql://custom@db.example/snap"
    assert _run(repo).returncode == 0
    assert first == {name: (repo / name).read_text() for name in ("cube/.env", "cube/api.env")}


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "::1", "cube-postgres"])
def test_快照库地址远程机器连不到时不推导(tmp_path: Path, host: str) -> None:

    repo = _repo(tmp_path, cube_env=BOOTSTRAPPED.replace("10.20.30.40", host))
    assert _run(repo).returncode == 0
    assert "CUBE_NODE_DB_URL" not in _load().read_env(repo / "cube/api.env")


def test_官方镜像不配镜像站(tmp_path: Path) -> None:
    repo = _repo(
        tmp_path,
        cube_env=re.sub(r'CUBE_IMAGE="[^"]*"', 'CUBE_IMAGE="cubejs/cube:v1.7.8"', BOOTSTRAPPED),
    )
    assert _run(repo).returncode == 0
    assert "CUBE_IMAGE_MIRROR" not in _load().read_env(repo / "cube/api.env")


def test_两份文件里的代理密钥不一致就报错不改(tmp_path: Path) -> None:
    repo = _repo(
        tmp_path,
        cube_env=BOOTSTRAPPED + 'CUBE_AGENT_SECRET="a-secret-at-least-32-bytes-long-aaaaaa"\n',
        api_env='CUBE_AGENT_SECRET="b-secret-at-least-32-bytes-long-bbbbbb"\n',
    )
    before = (repo / "cube/api.env").read_text()
    result = _run(repo)
    assert result.returncode != 0 and "CUBE_AGENT_SECRET" in result.stdout
    assert "a-secret" not in result.stdout and "b-secret" not in result.stdout
    assert (repo / "cube/api.env").read_text() == before


@pytest.mark.parametrize("empty", ["", "''", '""'])
def test_已有空代理密钥也要生成并同步_再跑不轮换(tmp_path: Path, empty: str) -> None:
    repo = _repo(
        tmp_path,
        cube_env=BOOTSTRAPPED + f"CUBE_AGENT_SECRET={empty}\n",
        api_env=f"CUBE_AGENT_SECRET={empty}\n",
    )
    result = _run(repo)
    assert result.returncode == 0, result.stdout + result.stderr
    module = _load()
    cube = module.read_env(repo / "cube/.env")
    api = module.read_env(repo / "cube/api.env")
    agent = cube["CUBE_AGENT_SECRET"]
    assert len(agent.encode()) >= 32 and api["CUBE_AGENT_SECRET"] == agent
    assert agent not in result.stdout + result.stderr
    first = {name: (repo / name).read_text() for name in ("cube/.env", "cube/api.env")}
    assert _run(repo).returncode == 0
    assert first == {name: (repo / name).read_text() for name in first}


@pytest.mark.parametrize("empty_side", ["cube/.env", "cube/api.env"])
def test_一份空代理密钥补成另一份现有值(tmp_path: Path, empty_side: str) -> None:
    existing = "existing-agent-secret-at-least-32-bytes!"
    repo = _repo(
        tmp_path,
        cube_env=BOOTSTRAPPED + f'CUBE_AGENT_SECRET="{existing}"\n',
        api_env=f'CUBE_AGENT_SECRET="{existing}"\n',
    )
    (repo / empty_side).write_text('CUBE_AGENT_SECRET=""\n')
    preserved_side = "cube/api.env" if empty_side == "cube/.env" else "cube/.env"
    before = (repo / preserved_side).read_text()
    result = _run(repo)
    assert result.returncode == 0, result.stdout + result.stderr
    module = _load()
    assert module.read_env(repo / empty_side)["CUBE_AGENT_SECRET"] == existing
    assert (repo / preserved_side).read_text() == before
    assert existing not in result.stdout + result.stderr


def test_写入失败返回错误且不泄露值(tmp_path: Path, monkeypatch, capsys) -> None:
    repo = _repo(tmp_path, cube_env=BOOTSTRAPPED)
    before = {name: (repo / name).read_text() for name in ("cube/.env", "cube/api.env")}
    module = _load()

    def replace_fails(source, target):
        raise PermissionError(f"不能写入，敏感值：{READER_PASSWORD}")

    monkeypatch.setattr(module.os, "replace", replace_fails)
    result = module.main([str(repo)])
    output = capsys.readouterr()
    assert result == 1
    assert "失败" in output.out + output.err
    assert READER_PASSWORD not in output.out + output.err
    assert before == {name: (repo / name).read_text() for name in before}
    assert list((repo / "cube").glob(".cube-cluster-*")) == []


def test_第二份写入失败说明部分已补齐_重试沿用已写的密钥(
    tmp_path: Path, monkeypatch, capsys
) -> None:
    repo = _repo(tmp_path, cube_env=BOOTSTRAPPED)
    api_before = (repo / "cube/api.env").read_text()
    module = _load()
    original_replace = module.os.replace

    def api_replace_fails(source, target):
        if Path(target) == repo / "cube/api.env":
            raise PermissionError("不能写入")
        original_replace(source, target)

    monkeypatch.setattr(module.os, "replace", api_replace_fails)
    result = module.main([str(repo)])
    output = capsys.readouterr()
    assert result == 1
    assert "cube/api.env" in output.out + output.err
    assert "已补上" in output.out + output.err and "没有改动" not in output.out + output.err
    agent = module.read_env(repo / "cube/.env")["CUBE_AGENT_SECRET"]
    assert len(agent.encode()) >= 32
    assert agent not in output.out + output.err
    assert (repo / "cube/api.env").read_text() == api_before
    assert list((repo / "cube").glob(".cube-cluster-*")) == []
    monkeypatch.setattr(module.os, "replace", original_replace)
    assert _run(repo).returncode == 0
    assert module.read_env(repo / "cube/api.env")["CUBE_AGENT_SECRET"] == agent


def test_镜像站带项目路径时整段前缀都是镜像站(tmp_path: Path) -> None:

    repo = _repo(
        tmp_path,
        cube_env=BOOTSTRAPPED.replace("docker.1ms.run/", "registry.example.com/bigdata/"),
    )
    assert _run(repo).returncode == 0
    assert (
        _load().read_env(repo / "cube/api.env")["CUBE_IMAGE_MIRROR"]
        == "registry.example.com/bigdata"
    )
