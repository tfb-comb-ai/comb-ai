from __future__ import annotations

import io
import uuid
from pathlib import Path

import pyarrow.parquet as pq
import pytest
from sqlalchemy import select

from core.settings import get_settings
from db.models import CollectionJob, DataVersion
from modules.data_platform import collection_jobs
from modules.data_platform.materialize import internal_asset_id
from modules.governance.collection_execution import bind_runtime
from tests.test_code_apply_dataset import apply
from tests.test_code_apply_model import (
    env,  # noqa: F401  pytest
    live_ready,
    record_of,
)
from tests.test_code_deploy import run
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration

COLUMNS = [
    {"column": "id", "type": "string", "nullable": False},
    {"column": "name", "type": "string"},
]


def stage(e: Env, content: bytes, name: str = "a.csv", user: str = "owner", space=True) -> str:
    response = e.client.post(
        "/api/v1/dataset-collections/uploads",
        files={"file": (name, content, "application/octet-stream")},
        data={"space_id": e.sid} if space else {},
        headers=e.auth(user),
    )
    assert response.status_code == 201, response.text
    return response.json()["upload_id"]


def register(e: Env, code: str, table: str, upload_id: str):
    return e.call(
        "PUT",
        "/environments/production/uploads",
        json={"key": f"{code}.{table}", "upload_id": upload_id},
    )


def upload_table(table: str, *, adopted: bool = False, sheet: str = "", upload_id="") -> dict:

    entry = {
        "id": table,
        "name": table,
        "source": {"kind": "upload", "upload_id": upload_id, "sheet": sheet},
        "storage_mode": "materialized",
    }
    return entry | ({"columns": COLUMNS, "grain": ["id"]} if adopted else {})


def put_stash(e: Env, code: str, tables: list[dict]) -> None:
    previous = e.call("GET", f"/stash/dataset/{code}").json()
    e.ok(
        "PUT",
        f"/stash/dataset/{code}",
        json={
            "definition": {"id": code, "name": "上传的数据", "tables": tables},
            "expected_revision": previous["revision"] if previous else None,
        },
    )


def preview(e: Env, code: str, table: str):

    response = e.call("POST", f"/changes/stash/preview/datasets/{code}/tables/{table}", admin=True)
    if response.status_code != 202:
        return response
    job_id = response.json()["job_id"]
    with e.factory.begin() as session:
        session.get(CollectionJob, job_id).status = "running"
    collection_jobs.execute(
        job_id,
        e.factory,
        data_root=get_settings().data_root,
        reachable_space_ids={e.sid},
        bind_execution=bind_runtime,
    )
    with e.factory() as session:
        job = session.get(CollectionJob, job_id)
        status, error = job.status, job.error
    if status != "success":
        return status, error
    rows = e.client.get(
        f"/api/v1/dataset-collections/jobs/{job_id}/rows", headers=e.auth(admin=True)
    )
    assert rows.status_code == 200, rows.text
    return status, rows.json()["rows"]


def apply_stash(e: Env, code: str, tables: list[dict]) -> dict:
    live = e.call("GET", f"/resources/dataset/{code}")
    item = {
        "kind": "dataset",
        "code": code,
        "op": "save",
        "definition": {"id": code, "name": "上传的数据", "tables": tables},
        "base": live.json()["files"] if live.status_code == 200 else {},
    }
    response = apply(e, item)
    assert response.status_code in (200, 202), response.text
    record = response.json()
    done = run(e, record["deployment_id"])
    assert done.status == "succeeded", done.error
    assert record_of(e, record["id"])["state"] == "applied"
    return record


def built_rows(e: Env, code: str, table: str) -> list[dict]:
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        version = session.scalar(
            select(DataVersion).where(
                DataVersion.source_id == internal_asset_id(code, table),
                DataVersion.is_current.is_(True),
            )
        )
        assert version is not None, f"{code}.{table} 没有当前版本"
        path = Path(version.path)
    folder = path if path.is_absolute() else Path(get_settings().data_root) / path
    rows = [r for f in sorted(folder.glob("*.parquet")) for r in pq.read_table(f).to_pylist()]
    return sorted(rows, key=lambda r: r["id"])


def new_code() -> str:
    return f"up{uuid.uuid4().hex[:10]}"


def test_upload_then_stash_preview_adopt_and_apply_reaches_the_data(env: Env) -> None:  # noqa: F811

    live_ready(env)
    code = new_code()
    put_stash(env, code, [upload_table("t")])
    assert register(env, code, "t", stage(env, b"id,name\n1,a\n2,b\n")).status_code == 200
    status, rows = preview(env, code, "t")
    assert status == "success", rows
    assert rows == [{"id": "1", "name": "a"}, {"id": "2", "name": "b"}]

    adopted = [upload_table("t", adopted=True)]
    put_stash(env, code, adopted)
    apply_stash(env, code, adopted)
    assert built_rows(env, code, "t") == [{"id": "1", "name": "a"}, {"id": "2", "name": "b"}]

    files = env.ok("GET", f"/resources/dataset/{code}")
    assert files["definition"]["tables"][0]["source"]["upload_id"] not in ("", "__none__")

    assert register(env, code, "t", stage(env, b"id,name\n9,z\n")).status_code == 200
    status, rows = preview(env, code, "t")
    assert rows == [{"id": "9", "name": "z"}], "重传后预览新文件"
    apply_stash(env, code, adopted)
    assert built_rows(env, code, "t") == [{"id": "9", "name": "z"}], "再次应用构建新文件"


def test_a_draft_save_takes_a_new_upload_table_without_an_id(env: Env) -> None:  # noqa: F811

    code = new_code()
    change = env.change("owner")
    saved = env.call(
        "PUT",
        f"/changes/{change}/resources/dataset/{code}",
        json={
            "definition": {"id": code, "name": "上传", "tables": [upload_table("t")]},
            "base": {},
        },
    )
    assert saved.status_code == 200, saved.text


def test_preview_before_any_upload_says_to_upload_first(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code = new_code()
    put_stash(env, code, [upload_table("t")])
    refused = preview(env, code, "t")
    assert refused.status_code == 400, refused.text
    assert "请先上传文件" in refused.json()["error"]["message"]


def test_applying_before_any_upload_fails_and_nothing_goes_live(env: Env) -> None:  # noqa: F811

    live_ready(env)
    code = new_code()
    tables = [upload_table("t", adopted=True)]
    put_stash(env, code, tables)
    response = apply(
        env,
        {
            "kind": "dataset",
            "code": code,
            "op": "save",
            "definition": {"id": code, "name": "上传的数据", "tables": tables},
            "base": {},
        },
    )
    assert response.status_code in (200, 202), response.text
    record = response.json()
    done = run(env, record["deployment_id"])
    assert done.status == "failed"
    assert "表 t 还没有上传文件，请先上传文件" in str(done.error), done.error
    assert record_of(env, record["id"])["state"] != "applied"
    assert env.call("GET", f"/resources/dataset/{code}").status_code == 404


def test_previewing_sql_over_an_empty_upload_table_says_to_upload_first(env: Env) -> None:  # noqa: F811
    live_ready(env)
    code = new_code()
    sql = {
        "id": "s",
        "name": "s",
        "source": {
            "kind": "sql",
            "sql": "SELECT * FROM u",
            "inputs": [{"alias": "u", "table_id": "t"}],
        },
        "storage_mode": "materialized",
    }
    put_stash(env, code, [upload_table("t"), sql])
    status, error = preview(env, code, "s")
    assert status == "failed"
    assert "表 t 还没有上传文件，请先上传文件" in error, error


def test_two_upload_tables_each_resolve_their_own_file(env: Env) -> None:  # noqa: F811

    live_ready(env)
    code = new_code()
    put_stash(env, code, [upload_table("a"), upload_table("b")])
    register(env, code, "a", stage(env, b"id,name\n1,a\n"))
    assert preview(env, code, "a")[1] == [{"id": "1", "name": "a"}]
    assert preview(env, code, "b").status_code == 400, "第二张还没上传"
    register(env, code, "b", stage(env, b"id,name\n2,b\n"))
    assert preview(env, code, "b")[1] == [{"id": "2", "name": "b"}]
    tables = [upload_table("a", adopted=True), upload_table("b", adopted=True)]
    apply_stash(env, code, tables)
    assert built_rows(env, code, "a") == [{"id": "1", "name": "a"}]
    assert built_rows(env, code, "b") == [{"id": "2", "name": "b"}]


def test_an_excel_upload_table_added_to_an_existing_dataset(env: Env) -> None:  # noqa: F811

    import openpyxl

    live_ready(env)
    code = new_code()
    first = [upload_table("a", adopted=True)]
    put_stash(env, code, [upload_table("a")])
    register(env, code, "a", stage(env, b"id,name\n1,a\n"))
    apply_stash(env, code, first)

    book = openpyxl.Workbook()
    book.active.title = "封面"
    sheet = book.create_sheet("明细")
    sheet.append(["id", "name"])
    sheet.append(["7", "x"])
    buffer = io.BytesIO()
    book.save(buffer)
    put_stash(env, code, [*first, upload_table("x", sheet="明细")])
    register(env, code, "x", stage(env, buffer.getvalue(), "b.xlsx"))
    assert preview(env, code, "x")[1] == [{"id": "7", "name": "x"}]
    both = [*first, upload_table("x", adopted=True, sheet="明细")]
    apply_stash(env, code, both)
    assert built_rows(env, code, "x") == [{"id": "7", "name": "x"}]
    assert built_rows(env, code, "a") == [{"id": "1", "name": "a"}], "原来那张不受影响"


def test_copying_a_dataset_with_an_upload_table_carries_its_data(env: Env) -> None:  # noqa: F811
    from tests.test_code_copy import do_copy

    live_ready(env)
    code = new_code()
    put_stash(env, code, [upload_table("t")])
    register(env, code, "t", stage(env, b"id,name\n1,a\n"))
    apply_stash(env, code, [upload_table("t", adopted=True)])
    do_copy(env, {"kind": "dataset", "code": code}, admin=True)
    assert built_rows(env, f"{code}_copy", "t") == [{"id": "1", "name": "a"}]


def test_an_empty_or_foreign_upload_id_never_reads_someone_elses_file(env: Env) -> None:  # noqa: F811

    live_ready(env)
    code = new_code()
    foreign = stage(env, b"id,name\n6,secret\n", user="outsider", space=False)
    assert register(env, code, "t", foreign).status_code == 404
    put_stash(env, code, [upload_table("t", upload_id=foreign)])
    refused = preview(env, code, "t")
    assert refused.status_code == 400 and "请先上传文件" in refused.text
    assert "secret" not in refused.text
