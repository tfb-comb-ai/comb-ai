from __future__ import annotations

import pytest

from modules.governance.user_agent import RAW_MAX, describe

CHROME = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


@pytest.mark.parametrize(
    ("agent", "expected"),
    [
        (f"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) {CHROME}", "macOS · Chrome"),
        (f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) {CHROME} Edg/131.0.0.0", "Windows · Edge"),
        (f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) {CHROME}", "Windows · Chrome"),
        (f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) {CHROME} OPR/115.0.0.0", "Windows · Opera"),
        (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/18.1 Safari/605.1.15",
            "macOS · Safari",
        ),
        (
            "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
            "Linux · Firefox",
        ),
        (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
            "iOS · Safari",
        ),
        (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
            "iOS · Chrome",
        ),
        (f"Mozilla/5.0 (Linux; Android 14; Pixel 8) {CHROME}", "Android · Chrome"),
        (
            f"Mozilla/5.0 (Linux; Android 14; SM-S918B) {CHROME} SamsungBrowser/26.0",
            "Android · Samsung Internet",
        ),
        (
            f"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) {CHROME} Lark/7.30.5 LarkLocale/zh_CN",
            "macOS · Lark",
        ),
        (
            f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) {CHROME} Feishu/7.30.5",
            "Windows · Feishu",
        ),
        (
            f"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) {CHROME} Doubao/1.40.3",
            "macOS · Doubao",
        ),
        (
            "Mozilla/5.0 (Linux; Android 14; ALN-AL00; HarmonyOS 4.2) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/114.0 Mobile Safari/537.36",
            "HarmonyOS · Chrome",
        ),
        (f"Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) {CHROME}", "ChromeOS · Chrome"),
        ("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Windows"),
        ("curl/8.5.0", "curl/8.5.0"),
    ],
)
def test_describe(agent: str, expected: str) -> None:
    assert describe(agent) == expected


@pytest.mark.parametrize("agent", [None, "", "   "])
def test_empty_is_none(agent: str | None) -> None:
    assert describe(agent) is None


def test_unknown_long_agent_is_clipped() -> None:
    text = describe("x" * 300)
    assert text is not None and len(text) == RAW_MAX and text.endswith("…")
