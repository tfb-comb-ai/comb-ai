from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    model_validator,
)
from pydantic_ai import ModelRetry

from shuzi_assistant.proposals import MAX_EDITS, ProposedEdit, _loose_list, check_proposal

Group = Literal["report", "model"]
KINDS: dict[Group, tuple[str, ...]] = {
    "report": ("chart", "dashboard", "dataapp"),
    "model": ("model", "dataset"),
}
TOOL_OF: dict[Group, str] = {"report": "propose_report_edit", "model": "propose_model_edit"}
_OTHER = {"report": "propose_model_edit", "model": "propose_report_edit"}


class ProposalError(ValueError): ...


class ReportEdit(ProposedEdit):
    kind: Literal["chart", "dashboard", "dataapp"]

    @model_validator(mode="after")
    def _no_conversation_refs(self) -> ReportEdit:
        stray = [n for n in ("chart_id", "artifact_id") if getattr(self, n) is not None]
        if stray:
            raise ValueError(
                f"经 MCP 提议不能用 {' / '.join(stray)}"
                "（那是对话里 make_chart / write_artifact 的产物）："
                "改已有的报表给 base 和 ops（先用平台 /mcp 的 code_get 读），新建看板给 tiles"
            )
        return self


class ModelEdit(ProposedEdit):
    kind: Literal["model", "dataset"]


_ITEM: dict[Group, type[ProposedEdit]] = {"report": ReportEdit, "model": ModelEdit}
_ADAPTER: dict[Group, TypeAdapter[list[Any]]] = {
    g: TypeAdapter(Annotated[list[m], BeforeValidator(_loose_list)])  # type: ignore[valid-type,arg-type]
    for g, m in _ITEM.items()
}


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")

    space_id: str = Field(
        min_length=1,
        max_length=64,
        pattern=r"^[A-Za-z0-9_.:-]+$",
        description="Id of the space the resources are in (the space used with the platform "
        "/mcp code_list / code_get)",
    )
    summary: str = Field(
        min_length=1, max_length=120, description="One sentence on what this changes"
    )


class ReportArgs(_Args):
    edits: list[ReportEdit] = Field(
        min_length=1,
        max_length=MAX_EDITS,
        description=(
            "1-6 items. Change an existing chart / dashboard / data app: {kind, code, base, ops}. "
            "Create a dashboard or add tiles to an existing one: "
            "{kind: dashboard, code, name?, tiles: [{chart: chart code}], base?} "
            "(tiles lists only the charts to add; with base = add to the existing dashboard). "
            "Reports cannot use create, chart_id or artifact_id"
        ),
    )


class ModelArgs(_Args):
    edits: list[ModelEdit] = Field(
        min_length=1,
        max_length=MAX_EDITS,
        description=(
            "1-6 items, each either a change {kind, code, base, ops} or a creation "
            "{kind, code, create} (create is the complete definition, without id / space_id / "
            "row_policy). A new dataset goes before the model that references it"
        ),
    )


SCHEMAS: dict[Group, type[_Args]] = {"report": ReportArgs, "model": ModelArgs}


class CallArgs(_Args):
    edits: Any = Field(description="See the tool's inputSchema")


_HOW = (
    " **Writes nothing; requires user approval**: once validated it is stored as a proposal "
    "awaiting approval and returns approve_url. The user opens it on the platform, reviews the "
    "change on a card and approves; only then is it written (can be undone; if the base changed "
    "meanwhile it reports a conflict — read again and re-propose). Give the user the approve_url; "
    "do not say it is done. To change an existing resource first read its definition with "
    "code_get(kind, code) on the platform MCP (/api/v1/mcp) and pass its returned base verbatim. "
    "ops are add / replace / remove at JSON Pointer paths (relative to the inside of "
    "definition), or {op: replace_text, path, old, new} to change a short passage that occurs "
    "exactly once in a string (preferred for SQL and expressions); write the smallest change. "
    "Do not change or write back values shown as 「[已隐藏：疑似密钥]」 (masked secrets)."
)
DESCRIPTIONS: dict[Group, str] = {
    "report": "Propose changes to reports on the platform (chart / dashboard / dataapp); for "
    "semantic models and datasets use propose_model_edit." + _HOW,
    "model": "Propose changes to, or creation of, semantic models (model) and datasets "
    "(dataset) on the platform; for reports use propose_report_edit."
    + _HOW
    + " For a new resource, write it with code_example and check it with code_validate on the "
    "platform MCP until ok.",
}


def _message(exc: ValidationError) -> str:
    return "；".join(
        f"{'.'.join(map(str, e['loc'])) or '参数'}：{e['msg'].removeprefix('Value error, ')}"
        for e in exc.errors()[:5]
    )


def validate(group: Group, summary: str, edits: Any) -> list[dict[str, Any]]:

    edits = _loose_list(edits)
    if isinstance(edits, list):
        wrong = [
            str(e.get("kind"))
            for e in edits
            if isinstance(e, dict) and e.get("kind") not in KINDS[group]
        ]
        if wrong and all(k in KINDS[_other(group)] for k in wrong):
            raise ProposalError(
                f"{TOOL_OF[group]} 只收 {' / '.join(KINDS[group])}；"
                f"{' / '.join(sorted(set(wrong)))} 请用 {_OTHER[group]}"
            )
    try:
        parsed: list[ProposedEdit] = _ADAPTER[group].validate_python(edits)
        check_proposal(summary, parsed)
    except ValidationError as exc:
        raise ProposalError(_message(exc)) from exc
    except ModelRetry as exc:
        raise ProposalError(str(exc)) from exc
    return [e.model_dump(mode="json", exclude_unset=True) for e in parsed]


def _other(group: Group) -> Group:
    return "model" if group == "report" else "report"
