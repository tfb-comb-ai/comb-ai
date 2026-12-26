from __future__ import annotations

import re
import secrets
import unicodedata
from collections.abc import Callable

from contracts.codes import CodeKind

MAX = 54
SPACE_MAX = 28

ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz"
RANDOM = 4

PREFIX: dict[CodeKind, str] = {
    "table": "tbl",
    "dataset": "dset",
    "model": "mdl",
    "workflow": "wf",
    "connection": "ds",
    "credential": "sec",
    "chart": "cht",
    "dashboard": "dash",
    "dataapp": "app",
    "graphic": "gfx",
    "perspective": "psp",
}
SPACE_PREFIX = "ws"
METRIC_PREFIX = "mtr"


def slug(name: str) -> str:

    from pypinyin import lazy_pinyin

    spelled = "".join(lazy_pinyin(unicodedata.normalize("NFKD", name)))
    return re.sub(r"[^a-z0-9]", "", spelled.lower()) or "new"


def tail() -> str:

    while (chars := "".join(secrets.choice(ALPHABET) for _ in range(RANDOM))).isalpha():
        pass
    return chars


def make(prefix: str, name: str, taken: Callable[[str], bool], *, limit: int = MAX) -> str:

    stem = f"{prefix}_{slug(name)[: limit - len(prefix) - RANDOM - 2]}"
    while taken(code := f"{stem}_{tail()}"):
        pass
    return code


_GENERATED = re.compile(
    rf"^(?P<stem>(?:[a-z0-9_]+_)?(?:{'|'.join([*PREFIX.values(), METRIC_PREFIX])})_[a-z0-9]+)"
    rf"_(?=[a-z]*[0-9])[{ALPHABET}]{{{RANDOM}}}$"
)


def another(code: str, taken: Callable[[str], bool]) -> str | None:

    match = _GENERATED.match(code)
    if match is None:
        return None
    while taken(fresh := f"{match['stem']}_{tail()}"):
        pass
    return fresh


def table_prefix(space_code: str | None) -> str:
    return f"{space_code}_{PREFIX['table']}" if space_code else PREFIX["table"]
