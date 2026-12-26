from __future__ import annotations

import os
import shutil

import pytest


@pytest.mark.skipif(os.environ.get("GITHUB_ACTIONS") != "true", reason="只在 GitHub Actions 里核对")
def test_node_is_available_in_ci() -> None:
    assert shutil.which("node"), (
        "CI 里没有 node：cube.js 的测试会整片 skip（ci-round.yml 的 backend-test 要 setup-node）"
    )
