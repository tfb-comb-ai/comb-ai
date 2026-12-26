from __future__ import annotations

import re

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.engine import make_url

from shuzi_assistant.errors import AssistantError

_SECRET_QUERY_KEY = re.compile(r"pass|secret|token|key", re.IGNORECASE)


class Cipher:
    def __init__(self, key: str) -> None:
        self._fernet = Fernet(key.encode()) if key else None

    def encrypt(self, plaintext: str) -> str:
        if self._fernet is None:
            raise AssistantError(
                "SECRET_KEY_MISSING", "未配置 ASSISTANT_SECRET_KEY，无法加密保存数据库地址", 422
            )
        return self._fernet.encrypt(plaintext.encode()).decode()

    def decrypt(self, token: str) -> str:
        if self._fernet is None:
            raise AssistantError(
                "SECRET_KEY_MISSING", "未配置 ASSISTANT_SECRET_KEY，无法读取已保存的数据库地址", 500
            )
        try:
            return self._fernet.decrypt(token.encode()).decode()
        except InvalidToken as exc:
            raise AssistantError(
                "SECRET_KEY_INVALID",
                "无法解密已保存的数据库地址：ASSISTANT_SECRET_KEY 可能被更换过",
                500,
            ) from exc


def mask_url(url: str) -> str:

    try:
        parsed = make_url(url)
    except Exception:
        return "（无法解析的数据库地址）"
    if parsed.password:
        parsed = parsed.set(password="***")
    query = {k: "***" if _SECRET_QUERY_KEY.search(k) else v for k, v in parsed.query.items()}
    if query != dict(parsed.query):
        parsed = parsed.set(query=query)

    return parsed.render_as_string(hide_password=False).replace("%2A%2A%2A", "***")
