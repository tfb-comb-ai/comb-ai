from __future__ import annotations

import secrets
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import UnauthenticatedError
from core.crypto import generate_client_secret, hash_client_secret, verify_client_secret
from db.models import ApiClient
from modules.governance.tokens import issue_token


@dataclass(frozen=True)
class CreatedClient:
    client_id: str
    plaintext_secret: str
    name: str


def create_client(session: Session, *, name: str, scopes: str = "query:read") -> CreatedClient:
    client_id = f"cli_{secrets.token_hex(8)}"
    plaintext = generate_client_secret()
    session.add(
        ApiClient(
            name=name,
            client_id=client_id,
            client_secret_hash=hash_client_secret(plaintext),
            scopes=scopes,
        )
    )
    session.flush()
    return CreatedClient(client_id=client_id, plaintext_secret=plaintext, name=name)


def exchange_credentials(session: Session, *, client_id: str, client_secret: str) -> str:

    record = session.execute(
        select(ApiClient).where(ApiClient.client_id == client_id, ApiClient.enabled.is_(True))
    ).scalar_one_or_none()

    if record is None or not verify_client_secret(client_secret, record.client_secret_hash):
        raise UnauthenticatedError("client_id 或 client_secret 无效")

    record.last_used_at = datetime.now(timezone.utc)
    return issue_token(
        actor_type="client",
        actor_id=record.client_id,
        role="viewer",
        display_name=record.name,
        scopes=tuple(record.scopes.split()),
    )
