from __future__ import annotations

import re
from dataclasses import dataclass

_OWNER = re.compile(r"^(user|group):[^\s]{1,64}$")


@dataclass(frozen=True)
class Rule:
    pattern: re.Pattern[str]
    owners: tuple[str, ...]


def _compile(glob: str) -> re.Pattern[str]:
    anchored = glob.startswith("/")
    body = glob.strip("/")
    directory = glob.endswith("/")
    parts: list[str] = []
    i = 0
    while i < len(body):
        if body.startswith("**/", i):
            parts.append("(?:.*/)?")
            i += 3
        elif body.startswith("**", i):
            parts.append(".*")
            i += 2
        elif body[i] == "*":
            parts.append("[^/]*")
            i += 1
        elif body[i] == "?":
            parts.append("[^/]")
            i += 1
        else:
            parts.append(re.escape(body[i]))
            i += 1
    prefix = "" if anchored else "(?:.*/)?"

    suffix = "/.*" if directory else "(?:/.*)?"
    return re.compile(f"^{prefix}{''.join(parts)}{suffix}$")


def parse(text: str) -> list[Rule]:
    rules: list[Rule] = []
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        glob, *owners = line.split()
        valid = tuple(o for o in owners if _OWNER.match(o))
        rules.append(Rule(_compile(glob), valid))
    return rules


def owners_for(rules: list[Rule], path: str) -> tuple[str, ...]:
    found: tuple[str, ...] = ()
    for rule in rules:
        if rule.pattern.match(path):
            found = rule.owners
    return found
