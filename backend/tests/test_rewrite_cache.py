from __future__ import annotations

import os
from pathlib import Path
from types import SimpleNamespace

import pytest
from _pytest.assertion import rewrite


def test_cache_follows_content_not_mtime(tmp_path: Path, pytestconfig: pytest.Config) -> None:
    source, pyc = tmp_path / "test_x.py", tmp_path / "test_x.pyc"
    source.write_text("VALUE = 1\n")
    os.utime(source, (1000, 1000))
    digest, code = rewrite._rewrite_test(source, pytestconfig)
    assert rewrite._write_pyc(SimpleNamespace(trace=print), code, digest, pyc)

    os.utime(source, (2000, 2000))
    assert rewrite._read_pyc(source, pyc) is not None

    source.write_text("VALUE = 2\n")
    os.utime(source, (1000, 1000))
    assert rewrite._read_pyc(source, pyc) is None


@pytest.mark.skipif(not os.environ.get("SHUZI_TEST_PYC"), reason="没给 SHUZI_TEST_PYC，不跨轮存")
def test_this_file_is_kept_there() -> None:
    kept = Path(os.environ["SHUZI_TEST_PYC"]) / "tests"
    assert rewrite.get_cache_dir(Path(__file__)) == kept
    assert list(kept.glob("test_rewrite_cache.*.pyc"))
