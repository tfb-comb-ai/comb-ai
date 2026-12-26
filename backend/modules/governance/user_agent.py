from __future__ import annotations

import re

RAW_MAX = 80


_SYSTEMS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"HarmonyOS|OpenHarmony", re.I), "HarmonyOS"),
    (re.compile(r"iPhone|iPod"), "iOS"),
    (re.compile(r"iPad"), "iPadOS"),
    (re.compile(r"Android"), "Android"),
    (re.compile(r"CrOS"), "ChromeOS"),
    (re.compile(r"Windows NT|Windows"), "Windows"),
    (re.compile(r"Mac OS X|Macintosh"), "macOS"),
    (re.compile(r"Linux|X11"), "Linux"),
)

_BROWSERS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bFeishu\b", re.I), "Feishu"),
    (re.compile(r"\bLark\b"), "Lark"),
    (re.compile(r"\bDoubao\b", re.I), "Doubao"),
    (re.compile(r"MicroMessenger"), "WeChat"),
    (re.compile(r"\bDingTalk\b", re.I), "DingTalk"),
    (re.compile(r"\bEdg(e|A|iOS)?/"), "Edge"),
    (re.compile(r"\bOPR/|\bOpera\b"), "Opera"),
    (re.compile(r"SamsungBrowser/"), "Samsung Internet"),
    (re.compile(r"\bFirefox/|\bFxiOS/"), "Firefox"),
    (re.compile(r"\bElectron/"), "Electron"),
    (re.compile(r"\bCriOS/|\bChrome/|\bChromium/"), "Chrome"),
    (re.compile(r"\bVersion/[\d.]+.*Safari/"), "Safari"),
)


def _first(table: tuple[tuple[re.Pattern[str], str], ...], text: str) -> str | None:
    return next((name for pattern, name in table if pattern.search(text)), None)


def describe(agent: str | None) -> str | None:

    text = (agent or "").strip()
    if not text:
        return None
    parts = [p for p in (_first(_SYSTEMS, text), _first(_BROWSERS, text)) if p]
    if parts:
        return " · ".join(parts)
    return text if len(text) <= RAW_MAX else text[: RAW_MAX - 1] + "…"
