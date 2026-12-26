Chart configuration turns the current query results into a readable visualization. Settings are saved with the chart. They do not change the semantic model or definitions used by other charts.

## Choose a chart type

Run the query first, then select an available type such as a table, bar chart, line chart, pie chart or number card. Match the type to the data: lines for time trends, bars for category comparisons and number cards for a single summary metric.

When changing axes, metric series, stacking or orientation, check the live preview to confirm the selected fields fit. For missing results, check the query and filters. Switching chart types cannot fill in missing data.

## Format values and tables

Open formatting controls on a field or result column to select numbers, currency, percentages or dates. Configure decimal places, prefixes, suffixes and abbreviations. These settings change the display, not the query values.

Tables support column ordering, pivot layouts and conditional formatting. Sorting controls result order; pivoting controls the display layout. Check the query sort order before adding a [table calculation](explore/table-calculations) that refers to the previous row.

## Configure legends and tooltips

Set legends, series names and colors where the selected chart type supports them. Choose tooltip fields. For charts with custom tooltip content, use the editor to add formatted text and dynamic variables. Use the editor's available variables and inspect the actual tooltip before saving.

Available settings vary by chart type. If a control is missing, check whether it applies to the current type instead of looking for it under another chart's settings.

## Use a custom chart

Start with a template in the custom chart editor and configure a visualization using the current query results. Select fields, preview the result and save the chart configuration.

> [!WARNING]
> Custom charts use data supplied by the current query. External data loading, images and other remote assets are restricted. Chart configuration cannot load arbitrary remote content; connect new data through the system's data preparation workflow first.

If configuration is unavailable in view mode, check your permission to edit the chart. Users with edit permission can enter edit mode, change settings and save. Temporary chart previews do not automatically update every dashboard.
