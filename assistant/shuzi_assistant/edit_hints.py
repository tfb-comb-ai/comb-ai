from __future__ import annotations

from difflib import SequenceMatcher

SNIPPET = 300
CONTEXT = 40
MIN_OVERLAP = 6


def nearest(haystack: str, needle: str) -> str | None:

    if not haystack or not needle:
        return None
    match = SequenceMatcher(None, haystack, needle, autojunk=False).find_longest_match(
        0, len(haystack), 0, len(needle)
    )
    if match.size < min(MIN_OVERLAP, len(needle)):
        return None
    pad = 20
    start = max(0, match.a - match.b - pad)
    end = min(len(haystack), match.a + (len(needle) - match.b) + pad)

    reach = len(needle) + 200
    if match.b + match.size < len(needle):
        tail = needle[-8:]
        at = haystack.find(tail, match.a + match.size, match.a + match.size + reach)
        if at != -1:
            end = min(len(haystack), max(end, at + len(tail) + pad))
    if match.b > 0:
        head = needle[:8]
        at = haystack.rfind(head, max(0, match.a - reach), match.a)
        if at != -1:
            start = max(0, min(start, at - pad))
    if end - start > SNIPPET:
        middle = match.a + match.size // 2
        start = max(0, middle - SNIPPET // 2)
        end = min(len(haystack), start + SNIPPET)
    return haystack[start:end]


def occurrences(haystack: str, needle: str, limit: int = 3) -> list[str]:

    found: list[str] = []
    at = haystack.find(needle)
    while at != -1 and len(found) < limit:
        start = max(0, at - CONTEXT)
        end = min(len(haystack), at + len(needle) + CONTEXT)
        found.append(haystack[start:end])
        at = haystack.find(needle, at + 1)
    return found


def miss_hint(haystack: str, needle: str) -> str:

    snippet = nearest(haystack, needle)
    if snippet is None:
        return ""
    return (
        "。页面可能在你上次写之后被用户改过（编辑模式、属性面板、换风格、回滚）或者是取进来的副本，"
        f"当前版本里最接近的一段原文是：\n<<<\n{snippet}\n>>>\n从这段里照抄要换的部分作为 old_str"
    )


def many_hint(haystack: str, needle: str) -> str:

    spots = occurrences(haystack, needle)
    if not spots:
        return ""
    listed = "\n".join(f"{n}. <<<{spot}>>>" for n, spot in enumerate(spots, 1))
    return f"。出现的地方：\n{listed}\n挑要改的那一处，把它前后能区分开的文字一起写进 old_str"
