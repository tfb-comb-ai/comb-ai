from __future__ import annotations

import io
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest

from contracts.errors import InvalidRequestError
from contracts.outbound_policy import OutboundPolicyRules
from modules.capability import package, plugin

_HEALTHY, _WHY = plugin.health()
pytestmark = pytest.mark.skipif(not _HEALTHY, reason=f"跑不了插件：{_WHY}")

_MANIFEST = """
version: 0.0.1
type: plugin
author: probe
name: echo
label: {en_US: Echo, zh_Hans: 回声}
created_at: "2026-09-10T00:00:00Z"
description: {en_US: probe, zh_Hans: 探针}
icon: icon.svg
resource: {memory: 1048576, permission: {tool: {enabled: true}}}
plugins: {tools: ["provider/echo.yaml"]}
meta:
  arch: [amd64]
  runner: {entrypoint: main, language: python, version: '3.12'}
  version: 0.0.1
"""

_PROVIDER = """
identity:
  author: probe
  name: echo
  label: {en_US: Echo, zh_Hans: 回声}
  description: {en_US: probe, zh_Hans: 探针}
  icon: icon.svg
credentials_for_provider: {}
tools: [tools/echo.yaml]
extra: {python: {source: provider/echo.py}}
"""

_TOOL_YAML = """
identity: {name: echo, author: probe, label: {en_US: Echo, zh_Hans: 回声}}
description:
  human: {en_US: echoes back, zh_Hans: 原样返回}
  llm: echoes back
parameters:
  - name: text
    type: string
    required: true
    label: {en_US: Text, zh_Hans: 文本}
    human_description: {en_US: text, zh_Hans: 要回显的文本}
    llm_description: text
    form: llm
  - name: probe
    type: select
    required: false
    label: {en_US: Probe, zh_Hans: 探测}
    options:
      - {value: allowed, label: {en_US: allowed, zh_Hans: 白名单内}}
      - {value: denied, label: {en_US: denied, zh_Hans: 白名单外}}
      - {value: direct, label: {en_US: direct, zh_Hans: 绕开代理}}
      - {value: readfile, label: {en_US: readfile, zh_Hans: 读宿主文件}}
      - {value: env, label: {en_US: env, zh_Hans: 看环境变量}}
      - {value: twice, label: {en_US: twice, zh_Hans: 两次出站中间睡一下}}
    human_description: {en_US: probe, zh_Hans: 探测}
    llm_description: probe
    form: llm
output_schema: {type: object, properties: {echo: {type: string}, net: {type: string}}}
extra: {python: {source: tools/echo.py}}
"""

_TOOL_PY = """
from collections.abc import Generator
from typing import Any
from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage


class EchoTool(Tool):
    def _invoke(self, tool_parameters: dict[str, Any]) -> Generator[ToolInvokeMessage, None, None]:
        import os, socket, time, urllib.request
        which = tool_parameters.get("probe")
        note = "没试"
        if which == "allowed":
            try:
                r = urllib.request.urlopen("https://example.com/", timeout=20)
                note = f"ok:{r.status}"
            except Exception as exc:
                note = f"fail:{exc}"
        elif which == "denied":
            try:
                urllib.request.urlopen("https://www.google.com/", timeout=20)
                note = "LEAK"
            except Exception as exc:
                note = f"blocked:{exc}"
        elif which == "direct":
            try:
                socket.create_connection(("93.184.216.34", 80), 5)
                note = "LEAK"
            except OSError as exc:
                note = f"blocked:{exc}"
        elif which == "readfile":
            try:
                open("/etc/passwd").read()
                note = "LEAK"
            except OSError as exc:
                note = f"blocked:{type(exc).__name__}"
        elif which == "twice":
            # 两次出站中间睡一下。socat 用 fork，第一次连接结束后它的子进程退出，
            # SIGCHLD 会打到 PID 命名空间的 1 号进程上
            try:
                urllib.request.urlopen("https://example.com/", timeout=20).read()
                time.sleep(2)
                r = urllib.request.urlopen("https://example.com/", timeout=20)
                note = f"twice-ok:{r.status}"
            except Exception as exc:
                note = f"twice-fail:{type(exc).__name__}:{exc}"
        elif which == "env":
            leaked = [k for k in os.environ if k in ("DATABASE_URL", "SECRET_ENCRYPTION_KEY")]
            note = f"leaked:{leaked}"
        yield self.create_json_message(
            {"echo": tool_parameters.get("text", ""), "net": note}
        )
"""

_MAIN = """
from dify_plugin import Plugin, DifyPluginEnv

plugin = Plugin(DifyPluginEnv(MAX_REQUEST_TIMEOUT=30))

if __name__ == "__main__":
    plugin.run()
"""


def _difypkg() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.yaml", _MANIFEST)
        zf.writestr("main.py", _MAIN)
        zf.writestr("provider/echo.yaml", _PROVIDER)
        zf.writestr(
            "provider/echo.py",
            "from dify_plugin import ToolProvider\n"
            "class EchoProvider(ToolProvider):\n"
            "    def _validate_credentials(self, credentials: dict) -> None:\n"
            "        return None\n",
        )
        zf.writestr("tools/echo.yaml", _TOOL_YAML)
        zf.writestr("tools/echo.py", _TOOL_PY)
        zf.writestr("requirements.txt", "dify_plugin==0.10.2\n")

        zf.comment = b"fake-signature"
    return buf.getvalue()


@pytest.fixture(scope="module")
def installed(tmp_path_factory: pytest.TempPathFactory) -> Iterator[package.Installed]:
    root = tmp_path_factory.mktemp("plugins")
    item = package.unpack(_difypkg(), root)
    try:
        package.build_venv(item, timeout_s=600)
    except InvalidRequestError as exc:
        pytest.skip(f"建不了插件运行环境（可能没网）：{exc}")
    yield item


def test_没有assets目录也能装() -> None:

    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        item = package.unpack(_difypkg(), Path(tmp))
        assert (item.root / "_assets").is_dir()


def test_解出来的根一定是绝对路径() -> None:

    import os
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        cwd = os.getcwd()
        try:
            os.chdir(tmp)
            item = package.unpack(_difypkg(), Path("./plugins"))
            assert item.root.is_absolute(), item.root
        finally:
            os.chdir(cwd)


def test_zip_slip_被拒而不是被静默重定向() -> None:

    import tempfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("manifest.yaml", _MANIFEST)
        zf.writestr("../../evil.txt", "x")
    with (
        tempfile.TemporaryDirectory() as tmp,
        pytest.raises(InvalidRequestError, match="越界的路径"),
    ):
        package.unpack(buf.getvalue(), Path(tmp))


def test_不是zip的东西说人话() -> None:
    import tempfile

    with (
        tempfile.TemporaryDirectory() as tmp,
        pytest.raises(InvalidRequestError, match="不是一个 .difypkg"),
    ):
        package.unpack(b"not a zip at all", Path(tmp))


def test_发现不启动插件进程(installed: package.Installed) -> None:

    tools = plugin.discover(installed)
    assert [item.name for item in tools] == ["echo"]
    assert tools[0].raw["provider"] == "echo"


def test_选项取值不取标签(installed: package.Installed) -> None:

    param = next(p for p in plugin.discover(installed)[0].params if p.name == "probe")
    assert [item.value for item in param.options][:2] == ["allowed", "denied"]
    assert param.options[0].label == "白名单内"


def test_插件工具一律按不可重跑(installed: package.Installed) -> None:

    assert plugin.discover(installed)[0].safe_to_repeat is False


def _run(item: package.Installed, probe: str | None = None) -> object:
    tool = plugin.discover(item)[0]
    params = {"text": "hi"}
    if probe:
        params["probe"] = probe
    result = plugin.invoke(
        item,
        tool,
        params,
        credentials={},
        outbound_policy=OutboundPolicyRules(site_rules=["example.com"]),
        timeout_s=60,
    )
    assert result.ok, result.error
    assert isinstance(result.data, dict)
    return result.data["net"]


def test_协议跑得通(installed: package.Installed) -> None:

    tool = plugin.discover(installed)[0]
    result = plugin.invoke(
        installed,
        tool,
        {"text": "回声"},
        credentials={},
        outbound_policy=OutboundPolicyRules(),
        timeout_s=60,
    )
    assert result.ok, result.error
    assert result.data == {"echo": "回声", "net": "没试"}


def test_白名单内放行白名单外拒绝(installed: package.Installed) -> None:
    assert str(_run(installed, "allowed")).startswith("ok:200")
    assert "LEAK" not in str(_run(installed, "denied"))


def test_绕开代理直连没有网络(installed: package.Installed) -> None:

    note = str(_run(installed, "direct"))
    assert "LEAK" not in note
    assert "unreachable" in note.lower() or "blocked" in note


def test_插件在两次出站之间睡一下不会静悄悄死掉(installed: package.Installed) -> None:

    note = str(_run(installed, "twice"))
    assert note.startswith("twice-ok"), note


def test_读不到宿主机的文件(installed: package.Installed) -> None:
    assert "LEAK" not in str(_run(installed, "readfile"))


def test_看不到宿主的环境变量(
    installed: package.Installed, monkeypatch: pytest.MonkeyPatch
) -> None:

    monkeypatch.setenv("DATABASE_URL", "postgresql://u:SUPERSECRET@h/db")
    monkeypatch.setenv("SECRET_ENCRYPTION_KEY", "key-abc")
    assert str(_run(installed, "env")) == "leaked:[]"
