from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from contracts.errors import AppError
from contracts.mcp import McpPreAggregationsArguments
from modules.codebase import service as code
from modules.cube_gateway import preaggs, registry
from modules.cube_gateway.mcp import require_in_space
from modules.cube_gateway.service import CubeQueryService
from modules.governance.tokens import Principal

NAME = "cube_pre_aggregations"
TOOL = {
    "name": NAME,
    "description": (
        "List the pre-aggregations (rollups) a model defines. Pre-aggregations are currently "
        "disabled on this platform: definitions are kept but have no effect, every status is "
        "'disabled', and all queries read the source tables directly, so a slow query is never "
        "caused by a pre-aggregation that is not built. Read-only."
    ),
    "inputSchema": McpPreAggregationsArguments.model_json_schema(),
}


def _reveal(session: Session, principal: Principal, space_id: str | None) -> bool:
    if not space_id:
        return principal.is_admin
    try:
        _space, _repo, level = code._peek(session, principal, space_id)
    except AppError:
        return False
    return code._rank(level) >= code._rank("view")


def call(
    session: Session,
    principal: Principal,
    arguments: dict[str, Any],
    space_id: str | None,
    *,
    service: CubeQueryService,
) -> dict[str, Any]:
    args = McpPreAggregationsArguments.model_validate(arguments)
    require_in_space(session, args.model_id, space_id)
    metadata = service.native_metadata(session, args.model_id)
    artifact = registry.fetch(session, metadata.artifact_id)
    return preaggs.describe(
        metadata.id,
        artifact,
        metadata.views,
        reveal=_reveal(session, principal, metadata.space_id),
    )
