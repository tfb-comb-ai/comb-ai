import pytest
from pydantic import ValidationError

from core.settings import Settings

GOOD = "a" * 64


@pytest.mark.parametrize(
    "keys",
    [
        "",
        " , ",
        "CHANGE_ME_openssl_rand_hex_32",
        "CHANGE_ME_" + "x" * 40,
        "dev-only-change-me",
        "x" * 31,
        f"{GOOD},short",
    ],
)
@pytest.mark.parametrize("dev", [True, False])
def test_weak_keys_rejected(keys: str, dev: bool) -> None:
    with pytest.raises(ValidationError, match="openssl rand -hex 32"):
        Settings(_env_file=None, JWT_SIGNING_KEYS=keys, DEV_SKIP_AUTH=dev)


@pytest.mark.parametrize("keys", [GOOD, "b" * 32, f"{GOOD},{'c' * 40}"])
def test_strong_keys_pass(keys: str) -> None:
    assert Settings(_env_file=None, JWT_SIGNING_KEYS=keys).signing_keys == keys.split(",")
