from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

_QUOTES = (0x2018, 0x2019, 0x201A, 0x201B)
_DOUBLE_QUOTES = (0x201C, 0x201D, 0x201E, 0x201F)
_DASHES = (0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212)
_SPACES = (0x00A0, *range(0x2002, 0x200B), 0x202F, 0x205F, 0x3000)
_FOLD = {
    **dict.fromkeys(_QUOTES, "'"),
    **dict.fromkeys(_DOUBLE_QUOTES, '"'),
    **dict.fromkeys(_DASHES, "-"),
    **dict.fromkeys(_SPACES, " "),
}
_TRAILING = re.compile(r"\s+$")


@dataclass(frozen=True)
class TextMatch:
    kind: Literal["one", "none", "many"]
    start: int = 0
    end: int = 0
    fuzzy: bool = False
    count: int = 0


def _normalize(text: str) -> tuple[str, list[int]]:

    out: list[str] = []
    index: list[int] = []
    line_start = 0
    while line_start <= len(text):
        line_end = text.find("\n", line_start)
        if line_end == -1:
            line_end = len(text)
        line = text[line_start:line_end]
        kept = len(_TRAILING.sub("", line))
        for offset, ch in enumerate(line[:kept]):
            out.append(ch.translate(_FOLD))
            index.append(line_start + offset)
        if line_end < len(text):
            out.append("\n")
            index.append(line_end)
        line_start = line_end + 1
    return "".join(out), index


def _occurrences(text: str, needle: str) -> list[int]:

    found: list[int] = []
    at = text.find(needle)
    while at != -1 and len(found) < 2:
        found.append(at)
        at = text.find(needle, at + 1)
    return found


def find_unique(haystack: str, needle: str) -> TextMatch:

    if needle == "":
        return TextMatch("none")
    exact = _occurrences(haystack, needle)
    if len(exact) == 1:
        return TextMatch("one", exact[0], exact[0] + len(needle))
    if len(exact) > 1:
        return TextMatch("many", count=len(exact))
    wanted = _normalize(needle)[0]
    if wanted == "":
        return TextMatch("none")
    hay, index = _normalize(haystack)
    near = _occurrences(hay, wanted)
    if not near:
        return TextMatch("none")
    if len(near) > 1:
        return TextMatch("many", count=len(near))
    first = near[0]
    return TextMatch("one", index[first], index[first + len(wanted) - 1] + 1, fuzzy=True)


def insertion_for(haystack: str, start: int, end: int, text: str) -> str:

    if "\r\n" in haystack[start:end]:
        return re.sub(r"\r?\n", "\r\n", text)
    return text
