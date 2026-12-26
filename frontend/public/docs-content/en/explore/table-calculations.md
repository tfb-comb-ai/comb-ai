A table calculation is a column computed from the **query results**: take columns that are already in the results table and turn them into conversions, shares, ranks, running totals or period-over-period changes. It is saved with the chart. It does not change the semantic model and does not affect anyone else's reports.

## When to use table calculations

Use them for calculations that only matter in this one chart, for example:

- converting "Trade amount" to ten-thousands;
- each asset class's share of the total trade amount;
- a running total by month, or a comparison with the previous month;
- ranking the results, or labelling rows by a condition (large / normal).

> [!WARNING]
> If several charts need the same definition (for example a standard "net value" formula), ask the model author to add it to the semantic model as a metric instead of writing it in every chart. A table calculation lives in one chart only: define it in ten charts and you have to change it ten times — and sooner or later the ten copies disagree.

### How this differs from custom metrics and semantic-model metrics

|                          | Table calculation                                                                | Custom metric                                                                               | Semantic-model metric           |
| ------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------- |
| Where it is computed     | On the rows of the query results                                                 | Re-aggregated over the detail data                                                          | Aggregated over the detail data |
| What it can reference    | Columns already in the results, including other table calculations               | Dimensions and metrics in the view                                                          | Fields in the model             |
| Good for                 | Shares, ranks, running totals, period-over-period, conversions, condition labels | A different aggregation (for example sum → distinct count), or an aggregation with a filter | A definition shared by everyone |
| Maintained by            | Whoever edits this chart                                                         | Whoever edits this chart                                                                    | The model author                |
| Reusable in other charts | No                                                                               | No                                                                                          | Yes                             |

## Creating a table calculation

There are two kinds: **quick calculations** generate the five most common ones in one click; **custom table calculations** let you write your own formula or SQL. Both can only be created while editing (click "Edit chart" on a saved chart, or work directly in the Explore page); in view mode you can only read the results.

### Quick calculations

1. Run the query and expand the "Results" card.
2. Open the "…" menu in the header of the **metric** column you want to calculate on, and pick an item under "Add quick calculation".
3. A new column appears at the right of the results table.

| Quick calculation            | What it computes                        | Notes                                                                                                                            |
| ---------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Percent change from previous | this row ÷ previous row − 1             | The "previous row" is the row directly **above** in the current sort order; the first row has no previous row, so it is empty    |
| Percent of previous value    | this row ÷ previous row                 | Same as above                                                                                                                    |
| Percent of column total      | this row ÷ the sum of the column        | The total only covers the rows in the current results, so filters and the row limit affect it                                    |
| Rank in column               | the position within the column          | Ranked **from smallest to largest**: the smallest value is rank 1; tied rows share a rank and the next rank is skipped (1, 1, 3) |
| Running total                | sum from the first row down to this row | Accumulates in the current sort order of the results table                                                                       |

Notes:

- "Percent change from previous", "Percent of previous value" and "Running total" depend on the sort order. Sort the results first (for example by month, ascending), then add the quick calculation. With no sort they follow the original order of the result rows. Rows with the same sort key (say, buy and sell in the same month) keep the order in which they appear in the table.
- When the table is sorted by time **descending** (newest on top), the "previous row" is the row above — the newer period, not the earlier one. To compare with the earlier period, sort the table by time ascending.
- Percentage results are shown as percentages with 2 decimals; the running total keeps 2 decimals.
- Except for "Rank in column", the other four only appear in the menu of numeric metrics (sum, count, average and so on); "Rank in column" works for any metric type.

### Custom table calculations

1. Click "Table calculation" at the top right of the "Results" card.
2. Choose how to write it: **Formula** (the default), or click "Use SQL instead" at the top right to switch to **SQL**.
3. Enter a name, pick the result format, and click "Create formula" ("Create SQL calculation" in SQL mode).

#### Formula

A formula starts with `=` and reads like a spreadsheet formula:

```formula
=@Amount / 10000
=IF(@Amount > 100000000, "large", "normal")
=@Fee / @Amount
=RUNNING_TOTAL(@Amount)
=@Amount / SUM(@Amount)
=CASE WHEN @Amount > 100000000 AND @Fee > 0 THEN "watch" ELSE "ok" END
```

- Type `@` to pick a field, `#` to pick a function. "Need help?" at the bottom left of the editor opens the function reference, and hovering over "N fields available" shows every field you can reference.
- You can only reference fields that are **already selected in the results**: dimensions, metrics and other table calculations. A field that is not in the results cannot be found in the formula.
- Operators: `+ - * / ^ %`; comparisons: `= <> < <= > >=`. Put text in quotes — `"large"` and `'large'` both work.
- Use `NOT(...)` to negate. To combine conditions, use `AND` / `OR` inside `CASE WHEN` (see the last example above), or nest `IF` calls.
- All functions are listed in the [formula function reference](explore/formula-functions).

> [!NOTE]
> Division in formulas is **exact decimal** arithmetic, kept to 12 decimal places (truncated, not rounded), so the trailing digits of an amount are not lost the way they are with floating-point numbers. Averages (`AVG`, `AVERAGE`) are likewise computed exactly as "sum ÷ count".

#### SQL

In SQL mode you write one **SQL expression** (not a full query) and reference fields from the results as `${view_name.field_name}`:

```sql
${asset_view.book_value} / 10000
```

- The expression runs over the rows of this result and can only see the columns already in it. Only a single expression is allowed: no full queries, and no file access.
- People without permission to write SQL can view existing SQL table calculations but cannot create or change them.
- **`/` and `AVG` that you write yourself in SQL are floating-point calculations**, so the trailing digits of an amount may be off. For exact division and averages, use a formula.

### Setting the format

When creating, pick the result type under "Format" (number, currency, percent, bytes, custom) and the decimal places. The format only affects display, not the computed value.

### Editing or deleting

In the results table, open the menu in the header of the table-calculation column and choose "Edit calculation" to change it, or "Remove" to delete it. Like the rest of the chart configuration, a table calculation is only kept after you click "Save changes"; if you leave the page without saving you are warned about the unsaved changes.

## How table calculations run, and their limits

- A table calculation runs **after the query returns**, over those result rows; it does not query the database again. So it can only see the rows in the results: rows removed by filters or beyond the row limit are not part of it.
- **Row limit.** If the results were truncated by the row limit, calculations that need the whole column (totals, shares, ranks, running totals, previous row, SQL table calculations…) fail with an error — "The result exceeds the row limit; whole-column calculations are not reliable. Add a filter or raise the row limit" — instead of returning a wrong number. Row-by-row calculations (for example `=@Amount / 10000`) are not affected.
- A table calculation can reference other table calculations and they are computed in dependency order; two table calculations that reference each other produce an error.
- A single calculation runs for at most 30 seconds, after which you get a "table calculation timed out" error.
- You can sort by a table calculation and filter on it. Once a filter is applied to a table calculation, the totals row of the results table is unavailable.

> [!NOTE]
> **Totals row.** The totals row of the results table currently only summarizes metric columns and does **not compute table-calculation columns** (their cells stay empty). The options in the "Totals" dropdown when creating a table calculation (apply the calculation to the totals / sum of the row values / no totals) currently have no effect. If you need a total, write the calculation into a semantic-model metric instead.

## Functions available in formulas

For the seven function categories — aggregate, logic, math, text, date, window and null handling — with each function's arguments and examples, see the [formula function reference](explore/formula-functions).
