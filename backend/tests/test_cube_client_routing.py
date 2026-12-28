from __future__ import annotations

import httpx
import pytest

from contracts.errors import InvalidQueryError, InvalidRequestError
from core.settings import Settings
from modules.cube_gateway.client import (
    CubeClient,
    CubeTimeoutError,
    CubeTransportError,
    CubeUnreachableError,
    rank,
)

SECRET = "cube-secret-that-is-at-least-thirty-two-bytes-long"
URLS = ["http://cube-a:4000", "http://cube-b:4000", "http://cube-c:4000"]
MODEL = "a" * 64


def context(model: str = MODEL, pool: str | None = None) -> dict:
    return {"kind": "cube-query", "model": model, **({"pool": pool} if pool else {})}


def recording(respond):
    hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(f"http://{request.url.host}:{request.url.port}")
        return respond(request, hosts[-1])

    return hosts, httpx.MockTransport(handler)


def ok(_request, _host) -> httpx.Response:
    return httpx.Response(200, json={"cubes": []})


def test_同一模型固定落同一台_不同模型分散() -> None:
    assert rank(URLS, MODEL) == rank(URLS, MODEL)
    firsts = {rank(URLS, f"{i:064x}")[0] for i in range(200)}
    assert firsts == set(URLS)


def test_去掉一台只挪原本落在它上面的模型() -> None:
    keys = [f"{i:064x}" for i in range(200)]
    before = {k: rank(URLS, k)[0] for k in keys}
    after = {k: rank(URLS[:2], k)[0] for k in keys}
    assert all(after[k] == before[k] for k in keys if before[k] != URLS[2])


def test_叠加模型跟着基础模型走() -> None:
    hosts, transport = recording(ok)
    client = CubeClient(URLS, SECRET, transport=transport)
    client.meta(context(model="b" * 64, pool=MODEL))
    assert hosts == [rank(URLS, MODEL)[0]]


def test_连不上才换下一台() -> None:
    order = rank(URLS, MODEL)

    def respond(request, host):
        if host == order[0]:
            raise httpx.ConnectError("refused", request=request)
        return ok(request, host)

    hosts, transport = recording(respond)
    client = CubeClient(URLS, SECRET, transport=transport)
    client.meta(context())
    assert hosts == order[:2]
    assert client.instance == order[1]


def test_全部连不上报无法连接() -> None:
    def respond(request, _host):
        raise httpx.ConnectError("refused", request=request)

    hosts, transport = recording(respond)
    with pytest.raises(CubeUnreachableError):
        CubeClient(URLS, SECRET, transport=transport).meta(context())
    assert sorted(hosts) == sorted(URLS)


@pytest.mark.parametrize(
    "failure",
    [
        lambda request: (_ for _ in ()).throw(httpx.ReadTimeout("slow", request=request)),
        lambda request: httpx.Response(500, json={"error": "boom"}),
    ],
    ids=["读超时", "HTTP 500"],
)
def test_请求可能已在执行时不重发(failure) -> None:
    hosts, transport = recording(lambda request, _host: failure(request))
    with pytest.raises((CubeTimeoutError, CubeTransportError)):
        CubeClient(URLS, SECRET, transport=transport).meta(context())
    assert len(hosts) == 1


def test_等待结果的轮询留在接下请求的那一台() -> None:
    order = rank(URLS, MODEL)
    calls = {"n": 0}

    def respond(request, host):
        if host == order[0]:
            raise httpx.ConnectError("refused", request=request)
        calls["n"] += 1
        if calls["n"] < 3:
            return httpx.Response(200, json={"error": "Continue wait"})
        return httpx.Response(200, json={"data": [], "annotation": {}})

    hosts, transport = recording(respond)
    CubeClient(URLS, SECRET, transport=transport).load_response({"measures": []}, context())
    assert hosts == [order[0], order[1], order[1], order[1]]


def test_钉住实例只打那一台_连不上也不换() -> None:
    order = rank(URLS, MODEL)
    hosts, transport = recording(ok)
    CubeClient(URLS, SECRET, transport=transport, pin=order[2]).meta(context())
    assert hosts == [order[2]]

    def respond(request, _host):
        raise httpx.ConnectError("refused", request=request)

    hosts, transport = recording(respond)
    with pytest.raises(CubeUnreachableError):
        CubeClient(URLS, SECRET, transport=transport, pin=order[2]).meta(context())
    assert hosts == [order[2]]


def test_钉实例只认配置里的地址() -> None:
    with pytest.raises(InvalidRequestError):
        CubeClient(URLS, SECRET, pin="http://169.254.169.254:80")


def test_单个地址行为不变() -> None:
    hosts, transport = recording(ok)
    client = CubeClient("http://cube:4000/", SECRET, transport=transport)
    client.meta(context())
    assert hosts == ["http://cube:4000"]
    assert client.instance == "http://cube:4000"


def test_配置_CUBE_URLS_逗号分隔_没配用_CUBE_URL(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CUBE_URL", "http://solo:4000")
    monkeypatch.delenv("CUBE_URLS", raising=False)
    assert Settings().cube_urls == ["http://solo:4000"]
    monkeypatch.setenv("CUBE_URLS", " http://a:4000/ ,http://b:4000,, ")
    assert Settings().cube_urls == ["http://a:4000", "http://b:4000"]


def test_连接超时有单独上限_黑洞实例不吃光整个截止时间() -> None:

    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(dict(request.extensions["timeout"]))
        raise httpx.ConnectTimeout("blackhole", request=request)

    client = CubeClient(URLS, SECRET, timeout=60, transport=httpx.MockTransport(handler))
    with pytest.raises(CubeUnreachableError):
        client.meta(context())
    assert len(seen) == 3
    assert all(t["connect"] <= 3.0 for t in seen)


def test_关联不到的查询说人话_不只是HTTP_400() -> None:

    def join_path(_request, _host) -> httpx.Response:
        return httpx.Response(
            400, json={"error": "Can't find join path to join 'building_ops_ds', 'NOI'"}
        )

    _, transport = recording(join_path)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    with pytest.raises(InvalidQueryError) as caught:
        client.compile_sql({"measures": ["park_view.noi_ytd"]}, context())
    assert "building_ops_ds" in caught.value.message and "NOI" in caught.value.message
    assert "共用" in caught.value.message

    def other(_request, _host) -> httpx.Response:
        return httpx.Response(400, json={"error": 'relation "snap_abc.t_1" does not exist'})

    _, transport = recording(other)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    with pytest.raises(CubeTransportError) as caught_other:
        client.compile_sql({"measures": ["park_view.noi_ytd"]}, context())
    assert "snap_abc" not in caught_other.value.message


LATE = (
    "这个 ClickHouse 版本（20.8 一类）按时间分组时，1970 年以前、2106-02-06 以后的时间会落到错的日子："
    "请先筛掉这些行，或升级到 21.3 以上"
)
OUT_OF_RANGE = (
    "这个 ClickHouse 版本比较时间列和时间值时会算错（20.8 一类，不报错、结果不对；21.3 起没有这个问题），"
    "时间列 `orders`.`created_at`（DateTime64(3)）和时间值 '1900-01-01T00:00:00.000Z' "
    "超出这个版本能比较的范围（1970-01-01 到 2106-02-07），这条查询不执行"
)


@pytest.mark.parametrize("status", [400, 500])
@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (
            "Error: Query failed: Error: Code: 395, e.displayText() = DB::Exception: "
            f"{LATE}: while executing 'FUNCTION throwIf(ifNull(greaterOrEquals(toDateOrNull("
            "toString(`late`.`d`)), toDate('2106-02-06')), 0)) UInt8' (version 20.8.9.6 (official build))",
            LATE,
        ),
        (
            "Error: Query failed: Error: Code: 395. DB::Exception: "
            f"{LATE}: while executing 'FUNCTION throwIf(…)'. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO)",
            LATE,
        ),
        (f"Error: {OUT_OF_RANGE}", OUT_OF_RANGE),
        (
            "Error: Query failed: Error: Code: 62, e.displayText() = DB::Exception: Syntax error: "
            "failed at position 16 ('(') (line 2, col 10): (  SELECT if(throwIf(ifNull(toDate("
            "(plus(`orders`.`created_at`, INTERVAL 1 YEAR))) >= toDate('2106-02-06') OR toTimeZone(",
            "这个 ClickHouse 版本（20.8 一类）不支持同比、环比、滚动累计这类多阶段计算，"
            "请去掉这类度量，或升级到 21.3 以上",
        ),
        (
            "Error: Query failed: Error: Cannot determine join keys in JOIN ON expression "
            "lessOrEquals(__table10.sales__created_at_day, __table2.date_to). ; query id: bf5f49f6",
            "ClickHouse 不支持滚动累计（滚动窗口要按时间范围关联），请去掉这个度量",
        ),
    ],
)
def test_clickhouse老版本的中文报错给到用户_不带sql(status: int, error: str, expected: str) -> None:
    def refused(_request, _host) -> httpx.Response:
        return httpx.Response(status, json={"error": error})

    _, transport = recording(refused)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    with pytest.raises(InvalidQueryError) as caught:
        client.compile_sql({"measures": ["sales.total"]}, context())
    assert caught.value.message == expected


def test_编译出的sql里不带clickhouse老版本的时间标记() -> None:
    mark = "0123456789abcdef"

    def compiled(_request, _host) -> httpx.Response:
        sql = f"SELECT 1 WHERE /*sz{mark}<*/`o`.`t`/*>sz{mark}*/ >= parseDateTime64BestEffort(?, 3)"
        return httpx.Response(200, json={"sql": {"sql": [sql, ["2026-12-01"]]}})

    _, transport = recording(compiled)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    sql, _ = client.compile_sql({"measures": ["sales.total"]}, context())
    assert sql == "SELECT 1 WHERE `o`.`t` >= parseDateTime64BestEffort(?, 3)"


def test_cube_js自己拒绝的固定句子原样给用户_别的500照旧不外露() -> None:

    def refused(_request, _host) -> httpx.Response:
        return httpx.Response(
            500, json={"error": "Error: 字段 yeji_all_view.noi_ytd 已脱敏，不能用来筛选或排序"}
        )

    _, transport = recording(refused)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    with pytest.raises(InvalidQueryError) as caught:
        client.compile_sql({"measures": ["yeji_all_view.noi_ytd"]}, context())
    assert caught.value.message == "字段 yeji_all_view.noi_ytd 已脱敏，不能用来筛选或排序"

    def other(_request, _host) -> httpx.Response:
        return httpx.Response(500, json={"error": 'relation "snap_abc.t_1" does not exist'})

    _, transport = recording(other)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    with pytest.raises(CubeTransportError) as caught_other:
        client.compile_sql({"measures": ["v.x"]}, context())
    assert "snap_abc" not in caught_other.value.message


def test_cube镜像没有java时说清楚怎么换镜像() -> None:

    sentence = (
        "这台 Cube 的镜像没有 Java，Hive 实时直查用不了：请设 CUBE_IMAGE=cubejs/cube:v1.8.31-jdk "
        "换成带 JDK 的镜像后重新启动（这个镜像只有 x86 / amd64），或者把这个连接改成抽数"
    )

    def refused(_request, _host) -> httpx.Response:
        return httpx.Response(500, json={"error": f"Error: {sentence}\n    at driverFactory"})

    _, transport = recording(refused)
    client = CubeClient(URLS, SECRET, timeout=5, transport=transport)
    with pytest.raises(CubeTransportError) as caught:
        client.compile_sql({"measures": ["v.x"]}, context())
    assert caught.value.message == sentence
