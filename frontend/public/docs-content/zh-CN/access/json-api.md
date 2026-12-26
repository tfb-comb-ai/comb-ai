JSON API 是语义模型的原生查询接口，工作台里的看板和探索页走的也是它。外部系统集成首选 JSON API：金额全程是十进制字符串，不经过浮点。

所有接口都在 `https://<平台地址>/api/v1` 下，请求头带 `Authorization: Bearer $SHUZI_TOKEN`。令牌怎么建见[调用方式总览](access/overview)。

## 接口一览

| 接口                             | 作用                                                  |
| -------------------------------- | ----------------------------------------------------- |
| `GET /semantic-models/published` | 列出你能调用的已发布模型、视图和成员                  |
| `GET /schema?model_id=<模型 ID>` | 读取一个模型授权后的字段元数据（可加 `&view=<视图>`） |
| `POST /query`                    | 执行一次查询                                          |
| `POST /query/sql`                | 只编译出 SQL、不执行，调试用                          |
| `POST /query/export`             | 提交全量导出任务（CSV / Parquet）                     |

## 执行一次查询

请求体三项：`model_id` 是模型 ID，`view` 是视图名，`query` 是 Cube 原生查询。成员一律写全名 `视图.成员`。

```bash
curl -s https://<平台地址>/api/v1/query \
  -H "Authorization: Bearer $SHUZI_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model_id": "demo_sales_operations",
    "view": "sales_overview",
    "query": {
      "measures": ["sales_overview.net_revenue"],
      "dimensions": ["sales_overview.channel"],
      "order": [["sales_overview.net_revenue", "desc"]],
      "limit": 100
    }
  }'
```

返回：

```json
{
  "data": [
    { "sales_overview.channel": "门店", "sales_overview.net_revenue": "4231667.670000" },
    { "sales_overview.channel": "电商", "sales_overview.net_revenue": "1063681.910000" }
  ],
  "annotation": {
    "measures": { "sales_overview.net_revenue": { "title": "…", "type": "number" } }
  },
  "release_id": "d9ad46…",
  "snapshot_set_id": "260ee1…",
  "next_cursor": null
}
```

- 金额是**十进制字符串**。用 Python 的 `Decimal` 或其他语言的十进制库处理，不要先转成浮点。
- `annotation` 给出每一列的标题与类型；`release_id`、`snapshot_set_id` 标明这次读的是哪个发布版本、哪份数据快照。

## query 里能写什么

| 字段             | 说明                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `measures`       | 度量，如 `["sales_overview.net_revenue"]`                                                                          |
| `dimensions`     | 维度，如 `["sales_overview.channel"]`                                                                              |
| `timeDimensions` | 时间维度：`{"dimension": "…", "granularity": "month", "dateRange": ["2026-01-01", "2026-03-31"]}`                  |
| `filters`        | 筛选：`{"member": "…", "operator": "equals", "values": ["门店"]}`；可用 `{"and": […]}` / `{"or": […]}` 嵌套        |
| `order`          | 排序：`[["成员全名", "asc"]]` 或 `"desc"`；也可以写成对象 `{"成员全名": "desc"}`                                   |
| `limit`          | 每页行数，1 到 100000，默认 1000                                                                                   |
| `offset`         | 从第几行开始（默认 0）；之后翻页照旧用 `next_cursor`                                                               |
| `total`          | 写 `true` 时响应多一个 `total`：不分页的总行数                                                                     |
| `timezone`       | 这次查询按哪个时区算时间维度，如 `"Asia/Shanghai"`；不写用模型设置的时区                                           |
| `ungrouped`      | 写 `true` 取明细行（不聚合）：要模型的「导出」权限，连翻页最多取前 5000 行；行权限照常生效                         |
| `responseFormat` | 结果 `data` 的形状，同 Cube：`default`（缺省，一行一个对象）、`compact`、`columnar`，见下面的[结果形状](#结果形状) |
| `compareShape`   | 只和 `compareDateRange` 一起用：`columns`（缺省）或 `cube`，见[多段对比](#多段对比)                                |

至少要有一个度量、维度或时间维度。筛选运算符有 `equals`、`notEquals`、`in`、`notIn`、`contains`、`notContains`、`startsWith`、`notStartsWith`、`endsWith`、`notEndsWith`、`gt`、`gte`、`lt`、`lte`、`set`、`notSet`、`measureFilter`（只用在度量上，不带 `values`）和日期类的 `inDateRange`、`notInDateRange`、`onTheDate`、`beforeDate`、`beforeOrOnDate`、`afterDate`、`afterOrOnDate`，含义与 Cube 官方 REST API 的查询格式一致。

`values` 里的数字、布尔值会按字符串处理（`[100]` 等同 `["100"]`）；筛选成员也可以按 Cube 的旧写法写成 `dimension`。`dateRange` 只给一个日期表示那一天。Cube 的 `cache` / `cacheMode` 可以写，但不起作用：缓存由平台统一管理。

`joinHints` 不支持：查询只能经视图，表之间的关联路径由视图定好（写了会被拒绝并说明原因）。

## 结果形状

`responseFormat` 和 Cube 一样，只改 `data` 的形状，别的字段（`annotation`、`next_cursor`、`total` 等）不变：

- `default`：一行一个对象 `[{"sales_overview.channel": "门店", "sales_overview.net_revenue": "1200.500000"}, …]`；
- `compact`：`{"members": ["sales_overview.channel", "sales_overview.net_revenue"], "dataset": [["门店", "1200.500000"], …]}`，成员名只写一次，行多时小得多；
- `columnar`：`{"members": […], "columns": [["门店", …], ["1200.500000", …]]}`，每个成员一列。

没有行时 `members` 也是空数组（Cube 同样）。金额照旧是十进制字符串；翻页的 `next_cursor` 换不换形状都认。

## 多段对比

`timeDimensions` 里写 `compareDateRange`（2–8 段 `[起, 止]` 日期，不带 `granularity`）一次比几段时间的合计。缺省返回**一张表、每段一列**：
度量换成每段一个列（如 `sales_overview.x_p1_net_revenue`），`periods` 写明每段对应哪几列，`request` 是能直接再 `POST /query` 重跑的请求，适合画图。

`query.compareShape` 写 `"cube"` 时改回 Cube 官方的多段结果：`{"queryType": "compareDateRangeQuery", "results": [...], "pivotQuery": {...}}`，
每段一份结果，`results[i].query.timeDimensions` 里是这一段的 `dateRange`，每行多一个 `compareDateRange`（`"2026-10-01T00:00:00.000 - 2026-10-31T23:59:59.999"`），
某个分组在这一段没有数据就不出现；照旧带 `periods` 和 `request`（重跑回的是每段一列的那张表）。`responseFormat` 作用在每段的 `data` 上。

## 翻页

结果超过 `limit` 时，响应里的 `next_cursor` 不为空。把它作为 `cursor` 放进同样的请求体再请求一次，直到它为 `null`。翻页期间发布版本与数据快照固定，不会读到一半换数据。

```python
import os
from decimal import Decimal

import requests

API = "https://<平台地址>/api/v1"
HEADERS = {"Authorization": f"Bearer {os.environ['SHUZI_TOKEN']}"}
body = {
    "model_id": "demo_sales_operations",
    "view": "sales_overview",
    "query": {"measures": ["sales_overview.net_revenue"], "dimensions": ["sales_overview.channel"], "limit": 1000},
}

rows = []
while True:
    page = requests.post(f"{API}/query", headers=HEADERS, json=body, timeout=60)
    page.raise_for_status()
    result = page.json()
    rows += result["data"]
    if not result["next_cursor"]:
        break
    body["cursor"] = result["next_cursor"]

total = sum(Decimal(r["sales_overview.net_revenue"] or "0") for r in rows)
```

## 全量导出

几十万行以上用异步导出：`POST /query/export` 提交任务，轮询 `GET /query/export/{job_id}`，`status` 为 `done` 后从 `download_url` 下载（支持断点续传）。`format` 可选 `csv` 或 `parquet`；CSV 加 `"header_mode": "localized"` 用模型里的中文表头。导出需要该模型的导出权限。

```bash
curl -s https://<平台地址>/api/v1/query/export \
  -H "Authorization: Bearer $SHUZI_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"format": "csv", "query": {"model_id": "demo_sales_operations", "view": "sales_overview",
       "query": {"measures": ["sales_overview.net_revenue"], "dimensions": ["sales_overview.channel"], "limit": 100000}}}'
```

提交后返回 `{"job_id": "…", "status": "pending"}`；轮询到 `done` 后下载 `download_url`。

## 出错时

错误统一返回 `{"error": {"code": "…", "message": "…"}}`，`message` 写明原因：

| 状态码 | 常见原因                                                     |
| ------ | ------------------------------------------------------------ |
| 401    | 没带令牌、令牌无效、已撤销或已过期                           |
| 403    | 没有该模型的使用（或导出）权限                               |
| 422    | 模型未发布或不可访问、视图不存在、成员写错、请求体字段不合法 |
| 502    | 查询引擎出错或超时                                           |
