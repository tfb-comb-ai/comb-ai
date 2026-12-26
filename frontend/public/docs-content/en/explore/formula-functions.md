Every function available in a table-calculation formula (one that starts with `=`). Function names are case-insensitive and arguments are separated by commas; arguments in square brackets are optional. Reference a field as `@field name` and put text in quotes. To learn how to create a formula, see [Table calculations](explore/table-calculations).

## Operators

| Type                 | Syntax                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------- |
| Arithmetic           | `+` `-` `*` `/` `^` (power) `%` (remainder)                                                 |
| Comparison           | `=` `<>` `<` `<=` `>` `>=`                                                                  |
| Conditions           | `IF(...)`, `CASE WHEN ... THEN ... ELSE ... END`; negate with `NOT(...)`                    |
| Combining conditions | Only inside `CASE WHEN`: `CASE WHEN a > 1 AND b < 5 THEN ... END`; both `AND` and `OR` work |

> [!NOTE]
> Division in formulas is exact decimal arithmetic (12 decimal places, truncated not rounded), and averages are computed exactly as "sum ÷ count". `MOVING_AVG` (moving average) would go through floating point and is **not supported yet**.

## Aggregate

Aggregate functions work over **all rows of this result**, not just the current row.

| Function                  | Description                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `SUM(x)`                  | Sum                                                                                  |
| `AVERAGE(x)`, `AVG(x)`    | Average (sum ÷ number of non-empty values)                                           |
| `COUNT([x])`              | Count: with a field it counts non-empty rows, without an argument it counts all rows |
| `SUMIF(x, condition)`     | Sum only the rows that meet the condition                                            |
| `AVERAGEIF(x, condition)` | Average only the rows that meet the condition                                        |
| `COUNTIF(condition)`      | Count the rows that meet the condition                                               |

## Logic

| Function                      | Description                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| `IF(condition, then[, else])` | Returns `then` when the condition holds, otherwise `else`; empty when `else` is omitted |

## Math

| Function                | Description                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `ABS(x)`                | Absolute value                                                                              |
| `ROUND(x[, places])`    | Round to the given decimal places; to an integer when omitted                               |
| `CEIL(x)`, `CEILING(x)` | Round up to an integer                                                                      |
| `FLOOR(x)`              | Round down to an integer                                                                    |
| `MIN(x[, y])`           | With two arguments, the smaller of the two; with one field, the minimum of the whole column |
| `MAX(x[, y])`           | With two arguments, the larger of the two; with one field, the maximum of the whole column  |

## Text

Positions are counted from 1.

| Function                          | Description                                     |
| --------------------------------- | ----------------------------------------------- |
| `CONCAT(a, b, ...)`               | Join pieces of text                             |
| `LEN(text)`, `LENGTH(text)`       | Length of the text                              |
| `TRIM(text)`                      | Remove leading and trailing whitespace          |
| `LOWER(text)`, `UPPER(text)`      | Convert to lower / upper case                   |
| `LEFT(text, n)`, `RIGHT(text, n)` | The leftmost / rightmost n characters           |
| `REPLACE(text, old, new)`         | Replace every occurrence of `old` with `new`    |
| `SUBSTRING(text, start, length)`  | Extract a substring                             |
| `SPLIT_PART(text, delimiter, n)`  | Split on the delimiter and return the n-th part |
| `STRPOS(text, substring)`         | Position of the substring, 0 if not found       |
| `STARTS_WITH(text, prefix)`       | Whether the text begins with the prefix         |

## Date

Write time units as text: `"day"`, `"week"`, `"month"`, `"quarter"`, `"year"`.

| Function                        | Description                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `TODAY()`                       | Today's date                                                                                     |
| `NOW()`                         | The current timestamp                                                                            |
| `YEAR(d)`, `MONTH(d)`, `DAY(d)` | Extract the year / month / day                                                                   |
| `LAST_DAY(d)`                   | The last day of the month                                                                        |
| `DATE_TRUNC(unit, d)`           | Truncate to the start of a period; the unit is the first argument, e.g. `DATE_TRUNC("month", d)` |
| `DATE_ADD(d, n, unit)`          | Add n units                                                                                      |
| `DATE_SUB(d, n, unit)`          | Subtract n units                                                                                 |
| `DATE_DIFF(a, b, unit)`         | Whole units between two dates by calendar boundary; positive when b is later than a              |

## Null handling

| Function              | Description                       |
| --------------------- | --------------------------------- |
| `COALESCE(a, b, ...)` | The first value that is not empty |
| `ISNULL(x)`           | Whether x is empty                |

## Window

Window functions work in the **current sort order of the results table**; rows with the same sort key keep the order in which they appear in the table. With no sort they follow the original order of the result rows.

| Function                  | Description                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `RUNNING_TOTAL(x)`        | Running total: from the first row down to this row                                    |
| `ROW_NUMBER()`            | Row number                                                                            |
| `LAG(x[, n[, default]])`  | The value n rows above (1 if omitted); the default or empty when there is no such row |
| `LEAD(x[, n[, default]])` | The value n rows below                                                                |
| `RANK()`                  | Rank; tied rows share a rank and the next rank is skipped (1, 1, 3)                   |
| `DENSE_RANK()`            | Rank; tied rows share a rank and the next rank is not skipped (1, 1, 2)               |
| `NTILE(n)`                | Split the rows evenly into n buckets and return the bucket number                     |
| `FIRST(x)`, `LAST(x)`     | The value in the first / last row of the whole result                                 |
| `MOVING_SUM(x, n)`        | Moving sum: n rows back plus the current row, so 2 means the latest 3 rows            |
| `MOVING_AVG(x, n)`        | Moving average: **not supported yet**                                                 |

## Examples

```formula
=ROUND(@Amount / 10000, 2)
=IF(ISNULL(@Fee), 0, @Fee)
=@Amount / SUM(@Amount)
=@Amount - LAG(@Amount)
=MOVING_SUM(@Amount, 2)
=DATE_TRUNC("month", @TradeDate)
=CONCAT(@Category, "-", @Side)
=SUMIF(@Amount, @Side = "buy")
=COALESCE(@Fee, 0) / COUNT()
```
