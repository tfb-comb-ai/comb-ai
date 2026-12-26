from __future__ import annotations

import hashlib
import re
import uuid

PRODUCTION = "production"

INSTANCE_SUFFIX = re.compile(r"__[0-9a-f]{8}$")
_REPORT_NAMESPACE = uuid.UUID("6f1c2a52-9a3b-5b7e-8d0f-0c6a6f1a2b3c")


def suffix(tenant_id: str, environment: str) -> str:
    if (tenant_id, environment) == ("default", PRODUCTION):
        return ""
    return "__" + hashlib.sha256(f"{tenant_id}\0{environment}".encode()).hexdigest()[:8]


def instance_id(tenant_id: str, environment: str, code: str) -> str:

    return code + suffix(tenant_id, environment)


def space_instance_id(tenant_id: str, environment: str, space_id: str, code: str) -> str:

    digest = hashlib.sha256(f"{tenant_id}\0{space_id}\0{environment}".encode()).hexdigest()
    return f"{code}__{digest[:8]}"


def report_id(space_id: str, kind: str, code: str, environment: str = PRODUCTION) -> str:

    key = (
        f"{space_id}:{kind}:{code}"
        if environment == PRODUCTION
        else f"{space_id}:{environment}:{kind}:{code}"
    )
    return str(uuid.uuid5(_REPORT_NAMESPACE, key))
