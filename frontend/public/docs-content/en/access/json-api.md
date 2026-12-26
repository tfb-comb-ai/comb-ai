The JSON API is the native query interface of semantic models; the dashboards and Explore page in the workspace use it too. Prefer it for integrating other systems: amounts stay decimal strings end to end and never pass through floating point.

Every endpoint lives under `https://<platform>/api/v1`, with the header `Authorization: Bearer $SHUZI_TOKEN`. See the [overview](access/overview) for creating a token.

## Endpoints

| Endpoint                          | Purpose                                                                    |
| --------------------------------- | -------------------------------------------------------------------------- |
| `GET /semantic-models/published`  | List the published models, views and members you can call                  |
| `GET /schema?model_id=<model ID>` | Read a model's authorized field metadata (add `&view=<view>` to narrow it) |
| `POST /query`                     | Run a query                                                                |
| `POST /query/sql`                 | Compile the SQL without running it, for debugging                          |
| `POST /query/export`              | Submit a full export job (CSV / Parquet)                                   |

## Run a query

The body has three parts: `model_id`, `view`, and `query`, a native Cube query. Always use full member names `view.member`.

```bash
curl -s https://<platform>/api/v1/query \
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

Response:

```json
{
  "data": [
    { "sales_overview.channel": "Store", "sales_overview.net_revenue": "4231667.670000" },
    { "sales_overview.channel": "Online", "sales_overview.net_revenue": "1063681.910000" }
  ],
  "annotation": {
    "measures": { "sales_overview.net_revenue": { "title": "…", "type": "number" } }
  },
  "release_id": "d9ad46…",
  "snapshot_set_id": "260ee1…",
  "next_cursor": null
}
```

- Amounts are **decimal strings**. Parse them with Python's `Decimal` or another decimal library; do not convert to float first.
- `annotation` gives each column's title and type; `release_id` and `snapshot_set_id` identify the published release and data snapshot this response read.

## What goes in query

| Field            | Meaning                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `measures`       | Measures, e.g. `["sales_overview.net_revenue"]`                                                                                                                         |
| `dimensions`     | Dimensions, e.g. `["sales_overview.channel"]`                                                                                                                           |
| `timeDimensions` | Time dimensions: `{"dimension": "…", "granularity": "month", "dateRange": ["2026-01-01", "2026-03-31"]}`                                                                |
| `filters`        | Filters: `{"member": "…", "operator": "equals", "values": ["Store"]}`; nest with `{"and": […]}` / `{"or": […]}`                                                         |
| `order`          | Sorting: `[["full member name", "asc"]]` or `"desc"`; an object `{"full member name": "desc"}` also works                                                               |
| `limit`          | Rows per page, 1 to 100000, default 1000                                                                                                                                |
| `offset`         | Row to start from (default 0); keep paging with `next_cursor` after that                                                                                                |
| `total`          | With `true`, the response adds `total`: the row count without paging                                                                                                    |
| `timezone`       | Time zone for this query's time dimensions, e.g. `"Asia/Shanghai"`; defaults to the model's time zone                                                                   |
| `ungrouped`      | With `true`, returns detail rows (no aggregation): needs the model's Export permission, at most the first 5000 rows including paging; row-level permissions still apply |
| `responseFormat` | Shape of the result `data`, as in Cube: `default` (one object per row), `compact` or `columnar`; see [Result shapes](#result-shapes)                                    |
| `compareShape`   | Only with `compareDateRange`: `columns` (default) or `cube`; see [Multi-period comparison](#multi-period-comparison)                                                    |

A query needs at least one measure, dimension or time dimension. Filter operators are `equals`, `notEquals`, `in`, `notIn`, `contains`, `notContains`, `startsWith`, `notStartsWith`, `endsWith`, `notEndsWith`, `gt`, `gte`, `lt`, `lte`, `set`, `notSet`, `measureFilter` (measures only, no `values`) and the date operators `inDateRange`, `notInDateRange`, `onTheDate`, `beforeDate`, `beforeOrOnDate`, `afterDate`, `afterOrOnDate`, with the same meaning as in Cube's REST API query format.

Numbers and booleans in `values` are treated as strings (`[100]` is the same as `["100"]`); a filter member can also be written as `dimension`, Cube's older spelling. A `dateRange` with one date means that day. Cube's `cache` / `cacheMode` are accepted but have no effect: the platform manages caching.

`joinHints` is not supported: queries go through views, and a view already fixes how its tables join (a query with it is refused with the reason).

## Result shapes

`responseFormat` works as in Cube and only changes the shape of `data`; the other fields (`annotation`, `next_cursor`, `total`, …) stay the same:

- `default`: one object per row, `[{"sales_overview.channel": "Store", "sales_overview.net_revenue": "1200.500000"}, …]`;
- `compact`: `{"members": ["sales_overview.channel", "sales_overview.net_revenue"], "dataset": [["Store", "1200.500000"], …]}`; member names appear once, much smaller for many rows;
- `columnar`: `{"members": […], "columns": [["Store", …], ["1200.500000", …]]}`, one array per member.

With no rows, `members` is empty too (as in Cube). Amounts are still decimal strings, and `next_cursor` keeps working whichever shape you ask for.

## Multi-period comparison

Put `compareDateRange` in `timeDimensions` (2–8 `[start, end]` date spans, no `granularity`) to compare totals across periods in one call. By default you get **one table with a column per period**:
each measure becomes one column per period (e.g. `sales_overview.x_p1_net_revenue`), `periods` says which columns belong to which span, and `request` can be sent to `POST /query` again as is, which suits charts.

With `query.compareShape` set to `"cube"` you get Cube's own multi-result shape instead: `{"queryType": "compareDateRangeQuery", "results": [...], "pivotQuery": {...}}`,
one result per span, `results[i].query.timeDimensions` carrying that span's `dateRange`, and each row an extra `compareDateRange` (`"2026-10-01T00:00:00.000 - 2026-10-31T23:59:59.999"`);
a group with no data in a span is left out of it. `periods` and `request` are still there (rerunning returns the one-column-per-period table). `responseFormat` applies to each result's `data`.

## Paging

When the result exceeds `limit`, `next_cursor` in the response is not empty. Send the same body again with it as `cursor` until it comes back `null`. The release and data snapshot stay fixed while you page, so you never read half old, half new data.

```python
import os
from decimal import Decimal

import requests

API = "https://<platform>/api/v1"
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

## Full exports

For hundreds of thousands of rows or more, export asynchronously: submit with `POST /query/export`, poll `GET /query/export/{job_id}`, and once `status` is `done` download `download_url` (resumable). `format` is `csv` or `parquet`; add `"header_mode": "localized"` to a CSV export for the model's translated headers. Exporting requires the model's export permission.

```bash
curl -s https://<platform>/api/v1/query/export \
  -H "Authorization: Bearer $SHUZI_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"format": "csv", "query": {"model_id": "demo_sales_operations", "view": "sales_overview",
       "query": {"measures": ["sales_overview.net_revenue"], "dimensions": ["sales_overview.channel"], "limit": 100000}}}'
```

The response is `{"job_id": "…", "status": "pending"}`; poll until `done`, then download `download_url`.

## Errors

Errors always come back as `{"error": {"code": "…", "message": "…"}}`, with the reason in `message`:

| Status | Common causes                                                                      |
| ------ | ---------------------------------------------------------------------------------- |
| 401    | No token, an invalid token, or a revoked or expired one                            |
| 403    | No permission to use (or export) the model                                         |
| 422    | Model unpublished or not accessible, unknown view, misspelled member, invalid body |
| 502    | Query engine error or timeout                                                      |
