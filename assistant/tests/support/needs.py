from __future__ import annotations

import functools
import os
from collections.abc import Callable
from typing import Any

import pytest


def requires(missing: bool, reason: str) -> Callable[[Any], Any]:
    if not missing:
        return lambda test: test
    if not os.environ.get("CI"):
        return pytest.mark.skip(reason=reason)

    def fail_instead(test: Any) -> Any:
        @functools.wraps(test)
        def run(*args: Any, **kwargs: Any) -> None:
            pytest.fail(f"CI 上不能跳过：{reason}")

        return run

    return fail_instead
