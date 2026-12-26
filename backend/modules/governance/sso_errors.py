from __future__ import annotations

import re

_AADSTS = re.compile(r"AADSTS(\d+)")

_SETTINGS = "「系统设置 → 登录方式 → {provider}」"
_OTHER_TENANT = (
    "你登录用的微软账号不属于公司的租户（比如用了个人账号或别的公司的账号）。"
    "请退出后换成公司账号再登录。"
)
_CONSENT = (
    "这个系统还没获得公司对微软登录的授权同意。请联系公司 IT 管理员："
    "在 Entra 的「应用注册 → {provider} → API 权限」里点「代表组织授予管理员同意」。"
)


_ENTRA: dict[str, str] = {
    "50105": (
        "你的微软账号还没被授权使用这个系统。请联系公司 IT 管理员："
        "在 Microsoft Entra 管理中心「企业应用 → {provider} → 用户和组」里把你加进去，"
        "然后再登录。"
    ),
    "50020": _OTHER_TENANT,
    "90072": _OTHER_TENANT,
    "500200": "这个登录方式只接受公司账号，你用的是个人微软账号。请换成公司账号再登录。",
    "65001": _CONSENT,
    "90094": _CONSENT,
    "7000222": (
        "系统里登记的微软登录密钥已经过期（Entra 的客户端密码有有效期）。"
        "请联系平台管理员：在 Entra 里新建一个客户端密码，填到" + _SETTINGS + "。"
    ),
    "7000215": "系统里登记的微软登录密钥不对。请联系平台管理员核对"
    + _SETTINGS
    + "里的客户端密码。",
    "700016": (
        "系统里登记的微软应用编号不对，或这个应用不在公司的租户里。"
        "请联系平台管理员核对" + _SETTINGS + "的客户端 ID 和 issuer。"
    ),
    "50011": (
        "登录回跳地址和微软那边登记的不一致。"
        "请联系平台管理员把回调地址登记到 Entra 应用的「身份验证 → 重定向 URI」里。"
    ),
    "50057": "你的微软账号已被停用。请联系公司 IT 管理员。",
    "50053": "你的微软账号因多次登录失败被暂时锁定。请稍后再试，或联系公司 IT 管理员解锁。",
    "50076": "公司要求这次登录做多重验证（MFA），但没有完成。请重新登录并完成验证。",
    "50079": "公司要求你先设置多重验证（MFA）。请按微软页面的提示设置好后再登录。",
    "53003": "公司的条件访问策略拦下了这次登录（比如设备或网络不符合要求）。请联系公司 IT 管理员。",
}

_STANDARD: dict[str, str] = {
    "access_denied": (
        "{provider} 拒绝了这次登录：如果不是你自己取消的，多半是你的账号还没被允许使用这个系统。"
        "请联系公司 IT 管理员在 {provider} 里给你开通这个应用。"
    ),
    "consent_required": "这次登录需要先同意授权。请重新登录，在 {provider} 的页面上点「同意」。",
    "interaction_required": "{provider} 要求你在它的页面上再确认一步。请重新登录。",
    "login_required": "{provider} 那边的登录状态已失效。请重新登录。",
    "invalid_client": (
        "系统里登记的 {provider} 客户端 ID 或密钥不对（也可能是密钥过期了）。"
        "请联系平台管理员核对" + _SETTINGS + "。"
    ),
    "unauthorized_client": (
        "{provider} 不允许这个系统用这种方式登录。"
        "请联系平台管理员核对" + _SETTINGS + "和 {provider} 里的应用配置。"
    ),
    "invalid_grant": "这次登录已过期或被用过了。请回到登录页重新点一次。",
    "invalid_scope": (
        "系统请求的权限范围 {provider} 不认。请联系平台管理员核对" + _SETTINGS + "里的 scope。"
    ),
    "server_error": "{provider} 暂时出错了。请稍后再试；一直不行请联系公司 IT 管理员。",
    "temporarily_unavailable": "{provider} 暂时不可用。请稍后再试。",
    "mismatching_state": (
        "这次登录已失效（可能在别的页签里又点了一次登录，或在登录页停留太久）。"
        "请回到登录页重新点一次。"
    ),
}


def explain(error: str, description: str, provider: str) -> str:

    code = _AADSTS.search(description or "")
    if code and code.group(1) in _ENTRA:
        return _ENTRA[code.group(1)].format(provider=provider)
    if error in _STANDARD:
        return _STANDARD[error].format(provider=provider)
    if "state" in (description or "").lower():
        return _STANDARD["mismatching_state"]
    raw = (description or error or "").strip()
    return f"单点登录没有完成：{raw}" if raw else "单点登录没有完成。"


def explain_token(reason: str, provider: str) -> str:

    lowered = reason.lower()
    if "'iss'" in lowered or "issuer" in lowered:
        return (
            f"{provider} 返回的身份令牌的 issuer 和系统里登记的不一致。"
            "请联系平台管理员核对「系统设置 → 登录方式」里的 issuer"
            "（Microsoft 不能用 common / organizations 这类多租户地址，要填公司的租户 ID）。"
        )
    if any(claim in lowered for claim in ("'exp'", "'iat'", "'nbf'", "expired")):
        return "身份令牌的时间对不上，多半是服务器时钟不准。请联系平台管理员检查服务器的时间同步。"
    return f"{provider} 返回的身份令牌没通过校验。请联系平台管理员核对「系统设置 → 登录方式」。"


UNREACHABLE = (
    "连不上 {provider}（网络、域名解析或出站白名单的问题）。请稍后再试；一直不行请联系平台管理员。"
)
UNEXPECTED = "登录时出了意外的错误。请把下面的信息发给平台管理员。"
