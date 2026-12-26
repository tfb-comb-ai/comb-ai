from __future__ import annotations

import json
from typing import Any


def tool_error(result: dict[str, Any]) -> dict[str, Any]:

    assert result.get("isError") is True, result
    assert "structuredContent" not in result, result
    human, machine = result["content"]
    assert human["type"] == machine["type"] == "text"
    error = json.loads(machine["text"])["error"]
    assert error["message"] in human["text"]
    return error
