from __future__ import annotations

import re

from contracts.oidc import GENERIC, GENERIC_OAUTH2, OIDC_PRESETS, PRESETS_BY_KIND, match_preset


def test_每个预设都能认出自己() -> None:

    for preset in OIDC_PRESETS:
        if preset.kind in (GENERIC, GENERIC_OAUTH2):
            continue

        issuer = re.sub(r"\{[^}]+\}", "corp", preset.issuer_template)
        assert match_preset(issuer, preset.protocol) == preset.kind, (
            f"{preset.label} 认不出自己：{issuer}"
        )


def test_认不出来就是通用不是报错() -> None:

    assert match_preset("https://idp.internal.corp/oidc") == GENERIC
    assert match_preset("") == GENERIC

    assert match_preset("https://idp.internal.corp", "oauth2") == GENERIC_OAUTH2


def test_oauth2_预置三个地址齐全_飞书按企业邮箱认人() -> None:
    from contracts.oidc import MATCH_EMAIL, OAUTH2_ENDPOINTS

    for preset in OIDC_PRESETS:
        if preset.protocol != "oauth2" or preset.kind == GENERIC_OAUTH2:
            continue
        assert all(preset.endpoints.get(key) for key in OAUTH2_ENDPOINTS), preset.label
        assert all(url.startswith("https://") for url in preset.endpoints.values() if "/" in url)
    for kind in ("feishu", "lark"):
        feishu = PRESETS_BY_KIND[kind]

        assert feishu.match == {"claim": "enterprise_email", "target": MATCH_EMAIL}
        assert feishu.claim_map["subject"] == "union_id"
        assert feishu.claim_map["email"] == "enterprise_email"
        assert feishu.inapp == "feishu"

        assert feishu.tenant_claim == "tenant_key"
        assert feishu.trusted_email_claim == "enterprise_email"


def test_kind_不重复且有通用兜底() -> None:
    assert len(PRESETS_BY_KIND) == len(OIDC_PRESETS), "有两家用了同一个 kind"
    assert GENERIC in PRESETS_BY_KIND, "没有通用兜底，列表里没有的 IdP 就接不了"


def test_要覆盖的_claim_名字必须是我们认识的位置() -> None:

    from modules.governance.oidc import DEFAULT_CLAIM_MAP

    for preset in OIDC_PRESETS:
        unknown = set(preset.claim_map) - set(DEFAULT_CLAIM_MAP)
        assert not unknown, f"{preset.label} 的 claim_map 里有认不出的位置：{unknown}"


def test_模板里的占位都标了出来() -> None:

    for preset in OIDC_PRESETS:
        if "{" in preset.issuer_template:
            assert preset.issuer_hint, f"{preset.label} 的模板里有占位却没说明换成什么"
