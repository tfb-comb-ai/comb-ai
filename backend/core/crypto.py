from __future__ import annotations

import base64
import hashlib
import hmac
import secrets

from cryptography.fernet import Fernet, InvalidToken

from contracts.errors import InvalidRequestError
from core.settings import get_settings


class UndecryptableSecretError(InvalidRequestError, ValueError): ...


class SecretCipher:
    def __init__(self, key: str) -> None:
        if not key:
            raise ValueError(
                "SECRET_ENCRYPTION_KEY 未配置；生成方式："
                'python -c "from cryptography.fernet import Fernet;'
                'print(Fernet.generate_key().decode())"'
            )
        self._fernet = Fernet(key.encode())

    def encrypt(self, plaintext: str) -> str:
        return self._fernet.encrypt(plaintext.encode()).decode()

    def decrypt(self, ciphertext: str) -> str:
        try:
            return self._fernet.decrypt(ciphertext.encode()).decode()
        except InvalidToken as exc:
            raise UndecryptableSecretError(
                "保存的密钥解不开：平台的加密密钥（SECRET_ENCRYPTION_KEY）换过了。"
                "请到对应的设置页把这项密钥（如 SSO 的 Client Secret、大模型服务商的 API Key、"
                "数据源口令）重新填写并保存"
            ) from exc


def get_cipher() -> SecretCipher:
    return SecretCipher(get_settings().secret_encryption_key)


_HASH_ITERATIONS = 240_000


def generate_client_secret() -> str:

    return secrets.token_urlsafe(32)


def hash_client_secret(secret: str, *, salt: bytes | None = None) -> str:

    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", secret.encode(), salt, _HASH_ITERATIONS)
    return (
        f"pbkdf2_sha256${_HASH_ITERATIONS}$"
        f"{base64.b64encode(salt).decode()}${base64.b64encode(digest).decode()}"
    )


def secret_fingerprint(secret: str) -> str:

    key = get_settings().secret_encryption_key
    if not key:
        raise ValueError("SECRET_ENCRYPTION_KEY 未配置，无法计算凭证指纹")
    return hmac.new(key.encode(), secret.encode(), hashlib.sha256).hexdigest()[:16]


def generate_access_token() -> str:

    return f"pat_{secrets.token_urlsafe(32)}"


def token_digest(token: str) -> str:

    return hashlib.sha256(token.encode()).hexdigest()


def verify_client_secret(secret: str, stored: str) -> bool:

    try:
        algo, iterations, salt_b64, hash_b64 = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", secret.encode(), base64.b64decode(salt_b64), int(iterations)
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest, base64.b64decode(hash_b64))


hash_password = hash_client_secret
verify_password = verify_client_secret
