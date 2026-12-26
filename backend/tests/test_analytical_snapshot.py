from decimal import Decimal
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError

from contracts.errors import AppError
from core.settings import get_settings


def write_table(directory: Path, amount: str = "9007199254740993.123456") -> None:
    directory.mkdir(exist_ok=True)
    pq.write_table(
        pa.table({"id": [1], "amount": pa.array([Decimal(amount)], pa.decimal128(38, 6))}),
        directory / "fact.parquet",
    )


def test_runtime_snapshot_sql_requires_a_bound_context_value() -> None:
    from modules.data_platform import cube_snapshot

    location = {
        "schema": "analytics_source",
        "table": "fact_ab12",
        "snapshot_id": "a" * 64,
        "columns": ["id", "amount"],
    }

    assert cube_snapshot.runtime_snapshot_sql(location, "Orders") == (
        'SELECT "__shuzi_snapshot_id", "id", "amount" '
        'FROM "analytics_source"."fact_ab12" '
        "WHERE {SECURITY_CONTEXT.snapshots.Orders.requiredFilter("
        "'__shuzi_snapshot_id')}"
    )

    assert cube_snapshot.runtime_snapshot_sql(location, "Orders", legacy=True) == (
        'SELECT "__shuzi_snapshot_id", "id", "amount" '
        'FROM "analytics_source"."fact_ab12" '
        "WHERE {FILTER_PARAMS.Orders.__shuzi_snapshot_id.filter("
        "'__shuzi_snapshot_id')}"
    )


@pytest.mark.integration
def test_published_parent_statistics_preserve_join_cardinality(tmp_path: Path) -> None:
    from modules.data_platform import analytical_snapshot as v2

    engine = create_engine(get_settings().database_url)
    source = "v2_join_stats_" + tmp_path.name
    pq.write_table(
        pa.table({"id": list(range(1000)), "scenario": ["Plan"] * 1000}),
        tmp_path / "fact.parquet",
    )
    pq.write_table(pa.table({"scenario": ["Plan"]}), tmp_path / "scenario.parquet")
    try:
        tables = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        fact, scenario = tables["fact"], tables["scenario"]
        query = (
            f'SELECT f.id FROM "{fact["schema"]}"."{fact["table"]}" f '
            f'JOIN "{scenario["schema"]}"."{scenario["table"]}" s '
            "ON f.scenario = s.scenario "
            f"WHERE f.__shuzi_snapshot_id = '{fact['snapshot_id']}' "
            f"AND s.__shuzi_snapshot_id = '{scenario['snapshot_id']}'"
        )
        with engine.connect() as conn:
            plan = conn.execute(text("EXPLAIN (FORMAT JSON) " + query)).scalar_one()
            assert plan[0]["Plan"]["Plan Rows"] >= 900
            assert conn.execute(text("SELECT count(*) FROM (" + query + ") q")).scalar_one() == 1000
    finally:
        v2.drop(engine, source, "v1")
        with engine.begin() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{v2.namespace(source)}" CASCADE'))
        engine.dispose()


@pytest.mark.integration
def test_versions_reuse_partitions_and_gc_preserves_live_references(tmp_path: Path) -> None:
    from modules.data_platform import analytical_snapshot as v2
    from modules.data_platform.cube_snapshot import snapshot_sql

    engine = create_engine(get_settings().database_url)
    source = "v2_" + tmp_path.name
    write_table(tmp_path)
    try:
        first = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        same = v2.publish(engine, source, "v2", tmp_path, reader_role=None)
        assert first == same
        write_table(tmp_path, "12.000001")
        changed = v2.publish(engine, source, "v3", tmp_path, reader_role=None)
        assert changed != first
        assert v2.publish(engine, source, "v1", tmp_path, reader_role=None) == first
        with engine.connect() as conn:
            for version, tables, expected in [
                ("v1", first, "9007199254740993.123456"),
                ("v3", changed, "12.000001"),
            ]:
                rows = (
                    conn.execute(text(snapshot_sql(source, version, "fact", tables)))
                    .mappings()
                    .all()
                )
                assert rows == [{"id": 1, "amount": Decimal(expected)}]

            assert (
                conn.execute(
                    text(
                        "SELECT count(*) FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=:n"
                    ),
                    {"n": v2.namespace(source)},
                ).scalar_one()
                == 2
            )
            plan = str(
                conn.execute(text("EXPLAIN " + snapshot_sql(source, "v1", "fact", first))).all()
            )
            assert first["fact"]["partition"] in plan
            assert changed["fact"]["partition"] not in plan
        v2.drop(engine, source, "v1")
        with engine.connect() as conn:
            assert conn.execute(
                text(snapshot_sql(source, "v2", "fact", same))
            ).first().amount == Decimal("9007199254740993.123456")
        v2.drop(engine, source, "v2")
        v2.drop(engine, source, "v2")
        with engine.connect() as conn:
            assert (
                conn.execute(
                    text("SELECT to_regclass(:n)"),
                    {"n": f"{v2.namespace(source)}.{first['fact']['partition']}"},
                ).scalar()
                is None
            )
            assert conn.execute(
                text(snapshot_sql(source, "v3", "fact", changed))
            ).first().amount == Decimal("12.000001")
    finally:
        for version in ("v1", "v2", "v3"):
            v2.drop(engine, source, version)
        with engine.begin() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{v2.namespace(source)}" CASCADE'))
        engine.dispose()


@pytest.mark.integration
def test_atomic_failure_reserved_columns_and_schema_evolution(tmp_path: Path) -> None:
    from modules.data_platform import analytical_snapshot as v2
    from modules.data_platform.cube_snapshot import snapshot_sql

    engine = create_engine(get_settings().database_url)
    source = "v2_atomic_" + tmp_path.name
    write_table(tmp_path)
    pq.write_table(pa.table({"nested": [{"x": 1}]}), tmp_path / "z_bad.parquet")
    try:
        with pytest.raises(AppError):
            v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        with engine.connect() as conn:
            assert (
                conn.execute(
                    text("SELECT to_regnamespace(:n)"), {"n": v2.namespace(source)}
                ).scalar()
                is None
            )
        (tmp_path / "z_bad.parquet").unlink()
        original = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        pq.write_table(pa.table({"id": [1], "amount": ["changed type"]}), tmp_path / "fact.parquet")
        evolved = v2.publish(engine, source, "v2", tmp_path, reader_role=None)
        assert original["fact"]["table"] != evolved["fact"]["table"]
        with engine.connect() as conn:
            assert conn.execute(
                text(snapshot_sql(source, "v1", "fact", original))
            ).first().amount == Decimal("9007199254740993.123456")
            assert (
                conn.execute(text(snapshot_sql(source, "v2", "fact", evolved))).first().amount
                == "changed type"
            )
        pq.write_table(pa.table({"__shuzi_snapshot_id": ["fake"]}), tmp_path / "fact.parquet")
        with pytest.raises(AppError):
            v2.publish(engine, source, "v3", tmp_path, reader_role=None)
    finally:
        for version in ("v1", "v2", "v3"):
            v2.drop(engine, source, version)
        with engine.begin() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{v2.namespace(source)}" CASCADE'))
        engine.dispose()


def test_binding_rejects_missing_table_and_untrusted_physical_identifiers() -> None:
    from modules.data_platform.cube_snapshot import snapshot_sql

    location = {
        "schema": "analytics_safe",
        "table": "fact",
        "partition": "p_safe",
        "snapshot_id": "a" * 64,
        "columns": ["amount"],
    }
    for invalid in [
        {"other": location},
        {"fact": {**location, "table": 'fact";DROP TABLE users;--'}},
        {"fact": {**location, "snapshot_id": "' OR true --"}},
        {"fact": {**location, "columns": ["*"]}},
    ]:
        with pytest.raises(AppError):
            snapshot_sql("source", "v1", "fact", invalid)


@pytest.mark.integration
@pytest.mark.parametrize("legacy_empty_publication", [False, True], ids=["new", "legacy-empty"])
def test_scheduler_persists_binding_and_model_uses_it(
    tmp_path: Path, legacy_empty_publication: bool
) -> None:
    from uuid import uuid4

    from apscheduler.schedulers.background import BackgroundScheduler
    from sqlalchemy import delete
    from sqlalchemy.orm import Session, sessionmaker

    from apps.scheduler.main import SchedulerApp
    from contracts.dataset import DatasetSpec
    from contracts.semantic_model import SemanticModelDraft
    from core.settings import Settings
    from db.models import CubeSnapshotPublication, TableAsset
    from modules.data_platform import analytical_snapshot as v2
    from modules.data_platform import repository, versioning
    from modules.data_platform.cube_snapshot import drop_snapshot, snapshot_sql
    from modules.data_platform.storage import VersionLayout
    from modules.semantic_models.service import bind_model

    source, version = "v2_scheduler_" + uuid4().hex[:12], "v20260921T120000000"
    engine = create_engine(get_settings().database_url)
    settings = Settings(
        DATA_ROOT=tmp_path,
        CUBE_SNAPSHOT_DATABASE_URL=get_settings().database_url,
        CUBE_SNAPSHOT_READER="",
        CUBEJS_API_SECRET="x" * 32,
    )
    layout = VersionLayout(tmp_path, source, version)
    layout.ensure_directory()
    write_table(layout.directory)
    spec = DatasetSpec(
        id=source,
        name="V2",
        table="fact",
        primary_key=["id"],
        columns=[
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
        ],
    )
    try:
        with Session(engine) as session:
            repository.save_dataset(session, spec)
            versioning.begin_version(session, source_id=source, layout=layout)
            versioning.publish_version(
                session, source_id=source, version_id=version, row_counts={"fact": 1}
            )
            if legacy_empty_publication:
                session.add(
                    CubeSnapshotPublication(source_id=source, version_id=version, tables={})
                )
            session.commit()
        scheduler = SchedulerApp.__new__(SchedulerApp)
        scheduler.settings = settings
        scheduler.session_factory = sessionmaker(bind=engine)

        scheduler.scheduler = BackgroundScheduler(timezone="UTC")
        scheduler.publish_cube_snapshots()
        with Session(engine) as session:
            publication = session.get(CubeSnapshotPublication, (source, version))
            assert publication is not None and publication.tables
            first = publication.tables
            created_at = publication.created_at

        parquet_bytes = layout.table_path("fact").read_bytes()
        scheduler.publish_cube_snapshots()
        with Session(engine) as session:
            publication = session.get(CubeSnapshotPublication, (source, version))
            assert publication is not None
            assert publication.tables == first
            assert publication.created_at == created_at
            assert layout.table_path("fact").read_bytes() == parquet_bytes
            session.delete(publication)
            session.commit()

        scheduler.publish_cube_snapshots()
        with Session(engine) as session:
            publication = session.get(CubeSnapshotPublication, (source, version))
            assert publication.tables == first
            draft = SemanticModelDraft(
                id="test_v2",
                name="V2",
                bindings={"Orders": {"dataset_id": source}},
                native={
                    "cubes": [
                        {
                            "name": "Orders",
                            "dimensions": [
                                {"name": "id", "sql": "id", "type": "number", "primary_key": True}
                            ],
                            "measures": [
                                {"name": "amount", "sql": "amount", "type": "sum"},
                                {"name": "peak", "sql": '"amount"', "type": "max"},
                                {"name": "mean", "sql": "AVG(amount)", "type": "number"},
                            ],
                            "pre_aggregations": [
                                {
                                    "name": "by_id",
                                    "type": "rollup",
                                    "external": True,
                                    "measures": ["amount", "peak", "mean"],
                                    "dimensions": ["id"],
                                }
                            ],
                        }
                    ],
                    "views": [
                        {
                            "name": "report",
                            "cubes": [{"join_path": "Orders", "includes": ["amount"]}],
                        }
                    ],
                },
            )
            artifact = bind_model(session, draft, settings)

            assert (
                "SECURITY_CONTEXT.snapshots.Orders.requiredFilter"
                in artifact.model["cubes"][0]["sql"]
            )
            plain = draft.model_copy(deep=True)
            del plain.native["cubes"][0]["pre_aggregations"]
            bound = bind_model(session, plain, settings)
            assert (
                "SECURITY_CONTEXT.snapshots.Orders.requiredFilter" in bound.model["cubes"][0]["sql"]
            )
            assert bound.definition["snapshot_binding"] == "context"

            old = bind_model(session, plain, settings, legacy_cubes={"Orders"})
            assert "FILTER_PARAMS.Orders.__shuzi_snapshot_id" in old.model["cubes"][0]["sql"]
            assert "snapshot_binding" not in old.definition

            odd = plain.model_copy(deep=True)
            odd.native["cubes"][0]["name"] = "filter"
            odd.native["views"][0]["cubes"][0]["join_path"] = "filter"
            odd.bindings = {"filter": odd.bindings["Orders"]}
            assert (
                "FILTER_PARAMS.filter.__shuzi_snapshot_id"
                in (bind_model(session, odd, settings).model["cubes"][0]["sql"])
            )

            measures = artifact.model["cubes"][0]["measures"]
            assert measures[0]["sql"] == "CAST((amount) AS DOUBLE PRECISION)"

            assert measures[1]["sql"] == 'CAST(("amount") AS DOUBLE PRECISION)'
            # type: number 是自己写聚合表达式的度量
            assert measures[2]["sql"] == "CAST((AVG(amount)) AS DOUBLE PRECISION)"

            expression = draft.model_copy(deep=True)
            expression.native["cubes"][0]["measures"][1]["sql"] = '"amount" + "id"'
            with pytest.raises(AppError, match="min/max 表达式.*位置：peak"):
                bind_model(session, expression, settings)
            with engine.connect() as conn:
                assert conn.execute(
                    text(snapshot_sql(source, version, "fact", publication.tables))
                ).first().amount == Decimal("9007199254740993.123456")
    finally:
        drop_snapshot(engine, source, version)
        with engine.begin() as conn:
            conn.execute(text(f'DROP SCHEMA IF EXISTS "{v2.namespace(source)}" CASCADE'))
        with Session(engine) as session:
            session.execute(
                delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id == source)
            )
            session.execute(delete(TableAsset).where(TableAsset.id == source))
            session.commit()
        engine.dispose()


def _parent(engine, source: str, tables: dict) -> str:
    from modules.data_platform import analytical_snapshot as v2

    return f'"{v2.namespace(source)}"."{tables["fact"]["table"]}"'


def _cleanup(engine, source: str) -> None:
    from modules.data_platform import analytical_snapshot as v2

    with engine.begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{v2.namespace(source)}" CASCADE'))
    engine.dispose()


@pytest.mark.integration
def test_publish_never_blocks_readers_of_the_parent(tmp_path: Path) -> None:

    import threading

    from modules.data_platform import analytical_snapshot as v2
    from modules.data_platform.cube_snapshot import snapshot_sql

    engine = create_engine(get_settings().database_url)
    source = "v2_noblock_" + tmp_path.name
    write_table(tmp_path)
    try:
        first = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        parent = _parent(engine, source, first)
        write_table(tmp_path, "7.000001")
        result: dict = {}

        def run() -> None:
            try:
                result["tables"] = v2.publish(engine, source, "v2", tmp_path, reader_role=None)
            except Exception as error:  # noqa: BLE001
                result["error"] = error

        with engine.connect() as reader:
            reader.execute(text(f"SELECT count(*) FROM {parent}"))
            worker = threading.Thread(target=run)
            worker.start()
            worker.join(timeout=30)
            finished = not worker.is_alive()
            reader.rollback()
        worker.join()
        assert finished, "发布排在父表的读后面了"
        assert "error" not in result, result
        with engine.connect() as conn:
            rows = conn.execute(text(snapshot_sql(source, "v2", "fact", result["tables"]))).all()
            assert [row.amount for row in rows] == [Decimal("7.000001")]
            rows = conn.execute(text(snapshot_sql(source, "v1", "fact", first))).all()
            assert [row.amount for row in rows] == [Decimal("9007199254740993.123456")]
    finally:
        for version in ("v1", "v2"):
            v2.drop(engine, source, version)
        _cleanup(engine, source)


@pytest.mark.integration
def test_publish_gives_up_on_a_held_lock_and_leaves_nothing(tmp_path: Path, monkeypatch) -> None:

    import threading
    import time

    from modules.data_platform import analytical_snapshot as v2

    monkeypatch.setattr(v2, "LOCK_TIMEOUT", "1s")
    engine = create_engine(get_settings().database_url)
    source = "v2_timeout_" + tmp_path.name
    schema = v2.namespace(source)
    write_table(tmp_path)
    try:
        first = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        parent = _parent(engine, source, first)
        write_table(tmp_path, "8.000001")
        result: dict = {}

        def run() -> None:
            started = time.monotonic()
            try:
                v2.publish(engine, source, "v2", tmp_path, reader_role=None)
            except Exception as error:  # noqa: BLE001
                result["error"] = error
            result["seconds"] = time.monotonic() - started

        with engine.connect() as holder:
            holder.execute(text(f"LOCK TABLE {parent} IN SHARE UPDATE EXCLUSIVE MODE"))
            worker = threading.Thread(target=run)
            worker.start()
            worker.join(timeout=20)
            finished = not worker.is_alive()
            holder.rollback()
        worker.join()
        assert finished and "error" in result and result["seconds"] < 15, result
        with engine.connect() as conn:
            assert v2.published_tables(engine, source, "v2") is None
            assert (
                conn.execute(
                    text(
                        "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                        "WHERE n.nspname=:n AND c.relkind='r' AND c.relname LIKE 'p\\_%'"
                    ),
                    {"n": schema},
                ).scalar_one()
                == 1
            )
        assert v2.publish(engine, source, "v2", tmp_path, reader_role=None)["fact"] != first["fact"]
    finally:
        for version in ("v1", "v2"):
            v2.drop(engine, source, version)
        _cleanup(engine, source)


@pytest.mark.integration
def test_dropping_an_old_partition_does_not_block_new_readers(tmp_path: Path) -> None:

    import threading
    import time

    from modules.data_platform import analytical_snapshot as v2
    from modules.data_platform.cube_snapshot import snapshot_sql

    engine = create_engine(get_settings().database_url)
    source = "v2_dropblock_" + tmp_path.name
    schema = v2.namespace(source)
    write_table(tmp_path)
    try:
        old = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        write_table(tmp_path, "5.000001")
        live = v2.publish(engine, source, "v2", tmp_path, reader_role=None)
        parent = _parent(engine, source, live)
        done = threading.Event()
        errors: list = []

        def run() -> None:
            try:
                v2.drop(engine, source, "v1")
            except Exception as error:  # noqa: BLE001
                errors.append(error)
            done.set()

        with engine.connect() as slow:
            slow.execute(text(f"SELECT count(*) FROM {parent}"))
            worker = threading.Thread(target=run)
            worker.start()
            time.sleep(2)
            with engine.connect() as fresh:
                fresh.execute(text("SET lock_timeout = '1s'"))
                rows = fresh.execute(text(snapshot_sql(source, "v2", "fact", live))).all()
                assert [row.amount for row in rows] == [Decimal("5.000001")]
            slow.rollback()
        worker.join(timeout=30)
        assert done.is_set() and not errors, errors
        assert v2.published_tables(engine, source, "v1") is None
        with engine.connect() as conn:
            assert (
                conn.execute(
                    text("SELECT to_regclass(:p)"), {"p": f"{schema}.{old['fact']['partition']}"}
                ).scalar()
                is None
            )
    finally:
        for version in ("v1", "v2"):
            v2.drop(engine, source, version)
        _cleanup(engine, source)


@pytest.mark.integration
def test_interrupted_detach_is_finished_on_retry_and_never_reused(
    tmp_path: Path, monkeypatch
) -> None:

    from modules.data_platform import analytical_snapshot as v2
    from modules.data_platform.cube_snapshot import snapshot_sql

    engine = create_engine(get_settings().database_url)
    source = "v2_pending_" + tmp_path.name
    schema = v2.namespace(source)
    write_table(tmp_path)
    try:
        old = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        old_dir = tmp_path / "old"
        old_dir.mkdir()
        (tmp_path / "fact.parquet").rename(old_dir / "fact.parquet")
        write_table(tmp_path, "6.000001")
        live = v2.publish(engine, source, "v2", tmp_path, reader_role=None)
        monkeypatch.setattr(v2, "DETACH_LOCK_TIMEOUT", "1s")
        with engine.connect() as slow:
            slow.execute(text(f"SELECT count(*) FROM {_parent(engine, source, live)}"))
            with pytest.raises(OperationalError):
                v2.drop(engine, source, "v1")
            slow.rollback()
        with engine.connect() as conn:
            assert v2._partition_state(conn, schema, old["fact"]["partition"]) == "detached"
        assert v2.published_tables(engine, source, "v1") is not None
        with pytest.raises(AppError):
            v2.publish(engine, source, "v3", old_dir, reader_role=None)
        v2.drop(engine, source, "v1")
        assert v2.published_tables(engine, source, "v1") is None
        again = v2.publish(engine, source, "v3", old_dir, reader_role=None)
        assert again == old
        with engine.connect() as conn:
            rows = conn.execute(text(snapshot_sql(source, "v3", "fact", again))).all()
            assert [row.amount for row in rows] == [Decimal("9007199254740993.123456")]
            assert conn.execute(text("SHOW lock_timeout")).scalar() == "0"
    finally:
        for version in ("v1", "v2", "v3"):
            v2.drop(engine, source, version)
        _cleanup(engine, source)


def _write(directory: Path, amount: str, kind: pa.DataType) -> None:
    values = pa.array([Decimal(amount)]).cast(kind)
    pq.write_table(pa.table({"id": [1], "amount": values}), directory / "fact.parquet")


@pytest.fixture
def narrow(tmp_path: Path):

    from types import SimpleNamespace

    from modules.data_platform import analytical_snapshot as v2

    engine = create_engine(get_settings().database_url)
    source = "v2_decimal_" + tmp_path.name
    _write(tmp_path, "1.50", pa.decimal128(3, 2))
    first = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
    parent = _parent(engine, source, first)
    with engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE {parent} ALTER COLUMN amount TYPE NUMERIC(3,2)"))

    def publish(version: str, amount: str, kind: pa.DataType) -> dict:
        _write(tmp_path, amount, kind)
        return v2.publish(engine, source, version, tmp_path, reader_role=None)

    def amounts(tables: dict) -> list[str]:
        location = tables["fact"]
        with engine.connect() as conn:
            conn.execute(text("SET LOCAL lock_timeout = '1s'"))
            return list(
                conn.scalars(
                    text(
                        f"SELECT amount::text FROM {_parent(engine, source, tables)} "
                        "WHERE __shuzi_snapshot_id = :s"
                    ),
                    {"s": location["snapshot_id"]},
                )
            )

    try:
        yield SimpleNamespace(
            v2=v2,
            engine=engine,
            source=source,
            schema=v2.namespace(source),
            directory=tmp_path,
            first=first,
            parent=parent,
            publish=publish,
            amounts=amounts,
        )
    finally:
        _cleanup(engine, source)


@pytest.mark.integration
def test_precision_changes_keep_the_parent_and_every_digit(narrow) -> None:

    table, partition = narrow.first["fact"]["table"], narrow.first["fact"]["partition"]
    narrow.v2.ensure_indexes(narrow.engine, [(narrow.schema, table, "amount")])
    node = text("SELECT pg_relation_filenode(to_regclass(:p))")
    name = {"p": f"{narrow.schema}.{partition}"}
    with narrow.engine.connect() as conn:
        before = conn.execute(node, name).scalar_one()
    versions = [(narrow.first, "1.50")]
    for number, (amount, kind) in enumerate(
        [
            ("12345678.5000", pa.decimal128(12, 4)),
            ("7", pa.int64()),
            ("2.25", pa.decimal128(3, 2)),
            ("1.5", pa.decimal128(2, 1)),
        ],
        start=2,
    ):
        tables = narrow.publish(f"v{number}", amount, kind)
        assert tables["fact"]["table"] == table
        assert tables["fact"]["numeric"] == ["amount"]
        versions.append((tables, amount))
    for tables, amount in versions:
        assert narrow.amounts(tables) == [amount]
    with narrow.engine.connect() as conn:
        assert conn.execute(node, name).scalar_one() == before

        indexes = narrow.v2._indexes(conn, narrow.schema, table, ["amount"])
        assert indexes == [(narrow.v2._index_name(table, "amount"), "amount")]


@pytest.mark.integration
def test_relaxing_restores_statistics_without_a_new_partition(narrow) -> None:

    _write(narrow.directory, "12345678.5", pa.decimal128(9, 1))
    fields = pq.read_schema(narrow.directory / "fact.parquet")
    table = narrow.first["fact"]["table"]
    assert narrow.v2._reusable_parent(narrow.engine, narrow.source, "fact", fields) == table
    with narrow.engine.connect() as conn:
        assert conn.execute(
            text(
                "SELECT count(*) FROM pg_stats WHERE schemaname = :s AND tablename = :t "
                "AND attname = 'amount' AND inherited"
            ),
            {"s": narrow.schema, "t": table},
        ).scalar_one()


@pytest.mark.integration
def test_readers_are_not_blocked_while_rows_are_copied(narrow, monkeypatch) -> None:

    seen = []
    real = pq.ParquetFile.iter_batches

    def spy(self, *args, **kwargs):
        seen.append(narrow.amounts(narrow.first))
        return real(self, *args, **kwargs)

    monkeypatch.setattr(pq.ParquetFile, "iter_batches", spy)
    narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    assert seen == [["1.50"]]


@pytest.mark.integration
def test_relaxing_gives_up_behind_a_slow_query_once_a_minute(narrow) -> None:

    import time

    with narrow.engine.connect() as slow:
        slow.execute(text(f"SELECT count(*) FROM {narrow.parent}"))
        started = time.monotonic()
        with pytest.raises(narrow.v2.SnapshotDeferredError):
            narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
        assert time.monotonic() - started < 3
        assert "有查询正在读这张表" in narrow.v2.waiting(narrow.source, "v2")
        started = time.monotonic()
        with pytest.raises(narrow.v2.SnapshotDeferredError):
            narrow.publish("v3", "123456789.5", pa.decimal128(10, 1))
        assert time.monotonic() - started < 0.9
        slow.rollback()
    assert narrow.v2.published_tables(narrow.engine, narrow.source, "v2") is None
    with pytest.raises(narrow.v2.SnapshotDeferredError):
        narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    narrow.v2._retry_after.clear()
    tables = narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    assert tables["fact"]["table"] == narrow.first["fact"]["table"]
    assert narrow.v2.waiting(narrow.source, "v2") == ""


@pytest.mark.integration
def test_waiting_reason_stays_during_retries_and_clears_on_another_error(
    narrow, monkeypatch
) -> None:

    seen = []
    real = narrow.v2._reusable_parent

    def spy(*args):
        seen.append(narrow.v2.waiting(narrow.source, "v2"))
        return real(*args)

    monkeypatch.setattr(narrow.v2, "_reusable_parent", spy)
    with narrow.engine.connect() as slow:
        slow.execute(text(f"SELECT count(*) FROM {narrow.parent}"))
        for _ in range(2):
            with pytest.raises(narrow.v2.SnapshotDeferredError):
                narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
        slow.rollback()
    reason = narrow.v2.waiting(narrow.source, "v2")
    assert reason and seen == ["", reason]

    def broken(*_a):
        raise RuntimeError("别的错误")

    monkeypatch.setattr(narrow.v2, "_reusable_parent", broken)
    with pytest.raises(RuntimeError):
        narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    assert narrow.v2.waiting(narrow.source, "v2") == ""


@pytest.mark.integration
@pytest.mark.parametrize("code", ["53100", "53200", "57P01"])
def test_temporary_database_errors_are_retried_on_the_same_parent(narrow, code: str) -> None:

    from sqlalchemy import event

    def fail(conn, _cursor, statement, parameters, _context, _many):
        if "TYPE NUMERIC" in statement:
            body = f"BEGIN RAISE EXCEPTION 'simulated' USING ERRCODE = '{code}'; END"
            return f"DO $$ {body} $$", parameters
        return statement, parameters

    event.listen(narrow.engine, "before_cursor_execute", fail, retval=True)
    with pytest.raises(narrow.v2.SnapshotDeferredError):
        narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    event.remove(narrow.engine, "before_cursor_execute", fail)
    narrow.v2._retry_after.clear()
    tables = narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    assert tables["fact"]["table"] == narrow.first["fact"]["table"]


@pytest.mark.integration
def test_two_publishers_relax_the_same_parent_once(narrow, tmp_path: Path) -> None:

    import threading

    table = narrow.first["fact"]["table"]
    narrow.v2.ensure_indexes(narrow.engine, [(narrow.schema, table, "amount")])
    results: dict = {}
    start = threading.Barrier(2)

    def run(version: str, amount: str, kind: pa.DataType) -> None:
        directory = tmp_path / version
        directory.mkdir()
        _write(directory, amount, kind)
        start.wait()
        try:
            results[version] = narrow.v2.publish(
                narrow.engine, narrow.source, version, directory, reader_role=None
            )
        except Exception as error:  # noqa: BLE001
            results[version] = error

    threads = [
        threading.Thread(target=run, args=("v2", "12345678.5", pa.decimal128(9, 1))),
        threading.Thread(target=run, args=("v3", "1.2345", pa.decimal128(5, 4))),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert isinstance(results["v2"], dict) and isinstance(results["v3"], dict), results
    assert {results[v]["fact"]["table"] for v in ("v2", "v3")} == {table}
    assert narrow.amounts(results["v2"]) == ["12345678.5"]
    assert narrow.amounts(results["v3"]) == ["1.2345"]


@pytest.mark.integration
@pytest.mark.parametrize("failure", ["rebuild", "commit"])
def test_scheduler_restores_an_index_that_failed_to_come_back(
    narrow, monkeypatch, failure: str
) -> None:

    from contextlib import nullcontext
    from types import SimpleNamespace

    from apps.scheduler.main import SchedulerApp
    from modules.cube_gateway import registry
    from modules.data_platform import cube_snapshot, snapshot_readers

    table = narrow.first["fact"]["table"]
    column = (narrow.schema, table, "amount")
    _write(narrow.directory, "12345678.5", pa.decimal128(9, 1))
    app = SchedulerApp.__new__(SchedulerApp)
    app.settings = SimpleNamespace(
        cube_snapshot_database_url=get_settings().database_url,
        cube_snapshot_reader="",
        data_root=narrow.directory,
    )
    app._indexed_joins = set()
    row = SimpleNamespace(source_id=narrow.source, version_id="v2")
    session = SimpleNamespace(info={}, scalars=lambda *_a: [row])
    app.session_factory = lambda: nullcontext(session)
    app._tenants = lambda _model: ["default"]
    monkeypatch.setattr(snapshot_readers, "reader_role", lambda *_a: "")
    monkeypatch.setattr(registry, "published_contexts", lambda _s: [("m", {"artifact": "a"})])
    monkeypatch.setattr(registry, "fetch", lambda *_a: SimpleNamespace(model={}))
    monkeypatch.setattr(registry, "join_columns", lambda _m: {column})
    monkeypatch.setattr(
        cube_snapshot,
        "publish_query_snapshot",
        lambda engine, source, version, _directory, reader_role: narrow.v2.publish(
            engine, source, version, narrow.directory, reader_role=None
        ),
    )

    def indexes() -> list:
        with narrow.engine.connect() as conn:
            return narrow.v2._indexes(conn, narrow.schema, table, ["amount"])

    app.index_cube_joins()
    assert len(indexes()) == 1 and app._indexed_joins == {column}
    with monkeypatch.context() as patch:

        def broken(*_a):
            if failure == "commit":
                raise narrow.v2.SnapshotDeferredError("提交时断线")
            raise RuntimeError("补索引失败")

        patch.setattr(narrow.v2, "ensure_indexes", broken)
        app.publish_cube_snapshots()
    assert indexes() == [] and app._indexed_joins == set()
    app.index_cube_joins()
    assert len(indexes()) == 1


@pytest.mark.integration
@pytest.mark.parametrize("kind", ["view", "index"])
def test_a_column_that_cannot_be_relaxed_falls_back_to_a_new_parent(narrow, kind: str) -> None:

    extra = {
        "view": f'CREATE VIEW "{narrow.schema}".v AS SELECT amount FROM {narrow.parent}',
        "index": f"CREATE INDEX mine ON {narrow.parent} (amount DESC, id)",
    }[kind]
    with narrow.engine.begin() as conn:
        conn.execute(text(extra))
    tables = narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    assert tables["fact"]["table"] != narrow.first["fact"]["table"]
    assert narrow.amounts(tables) == ["12345678.5"]
    assert narrow.amounts(narrow.first) == ["1.50"]


@pytest.mark.integration
def test_a_parent_whose_version_is_going_offline_is_not_reused(narrow) -> None:
    child = f'"{narrow.schema}"."{narrow.first["fact"]["partition"]}"'
    with narrow.engine.begin() as conn:
        conn.execute(text(f"ALTER TABLE {narrow.parent} DETACH PARTITION {child}"))
    tables = narrow.publish("v2", "12345678.5", pa.decimal128(9, 1))
    assert tables["fact"]["table"] != narrow.first["fact"]["table"]


@pytest.mark.integration
def test_integer_parent_cannot_take_fractions(tmp_path: Path) -> None:
    from modules.data_platform import analytical_snapshot as v2

    engine = create_engine(get_settings().database_url)
    source = "v2_integer_" + tmp_path.name
    try:
        _write(tmp_path, "7", pa.int64())
        first = v2.publish(engine, source, "v1", tmp_path, reader_role=None)
        _write(tmp_path, "7.5", pa.decimal128(2, 1))
        second = v2.publish(engine, source, "v2", tmp_path, reader_role=None)
        assert first["fact"]["table"] != second["fact"]["table"]
        assert first["fact"]["numeric"] == [] and second["fact"]["numeric"] == ["amount"]
    finally:
        _cleanup(engine, source)
