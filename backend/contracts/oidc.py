from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

GENERIC = "generic"

GENERIC_OAUTH2 = "oauth2"


class OidcProbe(BaseModel):
    """试一下这套配置对不对。**和数据源的「测试连接」是同一个道理**：

    OIDC 填错的表现全都发生在**跳转出去之后**——授权页报 redirect_uri 不匹配、
    回调时报 issuer 不一致、或者一句干巴巴的 invalid_client。那时候人已经离开
    配置页了，报错也不在我们的界面上。所以要在这儿先问一遍。
    """

    model_config = ConfigDict(extra="forbid")

    ok: bool
    message: str = ""

    issuer: str = ""
    authorization_endpoint: str = ""
    token_endpoint: str = ""
    jwks_uri: str = ""

    scopes_supported: list[str] = Field(default_factory=list)

    credentials_ok: bool | None = None
    credentials_message: str = ""
    elapsed_ms: int = 0


PROTOCOL_OIDC = "oidc"
PROTOCOL_OAUTH2 = "oauth2"
PROTOCOLS = (PROTOCOL_OIDC, PROTOCOL_OAUTH2)


OAUTH2_ENDPOINTS = ("authorization_endpoint", "token_endpoint", "userinfo_endpoint")

USERINFO_ROOT = "userinfo_root"

TOKEN_BODY = "token_body"
TOKEN_BODIES = ("form", "json")


TENANT_KEY = "tenant_key"


EMAILS_ENDPOINT = "emails_endpoint"


MATCH_EMAIL = "email"
MATCH_KEY_PREFIX = "key:"


class OidcPreset(BaseModel):
    """一种登录方式的表单默认值。存下来的记录里不含 `kind`——它由 issuer 反推。"""

    model_config = ConfigDict(extra="forbid")

    kind: str
    label: str

    protocol: str = PROTOCOL_OIDC
    endpoints: dict[str, str] = Field(default_factory=dict)

    match: dict[str, str] = Field(default_factory=dict)

    inapp: str = ""

    tenant_claim: str = ""

    trusted_email_claim: str = ""

    match_linked: bool = False

    permissions: list[str] = Field(default_factory=list)

    issuer_template: str = ""

    issuer_hint: str = ""

    docs_url: str = ""
    scopes: str = "openid email profile"

    claim_map: dict[str, str] = Field(default_factory=dict)

    note: str = ""

    icon: str = "generic"

    hosts: list[str] = Field(default_factory=list)


def _feishu(kind: str, label: str, open_host: str, accounts_host: str, console: str) -> OidcPreset:

    return OidcPreset(
        kind=kind,
        icon="feishu",
        label=label,
        protocol=PROTOCOL_OAUTH2,
        issuer_template=f"https://{open_host}",
        issuer_hint="固定写开放平台的地址就行，它只用来区分是哪一家的身份，不会被请求",
        docs_url=console,
        scopes="",
        endpoints={
            "authorization_endpoint": f"https://{accounts_host}/open-apis/authen/v1/authorize",
            "token_endpoint": f"https://{open_host}/open-apis/authen/v2/oauth/token",
            "userinfo_endpoint": f"https://{open_host}/open-apis/authen/v1/user_info",
            USERINFO_ROOT: "data",
            TOKEN_BODY: "json",
        },
        claim_map={"subject": "union_id", "email": "enterprise_email", "name": "name"},
        match={"claim": "enterprise_email", "target": MATCH_EMAIL},
        inapp="feishu",
        tenant_claim="tenant_key",
        trusted_email_claim="enterprise_email",
        match_linked=True,
        permissions=["contact:user.employee:readonly", "contact:user.email:readonly"],
        note=(
            "企业邮箱（enterprise_email）要在应用的「权限管理」里开通「获取用户受雇信息」"
            "（contact:user.employee:readonly）才会返回；没开通时谁都认不到已有账号。"
            "必须填企业编号（tenant_key，开发者后台「凭证与基础信息」或用户信息接口里能看到），"
            "别的企业的飞书账号一律登不进来。"
            "回调地址要登记在「安全设置 → 重定向 URL」里；出站访问是白名单时放行 "
            f"{open_host} 和 {accounts_host}。"
        ),
        hosts=[open_host, accounts_host],
    )


OIDC_PRESETS: list[OidcPreset] = [
    OidcPreset(
        kind="entra",
        icon="microsoft",
        label="Microsoft Entra ID",
        issuer_template="https://login.microsoftonline.com/{租户ID}/v2.0",
        issuer_hint="{租户ID} 在 Entra 管理中心的「概述」里，形如 xxxxxxxx-xxxx-…",
        docs_url="https://entra.microsoft.com/",
        claim_map={"subject": "oid"},
        note=(
            "唯一标识默认改成了 oid：Entra 的 sub 是按应用配对的，"
            "换一次应用注册所有人都会变成新账号。"
        ),
        hosts=["login.microsoftonline.com", "sts.windows.net"],
    ),
    OidcPreset(
        kind="google",
        icon="google",
        label="Google",
        issuer_template="https://accounts.google.com",
        issuer_hint="固定就是这一个，不带租户段",
        docs_url="https://console.cloud.google.com/apis/credentials",
        note=(
            "回调地址（下面那一行）必须逐字登记在「已获授权的重定向 URI」里，Google 不接受通配。"
            "Google 在中国大陆访问不了：服务器在国内时，换取登录凭证要经出口代理"
            "（accounts.google.com、oauth2.googleapis.com、www.googleapis.com）。"
        ),
        hosts=["accounts.google.com"],
    ),
    OidcPreset(
        kind="github",
        icon="github",
        label="GitHub",
        protocol=PROTOCOL_OAUTH2,
        issuer_template="https://github.com",
        issuer_hint="固定写 https://github.com，它只用来区分是哪一家的身份，不会被请求",
        docs_url="https://github.com/settings/developers",
        scopes="read:user user:email",
        endpoints={
            "authorization_endpoint": "https://github.com/login/oauth/authorize",
            "token_endpoint": "https://github.com/login/oauth/access_token",
            "userinfo_endpoint": "https://api.github.com/user",
            EMAILS_ENDPOINT: "https://api.github.com/user/emails",
        },
        claim_map={"subject": "id", "name": "name"},
        note=(
            "在 GitHub「Settings → Developer settings → OAuth Apps」建应用，"
            "Authorization callback URL 填下面那一行回调地址（一个应用只能登记一个）。"
            "邮箱取 GitHub 上已验证的主邮箱，没有的人不能用它注册。"
            "出站访问是白名单时放行 github.com 和 api.github.com。"
        ),
        hosts=["github.com"],
    ),
    OidcPreset(
        kind="keycloak",
        icon="keycloak",
        label="Keycloak（自建）",
        issuer_template="https://{域名}/realms/{realm}",
        issuer_hint="realm 名区分大小写，默认那个叫 master",
        docs_url="https://www.keycloak.org/docs/latest/server_admin/#_oidc_clients",
        note=(
            "客户端要建成 confidential（把 Client authentication 打开），"
            "public 客户端没有 client_secret。"
        ),
        hosts=["/realms/"],
    ),
    OidcPreset(
        kind="okta",
        icon="okta",
        label="Okta",
        issuer_template="https://{组织}.okta.com/oauth2/default",
        issuer_hint=(
            "{组织} 形如 dev-12345；绑了自定义域名就整个换成那个域名。"
            "用自定义授权服务器时再把 default 换成它的 ID"
        ),
        docs_url="https://developer.okta.com/docs/guides/implement-oauth-for-okta/",
        hosts=[".okta.com", ".oktapreview.com"],
    ),
    OidcPreset(
        kind="authing",
        icon="generic",
        label="Authing",
        issuer_template="https://{应用池}.authing.cn/oidc",
        issuer_hint="完整的 issuer 在应用的「协议配置」里；绑了自定义域名就整个换成那个域名",
        docs_url="https://docs.authing.cn/",
        hosts=[".authing.cn", ".authing.co"],
    ),
    _feishu("feishu", "飞书", "open.feishu.cn", "accounts.feishu.cn", "https://open.feishu.cn/app"),
    _feishu(
        "lark",
        "Lark",
        "open.larksuite.com",
        "accounts.larksuite.com",
        "https://open.larksuite.com/app",
    ),
    OidcPreset(
        kind=GENERIC,
        label="通用 OIDC",
        issuer_hint="任何支持 discovery 的 IdP 都能接，照它文档里的 issuer 填",
        note=(
            "填完先确认 <issuer>/.well-known/openid-configuration 能打开——"
            "拉不到这个文档，后面每一步都会失败。"
        ),
    ),
    OidcPreset(
        kind=GENERIC_OAUTH2,
        label="通用 OAuth 2.0（用户信息接口）",
        protocol=PROTOCOL_OAUTH2,
        issuer_hint="没有 issuer 的就填这家的网址，它只用来区分是哪一家的身份，不会被请求",
        note=(
            "给没有 OIDC 发现文档的 IdP 用：授权码 + PKCE 换令牌，再拿令牌调用户信息接口。"
            "唯一标识一定要选这个人在这家永远不变的字段。"
        ),
    ),
]

PRESETS_BY_KIND = {preset.kind: preset for preset in OIDC_PRESETS}


def match_preset(issuer: str, protocol: str = PROTOCOL_OIDC) -> str:

    lowered = issuer.lower()
    for preset in OIDC_PRESETS:
        if any(host in lowered for host in preset.hosts):
            return preset.kind
    return GENERIC_OAUTH2 if protocol == PROTOCOL_OAUTH2 else GENERIC


__all__ = [
    "GENERIC",
    "GENERIC_OAUTH2",
    "MATCH_EMAIL",
    "MATCH_KEY_PREFIX",
    "OAUTH2_ENDPOINTS",
    "PROTOCOLS",
    "PROTOCOL_OAUTH2",
    "PROTOCOL_OIDC",
    "TOKEN_BODIES",
    "TENANT_KEY",
    "EMAILS_ENDPOINT",
    "TOKEN_BODY",
    "USERINFO_ROOT",
    "OIDC_PRESETS",
    "PRESETS_BY_KIND",
    "OidcPreset",
    "OidcProbe",
    "match_preset",
]
