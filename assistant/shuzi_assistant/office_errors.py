from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

from shuzi_assistant import office_doc as od
from shuzi_assistant.office_fidelity import clean

MAX_GROUPS = 3
FORMULA_LEN = 80


@dataclass
class _Group:
    cells: list[tuple[int, int]]
    example: tuple[int, int, str | None]


def new_formula_errors(before: bytes, after: bytes) -> list[str]:

    old = {s.name: s.cells for s in od.read_xlsx(before).sheets}
    groups: dict[tuple[str, str], _Group] = {}
    order: list[tuple[str, str]] = []
    for sheet in od.read_xlsx(after).sheets:
        was = old.get(sheet.name, {})
        found: dict[str, list[tuple[int, int]]] = defaultdict(list)
        for at in sorted(sheet.cells):
            cell = sheet.cells[at]
            if not cell.error:
                continue
            prior = was.get(at)
            if prior is not None and prior.error == cell.error:
                continue
            if (
                prior is not None
                and prior.error is None
                and prior.value is None
                and prior.formula is not None
                and prior.formula == cell.formula
            ):
                continue
            found[cell.error].append(at)
        for error, cells in found.items():
            key = (sheet.name, error)
            r, c = cells[0]
            groups[key] = _Group(cells, (r, c, sheet.cells[(r, c)].formula))
            order.append(key)
    out: list[str] = []
    for key in order[:MAX_GROUPS]:
        out.append(_say(key[0], key[1], groups[key]))
    if len(order) > MAX_GROUPS:
        rest = sum(len(groups[k].cells) for k in order[MAX_GROUPS:])
        out.append(f"公式另外还算出了 {rest} 个错误值（{len(order) - MAX_GROUPS} 处没列出）")
    return out


def _say(sheet: str, error: str, group: _Group) -> str:
    rows = [r for r, _ in group.cells]
    cols = [c for _, c in group.cells]
    box = od.Box(min(rows), min(cols), max(rows), max(cols)).a1()
    r, c, formula = group.example
    where = f"{clean(sheet, 60)}!{box}"
    example = od.cell_ref(r, c) + (f" = {clean(formula, FORMULA_LEN)}" if formula else "")
    error = clean(error, 20)
    if len(group.cells) == 1:
        return f"公式算出了错误值：{where} 是 {error}（{example}）"
    return f"公式算出了错误值：{where} 里有 {len(group.cells)} 个 {error}（如 {example}）"
