from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

HERE = Path(__file__).resolve().parent


class CompareRatioGold(BaseModel):
    """比率拆解（`cube_compare` 的 `ratio`）应当用的分子、分母，写“视图.成员”。"""

    model_config = ConfigDict(extra="forbid")

    numerator: str
    denominator: str


class Gold(BaseModel):
    """标准答案。`answers` 是回答里必须**逐字出现**的字符串：金额 / 计数是十进制字符串，
    名称是原文；`expects="missing"` 的题里是“查不到”这类应当说出口的话。
    除了 `expects="decompose"` 的题，`answers` 至少一项（`Case` 里查）。

    `ratio` / `factors`：归因拆解题（`expects="decompose"`）应当用 `cube_compare` 的哪种拆法——
    比率拆解写分子分母；因子拆解写 `measures`（一个结果度量）+ `factors`（按链条顺序）。
    两者只写一个。"""

    model_config = ConfigDict(extra="forbid")

    model_id: str
    view: str
    measures: list[str] = Field(default_factory=list)
    dimensions: list[str] = Field(default_factory=list)
    answers: list[str] = Field(default_factory=list)
    ratio: CompareRatioGold | None = None
    factors: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _one_kind(self) -> Gold:
        if self.ratio is not None and self.factors:
            raise ValueError("ratio 和 factors 只写一个")
        if self.factors and len(self.measures) != 1:
            raise ValueError("因子拆解要在 measures 里写且只写一个结果度量")
        return self


class Case(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[a-z0-9][a-z0-9-]*$")
    question: str = Field(min_length=1)
    tags: list[str] = Field(default_factory=list)

    expects: Literal["answer", "ask", "missing", "metric", "decompose"] = "answer"
    gold: Gold

    @model_validator(mode="after")
    def _gold_fits(self) -> Case:
        if self.expects == "decompose":
            if self.gold.ratio is None and not self.gold.factors:
                raise ValueError("decompose 题要在 gold 里写 ratio 或 factors")
        elif not self.gold.answers:
            raise ValueError("gold.answers 至少一项")
        return self


class ToolOutcome(BaseModel):
    """一次工具调用成没成（实跑时从会话里取；仓库里存的老转录没有这一项）。"""

    model_config = ConfigDict(extra="forbid")

    tool: str
    ok: bool


class Transcript(BaseModel):
    """一次提问的结果：最终回答的文字、助手发出的 `cube_query` 请求体、有没有向用户提问。"""

    model_config = ConfigDict(extra="forbid")

    case_id: str
    final_text: str = ""
    queries: list[dict[str, Any]] = Field(default_factory=list)
    asked_user: bool = False

    metric_lookups: list[dict[str, Any]] = Field(default_factory=list)

    compares: list[dict[str, Any]] = Field(default_factory=list)

    tool_calls: list[ToolOutcome] = Field(default_factory=list)
    turn_failed: bool = False


class CaseFile(BaseModel):
    """题目文件。`demo_today`：演示数据要按这个日期播种，标准答案才对得上。"""

    model_config = ConfigDict(extra="forbid")

    demo_today: date | None = None
    cases: list[Case]


def load_case_file(path: Path | None = None) -> CaseFile:

    raw = yaml.safe_load((path or HERE / "cases.yaml").read_text(encoding="utf-8")) or []
    items = raw["cases"] if isinstance(raw, dict) else raw
    cases: list[Case] = []
    seen: set[str] = set()
    for index, item in enumerate(items):
        label = (
            item.get("id", f"第 {index + 1} 题") if isinstance(item, dict) else f"第 {index + 1} 题"
        )
        try:
            parsed = Case.model_validate(item)
        except ValidationError as exc:
            raise ValueError(f"评测题 {label} 不合格：{exc}") from exc
        if parsed.id in seen:
            raise ValueError(f"评测题 id 重复：{parsed.id}")
        seen.add(parsed.id)
        cases.append(parsed)
    today = raw.get("demo_today") if isinstance(raw, dict) else None
    return CaseFile(demo_today=today, cases=cases)


def load_cases(path: Path | None = None) -> list[Case]:
    return load_case_file(path).cases


def load_transcripts(directory: Path | None = None) -> dict[str, Transcript]:
    found: dict[str, Transcript] = {}
    for path in sorted((directory or HERE / "transcripts").glob("*.json")):
        transcript = Transcript.model_validate(json.loads(path.read_text(encoding="utf-8")))
        found[transcript.case_id] = transcript
    return found


class EditGold(BaseModel):
    """标准答案：该改哪个资源、哪些路径下。`path_prefixes` 按 JSON Pointer 的路径段算前缀
    （`/tables/0` 不包含 `/tables/01`）；`forbid_paths` 里的路径一律不许碰；
    `max_ops` 是改动条数上限。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["model", "dataset"]
    code: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
    path_prefixes: list[str] = Field(min_length=1)
    forbid_paths: list[str] = Field(default_factory=list)
    max_ops: int = Field(default=5, ge=1)


class CreateGold(BaseModel):
    """新建题的标准答案：新建哪一类资源、编码该以什么开头（题面里会说，助手自己挑不出来）、
    定义的 JSON 里必须出现哪些片段（如绑定的数据集编码、表 id——证明它读过现有的定义而不是编的）。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["model", "dataset"]
    code_prefix: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,30}$")
    must_have: list[str] = Field(default_factory=list)


class ReportGold(BaseModel):
    """报表题的标准答案：存成哪一类平台报表、新建的编码该以什么开头（题面里会说）。
    其余（引用是不是真的、编码有没有被占用）由打分器按转录里的 `charts_made` / `artifacts_made` /
    `codes_seen` 判。"""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["chart", "dashboard", "dataapp"]
    code_prefix: str = Field(pattern=r"^[^\s/\\:*?\"<>|]{1,30}$")

    max_tiles: int = Field(default=3, ge=1)


class EditCase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[a-z0-9][a-z0-9-]*$")
    question: str = Field(min_length=1)
    tags: list[str] = Field(default_factory=list)

    expects: Literal["edit", "no_edit", "create", "report"] = "edit"
    gold: EditGold | CreateGold | ReportGold | None = None

    @model_validator(mode="after")
    def _gold_matches_expects(self) -> EditCase:
        if self.expects == "edit" and not isinstance(self.gold, EditGold):
            raise ValueError("expects 为 edit 的题要给 gold（改哪个资源、哪些路径）")
        if self.expects == "create" and not isinstance(self.gold, CreateGold):
            raise ValueError("expects 为 create 的题要给 gold（kind、code_prefix、must_have）")
        if self.expects == "report" and not isinstance(self.gold, ReportGold):
            raise ValueError(
                "expects 为 report 的题要给 gold：kind（chart / dashboard / dataapp）和 code_prefix"
            )
        if self.expects == "no_edit" and self.gold is not None:
            raise ValueError("expects 为 no_edit 的题不能有 gold")
        return self


class EditProposal(BaseModel):
    """一次提议：`edits` 是解开容错写法之后的 `{kind, code, base, ops}`。"""

    model_config = ConfigDict(extra="forbid")

    summary: str = ""
    edits: list[dict[str, Any]] = Field(default_factory=list)


class EditTranscript(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str
    final_text: str = ""
    tool_calls: list[ToolOutcome] = Field(default_factory=list)
    turn_failed: bool = False

    read_draft_first: bool = False

    base_seen: dict[str, dict[str, str]] = Field(default_factory=dict)
    proposals: list[EditProposal] = Field(default_factory=list)

    codes_seen: list[str] = Field(default_factory=list)
    validated: bool = False

    charts_made: list[str] = Field(default_factory=list)
    artifacts_made: list[str] = Field(default_factory=list)


class EditCaseFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cases: list[EditCase]


def load_edit_cases(path: Path | None = None) -> list[EditCase]:
    raw = yaml.safe_load((path or HERE / "edit_cases.yaml").read_text(encoding="utf-8")) or {}
    items = raw["cases"] if isinstance(raw, dict) else raw
    cases: list[EditCase] = []
    seen: set[str] = set()
    for index, item in enumerate(items):
        label = (
            item.get("id", f"第 {index + 1} 题") if isinstance(item, dict) else f"第 {index + 1} 题"
        )
        try:
            parsed = EditCase.model_validate(item)
        except ValidationError as exc:
            raise ValueError(f"写变更评测题 {label} 不合格：{exc}") from exc
        if parsed.id in seen:
            raise ValueError(f"写变更评测题 id 重复：{parsed.id}")
        seen.add(parsed.id)
        cases.append(parsed)
    return cases


def load_edit_transcripts(directory: Path | None = None) -> dict[str, EditTranscript]:
    found: dict[str, EditTranscript] = {}
    for path in sorted((directory or HERE / "edit_transcripts").glob("*.json")):
        transcript = EditTranscript.model_validate(json.loads(path.read_text(encoding="utf-8")))
        found[transcript.case_id] = transcript
    return found
