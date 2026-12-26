from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

from tests.test_code_repository import env  # noqa: F401

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/production_consistency_check.py"


def _load():
    spec = importlib.util.spec_from_file_location("production_consistency_check_under_test", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


check = _load()


def test_every_main_commit_must_be_readable_from_the_code_store():
    rows = [("repo-a", "default", "a" * 40), ("repo-b", "t2", "b" * 40)]

    def read(repo_id: str, tenant_id: str, sha: str) -> None:
        if repo_id == "repo-b":
            raise FileNotFoundError(sha)

    problems = check.code_problems(rows, read)
    assert len(problems) == 1
    assert "repo-b" in problems[0] and "b" * 12 in problems[0] and "t2" in problems[0]
    assert check.code_problems(rows, lambda *_: None) == []


def test_current_data_versions_are_found_by_recorded_path_or_under_data_root(tmp_path: Path):
    root = tmp_path / "data"
    (root / "src-1" / "v1").mkdir(parents=True)
    elsewhere = tmp_path / "recorded" / "src-2" / "v2"
    elsewhere.mkdir(parents=True)
    rows = [
        ("src-1", "v1", "/old-root/src-1/v1"),
        ("src-2", "v2", str(elsewhere)),
        ("src-3", "v3", "/old-root/src-3/v3"),
    ]
    assert check.missing_versions(rows, root) == ["src-3/v3"]


def test_current_versions_supports_databases_before_deleted_at_migration():
    class Result:
        def __init__(self, value):
            self.value = value

        def scalar(self):
            return self.value

        def all(self):
            return [("src", "v1", "/data/src/v1")]

    class Connection:
        def __init__(self):
            self.statements = []

        def execute(self, statement):
            self.statements.append(str(statement))
            return Result(False if len(self.statements) == 1 else None)

    conn = Connection()
    assert check.current_versions(conn) == [("src", "v1", "/data/src/v1")]
    assert "deleted_at is null" not in conn.statements[-1]


@pytest.mark.parametrize(
    "missing,total,fails",
    [
        (0, 0, False),
        (0, 5, False),
        (2, 5, False),
        (5, 5, True),
    ],
)
def test_data_volume_fails_only_when_no_current_version_is_found(missing, total, fails):
    errors, warnings = check.verdict(
        code=[], missing=[f"s/{i}" for i in range(missing)], total=total, data_root=Path("/data")
    )
    assert bool(errors) is fails
    assert bool(warnings) is (0 < missing < total)


def test_any_unreadable_main_commit_fails_with_a_hint():
    errors, _ = check.verdict(code=["仓库 r 读不到"], missing=[], total=0, data_root=Path("/data"))
    text = "\n".join(errors)
    assert "仓库 r 读不到" in text and "SHUZI_CODE_VOLUME" in text


@pytest.mark.integration
def test_the_queries_run_against_the_real_schema():
    from sqlalchemy import create_engine

    from core.settings import get_settings

    engine = create_engine(get_settings().database_url)
    with engine.connect() as conn:
        tables = check.present_tables(conn)
        assert {"code_ref", "data_version"} <= tables
        assert isinstance(check.main_commits(conn), list)
        assert isinstance(check.current_versions(conn), list)
    engine.dispose()


@pytest.mark.integration
def test_reads_main_from_the_real_store_and_fails_on_an_empty_code_volume(
    env,  # noqa: F811
    monkeypatch,
    tmp_path,
):
    from sqlalchemy import text

    from core.settings import get_settings

    env.ok("GET", "", "reader")
    from sqlalchemy import create_engine

    raw = create_engine(get_settings().database_url)
    with raw.connect() as conn:
        repo = conn.execute(text("select id from code_repo where space_id = :s"), {"s": env.sid})
        mine = repo.scalar_one()
        [(repo_id, tenant, sha)] = [row for row in check.main_commits(conn) if row[0] == mine]
    raw.dispose()
    check.read_from_store(repo_id, tenant, sha)

    monkeypatch.setenv("CODE_STORE_ROOT", str(tmp_path / "new-empty-volume"))
    get_settings.cache_clear()
    problems = check.code_problems([(repo_id, tenant, sha)], check.read_from_store)
    assert len(problems) == 1 and repo_id in problems[0]


def test_reading_the_store_imports_cleanly_in_a_fresh_interpreter():

    import subprocess

    backend = Path(__file__).resolve().parents[1]
    code = (
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('check', {str(SCRIPT)!r})\n"
        "module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)\n"
        "try:\n"
        "    module.read_from_store('00000000-0000-0000-0000-000000000000', 'default', '0' * 40)\n"
        "except ImportError as error:\n"
        "    print('IMPORT-ERROR', error); sys.exit(3)\n"
        "except Exception:\n"
        "    pass  # 仓库不存在、读不到提交都行：这里只钉导入\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", code], cwd=backend, capture_output=True, text=True, timeout=120
    )
    assert result.returncode == 0, result.stdout + result.stderr
