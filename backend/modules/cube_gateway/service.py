from __future__ import annotations

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from contracts.common import Locale
from contracts.errors import InvalidQueryError
from contracts.query import CompiledQuery, NativeQueryRequest, NativeQueryResult, QueryResult
from contracts.semantic_model import PublishedSemanticModel, SemanticModelMetadata
from core.logging import request_id_var
from core.settings import Settings
from db.models import ExportJobRecord
from modules.cube_gateway import export, perf_monitor
from modules.cube_gateway.export_writer import write_pages
from modules.data_platform import version_references, warehouse


class CubeQueryService:
    def __init__(self, *, settings: Settings) -> None:
        self.settings = settings
        self.export_root = Path(settings.export_root)

    def run_native(self, session: Session, request: NativeQueryRequest) -> NativeQueryResult:
        from modules.cube_gateway.execution import run

        return run(self, session, request)

    def compile_native(self, session: Session, request: NativeQueryRequest) -> CompiledQuery:
        from modules.cube_gateway.execution import compile

        return compile(self, session, request)

    def overlay_sources(
        self, session: Session, model_id: str, view: str
    ) -> tuple[str, set[str], set[str]] | None:
        from modules.cube_gateway.execution import overlay_sources

        return overlay_sources(session, model_id, view)

    def ratio_measures(
        self, session: Session, model_id: str, view: str, numerator: str, denominator: str
    ) -> list[str]:
        from modules.cube_gateway.execution import ratio_measures

        return ratio_measures(session, model_id, view, numerator, denominator)

    def run_sql(self, session: Session, model_id: str, sql: str) -> list[dict[str, Any]]:
        from modules.cube_gateway.execution import run_sql

        return run_sql(self, session, model_id, sql)

    def freeze_native(self, session: Session, request: NativeQueryRequest) -> NativeQueryRequest:
        from modules.cube_gateway.execution import freeze

        return freeze(self, session, request)

    def published_native_models(self, session: Session) -> list[PublishedSemanticModel]:
        from modules.cube_gateway.execution import published_models

        return published_models(self, session)

    def native_metadata(
        self,
        session: Session,
        model_id: str,
        *,
        release_id: str | None = None,
        snapshot_set_id: str | None = None,
        view: str | None = None,
    ) -> SemanticModelMetadata:
        from modules.cube_gateway.execution import model_metadata

        return model_metadata(
            self,
            session,
            model_id,
            release_id=release_id,
            snapshot_set_id=snapshot_set_id,
            view=view,
        )

    def freeze_export_headers(
        self, session: Session, request: NativeQueryRequest, locale: Locale
    ) -> dict[str, str]:
        metadata = self.native_metadata(
            session,
            request.model_id,
            release_id=request.release_id,
            snapshot_set_id=request.snapshot_set_id,
            view=request.view,
        )
        allowed = {
            f"{view.name}.{member.name}": member
            for view in metadata.members
            for member in [*view.measures, *view.dimensions]
        }
        names = [
            *request.query.dimensions,
            *(item.dimension for item in request.query.time_dimensions),
            *request.query.measures,
        ]
        if set(names) - set(allowed):
            raise InvalidQueryError("导出字段不存在或不可访问")
        result = {}
        for name in names:
            member = allowed[name]
            text = member.localizations.get(locale)
            result[name.removeprefix(request.view + ".")] = (
                (text.label or text.title or text.name if text else None)
                or member.label
                or member.name
            )
        return result

    def pin_native_export(self, session: Session, request: NativeQueryRequest, job_id: str) -> None:
        from modules.cube_gateway.execution import resolve

        artifact, _, _, _, _ = resolve(session, request, None)
        version_references.acquire(
            session,
            warehouse.data_snapshots(artifact.definition["snapshots"]),
            kind="export",
            owner_id=job_id,
        )

    def run_export(
        self,
        session: Session,
        record: ExportJobRecord,
        *,
        session_factory: Any = None,
    ) -> export.ExportOutput:
        from modules.cube_gateway.execution import table_result

        request = self.freeze_native(session, export.query_of(record))
        request = request.model_copy(
            update={"query": request.query.model_copy(update={"limit": 10000}), "cursor": None}
        )

        def pages() -> Iterator[QueryResult]:
            current = request
            while True:
                if session_factory is not None and export.cancel_asked(session_factory, record.id):
                    raise export.ExportCancelledError("已停止（有人按了停止）")
                with perf_monitor.attributed("export"):
                    result = table_result(self.run_native(session, current), current)
                yield result
                if not result.next_cursor:
                    break
                current = current.model_copy(update={"cursor": result.next_cursor})

        token = request_id_var.set(request_id_var.get() or str(uuid.uuid4()))
        try:
            filename, count = write_pages(
                pages(),
                export_root=self.export_root,
                job_id=record.id,
                fmt=export.parse_format(record.format),
                headers=record.headers or {},
            )
        finally:
            request_id_var.reset(token)
        return export.ExportOutput(
            filename,
            count,
            request.snapshot_set_id or "",
            size_bytes=(self.export_root / filename).stat().st_size,
        )
