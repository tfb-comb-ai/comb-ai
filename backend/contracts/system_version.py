from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class SystemVersionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: str = Field(
        default="",
        description="完整提交号；空 = 不是用发布脚本构建的（开发栈、在部署机上直接构建）",
    )
    version: str = Field(
        default="", description="这个提交的 v 开头 git 标签（如 v1.2.0），没有就空"
    )
    built_at: str = Field(default="", description="镜像构建时间（UTC，ISO 8601），没有就空")
