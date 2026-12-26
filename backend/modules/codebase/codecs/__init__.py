from __future__ import annotations

import ast
import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

import yaml

from contracts.errors import AppError
from contracts.script import ScriptDefinition
from contracts.semantic_model import PublishedSemanticModel
from core.instance_ids import INSTANCE_SUFFIX as INSTANCE_SUFFIX
from core.instance_ids import PRODUCTION as PRODUCTION
from core.instance_ids import report_id as report_id
from core.sql_gate import assert_single_select

Kind = Literal[
    "dataset",
    "model",
    "chart",
    "dashboard",
    "dataapp",
    "graphic",
    "perspective",
    "table",
    "workflow",
    "script",
]
MANIFESTS: dict[str, Kind] = {
    "dataset.yaml": "dataset",
    "model.yaml": "model",
    "chart.yaml": "chart",
    "dashboard.yaml": "dashboard",
    "dataapp.yaml": "dataapp",
    "graphic.yaml": "graphic",
    "perspective.yaml": "perspective",
    "table.yaml": "table",
    "workflow.yaml": "workflow",
    "script.yaml": "script",
}
MANIFEST_OF: dict[Kind, str] = {kind: name for name, kind in MANIFESTS.items()}


REPORT_KINDS: frozenset[str] = frozenset(
    {"chart", "dashboard", "dataapp", "graphic", "perspective"}
)

IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_REPORT_CODE = re.compile(r"^[^\s/\\:*?\"<>|]{1,100}$")


def code_ok(kind: str, code: str) -> bool:

    return bool((_REPORT_CODE if kind in REPORT_KINDS else IDENTIFIER).match(code))


CODE_LIMITS: dict[str, int] = {"dataset": 118, "model": 118, "table": 54, "workflow": 54}


@dataclass(frozen=True)
class Issue:
    path: str
    message: str
    severity: Literal["error", "warning"] = "error"


@dataclass(frozen=True)
class Resource:
    kind: Kind
    code: str

    directory: str

    def file(self, name: str) -> str:
        return f"{self.directory}/{name}" if self.directory else name


class CodecError(Exception): ...


@dataclass
class Context:
    space_id: str

    connection: Callable[[str], str] = lambda name: name
    connection_name: Callable[[str], str] = lambda connection_id: connection_id

    upload: Callable[[str, str], str | None] = lambda dataset, table: None

    revision: Callable[[str], int] = lambda dataset: 1

    published_model: Callable[[str], PublishedSemanticModel | None] = lambda code: None

    chart_codes: set[str] = field(default_factory=set)

    script: Callable[[str], ScriptDefinition | None] = lambda code: None

    dataset_tables: set[tuple[str, str]] = field(default_factory=set)

    registrations: dict[str, str] = field(default_factory=dict)

    instances: dict[tuple[str, str], str] = field(default_factory=dict)

    def instance(self, kind: str, code: str) -> str:
        found = self.instances.get((kind, code))
        if found is not None:
            return found
        return report_id(self.space_id, kind, code) if kind in REPORT_KINDS else code

    def code_of(self, kind: str, value: str) -> str:

        for (k, code), instance in self.instances.items():
            if k == kind and instance == value:
                return code
        return value

    def explores(self, value: Any, *, forward: bool = True) -> Any:

        pairs = [
            (f"{code}__", f"{instance}__")
            for (kind, code), instance in self.instances.items()
            if kind == "model" and instance != code
        ]
        if not pairs:
            return value
        if not forward:
            pairs = [(new, old) for old, new in pairs]
        pairs.sort(key=lambda pair: len(pair[0]), reverse=True)

        def rename(text: str) -> str:
            for old, new in pairs:
                if text.startswith(old) and not (forward and text.startswith(new)):
                    return new + text[len(old) :]
            return text

        def walk(node: Any) -> Any:
            if isinstance(node, str):
                return rename(node)
            if isinstance(node, list):
                return [walk(item) for item in node]
            if isinstance(node, dict):
                return {rename(k) if isinstance(k, str) else k: walk(v) for k, v in node.items()}
            return node

        return walk(value)


def discover(paths: Iterable[str]) -> tuple[list[Resource], list[Issue]]:

    found: list[Resource] = []
    issues: list[Issue] = []
    paths = sorted(paths)

    datasets = {p.rpartition("/")[0] for p in paths if p.rpartition("/")[2] == "dataset.yaml"}
    for path in paths:
        directory, _, name = path.rpartition("/")
        kind = MANIFESTS.get(name)
        if kind is None or (kind == "table" and directory in datasets):
            continue
        code = directory.rpartition("/")[2]
        if not code or not code_ok(kind, code):
            issues.append(Issue(path, f"资源目录名不能作为编码：{code or '（仓库根目录）'}"))
            continue
        if kind in CODE_LIMITS and INSTANCE_SUFFIX.search(code):
            issues.append(
                Issue(
                    path, f"编码 {code} 不能以 __ 加 8 位十六进制结尾：这个形状保留给环境实例编号"
                )
            )
            continue
        if len(code) > CODE_LIMITS.get(kind, len(code)):
            issues.append(
                Issue(path, f"编码最长 {CODE_LIMITS[kind]} 个字符（要给环境实例编号的后缀留位置）")
            )
            continue
        found.append(Resource(kind, code, directory))
    directories = {r.directory for r in found}
    resources: list[Resource] = []
    seen: dict[tuple[str, str], str] = {}
    for resource in found:
        parents = [
            resource.directory.rsplit("/", n)[0]
            for n in range(1, resource.directory.count("/") + 1)
        ]
        if any(parent in directories for parent in parents):
            issues.append(
                Issue(resource.file(MANIFEST_OF[resource.kind]), "资源目录不能放在另一个资源目录里")
            )
            continue
        key = (
            "report" if resource.kind in REPORT_KINDS else resource.kind,
            resource.code,
        )
        if key in seen:
            issues.append(
                Issue(
                    resource.file(MANIFEST_OF[resource.kind]),
                    f"编码 {resource.code} 和 {seen[key]} 重复",
                )
            )
            continue
        seen[key] = resource.directory
        resources.append(resource)
    return resources, issues


def files_of(resource: Resource, files: dict[str, str]) -> dict[str, str]:

    prefix = f"{resource.directory}/" if resource.directory else ""
    return {path[len(prefix) :]: text for path, text in files.items() if path.startswith(prefix)}


_LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader)


def parse_yaml(text: str) -> Any:

    return yaml.load(text, Loader=_LOADER)  # noqa: S506  # nosec


def load_yaml(text: str, path: str, issues: list[Issue]) -> dict[str, Any]:
    try:
        value = parse_yaml(text) if text.strip() else {}
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        where = f"第 {mark.line + 1} 行：" if mark is not None else ""
        issues.append(Issue(path, f"YAML 语法错误：{where}{getattr(error, 'problem', error)}"))
        return {}
    if value is None:
        return {}
    if not isinstance(value, dict):
        issues.append(Issue(path, "文件内容必须是映射（键: 值）"))
        return {}
    return value


def localized(value: Mapping[Any, Any]) -> dict[str, Any]:

    return {
        locale: text.model_dump(exclude_none=True) if hasattr(text, "model_dump") else text
        for locale, text in value.items()
    }


def dump_yaml(value: dict[str, Any], existing: str | None = None) -> str:

    if existing and existing.strip():
        try:
            if parse_yaml(existing) == value:
                return existing
            return _merge_dump(value, existing)
        except Exception:  # noqa: BLE001
            pass
    return yaml.safe_dump(
        value, allow_unicode=True, sort_keys=False, default_flow_style=False, width=100
    )


def _merge_dump(value: dict[str, Any], existing: str) -> str:
    import io

    from ruamel.yaml import YAML
    from ruamel.yaml.comments import CommentedMap
    from ruamel.yaml.util import load_yaml_guess_indent

    data, indent, block_seq_indent = load_yaml_guess_indent(existing)
    if not isinstance(data, CommentedMap):
        raise ValueError("原文不是映射")
    _merge(data, value)
    rt = YAML()

    rt.indent(mapping=2, sequence=indent, offset=block_seq_indent)
    rt.width = 100
    rt.allow_unicode = True
    rt.preserve_quotes = True
    out = io.StringIO()
    rt.dump(data, out)
    return out.getvalue()


def _merge(target: Any, value: Any) -> Any:

    from ruamel.yaml.comments import CommentedMap, CommentedSeq

    if isinstance(target, CommentedMap) and isinstance(value, dict):
        for key in [k for k in target if k not in value]:
            del target[key]
        for key, new in value.items():
            target[key] = _merge(target[key], new) if key in target else new
        return target
    if isinstance(target, CommentedSeq) and isinstance(value, list):
        for index, new in enumerate(value[: len(target)]):
            target[index] = _merge(target[index], new)
        while len(target) > len(value):
            del target[len(target) - 1]
        for new in value[len(target) :]:
            target.append(new)
        return target
    return target if target == value else value


def pydantic_issues(path: str, error: Exception) -> list[Issue]:
    errors = getattr(error, "errors", None)
    if not callable(errors):
        return [Issue(path, str(error))]
    out = []
    for item in errors():
        where = ".".join(str(part) for part in item.get("loc", ()))
        message = str(item.get("msg", "")).removeprefix("Value error, ")
        out.append(Issue(path, f"{where}：{message}" if where else message))
    return out


def python_issues(path: str, code: str) -> list[Issue]:

    try:
        ast.parse(code)
    except SyntaxError as error:
        return [Issue(path, f"Python 语法错误：第 {error.lineno} 行，{error.msg}")]
    return []


def sql_issues(path: str, sql: str) -> list[Issue]:

    try:
        assert_single_select(sql)
    except AppError as error:
        return [Issue(path, f"SQL 解析不了：{error.message}")]
    return []
