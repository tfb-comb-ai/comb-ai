#!/usr/bin/env python


from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from pydantic import BaseModel

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shuzi_assistant.capabilities import TOOL_KINDS  # noqa: E402
from shuzi_assistant.chart import ChartStyle, CustomChart, StandardChart, YSeries  # noqa: E402
from shuzi_assistant.contracts import (  # noqa: E402
    AccessLogOut,
    AdminFeedbackRow,
    AdminSessionDetail,
    AdminSessionOut,
    ArtifactDetail,
    ArtifactPublishCheck,
    ArtifactSavedRequest,
    ArtifactSummary,
    ArtifactVersionOut,
    AttachmentMeta,
    CapabilityOut,
    CapabilityPut,
    ChatContextItem,
    ChatOptions,
    ChatRequest,
    CompactRequest,
    ComponentApplied,
    ComponentApply,
    ComponentOut,
    ComponentPreview,
    ConfigAuditOut,
    DatabaseMigrateOut,
    DatabaseMigrateRequest,
    DatabaseResetRequest,
    DatabaseStatus,
    DatabaseTable,
    DatabaseTestOut,
    DatabaseTestRequest,
    ErrorLogEntry,
    EvalCaseOut,
    EvalCaseResult,
    EvalCaseSave,
    EvalRunOut,
    EvalRunStart,
    FeedbackOut,
    FeedbackSave,
    FileCreateMeta,
    FileSummary,
    GeneralSave,
    HeadSet,
    MemberMemorySummary,
    MemoryApplied,
    MemoryApply,
    MemoryBinding,
    MemoryEnabledPut,
    MemoryList,
    MemoryNotice,
    MemoryOut,
    MemoryRollback,
    MemorySource,
    MemoryVersionOut,
    MenuItem,
    MessageOut,
    ModelChoice,
    ModelSettingOut,
    ModelSettingPut,
    MyArtifact,
    OfficeBridgeClaim,
    OfficeBridgeCommand,
    OfficeBridgePoll,
    OfficeBridgePollOut,
    OfficeBridgeResult,
    OfficeContent,
    OfficeCreateMeta,
    OfficeDryRunOut,
    OfficeExecOut,
    OfficeExecRequest,
    OfficeFileEvent,
    OfficePresenceIn,
    OfficeSaveMeta,
    PageGallery,
    PageTemplateCreate,
    PageTemplateOut,
    PromptBuiltin,
    PromptPreview,
    PromptRollback,
    PromptSave,
    PromptState,
    SessionContext,
    SessionCreate,
    SessionDetail,
    SessionOut,
    SessionPatch,
    ShareArtifactRequest,
    ShareCreate,
    ShareCreated,
    SharedArtifact,
    SharedArtifactContent,
    SharedView,
    ShareOpen,
    ShareOut,
    SkillCreate,
    SkillDetail,
    SkillEnable,
    SkillRollback,
    SkillSummary,
    SkillUpdate,
    SkillVersionDetail,
    SkillVersionOut,
    TenantSettings,
    TenantSettingsPatch,
    ToolStat,
    WorkSave,
)

OUTPUT = Path(__file__).resolve().parents[2] / "frontend" / "lib" / "assistant.schema.json"


KINDS_NAME = Path("assistant") / "tool-kinds.json"

EXPORTED: dict[str, type[BaseModel]] = {
    "ChatContextItem": ChatContextItem,
    "ChatRequest": ChatRequest,
    "CompactRequest": CompactRequest,
    "SessionCreate": SessionCreate,
    "SessionOut": SessionOut,
    "MyArtifact": MyArtifact,
    "ArtifactPublishCheck": ArtifactPublishCheck,
    "ArtifactSavedRequest": ArtifactSavedRequest,
    "SessionPatch": SessionPatch,
    "ShareCreate": ShareCreate,
    "ShareCreated": ShareCreated,
    "ShareOut": ShareOut,
    "ShareOpen": ShareOpen,
    "ShareArtifactRequest": ShareArtifactRequest,
    "SharedArtifact": SharedArtifact,
    "SharedView": SharedView,
    "SharedArtifactContent": SharedArtifactContent,
    "MessageOut": MessageOut,
    "OfficeExecRequest": OfficeExecRequest,
    "OfficeExecOut": OfficeExecOut,
    "OfficeFileEvent": OfficeFileEvent,
    "OfficePresenceIn": OfficePresenceIn,
    "OfficeDryRunOut": OfficeDryRunOut,
    "OfficeBridgePoll": OfficeBridgePoll,
    "OfficeBridgeCommand": OfficeBridgeCommand,
    "OfficeBridgePollOut": OfficeBridgePollOut,
    "OfficeBridgeClaim": OfficeBridgeClaim,
    "OfficeBridgeResult": OfficeBridgeResult,
    "OfficeContent": OfficeContent,
    "OfficeCreateMeta": OfficeCreateMeta,
    "FileCreateMeta": FileCreateMeta,
    "FileSummary": FileSummary,
    "OfficeSaveMeta": OfficeSaveMeta,
    "FeedbackSave": FeedbackSave,
    "FeedbackOut": FeedbackOut,
    "AdminFeedbackRow": AdminFeedbackRow,
    "ErrorLogEntry": ErrorLogEntry,
    "EvalCaseSave": EvalCaseSave,
    "EvalCaseOut": EvalCaseOut,
    "EvalCaseResult": EvalCaseResult,
    "EvalRunOut": EvalRunOut,
    "EvalRunStart": EvalRunStart,
    "SessionDetail": SessionDetail,
    "SessionContext": SessionContext,
    "HeadSet": HeadSet,
    "PromptState": PromptState,
    "AdminSessionOut": AdminSessionOut,
    "AdminSessionDetail": AdminSessionDetail,
    "AccessLogOut": AccessLogOut,
    "SkillCreate": SkillCreate,
    "SkillUpdate": SkillUpdate,
    "SkillEnable": SkillEnable,
    "SkillRollback": SkillRollback,
    "MenuItem": MenuItem,
    "SkillSummary": SkillSummary,
    "SkillDetail": SkillDetail,
    "SkillVersionOut": SkillVersionOut,
    "SkillVersionDetail": SkillVersionDetail,
    "CapabilityOut": CapabilityOut,
    "CapabilityPut": CapabilityPut,
    "TenantSettings": TenantSettings,
    "ToolStat": ToolStat,
    "TenantSettingsPatch": TenantSettingsPatch,
    "ConfigAuditOut": ConfigAuditOut,
    "DatabaseStatus": DatabaseStatus,
    "DatabaseTable": DatabaseTable,
    "DatabaseTestRequest": DatabaseTestRequest,
    "DatabaseTestOut": DatabaseTestOut,
    "DatabaseMigrateRequest": DatabaseMigrateRequest,
    "DatabaseResetRequest": DatabaseResetRequest,
    "DatabaseMigrateOut": DatabaseMigrateOut,
    "ChatOptions": ChatOptions,
    "GeneralSave": GeneralSave,
    "MemoryApply": MemoryApply,
    "ComponentApply": ComponentApply,
    "ComponentApplied": ComponentApplied,
    "ComponentOut": ComponentOut,
    "ComponentPreview": ComponentPreview,
    "PageGallery": PageGallery,
    "PageTemplateCreate": PageTemplateCreate,
    "PageTemplateOut": PageTemplateOut,
    "MemberMemorySummary": MemberMemorySummary,
    "MemoryApplied": MemoryApplied,
    "MemoryBinding": MemoryBinding,
    "MemoryEnabledPut": MemoryEnabledPut,
    "MemoryList": MemoryList,
    "MemoryNotice": MemoryNotice,
    "MemoryOut": MemoryOut,
    "MemoryRollback": MemoryRollback,
    "MemorySource": MemorySource,
    "MemoryVersionOut": MemoryVersionOut,
    "WorkSave": WorkSave,
    "ModelChoice": ModelChoice,
    "ModelSettingOut": ModelSettingOut,
    "ModelSettingPut": ModelSettingPut,
    "PromptSave": PromptSave,
    "PromptRollback": PromptRollback,
    "PromptBuiltin": PromptBuiltin,
    "PromptPreview": PromptPreview,
    "StandardChart": StandardChart,
    "CustomChart": CustomChart,
    "ChartStyle": ChartStyle,
    "ChartYSeries": YSeries,
    "ArtifactSummary": ArtifactSummary,
    "ArtifactVersionOut": ArtifactVersionOut,
    "ArtifactDetail": ArtifactDetail,
    "AttachmentMeta": AttachmentMeta,
}


def _relax_array_bounds(node: Any) -> None:

    if isinstance(node, dict):
        if node.get("type") == "array":
            node.pop("minItems", None)
            node.pop("maxItems", None)
        for value in node.values():
            _relax_array_bounds(value)
    elif isinstance(node, list):
        for item in node:
            _relax_array_bounds(item)


def build_schema() -> dict[str, Any]:
    definitions: dict[str, Any] = {}
    properties: dict[str, Any] = {}
    for name, model in EXPORTED.items():
        schema = model.model_json_schema(ref_template="#/$defs/{model}")
        definitions.update(schema.pop("$defs", {}))
        definitions[name] = schema
        properties[name] = {"$ref": f"#/$defs/{name}"}
    _relax_array_bounds(definitions)
    return {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "title": "ShuziAssistantContracts",
        "description": "由 assistant/scripts/export_schema.py 自动生成，请勿手改",
        "type": "object",
        "properties": properties,
        "$defs": definitions,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="只校验一致性，不写文件")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    kinds_output = args.output.parent / KINDS_NAME

    rendered = json.dumps(build_schema(), indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    kinds = json.dumps(TOOL_KINDS, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    if args.check:
        if not kinds_output.exists() or kinds_output.read_text(encoding="utf-8") != kinds:
            print(f"❌ {kinds_output} 与 capabilities.TOOL_KINDS 不一致，请运行 make sync-types")
            return 1
        if not args.output.exists():
            print(f"❌ {args.output} 不存在，请先运行 make sync-types")
            return 1
        if args.output.read_text(encoding="utf-8") != rendered:
            print(f"❌ {args.output} 与助手契约不一致，请运行 make sync-types")
            return 1
        print(f"✅ {args.output.name} 与助手契约一致")
        return 0
    args.output.write_text(rendered, encoding="utf-8")
    kinds_output.parent.mkdir(parents=True, exist_ok=True)
    kinds_output.write_text(kinds, encoding="utf-8")
    print(f"✅ 已导出 {len(EXPORTED)} 个助手契约到 {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
