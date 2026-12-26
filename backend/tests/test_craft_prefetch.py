import hashlib
import http.server
import importlib.util
import threading
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("prefetch", ROOT / "docker/craft-exec/prefetch.py")
prefetch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prefetch)

DATA = b"craft-cli-bytes"


def _versions(tmp: Path, sha: str) -> str:
    cli = {prefetch.ARCH: {"file": "x.tar.gz", "sha256": sha}}
    doc = {
        "apps": {"gridcraft": {"current": "1.0.0", "versions": [{"version": "1.0.0", "cli": cli}]}}
    }
    path = tmp / "versions.yml"
    path.write_text(yaml.safe_dump(doc))
    return str(path)


@pytest.fixture
def server():
    hits: list[str] = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            hits.append(self.path)
            if self.path.startswith("/proxy/https://github.com/"):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(DATA)
            else:
                self.send_error(404)

        def log_message(self, *args):
            pass

    httpd = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_port}", hits
    httpd.shutdown()


def test_mirror_miss_falls_back_to_proxy(tmp_path, server):
    base, hits = server
    versions = _versions(tmp_path, hashlib.sha256(DATA).hexdigest())
    prefetch.main(versions, str(tmp_path / "dl"), f"{base}/proxy/", f"{base}/mirror")
    assert (tmp_path / "dl/x.tar.gz").read_bytes() == DATA
    assert hits[0].startswith("/mirror/gridcraft/v1.0.0/") and hits[1].startswith("/proxy/")


def test_proxy_content_still_checked(tmp_path, server):
    base, _ = server
    with pytest.raises(SystemExit, match="sha256"):
        prefetch.main(_versions(tmp_path, "0" * 64), str(tmp_path / "dl"), f"{base}/proxy/", "")
