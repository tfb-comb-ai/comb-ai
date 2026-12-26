from __future__ import annotations

import pytest
from cryptography.fernet import Fernet

from contracts.errors import InvalidRequestError
from core.crypto import SecretCipher


def test_a_secret_encrypted_with_an_old_key_says_to_re_enter_it() -> None:
    old, new = (
        SecretCipher(Fernet.generate_key().decode()),
        SecretCipher(Fernet.generate_key().decode()),
    )
    stored = old.encrypt("client-secret")
    with pytest.raises(InvalidRequestError, match="重新填写") as raised:
        new.decrypt(stored)
    assert raised.value.http_status == 400

    assert isinstance(raised.value, ValueError)
    assert old.decrypt(stored) == "client-secret"
