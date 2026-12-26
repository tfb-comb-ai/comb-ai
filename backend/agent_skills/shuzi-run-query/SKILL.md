---
name: shuzi-run-query
description: 用梳子 AI 的语义模型查数：按维度拆分、按时间和取值筛选、取明细。用户问“上季度各渠道收入多少”“11 月华东的出租面积是多少”这类直接要数的问题时使用；要分析（为什么涨跌、占比、趋势、相关性）用 shuzi-analyze。只调梳子 AI 的 MCP 工具（shuzi），数字一律来自查询结果。
---

# 在梳子上查数

连接失败时如实告诉用户“现在连不上梳子 AI，请检查网络（部署在公司内网的，要在内网里用）”，不要换别的方式猜数（查询超时不是连不上，按结果里的 `state` 处理，见下面“写回答”）。

## 最快的做法

有 `shuzi_find` 时，一次调用就够：`shuzi_find(metrics=["出租率","租金收入"], filters=["华东"], group_by=["园区"],
date_range=["2026-10-01","2026-10-31"], granularity="month")`（时间按今天换算成绝对日期，不按时间就不写）。
名字都能唯一对上时它直接把数取回来（`result`，并写明它是怎么理解这个问题的），照它回答；
对不上时它说哪里拿不准、给出该用的名字，你再写一次 `cube_query`。下面是没有它、或要更复杂的查询时的做法。

## 写查询之前

- **先查指标目录**：用户问的是业务指标（出租率、收入……）时先 `metric_search(query="出租率")`。有已认证（`certified`）的就用它给的 `model_id` / `view` / `member` 取数（要口径全文、不能按哪些维度拆 `cannot_drill_by` 时，用结果里的 `id` 再调 `metric_search(id=…)`），回答里说明用的是标准口径；只有待复核或草稿的照用，但说明不是标准口径；目录里没有再按下面找，并说明不是目录里登记的口径。
- **用户提到已有的报表或看板**、或要口径和它一致时，`report_search` 找报表、`report_get` 读出它的模型、视图、度量和筛选，照它取数（做法见 `shuzi-find-report`）。
- 其余情况模型、视图、成员名都要来自本次对话里 `cube_list_models` / `cube_get_metadata` 的结果（不熟悉时先按 `shuzi-explore-model` 做）。成员一律写成 `视图.成员`。
- **筛选值先查真实取值**：字符串筛选拿不准写法时先 `cube_values(model_id, view, dimension, search)`，用它返回的值写筛选，不要猜。
- **时间用绝对日期**：用户说“上个月”“最近 30 天”，按今天换算成具体日期（如 `2026-10-01` 到 `2026-10-31`）。不知道数据到哪天时先 `cube_profile`（不写 `view` 一次看整个模型）。
- **少来回**：每一轮调用用户都要多等好几秒。互不依赖的调用（几个视图的元数据、几张表的计数）放在同一次回复里一起发；
  问“数据更新到哪天 / 今天有没有数”用 `cube_profile`，不要逐表写 SQL 计数。

## 取数：`cube_query`

参数和平台 JSON API 的 `POST /query` 一样：

```json
{
  "model_id": "demo_sales_operations",
  "view": "sales_overview",
  "query": {
    "measures": ["sales_overview.net_revenue"],
    "dimensions": ["sales_overview.channel"],
    "timeDimensions": [{"dimension": "sales_overview.order_date", "granularity": "month", "dateRange": ["2026-07-01", "2026-09-30"]}],
    "filters": [{"member": "sales_overview.region", "operator": "equals", "values": ["华东"]}],
    "order": {"sales_overview.net_revenue": "desc"},
    "limit": 50
  }
}
```

- 结果为空且有字符串筛选时，`hint` 里给出数据里最接近的取值：照它改筛选再查一次。
- 成员写错会报错并给候选：照着改，不要原样重发。拿不准时先 `cube_validate_query`（只编译不执行）。
- 要看生成的 SQL（解释“这个数怎么查出来的”）用 `cube_sql`，它不取数。
- 多段时间对比可以在 `timeDimensions` 里写 `compareDateRange`（2–8 段 `[起, 止]`，不带 `granularity`），结果的 `periods` 说明每列对应哪一段。
  要 Cube 原样的多段结果（`results` 每段一份、行里带 `compareDateRange`）时再加 `query.compareShape="cube"`；两种都带能重跑的 `request`。
- 要明细行（不聚合）用 `query.ungrouped=true`，需要模型的导出权限，行数有上限。
- **行多时写 `query.responseFormat="compact"`**：`data` 变成 `{members, dataset}`（成员名只写一次、每行一个数组），结果小得多；
  读数时按 `members` 的顺序对上每一列。`next_cursor` 照旧能翻页。
- 互不依赖的几个查询放在同一次回复里一起发；跑通的查询不要为了“确认”原样重跑。

## 涨跌、归因和其他分析

用户问“为什么涨 / 跌了”“和上期比变了多少”、占比、排名、趋势、相关性时，按 `shuzi-analyze` 做（`cube_compare`、比率 / 量价拆解、`post` 计算列都在那里）。**不要自己查两次再相减。**

## 写回答

- **数字照抄结果里的字符串**：可以加千分位、去掉末尾多余的 0（`565503.710000` → `565,503.71`），不要四舍五入、换算成万 / 亿、改写成科学计数法，也不要自己重新计算。
- 比率（`0.051594495029`）写成百分比，至少两位小数（5.16%）。
- 说明用了哪个模型、哪些度量和维度、什么时间范围和筛选。
- 查询超时且结果里 `state=running` 时，原样再调是接着等（最多再等两三次），否则缩小时间范围或加筛选；连接失败才是连不上梳子。查询服务报错（5xx）时如实告诉用户服务暂时有问题，不要换着写法反复查；没有权限就说没有权限，不要换别的模型凑数。
