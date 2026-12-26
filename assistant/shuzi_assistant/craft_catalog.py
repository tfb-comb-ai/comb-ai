from __future__ import annotations

import difflib
import fnmatch
import json
import re
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from functools import cache
from pathlib import Path
from typing import Any

import yaml
from pydantic import ValidationError

from shuzi_assistant import office_ops, office_sources
from shuzi_assistant.hardcoded import MIN_SIGNIFICANT, _normalize, _significant
from shuzi_assistant.skills import ParsedSkill, parse_skill_md

DATA = Path(__file__).resolve().parent.parent / "craft"
APPS = {"xlsx": "gridcraft", "docx": "wordcraft", "pptx": "deckcraft"}
MAX_CHANGES = 30
COMMANDS_LIMIT = 12_000

_FILE_KEYS = ("path", "url", "dir", "template")

_NO_SHEET_REFS = {"edit.autoFill": ("source", "target")}
_KEY = re.compile(r'(?:^|[{,|(])\s*"?([A-Za-z_]\w*)"?\??(?=\s*[:,}|)(])')


class CraftProposalError(ValueError):
    def __init__(
        self,
        message: str,
        *,
        code: str = "INVALID_PARAMS",
        index: int | None = None,
        command: str | None = None,
        hint: str | None = None,
        path: str | None = None,
    ) -> None:
        super().__init__(message)
        self.code, self.index, self.command, self.hint, self.path = (
            code,
            index,
            command,
            hint,
            path,
        )

    def details(self) -> dict[str, Any]:
        out = {"index": self.index, "command": self.command, "hint": self.hint, "path": self.path}
        return {k: v for k, v in out.items() if v is not None}


@dataclass(frozen=True)
class Command:
    id: str
    label: str
    params: str

    def line(self) -> str:
        return f"{self.id} — {self.label}" + (f": {self.params}" if self.params else "")

    def keys(self) -> set[str]:

        return set(_KEY.findall(self.params)) if "{" in self.params else set()

    def schema(self) -> dict[str, Any]:

        return _parse(self.params).schema

    def strict(self) -> frozenset[str]:

        return _parse(self.params).strict


_PAIRS = {"{": "}", "[": "]", "(": ")"}
_TYPE_WORDS = {
    "string": "string",
    "bool": "boolean",
    "boolean": "boolean",
    "number": "number",
    "int": "integer",
    "integer": "integer",
    "null": "null",
}
_KEY_HEAD = re.compile(r'^\s*"?([A-Za-z_]\w*)"?(\?)?\s*(?::(.*))?$', re.S)
_BARE = re.compile(r"^[A-Za-z][\w-]*$")
_WORDY = re.compile(r"^[A-Za-z][A-Za-z0-9 ]*$")
_NUM = re.compile(r"^-?\d+(?:\.\d+)?$")
_TRAILING_PAREN = re.compile(r"\s*\([^()]*\)\s*$")
_QUALIFIED = re.compile(
    r"\balso\b|…|\.\.\.|\be\.g\.|\betc\b|\bor any\b|\banything else\b|\bsuch as\b|"
    r"\bfor example\b|\bsee\b",
    re.I,
)
_DEF = re.compile(r"\b(?:where|and)\s+([A-Z]\w*)\s*=\s*\{")
_MORE = re.compile(r"\s*(?:\||\bor\b)\s*\{")


@dataclass(frozen=True)
class _Parsed:
    schema: dict[str, Any]
    strict: frozenset[str]


def _scan(text: str, seps: str = ",|") -> list[tuple[int, str]]:

    out: list[tuple[int, str]] = []
    stack: list[str] = []
    i, quoted = 0, False
    while i < len(text):
        ch = text[i]
        if quoted:
            if ch == "\\":
                i += 1
            elif ch == '"':
                quoted = False
        elif ch == '"':
            quoted = True
        elif ch in _PAIRS:
            stack.append(_PAIRS[ch])
        elif ch in _PAIRS.values():
            if not stack or stack.pop() != ch:
                raise ValueError("括号不配对")
        elif not stack and ch in seps:
            out.append((i, ch))
        i += 1
    if stack or quoted:
        raise ValueError("括号不配对")
    return out


def _closing(text: str, start: int) -> int:

    stack: list[str] = []
    quoted = False
    i = start
    while i < len(text):
        ch = text[i]
        if quoted:
            if ch == "\\":
                i += 1
            elif ch == '"':
                quoted = False
        elif ch == '"':
            quoted = True
        elif ch in _PAIRS:
            stack.append(_PAIRS[ch])
        elif ch in _PAIRS.values():
            if not stack or stack.pop() != ch:
                raise ValueError("括号不配对")
            if not stack:
                return i
        i += 1
    raise ValueError("括号不配对")


def _split(text: str, seps: str) -> list[tuple[str, str]]:

    out, last, sep = [], 0, ""
    for at, ch in _scan(text, seps):
        out.append((sep, text[last:at]))
        last, sep = at + 1, ch
    out.append((sep, text[last:]))
    return out


def _whole(text: str) -> bool:
    try:
        return _closing(text, 0) == len(text) - 1
    except ValueError:
        return False


def _value_type(
    raw: str, defs: dict[str, dict[str, Any]], qualified: bool
) -> tuple[dict[str, Any], bool]:

    text = raw.strip()
    qualified = qualified or bool(_QUALIFIED.search(text))
    while _TRAILING_PAREN.search(text) and not text.startswith("("):
        text = _TRAILING_PAREN.sub("", text).strip()
    if not text or _QUALIFIED.search(text):
        return {}, False
    try:
        alts = [piece.strip() for _, piece in _split(text, "|")]
    except ValueError:
        return {}, False
    if len(alts) == 1 and text.startswith('"') and text.endswith('"') and "|" in text[1:-1]:
        words = text[1:-1].split("|")
        if all(_BARE.match(w) for w in words) and len(words) >= 3 and not qualified:
            return {"enum": words}, False
        return {"type": "string", "examples": words}, False
    tight = not re.search(r"\s\||\|\s", text)
    kinds: list[str] = []
    literals: list[Any] = []
    bare: list[str] = []
    shapes: list[dict[str, Any]] = []
    words_only = True
    for a in alts:
        shape: dict[str, Any] | None = None
        if a in _TYPE_WORDS:
            kinds.append(_TYPE_WORDS[a])
        elif a.endswith("[]") and a[:-2] in _TYPE_WORDS:
            kinds.append("array")
            shape = {"type": "array", "items": {"type": _TYPE_WORDS[a[:-2]]}}
        else:
            words_only = False
            if len(a) >= 2 and a.startswith('"') and a.endswith('"') and '"' not in a[1:-1]:
                kinds.append("string")
                literals.append(a[1:-1])
            elif _NUM.match(a):
                kinds.append("number")
                literals.append(float(a) if "." in a else int(a))
            elif a in ("true", "false"):
                kinds.append("boolean")
            elif a in defs:
                kinds.append("object")
                shape = defs[a]
            elif a.endswith("[]") and a[:-2] in defs:
                kinds.append("array")
                shape = {"type": "array", "items": defs[a[:-2]]}
            elif a.startswith("[") and _whole(a):
                kinds.append("array")
                inner = a[1:-1].strip()
                shape = {"type": "array", "items": defs[inner]} if inner in defs else None
            elif a.startswith("{") and _whole(a):
                kinds.append("object")
                try:
                    props = _object_keys(a[1:-1], defs)
                except ValueError:
                    props = {}
                shape = {"type": "object", "properties": props} if props else None
            elif _BARE.match(a):
                bare.append(a)
            else:
                return {}, False
        if shape is not None:
            shapes.append(shape)
    if bare:
        if len(alts) >= 2 and len(bare) == len(alts) and tight and not qualified:
            return {"enum": bare}, False
        return {}, False
    if len(alts) >= 2 and literals and len(literals) == len(alts) and tight:
        if all(isinstance(v, int | float) for v in literals) and not qualified:
            return {"enum": literals}, False
        if all(isinstance(v, str) for v in literals):
            if len(literals) >= 3 and all(_WORDY.match(v) for v in literals) and not qualified:
                return {"enum": literals}, False
            return {"type": "string", "examples": literals}, False
    if len(alts) == 1 and len(shapes) == 1:
        return shapes[0], words_only and not qualified
    unique = list(dict.fromkeys(kinds))
    if "integer" in unique and "number" in unique:
        unique.remove("integer")
    return {"type": unique[0] if len(unique) == 1 else unique}, words_only and not qualified


def _object_keys(
    body: str,
    defs: dict[str, dict[str, Any]],
    strict: set[str] | None = None,
    qualified: bool = False,
) -> dict[str, dict[str, Any]]:

    keys: dict[str, dict[str, Any]] = {}

    def put(key: str, value: str | None) -> None:
        if value is None:
            keys[key] = {}
            return
        keys[key], sure = _value_type(value, defs, qualified)
        if sure and strict is not None:
            strict.add(key)

    for _, segment in _split(body, ",;"):
        if not segment.strip():
            continue
        spans, at = [], 0
        for sep, piece in _split(segment, "|"):
            at += len(sep)
            spans.append((at, piece))
            at += len(piece)
        key: str | None = None
        value_at: int | None = None
        end = 0
        for start, piece in spans:
            bare = piece
            while _TRAILING_PAREN.search(bare) and ":" not in bare:
                bare = _TRAILING_PAREN.sub("", bare)
            m = _KEY_HEAD.match(bare)
            if m and (key is None or m.group(3) is not None or value_at is None):
                if key is not None:
                    put(key, segment[value_at:end] if value_at is not None else None)
                key = m.group(1)
                value_at = start + piece.index(":") + 1 if m.group(3) is not None else None
            elif key is None or value_at is None:
                key = None
                break
            end = start + len(piece)
        if key is not None:
            put(key, segment[value_at:end] if value_at is not None else None)
    return keys


def _definitions(text: str) -> dict[str, dict[str, Any]]:

    defs: dict[str, dict[str, Any]] = {}
    for m in _DEF.finditer(text):
        try:
            end = _closing(text, m.end() - 1)
            props = _object_keys(text[m.end() : end], {})
        except ValueError:
            continue
        defs[m.group(1)] = {"type": "object", "properties": props}
    return defs


@cache
def _parse(params: str) -> _Parsed:
    old = set(_KEY.findall(params)) if "{" in params else set()
    text = params.strip()
    props: dict[str, dict[str, Any]] = {}
    strict: set[str] = set()
    closed = bool(old)
    parsed = False
    if text.startswith("{"):
        try:
            head = text.split("→", 1)[0]
            defs = _definitions(head)
            spans: list[tuple[int, int]] = []
            i: int | None = 0
            while i is not None:
                end = _closing(head, i)
                spans.append((i, end))
                more = _MORE.match(head, end + 1)
                i = more.end() - 1 if more else None

            outside = head[spans[-1][1] + 1 :].split(" where ", 1)[0]
            qualified = bool(_QUALIFIED.search(outside))
            for start, end in spans:
                for k, v in _object_keys(head[start + 1 : end], defs, strict, qualified).items():
                    props[k] = v if k not in props or props[k] == v else {}
            if len(spans) > 1:
                strict.clear()
            closed = closed or text.startswith("{}")
            parsed = True
        except ValueError:
            props, strict = {}, set()
    schema: dict[str, Any] = {"type": "object", "properties": props}
    stray = sorted(old - set(props))
    if stray and parsed:
        schema["patternProperties"] = {f"^({'|'.join(stray)})$": {}}
    elif stray:
        schema["properties"] = {k: {} for k in stray}
    if closed:
        schema["additionalProperties"] = False
    return _Parsed(schema, frozenset(strict & set(props)))


def _schema_of(params: str) -> dict[str, Any]:
    return _parse(params).schema


def coverage(command: Command) -> str:

    schema = command.schema()
    props = schema["properties"]
    if not props:
        return "none" if schema.get("additionalProperties") is False else "untyped"
    typed = sum(1 for v in props.values() if v)
    return "full" if typed == len(props) else "partial" if typed else "untyped"


_JSON_TYPES: dict[str, Any] = {
    "string": lambda v: isinstance(v, str),
    "number": lambda v: isinstance(v, int | float) and not isinstance(v, bool),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "null": lambda v: v is None,
    "array": lambda v: isinstance(v, list),
    "object": lambda v: isinstance(v, dict),
}


def _kind(value: Any) -> str:
    return next(
        (t for t in ("boolean", "integer", "number", "string", "null", "array", "object")
         if _JSON_TYPES[t](value)),
        type(value).__name__,
    )  # fmt: skip


def _mismatch(schema: dict[str, Any], value: Any) -> str | None:

    if "enum" in schema and value not in schema["enum"]:
        allowed = "、".join(map(str, schema["enum"][:12]))
        return f"不在清单写的取值里（{allowed}；给的是 {json.dumps(value, ensure_ascii=False)}）"
    types = schema.get("type")
    if types is not None:
        wanted = [types] if isinstance(types, str) else types
        if not any(_JSON_TYPES[t](value) for t in wanted):
            return f"要是 {' / '.join(wanted)}（给的是 {_kind(value)}）"
    return None


def param_problems(
    command: Command, params: dict[str, Any]
) -> tuple[tuple[str, str] | None, list[str]]:

    props = command.schema()["properties"]
    sure = command.strict()
    notes: list[str] = []
    for key, value in params.items():
        sub = props.get(key)
        if not sub:
            continue
        said = _mismatch(sub, value)
        if said is None:
            continue
        if key in sure and "enum" not in sub:
            return (f"params.{key}", said), notes
        notes.append(f"params.{key} {said}：要是写错了请改（清单之外的写法执行器可能不认）")
    return None, notes


@dataclass(frozen=True)
class App:
    name: str
    version: str
    commands: dict[str, Command]
    allow: tuple[str, ...]
    deny: tuple[str, ...]

    def allowed(self, command: str) -> bool:
        return command in self.commands and allowed(self.allow, self.deny, command)

    def usable(self) -> list[Command]:
        return [c for c in self.commands.values() if allowed(self.allow, self.deny, c.id)]


def allowed(
    allow: tuple[str, ...] | list[str], deny: tuple[str, ...] | list[str], command: str
) -> bool:
    hit = lambda pats: any(fnmatch.fnmatchcase(command, p) for p in pats)  # noqa: E731
    return hit(allow) and not hit(deny)


def _versions(versions: dict[str, Any]) -> dict[str, dict[str, Any]]:

    out = {}
    for app, spec in versions["apps"].items():
        seen = [v["version"] for v in spec["versions"]]
        if len(seen) != len(set(seen)):
            raise ValueError(f"{app} 的版本有重复")
        current = next((v for v in spec["versions"] if v["version"] == spec["current"]), None)
        if current is None or current.get("status") not in ("stable", "trial"):
            raise ValueError(f"{app} 的 current 要是列表里 stable / trial 的版本")
        for v in spec["versions"]:
            if not (DATA / v["commands"]).is_file():
                raise ValueError(f"{app} {v['version']} 没有命令清单 {v['commands']}")
        out[app] = current
    return out


@cache
def catalog() -> dict[str, App]:

    current = _versions(yaml.safe_load((DATA / "versions.yml").read_text()))
    policy = yaml.safe_load((DATA / "policy.yml").read_text())
    out = {}
    for fmt, name in APPS.items():
        v = current[name]
        raw = json.loads((DATA / v["commands"]).read_text())
        out[fmt] = App(
            name=name,
            version=str(v["version"]),
            commands={c["id"]: Command(c["id"], c["label"], c["params"]) for c in raw},
            allow=tuple(policy[name].get("allow") or ()),
            deny=tuple(policy[name].get("deny") or ()),
        )
    return out


@cache
def skills() -> list[ParsedSkill]:

    return [parse_skill_md((DATA / "skills" / n / "SKILL.md").read_text()) for n in APPS.values()]


@cache
def zh_terms() -> dict[str, tuple[str, ...]]:

    raw = yaml.safe_load((DATA / "zh_terms.yml").read_text())
    return {str(k): tuple(str(w).lower() for w in v) for k, v in raw.items()}


_CJK = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]+")


def search_terms(search: str) -> tuple[list[tuple[str, ...]], list[str]]:

    terms: list[tuple[str, ...]] = []
    unknown: list[str] = []
    table = zh_terms()
    longest = max(map(len, table), default=1)
    for word in search.split():
        at = 0
        for m in _CJK.finditer(word):
            rest = word[at : m.start()].strip().lower()
            if rest:
                terms.append((rest,))
            run, i, skipped = m.group(), 0, ""
            while i < len(run):
                hit = next(
                    (run[i : i + n] for n in range(min(longest, len(run) - i), 0, -1)
                     if run[i : i + n] in table),
                    None,
                )  # fmt: skip
                if hit is None:
                    skipped += run[i]
                    i += 1
                    continue
                if skipped:
                    unknown.append(skipped)
                    skipped = ""
                terms.append(table[hit])
                i += len(hit)
            if skipped:
                unknown.append(skipped)
            at = m.end()
        rest = word[at:].strip().lower()
        if rest:
            terms.append((rest,))
    return terms, unknown


def _haystack(c: Command) -> str:
    return f"{c.id} {c.label} {c.params}".lower()


_WORD = re.compile(r"[A-Za-z][a-z0-9]*|[0-9]+")


def _tokens(text: str) -> list[str]:

    return [w.lower() for part in re.split(r"[^A-Za-z0-9]+", text) for w in _WORD.findall(part)]


def _grams(words: list[str]) -> set[str]:

    return {"".join(words[i:j]) for i in range(len(words)) for j in range(i + 1, len(words) + 1)}


@cache
def _index(c: Command) -> tuple[set[str], set[str], set[str], set[str]]:

    group, _, name = c.id.partition(".")
    return (
        _grams(_tokens(group)),
        _grams(_tokens(name)),
        _grams(_tokens(c.label)),
        set(_tokens(c.params)),
    )


def _score(c: Command, alts: tuple[str, ...]) -> float:

    group, name, label, params = _index(c)
    best = 0.0
    for k, word in enumerate(alts):
        for w in (word, word + "s", word.removesuffix("s")):
            hit = (
                4
                if w in name
                else 3
                if w in group
                else 2
                if w in label
                else 1
                if w in params
                else 0
            )
            if hit:
                best = max(best, hit - 0.1 * k)
    return best


POPULAR = {
    "xlsx": ("home", "data", "insert", "formulas", "chart", "table", "pivot", "sheet", "review"),
    "docx": ("format", "para", "insert", "table", "styles", "review", "layout", "references"),
    "pptx": ("slide", "shape", "text", "format", "insert", "design", "animation", "table"),
}


def nearest_groups(
    fmt: str, usable: list[Command], terms: list[tuple[str, ...]], n: int = 3
) -> list[str]:

    popular = POPULAR.get(fmt, ())
    groups = list(dict.fromkeys(c.id.split(".")[0] for c in usable))
    if not terms:
        return [g for g in popular if g in groups][:n] or groups[:n]
    score = dict.fromkeys(groups, 0.0)
    for c in usable:
        score[c.id.split(".")[0]] += sum(_score(c, alts) for alts in terms)
    words = [w for alts in terms for w in alts]

    def order(g: str) -> tuple[float, int, float, str]:
        rank = popular.index(g) if g in popular else len(popular)
        like = max((difflib.SequenceMatcher(None, g.lower(), w).ratio() for w in words), default=0)
        return (-score[g], rank, -like, g)

    return sorted(groups, key=order)[:n]


def _matches(usable: list[Command], terms: list[tuple[str, ...]]) -> list[Command]:

    scored = [(c, [_score(c, alts) for alts in terms]) for c in usable]
    hits = [(c, sum(s)) for c, s in scored if all(s)]
    if not hits:
        hits = [
            (c, 0.0) for c in usable if all(any(w in _haystack(c) for w in alts) for alts in terms)
        ]
    hits.sort(key=lambda x: -x[1])
    return [c for c, _ in hits]


def commands(fmt: str, search: str | None = None, *, schemas: bool = False) -> dict[str, Any]:

    app = app_of(fmt)
    usable = app.usable()
    out: dict[str, Any] = {"app": app.name, "version": app.version}
    terms, unknown = search_terms(search or "")
    if not terms and not unknown:
        groups: dict[str, int] = {}
        for c in usable:
            prefix = c.id.split(".")[0]
            groups[prefix] = groups.get(prefix, 0) + 1
        out["groups"] = groups
        out["note"] = '给 search（英文或中文，如 search="sort"、"chart"、"批注"）看具体命令和参数'
        return out
    tried = ["|".join(alts) for alts in terms]
    if (search or "").strip() != " ".join(tried):
        out["terms"] = tried

    hits = _matches(usable, terms) if terms else []
    lines: list[str] = []
    shapes: dict[str, Any] = {}
    size = 0
    for c in hits:
        line = c.line()
        cost = len(line) + 1 + (len(json.dumps(c.schema())) + len(c.id) + 6 if schemas else 0)
        if size + cost > COMMANDS_LIMIT - 2500:
            break
        lines.append(line)
        if schemas:
            shapes[c.id] = c.schema()
        size += cost
    out["commands"] = lines
    if schemas:
        out["params_schema"] = shapes
    if len(lines) < len(hits):
        out["note"] = f"只列了 {len(lines)} / {len(hits)} 条：换个更具体的 search"
    if not hits:
        suggest = nearest_groups(fmt, usable, terms)
        example = suggest[0] if suggest else "sort"
        out["suggest"] = suggest
        said = "、".join(tried) if tried else "（没有认得的词）"
        skipped = f"；没认出的中文：{'、'.join(unknown)}" if unknown else ""
        out["note"] = (
            f"没有找到：试过的英文词 {said}{skipped}。"
            f'最接近的分组：{"、".join(suggest)}——用分组名（如 search="{example}"）'
            "或别的词再找，或不给 search 看全部分组"
        )
    return out


def app_of(fmt: str) -> App:
    app = catalog().get(fmt)
    if app is None:
        raise CraftProposalError(f"{fmt} 文件不用 Craft 命令")
    return app


def _loose(value: Any) -> Any:

    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


_CELL = re.compile(r"^\$?([A-Z]{1,3})\$?([1-9][0-9]*)$")


def _box(ref: Any) -> tuple[int, int, int, int] | None:

    if not isinstance(ref, str) or "!" in ref:
        return None
    ends = [_CELL.match(p.strip()) for p in ref.split(":")]
    if not 1 <= len(ends) <= 2 or not all(ends):
        return None
    cells = [(_col(m.group(1)), int(m.group(2))) for m in ends if m]
    cols, rows = [c for c, _ in cells], [r for _, r in cells]
    return min(cols), min(rows), max(cols), max(rows)


def _col(letters: str) -> int:
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n


def _check_fill_corner(where: str, params: dict[str, Any], index: int | None = None) -> None:

    source, target = _box(params.get("source")), _box(params.get("target"))
    if source is None or target is None:
        return
    sl, st, sr, sb = source
    tl, tt, tr, tb = target
    inside = tl <= sl and tt <= st and sr <= tr and sb <= tb
    cornered = (sl == tl or sr == tr) and (st == tt or sb == tb)
    if not (inside and cornered):
        raise CraftProposalError(
            f"{where}（edit.autoFill）：target 要从 source 那一格起、把它包在角上"
            f"（source {params['source']} 往下填就写 target {params['source']}:…，"
            "如 source C2、target C2:C362）",
            index=index,
            command="edit.autoFill",
            path="params.target",
            hint=f"target 写 {params['source']}:…（从 source 那一格起）",
        )


def validate(fmt: str, raw_changes: Any) -> tuple[list[dict[str, Any]], list[str]]:

    app = app_of(fmt)
    raw = _loose(raw_changes)
    if isinstance(raw, dict):
        raw = [raw]
    if not isinstance(raw, list) or not raw:
        raise CraftProposalError(
            'changes 要是 1–30 条命令的数组，每条 {"command": "…", "params": {…}}',
            hint='changes: [{"command": "…", "params": {…}}]',
        )
    if len(raw) > MAX_CHANGES:
        raise CraftProposalError(
            f"一次最多 {MAX_CHANGES} 条命令（这次 {len(raw)} 条），请拆开",
            code="TOO_MANY_CHANGES",
            hint=f"拆成每份不超过 {MAX_CHANGES} 条的几份提议",
        )
    out, notes = [], []
    for i, item in enumerate(raw, 1):
        item = _loose(item)
        where = f"第 {i} 条"
        if not isinstance(item, dict) or not isinstance(item.get("command"), str):
            raise CraftProposalError(
                f'{where}要是 {{"command": "命令", "params": {{…}}}}（{app.name} 的官方命令，'
                f'用 office_commands(format="{fmt}") 查）',
                index=i,
                hint=f'用 office_commands(format="{fmt}") 查命令',
            )
        command = item["command"].strip()
        if command not in app.commands:
            near = [c for c in app.usable() if command.split(".")[-1].lower() in c.id.lower()][:5]
            hint = f"；名字接近的：{'、'.join(c.id for c in near)}" if near else ""
            raise CraftProposalError(
                f"{where}：{app.name} {app.version} 没有命令「{command}」{hint}。"
                f'用 office_commands(format="{fmt}", search="关键词") 查',
                code="UNKNOWN_COMMAND",
                index=i,
                command=command,
                hint=(f"名字接近的：{'、'.join(c.id for c in near)}；" if near else "")
                + f'用 office_commands(format="{fmt}", search="关键词") 查',
            )
        if not app.allowed(command):
            raise CraftProposalError(
                f"{where}：「{command}」不在允许 AI 用的命令里"
                "（打开 / 保存 / 导出、宏和脚本、读文件和网址这类都不行）",
                code="COMMAND_NOT_ALLOWED",
                index=i,
                command=command,
                hint="换一条允许的命令（office_commands 只列允许的）",
            )
        params = _loose(item.get("params"))
        if params is None:
            params = {}
        if isinstance(item.get("params"), str) and isinstance(params, dict):
            notes.append(f"{where}的 params 写成了 JSON 字符串，已按对象读")
        if not isinstance(params, dict):
            raise CraftProposalError(
                f"{where}（{command}）的 params 要是对象",
                index=i,
                command=command,
                path="params",
                hint="params 写成 {…}，没有参数写 {}",
            )
        if command == "range.setValues" and "source" in params and item.get("source") is None:
            item = {**item, "source": params["source"]}
            params = {k: v for k, v in params.items() if k != "source"}
            notes.append(f"{where}的 source 写在了 params 里，已挪到和 command、params 并列")
        bad = [k for k in _FILE_KEYS if isinstance(params.get(k), str)]
        if bad:
            raise CraftProposalError(
                f"{where}（{command}）：不能用 {bad[0]} 读本地文件或网址",
                code="COMMAND_NOT_ALLOWED",
                index=i,
                command=command,
                path=f"params.{bad[0]}",
                hint=f"去掉 {bad[0]}：执行器不读本地文件和网址",
            )
        spec = app.commands[command]
        schema = spec.schema()
        stray = sorted(k for k in params if not _known_key(schema, k))
        if stray and not schema["properties"] and not schema.get("patternProperties"):
            takers = _taking(app, command, stray[0])
            raise CraftProposalError(
                f"{where}（{command}）不带参数（params 写 {{}}），"
                f"给的 {'、'.join(stray)} 会被悄悄忽略"
                + (f"；带 {stray[0]} 参数的相近命令：{'、'.join(takers)}" if takers else ""),
                index=i,
                command=command,
                path=f"params.{stray[0]}",
                hint=(f"要用 {stray[0]} 换成 {takers[0]}；" if takers else "")
                + "不带参数就写 params: {}",
            )
        if stray:
            raise CraftProposalError(
                f"{where}（{command}）的参数里没有 {'、'.join(stray)}（没写的键会被悄悄忽略）。"
                f"它的参数：{spec.params[:400]}",
                index=i,
                command=command,
                path=f"params.{stray[0]}",
                hint=f"它的参数：{spec.params[:400]}",
            )

        if command == "edit.autoFill":
            _check_fill_corner(where, params, i)
        sheeted = [k for k in _NO_SHEET_REFS.get(command, ()) if "!" in str(params.get(k, ""))]
        if sheeted:
            raise CraftProposalError(
                f"{where}（{command}）的 {'、'.join(sheeted)} 不能带表名（写 C3、C3:C362）："
                '要改别的表先 sheet.activate {"sheet": "表名"}',
                index=i,
                command=command,
                path=f"params.{sheeted[0]}",
                hint='去掉表名；要改别的表先 sheet.activate {"sheet": "表名"}',
            )
        problem, cautions = param_problems(spec, params)
        notes.extend(f"{where}（{command}）的 {c}" for c in cautions)
        if problem:
            path, said = problem
            raise CraftProposalError(
                f"{where}（{command}）的 {path} {said}。它的参数：{spec.params[:400]}",
                index=i,
                command=command,
                path=path,
                hint=f"它的参数：{spec.params[:400]}",
            )
        change: dict[str, Any] = {"command": command, "params": params}
        if item.get("source") is not None:
            change["source"] = _loose(item["source"])
        extra = sorted(set(item) - {"command", "params", "source"})
        if extra:
            raise CraftProposalError(
                f"{where}多了 {'、'.join(extra)}：每条只有 command、params（和 source）",
                index=i,
                command=command,
                hint="每条只写 command、params（和 source）",
            )
        out.append(change)
    return out, notes


def _range_key(text: Any) -> str:
    return re.sub(r"[\s$]", "", str(text)).upper()


def _select_before_fill(changes: list[dict[str, Any]], notes: list[str]) -> list[dict[str, Any]]:

    out: list[dict[str, Any]] = []
    for change in changes:
        params = change["params"]
        area, value = params.get("range"), params.get("input")
        if (
            change["command"] == "range.fill"
            and isinstance(area, str)
            and area.strip()
            and isinstance(value, str)
            and value.lstrip().startswith("=")
        ):
            last = out[-1] if out else None
            if not (
                last is not None
                and last["command"] == "selection.set"
                and _range_key(last["params"].get("range")) == _range_key(area)
            ):
                out.append({"command": "selection.set", "params": {"range": area}})
                notes.append(
                    f"range.fill（{area}）填的是公式：前面补了一条 selection.set 选中同一区域"
                    "——range.fill 按当前选中的格子挪相对引用，不先选中会整列错位"
                )
        out.append(change)
    return out


def _taking(app: App, command: str, key: str, n: int = 3) -> list[str]:

    have = [c.id for c in app.usable() if key in c.schema()["properties"]]
    return sorted(have, key=lambda c: -difflib.SequenceMatcher(None, c, command).ratio())[:n]


def _known_key(schema: dict[str, Any], key: str) -> bool:
    if schema.get("additionalProperties") is not False or key in schema["properties"]:
        return True
    return any(re.match(p, key) for p in schema.get("patternProperties", {}))


def check_proposal(
    fmt: str,
    raw_changes: Any,
    runs: dict[str, dict[str, Any]],
    cells: set[str] | None,
    tables: dict[str, str] | None = None,
    fetched: Mapping[str, Fetched] | None = None,
) -> dict[str, Any]:

    checked, notes = validate(fmt, raw_changes)
    writes: list[dict[str, Any]] = []
    filled_cells = 0
    for i, change in enumerate(checked, 1):
        params, source = change["params"], change.get("source")
        if change["command"] != "range.setValues":
            if source is not None:
                raise CraftProposalError(
                    f"第 {i} 条：只有 range.setValues 能带 source",
                    index=i,
                    command=change["command"],
                    path="source",
                    hint="去掉 source",
                )
            continue
        src: dict[str, Any] | None = None
        if source is not None:
            try:
                src = office_ops.Source.model_validate(source).model_dump()
            except ValidationError as error:
                raise CraftProposalError(
                    f"第 {i} 条的 source 不对：{error.errors()[0]['msg']}；"
                    "写 {query_id, columns, header?}",
                    index=i,
                    command="range.setValues",
                    path="source",
                ) from None
            if src["query_id"] not in runs:
                have = "、".join(list(runs)[:5]) or "（本会话还没有查询）"
                raise CraftProposalError(
                    f"第 {i} 条：source.query_id「{src['query_id']}」"
                    "不是本会话 cube_query 的查询；"
                    f"有的：{have}"
                )
        values = params.get("values")
        if src is not None and wants_fill(values, src):
            got = (fetched or {}).get(src["query_id"])
            if got is None:
                raise CraftProposalError(
                    f"第 {i} 条（range.setValues）没写 values：这里不能按查询取数，"
                    "把要写的值写进 values"
                )
            _source_columns([{"op": "set_values", "source": src}], runs)
            params = _filled(i, params, src, got)
            filled_cells += len(params["values"]) * len(src["columns"])
            if filled_cells > MAX_FILL_CELLS:
                raise CraftProposalError(
                    f"这次提议要写的格子超过 {MAX_FILL_CELLS} 个，太大了：加筛选缩小范围，"
                    "或者分几次提议写"
                )
            change["params"], change["source"] = params, src
            if got.note:
                notes.append(f"第 {i} 条：{got.note}")
            writes.append(
                {
                    "op": "set_values",
                    "range": params["range"],
                    "values": params["values"],
                    "source": src,
                    "filled": True,
                }
            )
            continue
        if not isinstance(values, list) or not all(isinstance(r, list) for r in values):
            raise CraftProposalError(
                f"第 {i} 条（range.setValues）：values 要是二维数组（行 × 列）"
                + ("；带 source 时也可以不写 values，由服务端按查询填" if src is not None else ""),
                index=i,
                command="range.setValues",
                path="params.values",
                hint='values 写成 [["A1", "B1"], ["A2", "B2"]]',
            )
        write: dict[str, Any] = {
            "op": "set_values",
            "range": str(params.get("range") or ""),
            "values": values,
        }
        if src is not None:
            write["source"] = src
            change["source"] = src
            change["params"] = _typed(params, src)
        writes.append(write)
    sourced = [w for w in writes if "source" in w]
    copied = [w for w in sourced if not w.get("filled")]
    if tables is not None:
        for i, write in enumerate(writes, 1):
            if "source" in write and not write.get("filled"):
                query_id = write["source"]["query_id"]
                _check_rows(i, write, tables.get(query_id), runs.get(query_id) or {})
    _source_columns(sourced, runs)
    if copied and cells is not None:
        seen = {_normalize(c) for c in cells}
        unseen = [
            n
            for n in office_ops.numbers_in(copied)
            if _significant(_normalize(n)) >= MIN_SIGNIFICANT and _normalize(n) not in seen
        ]
        if unseen:
            raise CraftProposalError(
                f"带 source 写进去的这些数不在本会话的查询结果里：{'、'.join(unseen[:5])}。"
                "写进去的要是 cube_query 查到的原值（不四舍五入、不换算）；算出来的数写成公式"
            )
    checked = _select_before_fill(checked, notes)
    app = app_of(fmt)
    out: dict[str, Any] = {"app": app.name, "version": app.version, "changes": checked}
    if notes:
        out["notes"] = notes
    if sourced:
        filled = {w["source"]["query_id"] for w in sourced if w.get("filled")}
        out["sources"] = {
            q: (fetched or {})[q].request if q in filled else runs[q]
            for q in dict.fromkeys(w["source"]["query_id"] for w in sourced)
        }
    unsourced = office_ops.unsourced_query_numbers(writes, cells or ())
    if unsourced:
        out["no_source"] = {
            "ranges": list(unsourced),
            "note": (
                "这几块写的是 cube_query 查到的数，但没带 source：向用户汇报时说明这几块是写死的数"
            ),
        }
    return out


def _source_columns(sourced: list[dict[str, Any]], runs: dict[str, dict[str, Any]]) -> None:
    try:
        office_ops._check_source_columns(sourced, runs)
    except office_ops.OfficeProposalError as error:
        raise CraftProposalError(
            str(error).replace("（set_values）", "（range.setValues）")
        ) from error


MAX_FILL_ROWS = 5000
MAX_FILL_CELLS = 100_000

_SHAPE_KEYS = ("responseFormat", "response_format", "compareShape", "compare_shape")

RunQuery = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class Fetched:
    request: dict[str, Any]
    rows: list[dict[str, Any]]
    annotation: dict[str, Any]
    note: str | None = None


def wants_fill(values: Any, source: dict[str, Any]) -> bool:

    if values is None or values == []:
        return True
    return bool(
        source.get("header")
        and isinstance(values, list)
        and len(values) == 1
        and isinstance(values[0], list)
    )


def fill_targets(fmt: str, raw_changes: Any) -> list[str]:

    try:
        checked, _ = validate(fmt, raw_changes)
    except CraftProposalError:
        return []
    found: list[str] = []
    for change in checked:
        source = change.get("source")
        if change["command"] != "range.setValues" or not isinstance(source, dict):
            continue
        query_id = source.get("query_id")
        if isinstance(query_id, str) and wants_fill(change["params"].get("values"), source):
            found.append(query_id)
    return list(dict.fromkeys(found))


def fill_request(request: Mapping[str, Any]) -> dict[str, Any]:

    body = {k: v for k, v in request.items() if not k.startswith("_") and k != "cursor"}
    inner = body.get("query")
    query = {k: v for k, v in (inner if isinstance(inner, dict) else {}).items()}
    for key in _SHAPE_KEYS:
        query.pop(key, None)
    limit = query.get("limit")
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_FILL_ROWS:
        query["limit"] = MAX_FILL_ROWS
    body["query"] = query
    return body


async def fetch_rows(query_id: str, request: Mapping[str, Any], run_query: RunQuery) -> Fetched:

    body = fill_request(request)
    limit = int(body["query"]["limit"])
    inner = request.get("query")
    asked = inner.get("limit") if isinstance(inner, dict) else None
    explicit = isinstance(asked, int) and not isinstance(asked, bool) and asked <= MAX_FILL_ROWS
    rows: list[dict[str, Any]] = []
    annotation: dict[str, Any] = {}
    cursor: str | None = None
    for _ in range(MAX_FILL_ROWS):
        result = await run_query({**body, "cursor": cursor} if cursor else body)
        data = result.get("data")
        if not isinstance(data, list) or not all(isinstance(r, dict) for r in data):
            raise CraftProposalError(
                f"查询 {query_id} 的结果不是一行一行的表"
                "（写了 responseFormat / compareShape 之类？），"
                "不能直接写进表格：重新 cube_query 一次普通查询再写"
            )
        if not annotation and isinstance(result.get("annotation"), dict):
            annotation = result["annotation"]
        rows.extend(data)
        nxt = result.get("next_cursor")
        cursor = nxt if isinstance(nxt, str) and nxt else None
        if cursor is None or len(rows) >= limit or not data:
            break
    more = cursor is not None or len(rows) > limit
    rows = rows[:limit]
    note = None
    if more and not explicit:
        raise CraftProposalError(
            f"查询 {query_id} 超过 {MAX_FILL_ROWS} 行，一次写不下：加筛选缩小范围，"
            "或者按时间 / 类别分成几次查询、分几块写"
        )
    if more:
        note = f"查询 {query_id} 写了 limit {limit}，后面还有行：只写了前 {limit} 行"
    return Fetched(request=body, rows=rows, annotation=annotation, note=note)


def _title(annotation: Mapping[str, Any], column: str) -> str:

    for group in ("measures", "dimensions", "timeDimensions", "segments"):
        members = annotation.get(group)
        item = members.get(column) if isinstance(members, dict) else None
        if isinstance(item, dict):
            for key in ("shortTitle", "title"):
                if isinstance(item.get(key), str) and item[key].strip():
                    return str(item[key])
    return column


def _filled(i: int, params: dict[str, Any], source: dict[str, Any], got: Fetched) -> dict[str, Any]:

    where = f"第 {i} 条（range.setValues）"
    columns = source["columns"]
    query_id = source["query_id"]
    if not got.rows:
        raise CraftProposalError(f"{where}：查询 {query_id} 没有返回任何行，没有可写的数据")
    present = {k for row in got.rows for k in row}
    missing = [c for c in columns if c not in present]
    if missing:
        raise CraftProposalError(
            f"{where}：source.columns 里的 {'、'.join(missing[:3])} 不在查询 {query_id} 的结果里；"
            f"结果的列：{'、'.join(sorted(present))}"
        )
    body = [[cell_of(c, row.get(c)) for c in columns] for row in got.rows]
    values: list[list[Any]] = body
    if source.get("header"):
        given = params.get("values")
        head = given[0] if isinstance(given, list) and given else None
        if head is not None and len(head) != len(columns):
            raise CraftProposalError(
                f"{where}的表头有 {len(head)} 列，source.columns 写了 {len(columns)} 列"
            )
        values = [list(head) if head is not None else [_title(got.annotation, c) for c in columns]]
        values += body
    return {
        **params,
        "range": _fill_range(where, params.get("range"), len(values), len(columns)),
        "values": values,
        "parse": params.get("parse", False),
    }


def _fill_range(where: str, text: Any, rows: int, cols: int) -> str:

    raw = str(text or "").strip()
    _, cells = office_ops.split_range(raw)
    prefix = raw[: len(raw) - len(cells)] if cells else raw
    parts = cells.split(":")
    start = office_sources._CELL.match(parts[0]) if parts[0] else None
    if start is None or len(parts) > 2:
        raise CraftProposalError(
            f"{where}的 range 写这块区域左上角的格子（如 Sheet1!A1），服务端按查询的行列数展开"
        )
    c0, r0 = office_sources._col(start.group(1)), int(start.group(2))
    end = f"{office_sources._letters(c0 + cols - 1)}{r0 + rows - 1}"
    first = f"{office_sources._letters(c0)}{r0}"
    if len(parts) == 2:
        stop = office_sources._CELL.match(parts[1])
        size = (
            (int(stop.group(2)) - r0 + 1, office_sources._col(stop.group(1)) - c0 + 1)
            if stop
            else None
        )
        if size != (rows, cols):
            raise CraftProposalError(
                f"{where}的 range 是 {cells}，要写的是 {rows} 行 × {cols} 列（{first}:{end}）："
                f"只写起点 {first} 就行"
            )
    return prefix + (first if (rows, cols) == (1, 1) else f"{first}:{end}")


def _norm(value: Any) -> str:

    if isinstance(value, bool) or value is None:
        return "" if value is None else str(value).lower()
    text = str(value).strip()
    if isinstance(value, int | float) or _PLAIN_NUMBER.match(text) or _SIGNED.match(text):
        try:
            return format(Decimal(text).normalize(), "f")
        except InvalidOperation:
            return text
    return text


_SIGNED = re.compile(r"^-?\d+(?:\.\d+)?$")


def _query_rows(text: str | None) -> tuple[list[str], list[list[Any]]] | None:

    try:
        body = json.loads(text or "")
    except ValueError:
        return None
    if not isinstance(body, dict):
        return None
    columns, rows = body.get("columns"), body.get("rows")
    if isinstance(columns, list) and isinstance(rows, list):
        return [str(c) for c in columns], [r for r in rows if isinstance(r, list)]
    data = body.get("data")
    if isinstance(data, list) and data and all(isinstance(r, dict) for r in data):
        keys = list(dict.fromkeys(k for r in data for k in r))
        return keys, [[r.get(k) for k in keys] for r in data]
    return None


def _check_rows(i: int, write: dict[str, Any], text: str | None, request: dict[str, Any]) -> None:

    table = _query_rows(text)
    columns = write["source"]["columns"]
    if table is None or not all(c in table[0] for c in columns):
        return
    _, dims = office_ops._query_columns(request)
    times = {d for d, g in dims if g} | {f"{d}.{g}" for d, g in dims if g}
    index = [table[0].index(c) for c in columns]
    known = {tuple(_norm(row[j] if j < len(row) else None) for j in index) for row in table[1]}
    values = write["values"][1:] if write["source"].get("header") else write["values"]
    where = f"第 {i} 条（range.setValues）"
    for n, row in enumerate(values, 2 if write["source"].get("header") else 1):
        if len(row) != len(columns):
            raise CraftProposalError(
                f"{where}的第 {n} 行有 {len(row)} 列，source.columns 写了 {len(columns)} 列："
                "区域从左到右每一列对应 columns 里的一项"
            )
        cells = [_norm(v) for v in row]
        mask = [
            not (isinstance(v, str) and v.startswith("=")) and c not in times
            for v, c in zip(row, columns, strict=True)
        ]
        if not all(mask):
            hit = any(
                all(m is False or a == b for a, b, m in zip(cells, k, mask, strict=True))
                for k in known
            )
        else:
            hit = tuple(cells) in known
        if not hit:
            shown = "、".join(str(v) for v in row)[:120]

            if n == 1 and not write["source"].get("header") and _looks_like_header(row):
                raise CraftProposalError(
                    f"{where}的第 1 行（{shown}）看起来是表头：表头要写 source.header: true"
                    "（数据由服务端按查询填，values 里只写这一行表头、或干脆不写 values）"
                )
            raise CraftProposalError(
                f"{where}的第 {n} 行（{shown}）和查询 {write['source']['query_id']} "
                f"的任何一行都对不上（按 source.columns：{'、'.join(columns)}）。"
                "同一行的维度和度量要照抄查询结果的同一行"
                "（可以换行的顺序、少写几行，但不能挪行、串列、改值）"
            )


def _looks_like_header(row: list[Any]) -> bool:

    return bool(row) and all(
        isinstance(v, str) and v.strip() and not _SIGNED.match(v.strip()) for v in row
    )


_PLAIN_NUMBER = re.compile(r"^-?(?:0|[1-9]\d*)(?:\.\d+)?$")


_MIDNIGHT = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?$")


def cell_of(column: str, value: Any) -> Any:

    if value is None or isinstance(value, int | float) and not isinstance(value, bool):
        return value
    if not isinstance(value, str):
        return str(value).lower() if isinstance(value, bool) else str(value)
    if _PLAIN_NUMBER.match(value):
        return float(value) if "." in value else int(value)
    m = _MIDNIGHT.match(value)
    if not m:
        return value
    y, mo, d = m.groups()
    grain = column.rpartition(".")[2]
    if grain in ("hour", "minute", "second"):
        return value
    if grain == "year":
        return y
    if grain == "quarter":
        return f"{y}Q{(int(mo) - 1) // 3 + 1}"
    if grain == "month":
        return f"{y}-{mo}"
    return f"{y}-{mo}-{d}"


def _typed(params: dict[str, Any], source: dict[str, Any]) -> dict[str, Any]:

    columns = source["columns"]
    rows = params["values"]
    head = 1 if source.get("header") else 0
    values = rows[:head] + [
        [cell_of(columns[j] if j < len(columns) else "", v) for j, v in enumerate(row)]
        for row in rows[head:]
    ]
    return {**params, "values": values, "parse": params.get("parse", False)}


def is_commands(changes: Any) -> bool:

    return (
        isinstance(changes, list)
        and bool(changes)
        and all(isinstance(c, dict) and isinstance(c.get("command"), str) for c in changes)
    )


def job(fmt: str, data: str, changes: list[dict[str, Any]]) -> dict[str, Any]:

    app = app_of(fmt)
    return {
        "app": app.name,
        "version": app.version,
        "file": data,
        "commands": [{"command": c["command"], "params": c.get("params") or {}} for c in changes],
    }
