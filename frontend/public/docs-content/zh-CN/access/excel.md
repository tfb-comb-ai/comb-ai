Cube Core **没有 Excel 直连**。Cube 官方文档的原话是 "There's no way to connect a Cube Core deployment to Excel"：MDX API 和 Excel 插件都只在 Cube Cloud 提供。在本平台里，Excel 取数有两条路：

| 做法                                         | 适合                         | 能否刷新               |
| -------------------------------------------- | ---------------------------- | ---------------------- |
| Power Query 调用 [JSON API](access/json-api) | 固定格式的报表，需要定期更新 | 能，点「全部刷新」即可 |
| 导出 CSV 后用 Excel 打开                     | 一次性取数                   | 不能，要重新导出       |

两种做法都按你本人的权限取数，行权限照样生效。

## 用 Power Query 调用 JSON API

适用于 Windows 与 Mac 版 Microsoft 365 的 Excel。先准备一把[个人访问令牌](access/overview)。

1. **数据 → 获取数据 → 自其他源 → 空白查询**，打开 Power Query 编辑器。
2. **开始 → 高级编辑器**，把下面的代码整段粘贴进去，替换平台地址、令牌、模型、视图与成员。
3. 第一次运行时如果提示访问方式，选 **匿名**：令牌已经写在请求头里。
4. **关闭并上载**。以后点 **数据 → 全部刷新** 就会重新取数。

```powerquery
let
    Token = "<个人访问令牌>",
    Body = Json.FromValue([
        model_id = "demo_sales_operations",
        view = "sales_overview",
        query = [
            measures = {"sales_overview.net_revenue"},
            dimensions = {"sales_overview.channel"},
            limit = 1000
        ]
    ]),
    Response = Json.Document(
        Web.Contents(
            "https://<平台地址>/api/v1/query",
            [
                Headers = [Authorization = "Bearer " & Token, #"Content-Type" = "application/json"],
                Content = Body
            ]
        )
    ),
    Rows = Table.FromRecords(Response[data])
in
    Rows
```

「数据建设 → 模型调用」页的 Excel 页签会按所选模型生成这段代码。

> [!WARNING]
> 令牌写在工作簿里：把文件发给别人，等于把你的令牌一起发出去。共享前删掉令牌，或给这份工作簿单独建一把令牌、用完撤销。

- 金额在 JSON API 里是十进制字符串，`Table.FromRecords` 之后是文本列。需要计算时在 Power Query 里把列类型改成 **小数**；Excel 的数字是双精度浮点，超过 15 位有效数字会丢精度，需要精确值就保留为文本。
- 一次最多取 `limit` 行（上限 100000）。结果更多时，按维度筛选缩小范围，或改用下面的全量导出。

## 导出 CSV

- **探索页**：查询后在结果区导出 CSV。导出的是当前结果；文件带 UTF-8 BOM，Excel 双击即可正常显示中文。
- **全量导出**：几十万行以上用 JSON API 的 `POST /query/export`（`"format": "csv"`，加 `"header_mode": "localized"` 用中文表头），完成后下载。文件同样带 UTF-8 BOM，Excel 双击即可正常显示中文。

```bash
curl -s https://<平台地址>/api/v1/query/export \
  -H "Authorization: Bearer $SHUZI_TOKEN" -H "Content-Type: application/json" \
  -d '{"format": "csv", "header_mode": "localized", "query": {"model_id": "demo_sales_operations",
       "view": "sales_overview", "query": {"measures": ["sales_overview.net_revenue"],
       "dimensions": ["sales_overview.channel"], "limit": 100000}}}'
```
