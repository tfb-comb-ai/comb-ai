from __future__ import annotations

import gzip
import json
import os
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi import Request

from contracts.errors import AppError, ErrorCode
from modules.governance import system_logs
from modules.governance.system_logs import LogQuery

T0 = datetime(2026, 11, 20, 0, 0, 0, tzinfo=timezone.utc)


def _json(ts: datetime, event: str = "http_request", **fields: Any) -> str:

    entry: dict[str, Any] = {"event": event, **fields}
    entry.setdefault("level", "info")
    entry["timestamp"] = ts.isoformat().replace("+00:00", "Z")
    return json.dumps(entry, ensure_ascii=False)


def _write(path: Path, lines: list[str], *, mtime: datetime | None = None, tail: str = "") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = "".join(line + "\n" for line in lines) + tail
    if path.suffix == ".gz":
        with gzip.open(path, "wb") as fh:
            fh.write(data.encode())
    else:
        path.write_text(data)
    if mtime is not None:
        os.utime(path, (mtime.timestamp(), mtime.timestamp()))


def _q(stream: str, start: datetime, end: datetime, **kw: Any) -> LogQuery:
    return LogQuery(stream=stream, start=start, end=end, **kw)


def _all(root: Path, query: LogQuery, **budget: Any) -> list[system_logs.LogLine]:

    lines: list[system_logs.LogLine] = []
    for _ in range(10_000):
        page = system_logs.search(str(root), query, **budget)
        lines.extend(page.lines)
        if not page.next_cursor:
            return lines
        query = LogQuery(**{**query.__dict__, "cursor": page.next_cursor})
    raise AssertionError("翻不到头")


@pytest.fixture(autouse=True)
def _fresh_index() -> Iterator[None]:
    system_logs._GZ_INDEX.clear()
    yield
    system_logs._GZ_INDEX.clear()


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> list[str]:

    names: list[str] = []
    real = system_logs._open

    def spy(path: str) -> Any:
        names.append(os.path.basename(path))
        return real(path)

    monkeypatch.setattr(system_logs, "_open", spy)
    return names


def test_streams_are_logs_one_or_two_levels_down_with_their_rotations(tmp_path: Path) -> None:
    _write(tmp_path / "api" / "api.log", [_json(T0)])
    _write(tmp_path / "api" / "api.log.20261119-000000.gz", [_json(T0)], mtime=T0)
    _write(tmp_path / "api" / "api.log.20261119-000000-2.gz", [_json(T0)], mtime=T0)
    _write(tmp_path / "web" / "access.log", ["x"])
    _write(tmp_path / "scheduler.log", [_json(T0)])
    _write(tmp_path / "a" / "b" / "deep.log", ["x"])
    _write(tmp_path / "api" / "notes.txt", ["x"])
    outside = tmp_path.parent / f"{tmp_path.name}-outside"
    _write(outside / "secret.log", ["password=hunter2"])
    (tmp_path / "linked.log").symlink_to(outside / "secret.log")
    (tmp_path / "linkdir").symlink_to(outside, target_is_directory=True)

    result = system_logs.list_streams(str(tmp_path))
    assert result.available
    by_id = {s.id: s for s in result.streams}
    assert sorted(by_id) == ["api/api.log", "scheduler.log", "web/access.log"]
    assert by_id["api/api.log"].files == 3
    assert by_id["api/api.log"].service == "api"
    assert by_id["scheduler.log"].service == "scheduler"
    assert by_id["api/api.log"].oldest_at == T0


@pytest.mark.parametrize(
    "stream",
    [
        "../etc/passwd",
        "/etc/passwd",
        "nope.log",
        "linked.log",
        "linkdir/secret.log",
        "api/../api/api.log",
    ],
)
def test_only_listed_streams_can_be_read(tmp_path: Path, stream: str) -> None:
    _write(tmp_path / "api" / "api.log", [_json(T0)])
    outside = tmp_path.parent / f"{tmp_path.name}-outside"
    _write(outside / "secret.log", [_json(T0, "secret", password="hunter2")])
    (tmp_path / "linked.log").symlink_to(outside / "secret.log")
    (tmp_path / "linkdir").symlink_to(outside, target_is_directory=True)
    with pytest.raises(AppError) as info:
        system_logs.search(
            str(tmp_path), _q(stream, T0 - timedelta(hours=1), T0 + timedelta(hours=1))
        )
    assert info.value.http_status == 400


def test_without_log_root_the_feature_is_off(tmp_path: Path) -> None:
    off = system_logs.list_streams("")
    assert (off.available, off.reason, off.streams) == (False, "not_configured", [])
    missing = system_logs.list_streams(str(tmp_path / "nowhere"))
    assert (missing.available, missing.reason) == (False, "missing")
    with pytest.raises(AppError) as info:
        system_logs.search("", _q("api.log", T0, T0 + timedelta(hours=1)))
    assert info.value.http_status == 400 and "LOG_ROOT" in info.value.message


def test_time_range_is_required_forward_and_at_most_31_days(tmp_path: Path) -> None:
    _write(tmp_path / "api.log", [_json(T0)])
    for start, end in [(T0, T0), (T0, T0 - timedelta(seconds=1)), (T0, T0 + timedelta(days=32))]:
        with pytest.raises(AppError) as info:
            system_logs.search(str(tmp_path), _q("api.log", start, end))
        assert info.value.http_status == 400


def _three_days(root: Path) -> None:

    for day in range(3):
        begin = T0 + timedelta(days=day)
        lines = [_json(begin + timedelta(hours=h), path=f"/d{day}/h{h}") for h in range(24)]
        name = f"api.log.{(begin + timedelta(days=1)).strftime('%Y%m%d')}-000000.gz"
        _write(root / "api" / name, lines, mtime=begin + timedelta(days=1))
    today = T0 + timedelta(days=3)
    _write(
        root / "api" / "api.log",
        [_json(today + timedelta(hours=h), path=f"/d3/h{h}") for h in range(5)],
    )


def test_files_are_picked_by_modification_time(tmp_path: Path, opened: list[str]) -> None:
    _three_days(tmp_path)
    day2 = T0 + timedelta(days=1)
    page = system_logs.search(
        str(tmp_path), _q("api/api.log", day2 + timedelta(hours=6), day2 + timedelta(hours=12))
    )
    assert [line.path for line in page.lines] == [f"/d1/h{h}" for h in range(11, 5, -1)]
    assert opened == ["api.log.20261122-000000.gz"]
    assert page.next_cursor is None and not page.truncated


def test_newest_first_across_files(tmp_path: Path) -> None:
    _three_days(tmp_path)
    lines = _all(
        tmp_path,
        _q("api/api.log", T0 + timedelta(days=2, hours=22), T0 + timedelta(days=3, hours=2)),
    )
    assert [line.path for line in lines] == ["/d3/h1", "/d3/h0", "/d2/h23", "/d2/h22"]


def test_the_current_file_is_located_by_time_not_read_from_the_start(tmp_path: Path) -> None:
    lines = [
        _json(T0 + timedelta(seconds=i), path=f"/p{i}", padding="x" * 200) for i in range(20_000)
    ]
    _write(tmp_path / "api.log", lines)
    size = (tmp_path / "api.log").stat().st_size
    assert size > 4_000_000

    page = system_logs.search(
        str(tmp_path), _q("api.log", T0 + timedelta(seconds=10_000), T0 + timedelta(seconds=10_010))
    )
    assert [line.path for line in page.lines] == [f"/p{i}" for i in range(10_009, 9_999, -1)]
    assert page.scanned_bytes < size / 3

    page = system_logs.search(
        str(tmp_path), _q("api.log", T0 + timedelta(seconds=19_990), T0 + timedelta(seconds=30_000))
    )
    assert len(page.lines) == 10 and page.lines[0].path == "/p19999"
    assert page.scanned_bytes < size / 3


def test_gz_is_read_forward_and_stops_past_the_range(tmp_path: Path) -> None:
    lines = [
        _json(T0 + timedelta(seconds=i), path=f"/p{i}", padding="y" * 200) for i in range(20_000)
    ]
    _write(tmp_path / "api.log.20261121-000000.gz", lines, mtime=T0 + timedelta(days=1))
    _write(tmp_path / "api.log", [])
    total = sum(len(line) + 1 for line in lines)
    page = system_logs.search(
        str(tmp_path), _q("api.log", T0 + timedelta(seconds=100), T0 + timedelta(seconds=110))
    )
    assert [line.path for line in page.lines] == [f"/p{i}" for i in range(109, 99, -1)]
    assert page.scanned_bytes < total / 3


def _mixed(root: Path) -> None:
    t = T0
    _write(
        root / "api.log",
        [
            _json(
                t, path="/a", status=200, method="GET", user_id="u1", user="张三", request_id="r1"
            ),
            _json(t + timedelta(seconds=1), path="/b", status=404, user_id="u2", user="lisi"),
            _json(
                t + timedelta(seconds=2), "app_error", level="warning", path="/c", request_id="r2"
            ),
            _json(
                t + timedelta(seconds=3),
                "unhandled_error",
                level="error",
                error="boom",
                user_id="u1",
            ),
            _json(t + timedelta(seconds=4), path="/old", status=200),
            "Traceback (most recent call last): boom again",
            _json(t + timedelta(seconds=5), path="/d", status=503, duration_ms=12),
        ],
    )


@pytest.mark.parametrize(
    ("filters", "expected"),
    [
        ({}, ["/d", None, "/old", None, "/c", "/b", "/a"]),
        ({"level": "warning"}, [None, "/c"]),
        ({"level": "error"}, [None]),
        ({"event": "app_error"}, ["/c"]),
        ({"status_min": 400}, ["/d", "/b"]),
        ({"user": "u1"}, [None, "/a"]),
        ({"user": "张三"}, ["/a"]),
        ({"user": "nobody"}, []),
        ({"request_id": "r2"}, ["/c"]),
        ({"q": "BOOM"}, [None, None]),
        ({"q": "/OLD"}, ["/old"]),
        ({"problems": True}, ["/d", None, "/c", "/b"]),
    ],
)
def test_filters(tmp_path: Path, filters: dict[str, Any], expected: list[str | None]) -> None:
    _mixed(tmp_path)
    page = system_logs.search(
        str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1), **filters)
    )
    assert [line.path for line in page.lines] == expected


def test_parsed_fields(tmp_path: Path) -> None:
    _mixed(tmp_path)
    page = system_logs.search(str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1)))
    newest, text = page.lines[0], page.lines[1]
    assert (newest.kind, newest.status, newest.duration_ms, newest.ts) == (
        "json",
        503,
        12,
        T0 + timedelta(seconds=5),
    )
    assert text.kind == "text" and text.ts is None and "boom again" in text.text
    first = page.lines[-1]
    assert (first.user_id, first.user, first.request_id, first.method) == (
        "u1",
        "张三",
        "r1",
        "GET",
    )


def test_nginx_access_lines_give_time_and_status(tmp_path: Path) -> None:
    _write(
        tmp_path / "web" / "access.log",
        [
            '10.0.0.1 - - [20/Nov/2026:08:00:00 +0800] "GET /api/v1/x HTTP/1.1" 200 12 "-" "curl" "-"',
            '10.0.0.1 - - [20/Nov/2026:08:00:05 +0800] "POST /api/v1/y?a=1 HTTP/1.1" 502 0 "-" "curl" "-"',
            "2026/11/20 08:00:06 [error] 7#7: upstream timed out",
        ],
    )
    page = system_logs.search(str(tmp_path), _q("web/access.log", T0, T0 + timedelta(hours=1)))
    assert [(line.kind, line.status) for line in page.lines] == [
        ("text", None),
        ("access", 502),
        ("access", 200),
    ]
    assert page.lines[1].method == "POST" and page.lines[2].ts == T0
    only = system_logs.search(
        str(tmp_path), _q("web/access.log", T0, T0 + timedelta(hours=1), status_min=500)
    )
    assert [line.path for line in only.lines] == ["/api/v1/y?a=1"]


def _many(root: Path, n: int = 450) -> list[str]:

    half = n // 2
    old = [_json(T0 + timedelta(seconds=i), path=f"/p{i}") for i in range(half)]
    _write(root / "api.log.20261120-010000.gz", old, mtime=T0 + timedelta(seconds=half))
    new = [_json(T0 + timedelta(seconds=i), path=f"/p{i}") for i in range(half, n)]
    _write(root / "api.log", new)
    return [f"/p{i}" for i in range(n - 1, -1, -1)]


def test_pages_add_up_to_everything_without_gaps_or_repeats(tmp_path: Path) -> None:
    expected = _many(tmp_path)
    query = _q("api.log", T0, T0 + timedelta(hours=1), limit=200)
    pages = []
    while True:
        page = system_logs.search(str(tmp_path), query)
        pages.append(page)
        if not page.next_cursor:
            break
        query = LogQuery(**{**query.__dict__, "cursor": page.next_cursor})
    assert [len(p.lines) for p in pages][:3] == [200, 200, 50]
    assert [line.path for p in pages for line in p.lines] == expected


def test_appending_to_the_current_file_between_pages_does_not_shift_them(tmp_path: Path) -> None:
    expected = _many(tmp_path)
    query = _q("api.log", T0, T0 + timedelta(hours=1), limit=100)
    got: list[str | None] = []
    for i in range(100):
        page = system_logs.search(str(tmp_path), query)
        got.extend(line.path for line in page.lines)
        if not page.next_cursor:
            break
        with (tmp_path / "api.log").open("a") as fh:
            fh.write(_json(T0 + timedelta(seconds=1000 + i), path=f"/late{i}") + "\n")
        query = LogQuery(**{**query.__dict__, "cursor": page.next_cursor})
    assert got == expected


def test_a_cursor_only_fits_the_query_it_came_from(tmp_path: Path) -> None:
    _many(tmp_path)
    query = _q("api.log", T0, T0 + timedelta(hours=1), limit=10)
    cursor = system_logs.search(str(tmp_path), query).next_cursor
    assert cursor
    for changed in (
        {"user": "u1"},
        {"end": T0 + timedelta(hours=2)},
        {"cursor": cursor[:-3] + "zzz"},
    ):
        with pytest.raises(AppError) as info:
            system_logs.search(
                str(tmp_path), LogQuery(**{**query.__dict__, "cursor": cursor, **changed})
            )
        assert info.value.code == ErrorCode.INVALID_CURSOR


def test_rotation_between_pages_carries_on_in_the_rotated_file(tmp_path: Path) -> None:

    expected = _many(tmp_path)
    query = _q("api.log", T0, T0 + timedelta(hours=1), limit=50)
    page = system_logs.search(str(tmp_path), query)
    got = [line.path for line in page.lines]
    current = tmp_path / "api.log"
    _write(
        tmp_path / "api.log.20261120-020000.gz",
        current.read_text().splitlines(),
        mtime=T0 + timedelta(seconds=460),
    )
    current.write_text(_json(T0 + timedelta(seconds=2000), path="/after") + "\n")
    query = LogQuery(**{**query.__dict__, "cursor": page.next_cursor})
    got += [line.path for line in _all(tmp_path, query)]
    assert got == expected


def test_budget_truncates_with_a_cursor_and_carrying_on_gets_everything(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(system_logs, "PLAIN_BLOCK", 2048)
    monkeypatch.setattr(system_logs, "GZ_POINT_EVERY", 2048)
    monkeypatch.setattr(system_logs, "GZ_CHUNK", 512)
    expected = _many(tmp_path, 2000)
    query = _q("api.log", T0, T0 + timedelta(hours=1), limit=200)
    pages = []
    while True:
        page = system_logs.search(str(tmp_path), query, budget_bytes=1)
        pages.append(page)
        if not page.next_cursor:
            break
        query = LogQuery(**{**query.__dict__, "cursor": page.next_cursor})
    assert any(p.truncated for p in pages)
    truncated = next(p for p in pages if p.truncated)
    assert truncated.next_cursor and truncated.scanned_until is not None
    assert [line.path for p in pages for line in p.lines] == expected


def test_a_large_gz_returns_truncated_quickly_and_resumes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    monkeypatch.setattr(system_logs, "GZ_POINT_EVERY", 64 * 1024)
    lines = [
        _json(T0 + timedelta(seconds=i), path=f"/p{i}", padding="z" * 300) for i in range(6000)
    ]
    _write(tmp_path / "api.log.20261121-000000.gz", lines, mtime=T0 + timedelta(days=1))
    _write(tmp_path / "api.log", [])
    query = _q("api.log", T0, T0 + timedelta(days=1), limit=200, q="/p1")
    got: list[str | None] = []
    rounds = 0
    while True:
        rounds += 1
        page = system_logs.search(str(tmp_path), query, budget_bytes=400_000)
        assert page.scanned_bytes < 400_000 + 200_000
        got += [line.path for line in page.lines]
        if not page.next_cursor:
            break
        query = LogQuery(**{**query.__dict__, "cursor": page.next_cursor})
    want = [f"/p{i}" for i in range(5999, -1, -1) if f"/p{i}".startswith("/p1")]
    assert got == want
    assert rounds > 3


def test_time_budget(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(system_logs, "PLAIN_BLOCK", 1024)
    expected = _many(tmp_path, 400)
    page = system_logs.search(
        str(tmp_path), _q("api.log", T0, T0 + timedelta(hours=1)), budget_seconds=0
    )
    assert page.truncated and page.next_cursor
    lines = _all(tmp_path, _q("api.log", T0, T0 + timedelta(hours=1)), budget_seconds=0)
    assert [line.path for line in lines] == expected


def test_a_half_written_last_line_does_not_break_anything(tmp_path: Path) -> None:
    lines = [_json(T0 + timedelta(seconds=i), path=f"/p{i}") for i in range(5)]
    _write(tmp_path / "api.log", lines, tail='{"event": "http_request", "path": "/half", "lev')
    page = system_logs.search(str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1)))
    assert page.lines[0].kind == "text" and "/half" in page.lines[0].text
    assert [line.path for line in page.lines[1:]] == [f"/p{i}" for i in range(4, -1, -1)]


def test_very_long_lines_are_cut(tmp_path: Path) -> None:
    _write(
        tmp_path / "api.log", [_json(T0, "unhandled_error", level="error", exception="x" * 50_000)]
    )
    (line,) = system_logs.search(str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1))).lines
    assert line.truncated and len(line.text) == 16 * 1024
    assert line.event == "unhandled_error" and line.level == "error"


def test_secrets_are_masked(tmp_path: Path) -> None:
    _write(
        tmp_path / "api.log",
        [
            _json(
                T0,
                "db_error",
                error="could not connect postgresql://u:secret@h/db",
                path="/x?token=abc",
            ),
            "plain text password=hunter2 here",
        ],
    )
    page = system_logs.search(str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1)))
    dumped = json.dumps([line.model_dump(mode="json") for line in page.lines])
    assert "secret@" not in dumped and "token=abc" not in dumped and "hunter2" not in dumped
    assert "***" in page.lines[1].path  # type: ignore[operator]

    hidden = system_logs.search(
        str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1), q="hunter2")
    )
    assert hidden.lines == []


def test_one_search_per_process(tmp_path: Path) -> None:
    _write(tmp_path / "api.log", [_json(T0)])
    assert system_logs._BUSY.acquire(blocking=False)
    try:
        with pytest.raises(AppError) as info:
            system_logs.search(str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1)))
        assert info.value.http_status == 409 and info.value.code == ErrorCode.LOG_SEARCH_BUSY
    finally:
        system_logs._BUSY.release()

    assert (
        len(system_logs.search(str(tmp_path), _q("api.log", T0, T0 + timedelta(minutes=1))).lines)
        == 1
    )
    assert not system_logs._BUSY.locked()


def _token(role: str, actor: str = "boss") -> dict[str, str]:
    from modules.governance.tokens import issue_token

    token = issue_token(actor_type="user", actor_id=actor, role=role, display_name=f"{actor}名")
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def api(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Any]:
    from fastapi.testclient import TestClient

    from apps.api.main import create_app
    from core.settings import get_settings

    _mixed(tmp_path)
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    monkeypatch.setenv("LOG_ROOT", str(tmp_path))
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        yield client
    get_settings.cache_clear()


def test_api_is_for_platform_admins_only(api: Any) -> None:
    params = {
        "stream": "api.log",
        "start": T0.isoformat(),
        "end": (T0 + timedelta(minutes=1)).isoformat(),
    }
    assert api.get("/api/v1/admin/system-logs/streams", headers=_token("viewer")).status_code == 403
    assert (
        api.get("/api/v1/admin/system-logs", params=params, headers=_token("viewer")).status_code
        == 403
    )
    streams = api.get("/api/v1/admin/system-logs/streams", headers=_token("admin"))
    assert streams.status_code == 200
    assert [s["id"] for s in streams.json()["streams"]] == ["api.log"]
    page = api.get(
        "/api/v1/admin/system-logs", params={**params, "user": "u1"}, headers=_token("admin")
    )
    assert page.status_code == 200, page.text
    body = page.json()
    assert [line["user_id"] for line in body["lines"]] == ["u1", "u1"]
    assert body["truncated"] is False and body["next_cursor"] is None
    missing = api.get(
        "/api/v1/admin/system-logs", params={"stream": "api.log"}, headers=_token("admin")
    )
    assert missing.status_code == 422
    bad = api.get(
        "/api/v1/admin/system-logs", params={**params, "stream": "../x"}, headers=_token("admin")
    )
    assert bad.status_code == 400


def test_api_busy_is_409(api: Any) -> None:
    params = {
        "stream": "api.log",
        "start": T0.isoformat(),
        "end": (T0 + timedelta(minutes=1)).isoformat(),
    }
    assert system_logs._BUSY.acquire(blocking=False)
    try:
        response = api.get("/api/v1/admin/system-logs", params=params, headers=_token("admin"))
    finally:
        system_logs._BUSY.release()
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "LOG_SEARCH_BUSY"


def test_access_log_lines_carry_the_user(api: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    from apps.api import middleware

    seen: list[dict[str, Any]] = []

    class _Recorder:
        def __getattr__(self, _level: str) -> Any:
            return lambda event, **fields: seen.append({"event": event, **fields})

    monkeypatch.setattr(middleware, "logger", _Recorder())
    first = api.get("/api/v1/admin/system-logs/streams", headers=_token("admin", "u-77"))
    api.get("/api/v1/admin/system-logs/streams")
    with_user, anonymous = (e for e in seen if e["event"] == "http_request")
    assert (with_user["user_id"], with_user["user"]) == ("u-77", "u-77名")

    assert with_user["request_id"] == first.headers["X-Request-Id"]
    assert anonymous["status"] == 401 and "user_id" not in anonymous and "user" not in anonymous


def _as_erp(request: Request) -> None:

    from apps.api.deps import remember_actor
    from modules.governance.tokens import Principal

    remember_actor(
        request, Principal(actor_type="client", actor_id="erp", role="viewer", display_name="ERP")
    )


def test_unhandled_errors_carry_the_user(monkeypatch: pytest.MonkeyPatch) -> None:

    from fastapi import Depends, FastAPI
    from fastapi.testclient import TestClient

    from apps.api import errors
    from apps.api.middleware import RequestContextMiddleware

    logged: list[dict[str, Any]] = []

    class _Logger:
        def exception(self, event: str, **fields: Any) -> None:
            logged.append({"event": event, **fields})

        def __getattr__(self, _level: str) -> Any:
            return lambda *a, **k: None

    monkeypatch.setattr(errors, "logger", _Logger())
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    errors.register_error_handlers(app)

    @app.get("/boom", dependencies=[Depends(_as_erp)])
    def boom() -> None:
        raise RuntimeError("kaboom")

    assert TestClient(app, raise_server_exceptions=False).get("/boom").status_code == 500
    assert (logged[0]["user_id"], logged[0]["user"]) == ("erp", "erp")
