from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import stat
import threading
import time
import zlib
from collections import OrderedDict, deque
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, BinaryIO, Literal

from contracts.errors import ConflictError, ErrorCode, InvalidRequestError
from contracts.system_log import LogLine, LogPage, LogStream, LogStreamList
from core.error_text import redact

PAGE_MAX = 200
LINE_MAX = 16 * 1024
FIELD_MAX = 2000
MAX_SPAN = timedelta(days=31)
BUDGET_SECONDS = 3.0
BUDGET_BYTES = 256 << 20

PLAIN_BLOCK = 256 << 10

PROBE_MAX = 64 << 10

GZ_POINT_EVERY = 4 << 20
GZ_CHUNK = 64 << 10

GZ_OUT_MAX = 256 << 10
GZ_CACHE_FILES = 8

SLACK = 60.0
FINGERPRINT = 256

LEVELS = {"debug": 10, "info": 20, "warning": 30, "warn": 30, "error": 40, "critical": 50}

_BUSY = threading.Lock()

_JSON_TS = re.compile(rb'"timestamp":\s*"([^"\\]{10,40})"')


_ACCESS_TS = re.compile(rb"^\S+ \S+ \S+ \[([^\]]{20,32})\] ")
_ACCESS = re.compile(r'^\S+ \S+ \S+ \[[^\]]+\] "([A-Z]{3,10}) (\S+)[^"]*" (\d{3}) ')


@dataclass
class LogQuery:
    stream: str
    start: datetime
    end: datetime

    level: str = ""
    event: str = ""
    status_min: int | None = None

    user: str = ""
    request_id: str = ""

    q: str = ""

    problems: bool = False
    cursor: str = ""
    limit: int = 100


@dataclass(frozen=True)
class _File:
    path: str
    name: str
    gz: bool
    size: int
    mtime: float
    ident: tuple[int, int, int, int]


@dataclass
class _Stream:
    id: str
    service: str
    name: str
    files: list[_File]


def _real_root(root: str) -> str | None:
    if not root:
        return None
    real = os.path.realpath(root)
    return real if os.path.isdir(real) else None


def _inside(root: str, path: str) -> bool:
    return os.path.realpath(path).startswith(root + os.sep)


def _regular(entry: os.DirEntry[str]) -> os.stat_result | None:
    try:
        st = entry.stat(follow_symlinks=False)
    except OSError:
        return None
    return st if stat.S_ISREG(st.st_mode) else None


def _file(path: str, name: str, st: os.stat_result) -> _File:
    return _File(
        path=path,
        name=name,
        gz=name.endswith(".gz"),
        size=st.st_size,
        mtime=st.st_mtime,
        ident=(st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns),
    )


def _streams_in(root: str, directory: str, prefix: str) -> list[_Stream]:
    logs: dict[str, _File] = {}
    rotated: dict[str, list[_File]] = {}
    try:
        entries = list(os.scandir(directory))
    except OSError:
        return []
    for entry in entries:
        if entry.is_symlink():
            continue
        st = _regular(entry)
        if st is None or not _inside(root, entry.path):
            continue
        name = entry.name
        if name.endswith(".log"):
            logs[name] = _file(entry.path, name, st)
            continue
        match = re.fullmatch(r"(.+\.log)\.\d{8}-\d{6}(?:-\d+)?\.gz", name)
        if match:
            rotated.setdefault(match.group(1), []).append(_file(entry.path, name, st))
    found = []
    for name, current in sorted(logs.items()):
        older = sorted(rotated.get(name, []), key=lambda f: (f.mtime, f.name))
        service = prefix or name[: -len(".log")]
        found.append(
            _Stream(f"{prefix}/{name}" if prefix else name, service, name, [*older, current])
        )
    return found


def _scan(root: str) -> list[_Stream]:
    streams = _streams_in(root, root, "")
    try:
        entries = sorted(os.scandir(root), key=lambda e: e.name)
    except OSError:
        return streams
    for entry in entries:
        if (
            entry.is_symlink()
            or not entry.is_dir(follow_symlinks=False)
            or entry.name.startswith(".")
        ):
            continue
        if _inside(root, entry.path):
            streams += _streams_in(root, entry.path, entry.name)
    return sorted(streams, key=lambda s: s.id)


def _when(epoch: float) -> datetime:
    return datetime.fromtimestamp(epoch, timezone.utc)


def list_streams(root: str) -> LogStreamList:
    if not root:
        return LogStreamList(available=False, reason="not_configured")
    real = _real_root(root)
    if real is None:
        return LogStreamList(available=False, reason="missing")
    return LogStreamList(
        available=True,
        streams=[
            LogStream(
                id=s.id,
                service=s.service,
                name=s.name,
                size_bytes=sum(f.size for f in s.files),
                files=len(s.files),
                updated_at=_when(s.files[-1].mtime),
                oldest_at=_when(min(f.mtime for f in s.files)),
            )
            for s in _scan(real)
        ],
    )


def _stream(root: str, stream_id: str) -> _Stream:
    if not root:
        raise InvalidRequestError("没有配置日志根目录（LOG_ROOT），系统日志不可用")
    real = _real_root(root)
    if real is None:
        raise InvalidRequestError("日志根目录（LOG_ROOT）不存在，系统日志不可用")
    for s in _scan(real):
        if s.id == stream_id:
            return s
    raise InvalidRequestError(f"没有这个日志：{stream_id[:200]}")


def _open(path: str) -> BinaryIO:

    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0))
    return os.fdopen(fd, "rb", buffering=0)


def _epoch(text: str) -> float | None:
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.timestamp()


def _line_ts(line: bytes) -> float | None:

    if line[:1] == b"{":
        match = _JSON_TS.search(line)
        return _epoch(match.group(1).decode("ascii", "replace")) if match else None
    match = _ACCESS_TS.match(line)
    if match:
        try:
            moment = datetime.strptime(
                match.group(1).decode("ascii", "replace"), "%d/%b/%Y:%H:%M:%S %z"
            )
        except ValueError:
            return None
        return moment.timestamp()
    return None


def _s(value: Any) -> str | None:
    if value is None or value == "":
        return None
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    return redact(text[:FIELD_MAX])


def _int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _plain_needle(value: str) -> bytes | None:

    if value and value.isascii() and json.dumps(value)[1:-1] == value:
        return value.encode()
    return None


class _Matcher:
    def __init__(self, query: LogQuery) -> None:
        self.query = query
        self.needles = [
            n
            for n in (
                _plain_needle(query.user),
                _plain_needle(query.request_id),
                _plain_needle(query.event),
            )
            if n
        ]
        self.keyword = query.q.lower()
        self.keyword_bytes = self.keyword.encode()
        self.min_level = LEVELS.get(query.level, 0) if query.level else 0
        self.fielded = bool(
            query.level
            or query.event
            or query.status_min is not None
            or query.user
            or query.request_id
        )

    def __call__(self, file: str, offset: int, line: bytes, ts: float | None) -> LogLine | None:
        query = self.query
        for needle in self.needles:
            if needle not in line:
                return None
        if self.keyword_bytes and self.keyword_bytes not in line.lower():
            return None
        raw = line.decode("utf-8", "replace").rstrip("\r")
        obj: dict[str, Any] | None = None
        if raw[:1] == "{":
            try:
                parsed = json.loads(raw)
            except ValueError:
                parsed = None
            obj = parsed if isinstance(parsed, dict) else None
        fields: dict[str, Any] = {}
        kind: Literal["json", "access", "text"] = "text"
        if obj is not None:
            kind = "json"
            fields = {
                key: obj.get(key)
                for key in (
                    "level",
                    "event",
                    "logger",
                    "request_id",
                    "user_id",
                    "user",
                    "method",
                    "path",
                )
            }
            fields["status"] = _int(obj.get("status"))
            fields["duration_ms"] = _int(obj.get("duration_ms"))
        else:
            access = _ACCESS.match(raw)
            if access:
                kind = "access"
                fields = {
                    "method": access.group(1),
                    "path": access.group(2),
                    "status": int(access.group(3)),
                }
        if kind == "text" and (self.fielded or query.problems):
            return None
        level = str(fields.get("level") or "").lower()
        status = fields.get("status")
        if self.min_level and LEVELS.get(level, 0) < self.min_level:
            return None
        if query.event and fields.get("event") != query.event:
            return None
        if query.status_min is not None and (status is None or status < query.status_min):
            return None
        if query.user and query.user not in (fields.get("user_id"), fields.get("user")):
            return None
        if query.request_id and fields.get("request_id") != query.request_id:
            return None
        if query.problems and not (
            LEVELS.get(level, 0) >= LEVELS["warning"] or (status or 0) >= 400
        ):
            return None
        text = redact(raw)
        if self.keyword and self.keyword not in text.lower():
            return None
        cut = len(text) > LINE_MAX
        return LogLine(
            id=f"{file}:{offset}",
            file=file,
            kind=kind,
            ts=_when(ts) if ts is not None else None,
            level=_s(fields.get("level")),
            event=_s(fields.get("event")),
            logger=_s(fields.get("logger")),
            request_id=_s(fields.get("request_id")),
            user_id=_s(fields.get("user_id")),
            user=_s(fields.get("user")),
            method=_s(fields.get("method")),
            path=_s(fields.get("path")),
            status=status,
            duration_ms=fields.get("duration_ms"),
            text=text[:LINE_MAX] if cut else text,
            truncated=cut,
        )


@dataclass
class _Stats:
    bytes: int = 0


def _split(data: bytes, base: int) -> Iterator[tuple[int, bytes]]:
    pos = 0
    while True:
        nl = data.find(b"\n", pos)
        if nl < 0:
            break
        yield base + pos, data[pos:nl]
        pos = nl + 1
    if pos < len(data):
        yield base + pos, data[pos:]


class _Plain:
    def __init__(self, fh: BinaryIO, stats: _Stats) -> None:
        self.fh = fh
        self.stats = stats
        self.size = os.fstat(fh.fileno()).st_size

    def read(self, pos: int, n: int) -> bytes:
        self.fh.seek(pos)
        data = self.fh.read(max(0, min(n, self.size - pos)))
        self.stats.bytes += len(data)
        return data

    def line_start(self, pos: int) -> int:

        while pos > 0:
            lo = max(0, pos - 8192)
            i = self.read(lo, pos - lo).rfind(b"\n")
            if i >= 0:
                return lo + i + 1
            pos = lo
        return 0

    def _probe(self, pos: int, hi: int) -> tuple[int, int, float] | None:

        want = 4096
        while True:
            data = self.read(pos, min(want, hi - pos))
            for offset, line in _split(data, pos):
                end = offset + len(line) + 1
                if end > pos + len(data) and pos + len(data) < hi:
                    break
                ts = _line_ts(line)
                if ts is not None:
                    return offset, end, ts
            if pos + len(data) >= hi or want >= PROBE_MAX:
                return None
            want *= 4

    def upper(self, end_ts: float) -> int:

        lo, hi = 0, self.size
        for _ in range(64):
            if hi - lo <= PLAIN_BLOCK:
                break
            mid = self.line_start((lo + hi) // 2)
            if mid <= lo:
                mid = (lo + hi) // 2
                data = self.read(mid, PROBE_MAX)
                nl = data.find(b"\n")
                if nl < 0:
                    break
                mid += nl + 1
            found = self._probe(mid, hi)
            if found is None:
                break
            start, stop, ts = found
            if ts >= end_ts:
                if start >= hi:
                    break
                hi = start
            else:
                if stop <= lo:
                    break
                lo = stop
        return hi

    def segments(self, hi: int) -> Iterator[tuple[int, int]]:
        while hi > 0:
            lo = self.line_start(max(0, hi - PLAIN_BLOCK))
            yield lo, hi
            hi = lo

    def lines(self, lo: int, hi: int) -> Iterator[tuple[int, bytes]]:
        yield from _split(self.read(lo, hi - lo), lo)


@dataclass
class _Point:
    uoff: int
    coff: int
    dobj: Any
    pending: bytes
    first_ts: float | None = None


@dataclass
class _GzIndex:
    points: list[_Point] = field(default_factory=list)
    eof: bool = False
    end: int = 0


_GZ_INDEX: OrderedDict[tuple[int, int, int, int], _GzIndex] = OrderedDict()


def _gz_index(file: _File) -> _GzIndex:
    index = _GZ_INDEX.get(file.ident)
    if index is None:
        index = _GzIndex(points=[_Point(0, 0, zlib.decompressobj(31), b"")])
        _GZ_INDEX[file.ident] = index
        while len(_GZ_INDEX) > GZ_CACHE_FILES:
            _GZ_INDEX.popitem(last=False)
    _GZ_INDEX.move_to_end(file.ident)
    return index


class _Gz:
    def __init__(self, fh: BinaryIO, file: _File, stats: _Stats) -> None:
        self.fh = fh
        self.stats = stats
        self.index = _gz_index(file)

    def scan(
        self, point: _Point, stop: int | None = None
    ) -> Iterator[tuple[int, bytes, float | None]]:

        index = self.index
        building = point is index.points[-1] and not index.eof
        dobj = point.dobj.copy()
        coff = point.coff
        self.fh.seek(coff)
        buf, base = point.pending, point.uoff
        data = b""
        while True:
            if not data:
                data = self.fh.read(GZ_CHUNK)
                if not data:
                    break
            if dobj.eof:
                dobj = zlib.decompressobj(31)
            room = GZ_OUT_MAX if stop is None else stop - base - len(buf) + 1
            out = dobj.decompress(data, max(4096, min(GZ_OUT_MAX, room)))
            rest = dobj.unused_data if dobj.eof else dobj.unconsumed_tail
            coff += len(data) - len(rest)
            data = rest
            self.stats.bytes += len(out)
            buf += out
            pos = 0
            while (nl := buf.find(b"\n", pos)) >= 0:
                if stop is not None and base + pos >= stop:
                    return
                line = buf[pos:nl]
                ts = _line_ts(line)
                if building and ts is not None and index.points[-1].first_ts is None:
                    index.points[-1].first_ts = ts
                yield base + pos, line, ts
                pos = nl + 1
            base += pos
            buf = buf[pos:]
            if building and base - index.points[-1].uoff >= GZ_POINT_EVERY:
                state = zlib.decompressobj(31) if dobj.eof else dobj.copy()
                index.points.append(_Point(base, coff, state, buf))
        if not dobj.eof:
            tail = dobj.flush()
            self.stats.bytes += len(tail)
            buf += tail
        if buf and (stop is None or base < stop):
            yield base, buf, _line_ts(buf)
        if building:
            index.eof, index.end = True, base + len(buf)


def _key(query: LogQuery) -> str:
    parts = [
        query.stream,
        query.start.isoformat(),
        query.end.isoformat(),
        query.level,
        query.event,
        query.status_min,
        query.user,
        query.request_id,
        query.q,
        query.problems,
    ]
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()[:16]


def _encode(data: dict[str, Any]) -> str:
    return (
        base64.urlsafe_b64encode(json.dumps(data, separators=(",", ":")).encode())
        .decode()
        .rstrip("=")
    )


def _bad_cursor(message: str = "翻页位置不对，请重新查询") -> InvalidRequestError:
    return InvalidRequestError(message, code=ErrorCode.INVALID_CURSOR)


def _decode(cursor: str, key: str) -> dict[str, Any]:
    try:
        data = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
    except (ValueError, binascii.Error) as exc:
        raise _bad_cursor() from exc
    if not isinstance(data, dict) or data.get("k") != key:
        raise _bad_cursor("翻页位置和这次的筛选条件对不上，请重新查询")
    if not isinstance(data.get("f"), str) or not isinstance(data.get("o"), int):
        raise _bad_cursor()
    return data


def _fingerprint(head: bytes) -> str:
    return f"{len(head)}:{zlib.crc32(head):08x}"


def _utc(moment: datetime) -> datetime:
    return (
        moment.replace(tzinfo=timezone.utc)
        if moment.tzinfo is None
        else moment.astimezone(timezone.utc)
    )


def _validate(query: LogQuery) -> LogQuery:
    start, end = _utc(query.start), _utc(query.end)
    if end <= start:
        raise InvalidRequestError("时间范围不对：结束要晚于开始")
    if end - start > MAX_SPAN:
        raise InvalidRequestError("时间范围最长 31 天，请缩小范围")
    if query.level and query.level not in LEVELS:
        raise InvalidRequestError(f"不认识的级别：{query.level[:20]}")
    limit = max(1, min(PAGE_MAX, query.limit))
    return LogQuery(
        **{
            **query.__dict__,
            "start": start,
            "end": end,
            "limit": limit,
            "level": query.level.lower(),
        }
    )


class _Search:
    def __init__(
        self, stream: _Stream, query: LogQuery, budget_seconds: float, budget_bytes: int
    ) -> None:
        self.stream = stream
        self.query = query
        self.start = query.start.timestamp()
        self.end = query.end.timestamp()
        self.key = _key(query)
        self.match = _Matcher(query)
        self.deadline = time.monotonic() + budget_seconds
        self.budget_bytes = budget_bytes
        self.stats = _Stats()
        self.lines: list[LogLine] = []
        self.progress = False
        self.frontier = self.end

        self.reached = False

    def spent(self) -> bool:
        return self.stats.bytes >= self.budget_bytes or time.monotonic() >= self.deadline

    def files(self) -> list[_File]:

        chosen = []
        previous: _File | None = None
        for i, file in enumerate(self.stream.files):
            lower = previous.mtime - SLACK if previous else float("-inf")
            upper = float("inf") if i == len(self.stream.files) - 1 else file.mtime + SLACK
            if lower < self.end and upper >= self.start:
                chosen.append(file)
            previous = file
        return chosen[::-1]

    def head(self, file: _File) -> bytes:
        with _open(file.path) as fh:
            if not file.gz:
                return fh.read(FINGERPRINT)
            out = zlib.decompressobj(31).decompress(fh.read(GZ_CHUNK), FINGERPRINT)
            return out[:FINGERPRINT]

    def resume(self, files: list[_File]) -> tuple[int, int | None]:

        data = _decode(self.query.cursor, self.key)
        name, mark = data["f"], data.get("h")

        offset: int | None = data["o"] if data["o"] >= 0 else None
        for i, file in enumerate(files):
            if file.name != name:
                continue
            if file.gz or not isinstance(mark, str):
                return i, offset
            n = int(mark.split(":", 1)[0])
            if _fingerprint(self.head(file)[:n]) == mark:
                return i, offset

            for j, older in enumerate(files):
                if older.gz and _fingerprint(self.head(older)[:n]) == mark:
                    return j, offset
            break
        raise _bad_cursor("日志文件已经轮转或清理，请重新查询")

    def cursor(self, file: _File, offset: int) -> str:
        data: dict[str, Any] = {"v": 1, "k": self.key, "f": file.name, "o": offset}
        if not file.gz:
            data["h"] = _fingerprint(self.head(file))
        return _encode(data)

    def page(self, cursor: str | None, truncated: bool) -> LogPage:
        until = None
        if truncated:
            until = _when(max(self.start, min(self.frontier, self.end)))
        return LogPage(
            lines=self.lines,
            next_cursor=cursor,
            truncated=truncated,
            scanned_until=until,
            scanned_bytes=self.stats.bytes,
        )

    def run(self) -> LogPage:
        files = self.files()
        first, offset = self.resume(files) if self.query.cursor else (0, None)
        for i in range(first, len(files)):
            file = files[i]
            result = self.file(file, offset if i == first else None)
            if result is not None:
                return result
            if i + 1 < len(files):
                self.frontier = min(self.frontier, files[i + 1].mtime)
        return self.page(None, False)

    def file(self, file: _File, want: int | None) -> LogPage | None:

        try:
            fh = _open(file.path)
        except OSError:
            return None
        with fh:
            if file.gz:
                try:
                    return self.gz(file, _Gz(fh, file, self.stats), want)
                except (zlib.error, EOFError):
                    return None
            plain = _Plain(fh, self.stats)
            if want is not None and not 0 <= want <= plain.size:
                raise _bad_cursor()
            hi = want if want is not None else plain.upper(self.end)
            for lo, seg_hi in plain.segments(hi):
                if self.progress and self.spent():
                    return self.page(self.cursor(file, seg_hi), True)
                done = self.segment(
                    file, ((o, line, _line_ts(line)) for o, line in plain.lines(lo, seg_hi)), seg_hi
                )
                if done is not None:
                    return done
                if self.reached:
                    return self.page(None, False)
        return None

    def gz(self, file: _File, gz: _Gz, want: int | None) -> LogPage | None:
        index = gz.index
        hi = self._gz_upper(gz, want)
        if hi is None:
            return self.page(self.cursor(file, -1 if want is None else want), True)
        points = [p for p in index.points if p.uoff < hi]
        for k in range(len(points) - 1, -1, -1):
            point = points[k]
            seg_hi = points[k + 1].uoff if k + 1 < len(points) else hi
            if self.progress and self.spent():
                return self.page(self.cursor(file, seg_hi), True)
            done = self.segment(file, gz.scan(point, seg_hi), seg_hi)
            if done is not None:
                return done
            if self.reached:
                return self.page(None, False)
        return None

    def _gz_upper(self, gz: _Gz, want: int | None) -> int | None:

        index = gz.index
        if want is None:
            for point in index.points[1:]:
                if point.first_ts is not None and point.first_ts >= self.end:
                    return point.uoff
        if index.eof:
            return index.end if want is None else min(want, index.end)
        if want is not None and index.points[-1].uoff >= want:
            return want
        built = len(index.points)
        for count, (offset, _line, ts) in enumerate(gz.scan(index.points[-1])):
            if want is None and ts is not None and ts >= self.end:
                self.progress = True
                return offset
            if want is not None and offset >= want:
                self.progress = True
                return want

            if count % 64 == 0 and len(index.points) > built and self.spent():
                self.progress = True
                return None
        self.progress = True
        return index.end if want is None else min(want, index.end)

    def segment(
        self, file: _File, lines: Iterator[tuple[int, bytes, float | None]], seg_hi: int
    ) -> LogPage | None:

        need = self.query.limit - len(self.lines)
        found: deque[tuple[int, LogLine]] = deque(maxlen=need)
        first_ts = None
        for offset, line, ts in lines:
            if ts is not None:
                if first_ts is None:
                    first_ts = ts
                if ts < self.start:
                    found.clear()
                    self.reached = True
                    continue
                if ts >= self.end:
                    continue
            hit = self.match(file.name, offset, line, ts)
            if hit is not None:
                found.append((offset, hit))
        self.progress = True
        if first_ts is not None:
            self.frontier = min(self.frontier, first_ts)
        full = len(found) == need and need > 0
        self.lines.extend(hit for _offset, hit in reversed(found))
        if full and len(self.lines) >= self.query.limit:
            return self.page(self.cursor(file, found[0][0]), False)
        return None


def search(
    root: str,
    query: LogQuery,
    *,
    budget_seconds: float = BUDGET_SECONDS,
    budget_bytes: int = BUDGET_BYTES,
) -> LogPage:

    if not _BUSY.acquire(blocking=False):
        raise ConflictError("正在查日志，请稍后再试", code=ErrorCode.LOG_SEARCH_BUSY)
    try:
        query = _validate(query)
        stream = _stream(root, query.stream)
        return _Search(stream, query, budget_seconds, budget_bytes).run()
    finally:
        _BUSY.release()
