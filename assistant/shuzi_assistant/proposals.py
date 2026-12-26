from __future__ import annotations

import json
import re
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from pydantic_ai import ModelRetry
from pydantic_core import from_json

MASK = "[已隐藏：疑似密钥]"
MAX_EDITS, MAX_OPS, MAX_TOTAL = 6, 40, 60_000
_CODE = r"^[A-Za-z_][A-Za-z0-9_]{0,62}$"


_REPORT_CODE = re.compile(r'^[^\s/\\:*?"<>|\x00-\x1f\x7f\u0085]{1,100}$')
REPORT_KINDS = ("chart", "dashboard", "dataapp")

DOC_FILE = "AGENTS.md"
MAX_TILES = 12
_SHA = re.compile(r"^[0-9a-f]{40,64}$")
_BAD_ESCAPE = re.compile(r"~(?![01])")

Json = str | int | float | bool | list[Any] | dict[str, Any] | None


def _loose_json(value: Any) -> Any:

    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


def _loose_list(value: Any) -> Any:
    value = _loose_json(value)
    return [value] if isinstance(value, dict) else value


def _unique_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    out = dict(pairs)
    if len(out) != len(pairs):
        raise ValueError("键重复")
    return out


def repair_edit_args(args: Any) -> tuple[Any, list[str]]:

    notes: list[str] = []
    parsed = args
    if isinstance(args, str):
        try:
            parsed = from_json(args)
        except ValueError as error:
            if "trailing characters" not in str(error):
                return args, []
            start = len(args) - len(args.lstrip())
            decoder = json.JSONDecoder(object_pairs_hook=_unique_keys)
            try:
                parsed, end = decoder.raw_decode(args, start)
            except ValueError:
                return args, []
            if not isinstance(parsed, dict) or args[end:].strip(" \t\r\n]}"):
                return args, []
            extra = "".join(args[end:].split())
            args = args[:end]
            notes.append(f"参数的 JSON 末尾多了括号「{extra[:20]}」，已去掉；前面的内容一字没改")
    if not isinstance(parsed, dict) or not isinstance(parsed.get("summary"), str):
        return args, notes
    edits = _loose_list(parsed.get("edits"))
    if not isinstance(edits, list):
        return args, notes
    kept = []
    for edit in edits:
        if (
            isinstance(edit, dict)
            and edit.get("kind") in ("model", "dataset", "doc")
            and isinstance(edit.get("summary"), str)
        ):
            notes.append(
                f"edits 里「{edit.get('code')}」这一项不收 summary，已忽略（卡片只显示外层的 "
                f"summary）；原话：{edit['summary']}"
            )
            edit = {k: v for k, v in edit.items() if k != "summary"}
        kept.append(edit)
    return (args if kept == edits else {**parsed, "edits": kept}), notes


def json_problem(args: str) -> str:

    try:
        from_json(args)
    except ValueError as error:
        said = str(error)
    else:
        return ""
    where = re.search(r"line (\d+) column (\d+)$", said)
    spot = ""
    if where:
        raw = args.encode(errors="replace")
        line, column = int(where[1]), int(where[2])
        at = sum(len(x) + 1 for x in raw.split(b"\n")[: line - 1]) + max(column - 1, 0)
        before, after = raw[:at].decode(errors="ignore"), raw[at:].decode(errors="ignore")
        spot = f"出错位置附近的原文：{before[-80:]}【出错处】{after[:80]}\n"
    return (
        f"参数的 JSON 写得不对，没有执行（Invalid JSON: {said}）。\n{spot}"
        "毛病在标出的位置或它前面一点：检查括号配对、逗号和引号，改好再发完整的参数，不要原样重发。"
    )


def _holds_mask(value: Any) -> bool:
    if isinstance(value, str):
        return MASK in value
    if isinstance(value, list):
        return any(_holds_mask(v) for v in value)
    if isinstance(value, dict):
        return any(_holds_mask(v) for v in value.values())
    return False


class EditOp(BaseModel):
    """Subset of RFC 6902 (add / replace / remove; path is a JSON Pointer) plus `replace_text`."""

    model_config = ConfigDict(extra="forbid")

    op: Literal["add", "replace", "remove", "replace_text"]
    path: str = Field(max_length=500)
    value: Json = None
    old: str | None = Field(default=None, max_length=4000)
    new: str | None = Field(default=None, max_length=20000)

    @model_validator(mode="before")
    @classmethod
    def _implied_op(cls, data: Any) -> Any:

        if (
            isinstance(data, dict)
            and "op" not in data
            and {"old", "new"} <= data.keys()
            and "value" not in data
        ):
            return {**data, "op": "replace_text"}
        return data

    @field_validator("path")
    @classmethod
    def _pointer(cls, path: str) -> str:
        segments = path[1:].split("/")
        if not path.startswith("/") or any(not s for s in segments) or _BAD_ESCAPE.search(path):
            raise ValueError(
                f"路径「{path}」不对：要是 JSON Pointer，以 / 开头、不能是根、不能有空的一段，"
                "~ 只能写成 ~0 或 ~1"
            )
        return path

    @model_validator(mode="after")
    def _shape(self) -> EditOp:
        given = self.model_fields_set
        if self.op in ("add", "replace"):
            if "value" not in given:
                raise ValueError(f"{self.op} 要给 value（null 也是合法的值）")
        elif "value" in given:
            raise ValueError(f"{self.op} 不能带 value")
        if self.op == "replace_text":
            if not self.old:
                raise ValueError("replace_text 要给 old（要替换的那一小段原文，不能是空的）")
            if self.new is None:
                raise ValueError("replace_text 要给 new（替换后的文字，可以是空的表示删掉）")
            if self.old == self.new:
                raise ValueError("replace_text 的 old 和 new 一样，没有改动")
        elif "old" in given or "new" in given:
            raise ValueError("old / new 只用于 replace_text")
        if _holds_mask(self.value) or _holds_mask(self.new):
            raise ValueError(f"值里不能出现「{MASK}」：那是被遮蔽的密钥，不要写回，也不要改它")
        return self


def _report_code_problem(code: str) -> str | None:
    if not _REPORT_CODE.match(code) or code[0] in "._" or code[-1] in "._":
        return (
            f'code「{code[:40]}」不能作报表编码：不含空白和 / \\ : * ? " < > |、不超过 100 个字，'
            "不以 . 或 _ 开头结尾（允许中文）"
        )
    return None


class TileRef(BaseModel):
    """One dashboard tile: only the chart code. Layout (position, size, tabs) is done by the
    browser, not by you."""

    model_config = ConfigDict(extra="forbid")

    chart: str = Field(min_length=1, max_length=100)

    @field_validator("chart")
    @classmethod
    def _chart_code(cls, chart: str) -> str:
        problem = _report_code_problem(chart)
        if problem:
            raise ValueError(f"tiles 里的图表编码不对：{problem}")
        return chart


class ProposedEdit(BaseModel):
    """A proposal for one resource (the allowed shapes are in the tool description)."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["model", "dataset", "chart", "dashboard", "dataapp", "doc"]
    code: str = Field(max_length=400)

    @model_validator(mode="before")
    @classmethod
    def _drop_empty_extras(cls, data: Any) -> Any:

        if isinstance(data, dict):
            return {k: v for k, v in data.items() if v is not None or k in cls.model_fields}
        return data

    base: Annotated[dict[str, str] | None, BeforeValidator(_loose_json)] = Field(
        default=None, max_length=200
    )
    ops: Annotated[list[EditOp] | None, BeforeValidator(_loose_list)] = Field(
        default=None, max_length=MAX_OPS
    )
    create: Annotated[dict[str, Any] | None, BeforeValidator(_loose_json)] = None

    name: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    chart_id: str | None = Field(default=None, max_length=200)
    artifact_id: str | None = Field(default=None, max_length=200)
    tiles: Annotated[list[TileRef] | None, BeforeValidator(_loose_list)] = Field(
        default=None, min_length=1, max_length=MAX_TILES
    )

    @field_validator("base")
    @classmethod
    def _sha(cls, base: dict[str, str] | None) -> dict[str, str] | None:
        if base is not None and not all(_SHA.match(v) for v in base.values()):
            raise ValueError(
                "base 要原样抄 code_get 返回的 base（文件名 → 40 到 64 位小写十六进制）；"
                "没读过就先 code_get，不要自己编"
            )
        return base

    def _given(self, *names: str) -> list[str]:
        return [n for n in names if getattr(self, n) is not None]

    @model_validator(mode="after")
    def _shape(self) -> ProposedEdit:
        if self.kind == "doc":
            return self._doc_shape()
        if self.kind in REPORT_KINDS:
            problem = _report_code_problem(self.code)
            if problem:
                raise ValueError(problem)
            return self._report_shape()
        if not re.match(_CODE, self.code):
            raise ValueError(
                f"code「{self.code[:40]}」不对：字母数字下划线，以字母或下划线开头，最长 63 位"
            )
        stray = self._given("chart_id", "artifact_id", "tiles", "name", "description")
        if stray:
            raise ValueError(
                f"{self.kind} 不用 {' / '.join(stray)}（那些只用于图表 / 看板 / 数据应用）："
                "改已有的给 base 和 ops，新建给 create"
            )
        return self._definition_shape()

    def _definition_shape(self) -> ProposedEdit:
        if self.create is not None:
            if self.base is not None or self.ops is not None:
                raise ValueError(
                    "新建（create）不能同时带 base / ops：新建给完整定义，修改才给 base 和 ops"
                )
            if not self.create:
                raise ValueError("create 是新建资源的完整定义，不能是空对象")
            if _holds_mask(self.create):
                raise ValueError(
                    f"create 里不能出现「{MASK}」：那是被遮蔽的密钥，不要写进新建的定义"
                )
            return self
        if not self.base:
            raise ValueError(
                "修改要给 base（原样抄 code_get 返回的 base）和 ops；"
                "新建一个资源改给 create（完整定义），不要给 base / ops"
            )
        if not self.ops:
            raise ValueError("修改要给 ops（1–40 条）；新建一个资源改给 create（完整定义）")
        return self

    def _doc_shape(self) -> ProposedEdit:

        segments = self.code.split("/")
        if segments[-1] != DOC_FILE or any(p in ("", ".", "..") for p in segments):
            raise ValueError(
                f"doc 只用于项目说明：code 要是仓库里名叫 {DOC_FILE} 的文件的路径"
                f"（例如 {DOC_FILE}、模型/{DOC_FILE}），不能有 .. 或空的目录名"
            )
        stray = self._given("chart_id", "artifact_id", "tiles", "name", "description")
        if stray:
            raise ValueError(f"doc 不用 {' / '.join(stray)}：改已有的给 base 和 ops，新建给 create")
        if self.create is not None:
            if self.base is not None or self.ops is not None:
                raise ValueError("新建（create）不能同时带 base / ops")
            text = self.create.get("text")
            if set(self.create) != {"text"} or not isinstance(text, str) or not text.strip():
                raise ValueError("新建项目说明：create 只写 {text: 全文}，text 不能是空的")
            if MASK in text:
                raise ValueError(f"text 里不能出现「{MASK}」：那是被遮蔽的密钥")
            return self
        if not self.base or set(self.base) != {self.code}:
            raise ValueError(
                f'改项目说明要给 base：原样抄 code_get(kind="doc", code="{self.code}") 返回的 base'
                "（键就是这个路径）"
            )
        if not self.ops:
            raise ValueError("改项目说明要给 ops（replace_text）；新建改给 create: {text}")
        for op in self.ops:
            if op.op != "replace_text" or op.path != "/text":
                raise ValueError(
                    '改项目说明只用 {op: "replace_text", path: "/text", old, new}：'
                    "换掉正文里恰好出现一次的一小段，不要整份重写"
                )
        return self

    def _report_shape(self) -> ProposedEdit:
        source = {"chart": "chart_id", "dataapp": "artifact_id", "dashboard": "tiles"}[self.kind]
        hint = {
            "chart": "存对话里的图：chart_id（make_chart 返回的）；改已有的图表：base 和 ops",
            "dataapp": "存对话里的页面：artifact_id（write_artifact 返回的）；整份替换已有的页面："
            "再带 base；改一小段：base 和 ops",
            "dashboard": "新建看板或往已有看板加图块：tiles（只写要新加的图表编码）；"
            "加图块要带 base；改已有的：base 和 ops",
        }[self.kind]
        if self.create is not None:
            raise ValueError(f"{self.kind} 不手写定义（不要给 create）。{hint}")
        others = {"chart_id", "artifact_id", "tiles"} - {source}
        stray = self._given(*sorted(others))
        if stray:
            raise ValueError(f"{self.kind} 不用 {' / '.join(stray)}。{hint}")
        _set = lambda n: bool(getattr(self, n))  # noqa: E731
        if self.kind == "dataapp" and _set("artifact_id") and _set("base") and not _set("ops"):
            if self.name is not None or self.description is not None:
                raise ValueError("整份替换页面不改名也不改说明（name / description 只用于新建）")
            return self
        adding_tiles = self.kind == "dashboard" and _set("tiles")
        if not adding_tiles and _set("base") != _set("ops"):
            raise ValueError("改已有的要同时给 base 和 ops（base 抄 code_get 返回的）。" + hint)
        if _set("ops"):
            if _set(source):
                raise ValueError(f"{source} 和 ops 二选一，不要同时给。{hint}")
            if self.name is not None or self.description is not None:
                raise ValueError("改已有的用 ops 改 name / description，不要另给")
            return self
        if not _set(source):
            raise ValueError(f"{self.kind} 缺少 {source}。{hint}")
        if self.kind == "dashboard" and self.base is not None:
            if self.name is not None or self.description is not None:
                raise ValueError(
                    "往已有看板加图块不改名也不改说明（name / description 只用于新建）"
                )
        elif self.base is not None:
            raise ValueError(f"{source} 是存一个新的，不要带 base。{hint}")
        return self


Edits = Annotated[list[ProposedEdit], BeforeValidator(_loose_list)]


def check_proposal(summary: str, edits: list[ProposedEdit]) -> None:

    if not summary.strip() or len(summary.strip()) > 120:
        raise ModelRetry("说明（summary）要用一句话说清楚这次要改什么（1–120 字）")
    if not edits:
        raise ModelRetry(f"edits 至少要有 1 项，最多 {MAX_EDITS} 项")
    if len(edits) > MAX_EDITS:
        raise ModelRetry(f"一次提议最多 {MAX_EDITS} 个资源，请拆成几次")
    seen = [(e.kind, e.code) for e in edits]
    if len(set(seen)) != len(seen):
        raise ModelRetry("同一个资源在 edits 里重复了：把它的改动合并到一项里")

    position = {(e.kind, e.code): i for i, e in enumerate(edits)}
    for i, edit in enumerate(edits):
        for tile in edit.tiles or []:
            at = position.get(("chart", tile.chart))
            if at is not None and at > i:
                raise ModelRetry(
                    f"看板「{edit.code}」的图块用了同一次提议里新建的图表「{tile.chart}」："
                    "图表要排在看板前面（按顺序写入）"
                )
    size = len(json.dumps([e.model_dump(exclude_unset=True) for e in edits], ensure_ascii=False))
    if size > MAX_TOTAL:
        raise ModelRetry(f"这次提议太大了（{size} 字，上限 {MAX_TOTAL}）：只改需要改的，或拆成几次")
