import json
import uuid
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text

from contracts.dataset import DatasetSpec
from contracts.errors import InvalidRequestError
from contracts.schema import ColumnSpec, DatasetSchema
from modules.data_platform.merge import NO_KEY_INCREMENTAL, key_problems, merge_into_new_version
from tests.test_api import (
    _auth,
    _drain_landing,
    _workbook,
    admin_token,  # noqa: F401
    api_env,  # noqa: F401
    client,  # noqa: F401
)

ROWS = pa.table({"name": ["a", "a", "b"], "qty": [1, 1, 2]})


def test_共享表可以没有主键() -> None:
    spec = DatasetSpec(id="t", name="t", columns=[{"column": "name", "type": "string"}])
    assert spec.primary_key == [] and spec.origin == "shared"


def test_有主键时主键列仍然不能可空() -> None:
    with pytest.raises(ValueError, match="主键列不能可空"):
        DatasetSpec(
            id="t",
            name="t",
            primary_key=["name"],
            columns=[{"column": "name", "type": "string", "nullable": True}],
        )


def test_没有主键整表覆盖_重复行原样保留(tmp_path: Path) -> None:
    out = tmp_path / "v1" / "t.parquet"
    assert (
        merge_into_new_version(
            delta=ROWS, previous_parquet=None, output_parquet=out, primary_key=[]
        )
        == 3
    )
    assert pq.read_table(out).to_pylist() == ROWS.to_pylist()


def test_没有主键不能增量_不写任何文件(tmp_path: Path) -> None:
    previous = tmp_path / "v1.parquet"
    pq.write_table(ROWS, previous)
    out = tmp_path / "v2" / "t.parquet"
    with pytest.raises(InvalidRequestError) as error:
        merge_into_new_version(
            delta=ROWS, previous_parquet=previous, output_parquet=out, primary_key=[]
        )
    assert error.value.message == NO_KEY_INCREMENTAL
    assert not out.exists()


def test_有主键的去重规则不变_取最后一条(tmp_path: Path) -> None:
    out = tmp_path / "t.parquet"
    delta = pa.table({"name": ["a", "a"], "qty": [1, 9]})
    assert (
        merge_into_new_version(
            delta=delta, previous_parquet=None, output_parquet=out, primary_key=["name"]
        )
        == 1
    )
    assert pq.read_table(out).to_pylist() == [{"name": "a", "qty": 9}]


def test_sql控制台的表结构接受没有主键的表() -> None:
    schema = DatasetSchema(
        table="t", source_id="t", columns=[ColumnSpec(name="name", type="string")], primary_key=[]
    )
    assert schema.primary_key == []


KEYLESS_COLUMNS = [{"column": "name", "type": "string"}]


@pytest.fixture
def keyless_table(api_env: dict[str, Any]) -> Iterator[str]:  # noqa: F811

    from db.models import CubeSnapshotPublication, LandingJob, TableAsset
    from modules.data_platform import repository
    from modules.data_platform.analytical_snapshot import namespace

    dataset_id = f"nokey_{uuid.uuid4().hex[:8]}"
    with api_env["factory"].begin() as session:
        repository.save_dataset(
            session,
            DatasetSpec.model_validate(
                {
                    "id": dataset_id,
                    "name": "没有主键的表",
                    "primary_key": [],
                    "uploads": True,
                    "columns": KEYLESS_COLUMNS,
                }
            ),
        )
    yield dataset_id
    with api_env["engine"].begin() as conn:
        conn.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(dataset_id)}" CASCADE'))
    with api_env["factory"].begin() as session:
        for model, column in (
            (CubeSnapshotPublication, CubeSnapshotPublication.source_id),
            (LandingJob, LandingJob.dataset_id),
            (TableAsset, TableAsset.id),
        ):
            session.execute(delete(model).where(column == dataset_id))


@pytest.fixture
def landing_jobs(api_env: dict[str, Any]) -> Callable[[str], list[str]]:  # noqa: F811
    from db.models import LandingJob

    def jobs(dataset_id: str) -> list[str]:
        with api_env["factory"]() as session:
            return list(
                session.scalars(select(LandingJob.id).where(LandingJob.dataset_id == dataset_id))
            )

    return jobs


@pytest.fixture
def drain_landing(api_env: dict[str, Any]) -> Callable[[], None]:  # noqa: F811
    return lambda: _drain_landing(api_env)


@pytest.fixture
def current_rows(api_env: dict[str, Any]) -> Callable[[str], list[dict[str, Any]]]:  # noqa: F811
    from core.settings import get_settings
    from modules.data_platform import repository, sync

    def rows(dataset_id: str) -> list[dict[str, Any]]:
        with api_env["factory"]() as session:
            spec = repository.get_dataset(session, dataset_id)
            path = sync.current_table_path(session, spec, Path(get_settings().data_root))
        assert path is not None, "没有落出当前版本"
        return pq.read_table(path).to_pylist()

    return rows


def _upload(http: TestClient, token: str, path: str, dataset_id: str, mode: str) -> Any:
    payload = {
        "dataset_id": dataset_id,
        "name": "没有主键的表",
        "sheet": "数据",
        "primary_key": [],
        "columns": KEYLESS_COLUMNS,
        "mode": mode,
        "existing": True,
    }
    return http.post(
        path,
        files={"file": ("上传.xlsx", _workbook([["name"], ["a"], ["a"]]))},
        data={"payload": json.dumps(payload)},
        headers=_auth(token),
    )


@pytest.mark.integration
def test_推送_没有主键加增量_请求阶段就400_不入队(
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    keyless_table: str,
    landing_jobs: Callable[[str], list[str]],
) -> None:
    response = client.post(
        f"/api/v1/ingest/{keyless_table}",
        json={"rows": [{"name": "a"}], "mode": "incremental"},
        headers=_auth(admin_token),
    )
    assert response.status_code == 400, response.text
    assert response.json()["error"]["message"] == NO_KEY_INCREMENTAL

    assert landing_jobs(keyless_table) == []


@pytest.mark.integration
def test_推送_没有主键整表覆盖_落地后行数等于输入含重复行(
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    keyless_table: str,
    drain_landing: Callable[[], None],
    current_rows: Callable[[str], list[dict[str, Any]]],
) -> None:
    response = client.post(
        f"/api/v1/ingest/{keyless_table}",
        json={"rows": [{"name": "a"}, {"name": "a"}], "mode": "full"},
        headers=_auth(admin_token),
    )
    assert response.status_code == 202, response.text
    drain_landing()
    assert current_rows(keyless_table) == [{"name": "a"}, {"name": "a"}]


@pytest.mark.integration
def test_上传_没有主键加增量_提交和对比都400_不入队(
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    keyless_table: str,
    landing_jobs: Callable[[str], list[str]],
) -> None:
    for path in ("/api/v1/uploads", "/api/v1/uploads/diff"):
        response = _upload(client, admin_token, path, keyless_table, "incremental")
        assert response.status_code == 400, (path, response.text)
        assert response.json()["error"]["message"] == NO_KEY_INCREMENTAL
    assert landing_jobs(keyless_table) == []


@pytest.mark.integration
def test_上传_没有主键整表覆盖_对比只报行数_落地保留重复行(
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    keyless_table: str,
    drain_landing: Callable[[], None],
    current_rows: Callable[[str], list[dict[str, Any]]],
) -> None:
    preview = _upload(client, admin_token, "/api/v1/uploads/diff", keyless_table, "full")
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert (body["added"], body["removed"], body["changed"]) == (2, 0, 0)
    created = _upload(client, admin_token, "/api/v1/uploads", keyless_table, "full")
    assert created.status_code == 202, created.text
    drain_landing()
    assert current_rows(keyless_table) == [{"name": "a"}, {"name": "a"}]


def test_key_problems_数空值和重复(tmp_path: Path) -> None:
    path = tmp_path / "t.parquet"
    pq.write_table(pa.table({"k": ["a", "a", "a", None, "b"], "v": [1, 2, 3, 4, 5]}), path)
    assert key_problems(path, ["k"]) == (1, 2)
    assert key_problems(path, ["v"]) == (0, 0)


def test_key_problems_组合主键任一列为空就算空值行(tmp_path: Path) -> None:
    path = tmp_path / "t.parquet"
    pq.write_table(
        pa.table({"a": ["x", "x", None, "y"], "b": [1, 1, 2, None], "v": [1, 2, 3, 4]}), path
    )
    assert key_problems(path, ["a", "b"]) == (2, 1)


def test_key_problems_当前版本没有的列当作全空(tmp_path: Path) -> None:
    path = tmp_path / "t.parquet"
    pq.write_table(pa.table({"k": ["a", "b", "c"]}), path)
    assert key_problems(path, ["k", "新列"]) == (3, 0)
