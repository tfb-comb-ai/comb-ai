from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

FUNCTIONS = ("sum", "avg", "count", "min", "max")
_TOKEN = re.compile(
    r"\s*(?:(?P<number>\d+(?:\.\d+)?)|(?P<name>[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)|(?P<op>[-+*/()]))"
)


class FormulaError(ValueError): ...


@dataclass(frozen=True)
class Node:
    kind: str
    value: Any = None
    left: Node | None = None
    right: Node | None = None


def _tokens(text: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    at = 0
    text = text.rstrip()
    while at < len(text):
        match = _TOKEN.match(text, at)
        if not match or match.end() == at:
            raise FormulaError(f"公式里有不认识的字符：{text[at:].strip()[:10]}")
        kind = match.lastgroup or ""
        out.append((kind, match[kind]))
        at = match.end()
    return out


def parse(text: str) -> Node:
    tokens = _tokens(text)
    if not tokens:
        raise FormulaError("公式是空的")
    position = 0

    def peek() -> tuple[str, str] | None:
        return tokens[position] if position < len(tokens) else None

    def take() -> tuple[str, str]:
        nonlocal position
        if position >= len(tokens):
            raise FormulaError("公式没写完")
        position += 1
        return tokens[position - 1]

    def expect(op: str, message: str) -> None:
        if peek() != ("op", op):
            raise FormulaError(message)
        take()

    def expr() -> Node:
        node = term()
        while (token := peek()) and token[1] in "+-" and token[0] == "op":
            take()
            node = Node(token[1], left=node, right=term())
        return node

    def term() -> Node:
        node = factor()
        while (token := peek()) and token[1] in "*/" and token[0] == "op":
            take()
            node = Node(token[1], left=node, right=factor())
        return node

    def factor() -> Node:
        kind, value = take()
        if kind == "number":
            return Node("number", float(value))
        if kind == "op" and value == "-":
            return Node("neg", left=factor())
        if kind == "op" and value == "(":
            node = expr()
            expect(")", "括号没有配对")
            return node
        if kind == "name":
            if value not in FUNCTIONS:
                raise FormulaError(
                    f"{value} 不能单独写：字段要放进 {' / '.join(FUNCTIONS)} 里，"
                    f"如 sum({value})；函数也只有这五个"
                )
            expect("(", f"{value} 后面要跟括号，如 {value}(视图.字段)")
            token = peek()
            if not token or token[0] != "name" or token[1] in FUNCTIONS:
                raise FormulaError(f"{value}(…) 里要写一个字段名")
            field = take()[1]
            expect(")", f"{value}({field} 少了右括号")
            return Node("agg", value, left=Node("field", field))
        raise FormulaError(f"公式在 {value} 这里写错了")

    node = expr()
    if position != len(tokens):
        raise FormulaError(f"公式在 {tokens[position][1]} 这里多了东西")
    return node


def fields(node: Node) -> list[str]:
    if node.kind == "agg":
        assert node.left is not None
        return [node.left.value]
    return [name for child in (node.left, node.right) if child for name in fields(child)]


def evaluate(node: Node, rows: list[dict[str, Any]]) -> float | None:

    if node.kind == "number":
        return float(node.value)
    if node.kind == "neg":
        assert node.left is not None
        inner = evaluate(node.left, rows)
        return None if inner is None else -inner
    if node.kind == "agg":
        assert node.left is not None
        values = []
        present = 0
        for row in rows:
            raw = row.get(node.left.value)
            if raw is None or raw == "":
                continue
            present += 1
            try:
                values.append(float(raw))
            except (TypeError, ValueError):
                continue
        if node.value == "count":
            return float(present)
        if not values:
            return 0.0 if node.value == "sum" else None
        if node.value == "sum":
            return sum(values)
        if node.value == "avg":
            return sum(values) / len(values)
        return min(values) if node.value == "min" else max(values)
    assert node.left is not None and node.right is not None
    left, right = evaluate(node.left, rows), evaluate(node.right, rows)
    if left is None or right is None:
        return None
    if node.kind == "+":
        return left + right
    if node.kind == "-":
        return left - right
    if node.kind == "*":
        return left * right
    return None if right == 0 else left / right
