from __future__ import annotations

from modules.governance.audit import redact
from modules.governance.tokens import Principal

ADMIN = Principal(actor_type="user", actor_id="u1", role="admin", display_name="张三")


def test_redact_masks_secrets_at_top_level() -> None:
    out = redact({"url": "https://x", "auth_secret_enc": "gAAAAA...", "name": "源"})
    assert out["auth_secret_enc"] == "***"
    assert out["url"] == "https://x"


def test_redact_is_recursive() -> None:

    out = redact({"auth": {"type": "bearer", "auth_secret_enc": "gAAA"}, "id": "s1"})
    assert out["auth"]["auth_secret_enc"] == "***"
    assert out["auth"]["type"] == "bearer"


def test_redact_covers_every_known_secret_key() -> None:
    payload = {k: "leak" for k in ("client_secret", "client_secret_enc", "password", "token")}
    assert set(redact(payload).values()) == {"***"}


def test_redact_leaves_other_values_untouched() -> None:
    out = redact({"n": 1, "flag": True, "list": [1, 2], "none": None})
    assert out == {"n": 1, "flag": True, "list": [1, 2], "none": None}
