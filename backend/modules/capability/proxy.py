from __future__ import annotations

import contextlib
import logging
import os
import socket
import socketserver
import threading
from dataclasses import dataclass, field
from pathlib import Path
from types import TracebackType
from urllib.parse import urlsplit

from contracts.errors import OutboundHostDeniedError
from contracts.outbound_policy import OutboundPolicyRules
from modules.data_platform.guard import check_outbound_url

logger = logging.getLogger(__name__)


SOCKET_NAME = "cap.sock"


MAX_CONNECTIONS = 256

HEADER_TIMEOUT_S = 20.0


def runtime_dir() -> Path:

    xdg = os.environ.get("XDG_RUNTIME_DIR")
    if xdg and Path(xdg).is_dir():
        return Path(xdg) / "shuzi-cap"
    return Path.home() / ".shuzi-cap"


@dataclass
class Ledger:
    allowed: list[str] = field(default_factory=list)
    denied: list[str] = field(default_factory=list)
    lock: threading.Lock = field(default_factory=threading.Lock)

    def note(self, host: str, port: int, ok: bool) -> None:
        with self.lock:
            (self.allowed if ok else self.denied).append(f"{host}:{port}")

    def lines(self) -> list[str]:
        with self.lock:
            out = [f"放行 {item}" for item in dict.fromkeys(self.allowed)]
            out += [f"拒绝 {item}（不在出站白名单里）" for item in dict.fromkeys(self.denied)]
        return out


def _pump(src: socket.socket, dst: socket.socket) -> None:
    try:
        while True:
            chunk = src.recv(65536)
            if not chunk:
                break
            dst.sendall(chunk)
    except OSError:
        pass
    finally:
        for sock in (src, dst):
            with contextlib.suppress(OSError):
                sock.shutdown(socket.SHUT_RDWR)


class _Handler(socketserver.BaseRequestHandler):
    server: _Server

    def handle(self) -> None:
        conn: socket.socket = self.request
        conn.settimeout(HEADER_TIMEOUT_S)
        try:
            head, rest = self._read_head(conn)
        except (OSError, ValueError):
            return
        if head is None:
            return
        try:
            method, host, port = _parse_target(head)
        except ValueError:
            conn.sendall(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n")
            return

        if self.server.count() > MAX_CONNECTIONS:
            conn.sendall(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\n\r\n")
            return

        scheme = "https" if method == "CONNECT" else "http"
        try:
            addresses = check_outbound_url(
                f"{scheme}://{host}:{port}",
                self.server.outbound_policy,
            )
        except OutboundHostDeniedError as exc:
            self.server.ledger.note(host, port, ok=False)
            body = str(exc).encode()
            conn.sendall(
                b"HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\n"
                b"Content-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body
            )
            return

        self.server.ledger.note(host, port, ok=True)
        try:
            upstream = socket.create_connection((str(addresses[0]), port), timeout=HEADER_TIMEOUT_S)
        except OSError as exc:
            body = f"连不上 {host}:{port}：{exc}".encode()
            conn.sendall(
                b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: "
                + str(len(body)).encode()
                + b"\r\n\r\n"
                + body
            )
            return

        conn.settimeout(None)
        upstream.settimeout(None)
        if method == "CONNECT":
            conn.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        else:
            upstream.sendall(head + b"\r\n\r\n")
        if rest:
            upstream.sendall(rest)
        thread = threading.Thread(target=_pump, args=(conn, upstream), daemon=True)
        thread.start()
        _pump(upstream, conn)
        thread.join(timeout=5)

    @staticmethod
    def _read_head(conn: socket.socket) -> tuple[bytes | None, bytes]:
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = conn.recv(4096)
            if not chunk:
                return None, b""
            buf += chunk
            if len(buf) > 64 * 1024:
                raise ValueError("请求首部太长")
        head, _, rest = buf.partition(b"\r\n\r\n")
        return head, rest


def _parse_target(head: bytes) -> tuple[str, str, int]:
    line = head.split(b"\r\n", 1)[0].decode("latin1")
    parts = line.split(" ")
    if len(parts) < 2:
        raise ValueError("请求行不完整")
    method, target = parts[0].upper(), parts[1]
    if method == "CONNECT":
        host, _, port = target.rpartition(":")
        return method, host or target, int(port or 443)
    split = urlsplit(target)
    if not split.hostname:
        raise ValueError("不是代理形式的请求")
    return method, split.hostname, split.port or (443 if split.scheme == "https" else 80)


class _Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        path: str,
        *,
        outbound_policy: OutboundPolicyRules,
        ledger: Ledger,
    ) -> None:
        self.outbound_policy = outbound_policy
        self.ledger = ledger
        self._count = 0
        self._lock = threading.Lock()
        super().__init__(path, _Handler)

    def count(self) -> int:
        with self._lock:
            self._count += 1
            return self._count

    def handle_error(self, request: object, client_address: object) -> None:

        logger.debug("能力代理的一个连接异常结束", exc_info=True)


class AllowlistProxy:
    def __init__(self, *, outbound_policy: OutboundPolicyRules) -> None:
        self._outbound_policy = outbound_policy
        self.ledger = Ledger()
        self._dir: Path | None = None
        self._server: _Server | None = None
        self._thread: threading.Thread | None = None

    @property
    def socket_path(self) -> Path:
        assert self._dir is not None, "要在 with 里用"
        return self._dir / SOCKET_NAME

    def __enter__(self) -> AllowlistProxy:
        import tempfile

        base = runtime_dir()
        base.mkdir(parents=True, exist_ok=True)
        self._dir = Path(tempfile.mkdtemp(prefix="", dir=base))
        path = str(self.socket_path)
        if len(path.encode()) >= 108:
            raise OSError(f"socket 路径太长（{len(path)} 字节，上限 108）：{path}")
        self._server = _Server(
            path,
            outbound_policy=self._outbound_policy,
            ledger=self.ledger,
        )

        os.chmod(path, 0o700)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
        if self._thread is not None:
            self._thread.join(timeout=5)
            self._thread = None
        if self._dir is not None:
            import shutil

            shutil.rmtree(self._dir, ignore_errors=True)
            self._dir = None


__all__ = ["AllowlistProxy", "Ledger", "MAX_CONNECTIONS", "SOCKET_NAME", "runtime_dir"]
