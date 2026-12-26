Dimensions and metrics describe an analysis together. Comb AI provides reusable fields through published semantic models. Chart editors also offer custom metrics and table calculations that belong to the current query.

## Dimensions group and filter data

Dimensions describe record attributes such as date, region, product or status. Selected dimensions group the metrics by those attributes. Date dimensions can use the time grains available in the interface; filter options depend on the field type.

Maintain reusable derived attributes in the model. If a dimension is missing, add the column in the dataset's SQL, then add it to the semantic model. Keep both edits in the same change; they go live after review and deployment. SQL custom dimensions cannot be used directly as new fields in the current query.

## Model metrics define shared calculations

Model metrics define aggregation logic, business descriptions and display formats, such as total transaction amount, order count or average price. Select published metrics instead of repeating the same business calculation across charts.

Adding or changing a model metric requires modeling permission. Publish the definition before it appears among queryable fields. For calculations spanning tables, confirm the relationships and aggregation behavior with the model author.

## Chart-specific metrics support local analysis

With edit permission in a chart or query page, create a custom metric from a field menu and choose a supported aggregation and filters. The definition is saved with the current chart. It does not become a model metric shared by other reports.

A custom metric aggregates data records. A [table calculation](explore/table-calculations) computes values from returned result columns, such as shares, running totals, ranks and period comparisons. Ask the model author to maintain a definition that several charts need to reuse.

## Field display and access

Labels, descriptions and number formats help explain results. Changing a chart's formatting does not alter field identifiers or model calculations. A label change does not automatically give an existing chart new access permissions.

Resource access and [row permissions](modeling/row-permissions) determine visible fields, queryable models and accessible records. Creating a custom metric cannot expand that scope or bypass protected access to underlying data.

## Choosing fields in a view

Select a view on the semantic model canvas and the right side shows the view's **field tree**: grouped by table, with dimensions and measures separated inside each table (different icons; measures are Σ), each sorted by name. Click a field to add it to the view and click again to remove it (Shift-click selects a range); a table header's "Add all / Clear" handles the whole table. Fields already in the view are highlighted — there are no checkboxes.

In the middle is "Columns in the view": only the columns already in the view, dimensions first then measures, also sorted by name. Drag a field from the tree to **add** it; drag a column back to the tree or click × to remove it; click the pencil to rename it within the view (duplicates are flagged). The view's name, display name, description and whether it is open to downstream use are in "View settings" above the tree.

Above "Columns in the view" is "Data & trial": the result of querying this view. It shows the total of each measure by default; you can also group by one dimension or see detail rows with all dimensions (100 rows at a time, with “Load more”).

## Editing dimensions and measures in a table

A semantic model opens on the relationship graph of its tables. Click a table in the left panel, or **double-click** it on the graph, and the middle switches to that table's page: edit its dimensions, measures and joins below, while "Data & trial" at the top calculates each measure with the current definition; all of the table's dimensions and measures are included, hidden ones too. After changing a definition, click "Refresh" to recalculate. The right side always shows the field tree of the whole model; click a field to jump to it. Click "Relationships" at the top or press Esc to return to the graph. The model's name, time zone and so on are in "Model settings" at the top.

## Synonyms

The same measure often goes by several names in the business: revenue, sales, income, 营收. List them under "Synonyms" below a dimension's or measure's editor (press Enter or use commas; up to 10, each at most 30 characters). A whole view can have synonyms too, in View settings.

Everywhere you look for fields then also matches synonyms: the field-tree search in the model editor and in Explore, and the AI assistant and external AI clients (through `search` in [MCP](access/mcp)). When the AI is asked about "sales", it finds the measure labelled "Revenue". Synonyms only help find fields; they do not change definitions or query results. Like any other change, they take effect once saved and live.

## The natural calendar table

When you add a "Date table" to a dataset, it comes with typed columns for the chosen grain: date, year, quarter (1–4), month, day, plus ready-to-group-and-sort "year-month" (e.g. 2026-07) and "year-quarter" (e.g. 2026Q3); the day grain also has the ISO week number, "year-week" (e.g. 2026-W29), weekday and is-weekend, and the start and end dates of the week / month / quarter / year. The date (`date_key`) is the result key by default, so once added to a semantic model it can be the "one" side of a join. New tables and cubes get readable codes such as `calendar` and `sql_table` instead of a random string.
