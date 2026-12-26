from collections.abc import Mapping

from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from db.report_models import LibraryEntry, ReportShareGrant
from db.space_models import Space


def audience_matches(recipient_user_id: str | None, actor_id: str) -> bool:
    return recipient_user_id is None or recipient_user_id == actor_id


def audience_clause(actor_id: str) -> ColumnElement[bool]:
    return or_(
        ReportShareGrant.recipient_user_id.is_(None), ReportShareGrant.recipient_user_id == actor_id
    )


def load_alias_audiences(session: Session, tenant_id: str, space_id: str) -> dict[str, str | None]:

    return {
        file_id: recipient_user_id
        for file_id, recipient_user_id in session.execute(
            select(ReportShareGrant.file_id, ReportShareGrant.recipient_user_id)
            .join(LibraryEntry, LibraryEntry.id == ReportShareGrant.file_id)
            .join(Space, Space.id == LibraryEntry.space_id)
            .where(ReportShareGrant.target_space_id == space_id, Space.tenant_id == tenant_id)
        )
    }


def alias_audience_matches(
    source_file_id: str,
    audiences: Mapping[str, str | None],
    actor_id: str,
    space_kind: str,
    owner_id: str,
) -> bool:
    if source_file_id in audiences:
        return audience_matches(audiences[source_file_id], actor_id)

    return space_kind != "personal" or actor_id == owner_id
