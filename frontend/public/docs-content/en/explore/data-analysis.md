The query page lets you select fields from a published semantic model, run a query and save the results as a chart. Select the current space first. Your access permissions determine the available models, resources and actions.

## Choose data and fields

1. Open the query page and select a published model and view you can access.
2. Choose metrics to calculate, such as transaction amount or order count.
3. Choose dimensions to split the results, such as date, category or region. Without dimensions, metrics aggregate across the filtered range.

Dimensions describe how to group the data; metrics describe what to calculate. If a field is missing, ask the model author to add and publish it. See [Dimensions and metrics](modeling/fields).

## Filter and run a query

Add conditions through a field's filter controls, then run the query. Numeric conditions compare numbers; date conditions can use an explicit date range. Available options depend on the field type. For empty results, check the selected model, filters and whether the data has been refreshed.

Use result-column sorting to control the order and adjust the query row limit when needed. That limit affects the results used by the current chart. The displayed rows do not necessarily represent the complete dataset.

## Inspect results and build a chart

The result table and chart use the same returned data. Choose a chart type and configure axes, series and formatting. See [Chart configuration](explore/chart-configuration).

To add shares, ranks, running totals or conversions, create a [table calculation](explore/table-calculations) on the results. Maintain definitions shared by several charts in the semantic model.

## Save and continue exploring

With edit permission, save the chart in a folder within the current space. Space settings govern its location and access. Saving does not automatically grant access to other spaces.

Use “Explore from here” on a saved chart or dashboard tile to carry its current query state into a new query tab. Save changes separately to make them persistent report content.

> [!NOTE]
> Run the query again after updating a model or its source data to see new results. Export and editing retain their own permission requirements; the query page does not bypass space or row access rules.
