from __future__ import annotations

from difflib import SequenceMatcher


def _blocks(base: list[str], other: list[str]) -> list[tuple[int, int, int]]:
    matcher = SequenceMatcher(None, base, other, autojunk=False)
    return [(b, o, n) for b, o, n in matcher.get_matching_blocks() if n]


def _stable(base: list[str], ours: list[str], theirs: list[str]) -> list[tuple[int, int, int, int]]:

    left, right = _blocks(base, ours), _blocks(base, theirs)
    out: list[tuple[int, int, int, int]] = []
    i = j = 0
    while i < len(left) and j < len(right):
        lb, lo, ln = left[i]
        rb, rt, rn = right[j]
        start, end = max(lb, rb), min(lb + ln, rb + rn)
        if start < end:
            out.append((start, end, lo + start - lb, rt + start - rb))
        if lb + ln < rb + rn:
            i += 1
        else:
            j += 1
    out.append((len(base), len(base), len(ours), len(theirs)))
    return out


def _line(text: str) -> str:
    return text if text.endswith("\n") else text + "\n"


def merge_lines(
    base: list[str], ours: list[str], theirs: list[str], *, ours_label: str, theirs_label: str
) -> tuple[list[str], bool]:
    out: list[str] = []
    conflict = False
    zb = zo = zt = 0
    for start, end, o_start, t_start in _stable(base, ours, theirs):
        o_chunk, a_chunk, b_chunk = base[zb:start], ours[zo:o_start], theirs[zt:t_start]
        if a_chunk == b_chunk or b_chunk == o_chunk:
            out += a_chunk
        elif a_chunk == o_chunk:
            out += b_chunk
        else:
            conflict = True
            out.append(f"<<<<<<< {ours_label}\n")
            out += [_line(x) for x in a_chunk]
            out.append("=======\n")
            out += [_line(x) for x in b_chunk]
            out.append(f">>>>>>> {theirs_label}\n")
        out += base[start:end]
        zb, zo, zt = end, o_start + end - start, t_start + end - start
    return out, conflict


def merge_text(
    base: str, ours: str, theirs: str, *, ours_label: str, theirs_label: str
) -> tuple[str, bool]:
    lines, conflict = merge_lines(
        base.splitlines(keepends=True),
        ours.splitlines(keepends=True),
        theirs.splitlines(keepends=True),
        ours_label=ours_label,
        theirs_label=theirs_label,
    )
    return "".join(lines), conflict
