from __future__ import annotations

import ipaddress
import socket
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pytest

from contracts.outbound_policy import OutboundPolicyRules
from modules.data_platform import guard
from modules.flow import frames, nodes
from modules.flow.variables import VariablePool
from modules.tasks import alerts

NAME = "rebind.test"
POLICY = OutboundPolicyRules(site_rules=[NAME])


class _Server:
    def __init__(self) -> None:
        self.hosts: list[str] = []
        seen = self.hosts

        class Handler(BaseHTTPRequestHandler):
            def _reply(self) -> None:
                seen.append(self.headers.get("Host", ""))
                length = int(self.headers.get("Content-Length") or 0)
                self.rfile.read(length)
                body = b'{"ok": true}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            do_GET = do_POST = _reply  # noqa: N815

            def log_message(self, *_: object) -> None:
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_port
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Iterator[_Server]:
    srv = _Server()

    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("127.0.0.1")])
    real = socket.getaddrinfo

    def rebound(host, *args, **kwargs):  # noqa: ANN001, ANN202

        if host in (NAME, NAME.encode()):
            raise socket.gaierror("rebound")
        return real(host, *args, **kwargs)

    monkeypatch.setattr(socket, "getaddrinfo", rebound)
    yield srv
    srv.httpd.shutdown()


def test_pinned_keeps_host_sni_userinfo_and_ipv6() -> None:
    target, headers, extensions = guard.pinned(
        "https://u:p@api.example.com:8443/a?x=1", [ipaddress.ip_address("203.0.113.9")]
    )
    assert target == "https://u:p@203.0.113.9:8443/a?x=1"
    assert headers == {"Host": "api.example.com:8443"}
    assert extensions == {"sni_hostname": "api.example.com"}
    v6, _, _ = guard.pinned("https://api.example.com/", [ipaddress.ip_address("2001:db8::1")])
    assert v6 == "https://[2001:db8::1]/"

    assert guard.pinned("http://10.0.0.1/x", [ipaddress.ip_address("10.0.0.1")]) == (
        "http://10.0.0.1/x",
        {},
        {},
    )
    assert guard.pinned("http://a.example/x", None) == ("http://a.example/x", {}, {})


def test_task_alert_webhook_connects_to_the_checked_address(server: _Server, monkeypatch) -> None:
    monkeypatch.setattr(alerts.outbound_policy, "rules", lambda _s: POLICY)
    alerts._webhook(None, "wecom", {"url": f"http://{NAME}:{server.port}/hook"}, "测试")  # type: ignore[arg-type]
    assert server.hosts == [f"{NAME}:{server.port}"]


def test_workflow_http_node_connects_to_the_checked_address(
    server: _Server, tmp_path: Path
) -> None:
    with httpx.Client(follow_redirects=False) as client:
        ctx = nodes.NodeContext(
            pool=VariablePool(),
            session=None,  # type: ignore[arg-type]
            session_factory=None,  # type: ignore[arg-type]
            data_root=tmp_path,
            outbound_policy=POLICY,
            client=client,
            inputs=[],
            spool=frames.run_dir(tmp_path, "run-pin"),
        )
        url = f"http://{NAME}:{server.port}/api"
        assert nodes._request(ctx, method="GET", url=url, headers={}, query={}) == {"ok": True}
        nodes._fetch(ctx, target=tmp_path / "r.json", method="GET", url=url, headers={}, query={})

        nodes._request(ctx, method="GET", url=url, headers={"host": "vhost.example"}, query={})
    assert server.hosts == [f"{NAME}:{server.port}"] * 2 + ["vhost.example"]
