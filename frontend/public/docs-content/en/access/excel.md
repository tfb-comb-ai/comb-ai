Cube Core has **no direct Excel connection**. Cube's documentation says it plainly: "There's no way to connect a Cube Core deployment to Excel"; the MDX API and the Excel add-in are Cube Cloud only. On this platform there are two ways to get data into Excel:

| Approach                                            | Best for                                       | Refreshable           |
| --------------------------------------------------- | ---------------------------------------------- | --------------------- |
| Power Query calling the [JSON API](access/json-api) | Fixed-layout reports that need regular updates | Yes, with Refresh All |
| Exporting a CSV and opening it in Excel             | One-off pulls                                  | No, export again      |

Both run with your own permissions, and row access applies.

## Calling the JSON API from Power Query

Works in Microsoft 365 Excel for Windows and Mac. Create a [personal access token](access/overview) first.

1. **Data → Get Data → From Other Sources → Blank Query** to open the Power Query editor.
2. **Home → Advanced Editor**, paste the code below, and replace the platform address, token, model, view and members.
3. If asked how to connect the first time, choose **Anonymous**: the token is already in the request header.
4. **Close & Load**. From then on, **Data → Refresh All** fetches fresh data.

```powerquery
let
    Token = "<personal access token>",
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
            "https://<platform>/api/v1/query",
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

The Excel tab on **Data development → Model access** generates this code for the model you pick.

> [!WARNING]
> The token is stored in the workbook: sending the file to someone sends them your token too. Remove it before sharing, or create a token just for this workbook and revoke it afterwards.

- Amounts are decimal strings in the JSON API, so they arrive as text columns after `Table.FromRecords`. Change the column type to **Decimal Number** in Power Query when you need to calculate; Excel numbers are double-precision floats and lose precision beyond 15 significant digits, so keep them as text when you need exact values.
- One request returns at most `limit` rows (up to 100000). For more, narrow it down with filters or use the full export below.

## Exporting a CSV

- **Explore**: after running a query, export CSV from the results panel. It contains the current results; the file has a UTF-8 BOM, so double-clicking it in Excel shows non-ASCII text correctly.
- **Full export**: for hundreds of thousands of rows, use the JSON API's `POST /query/export` (`"format": "csv"`, plus `"header_mode": "localized"` for translated headers) and download it when done. The file is UTF-8 with a BOM, so Excel shows non-ASCII text correctly when you double-click it.

```bash
curl -s https://<platform>/api/v1/query/export \
  -H "Authorization: Bearer $SHUZI_TOKEN" -H "Content-Type: application/json" \
  -d '{"format": "csv", "header_mode": "localized", "query": {"model_id": "demo_sales_operations",
       "view": "sales_overview", "query": {"measures": ["sales_overview.net_revenue"],
       "dimensions": ["sales_overview.channel"], "limit": 100000}}}'
```
