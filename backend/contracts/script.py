from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_CODE_CHARS = 20_000


class ScriptDefinition(BaseModel):
    """仓库里一段脚本解码后的样子（`script.yaml` 写名称、说明、预算，`main.py` 是代码）。"""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    description: str = ""
    code: str = Field(default="", max_length=MAX_CODE_CHARS)

    timeout_seconds: float = Field(default=30, ge=1, le=600)
    memory_mb: int = Field(default=256, ge=64, le=4096)

    @field_validator("code")
    @classmethod
    def _needs_handle(cls, value: str) -> str:

        if value.strip() and "def handle" not in value:
            raise ValueError("脚本里必须有一个 handle(rows) 函数——它是入口")
        return value


__all__ = ["MAX_CODE_CHARS", "ScriptDefinition"]
