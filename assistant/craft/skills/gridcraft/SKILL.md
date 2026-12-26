---
name: gridcraft
description: 改用户的 Excel 表格（xlsx）：用 GridCraft 的官方命令写值和公式、设格式、排序筛选、条件格式、建表格和图表、加批注。要 office_propose 一份 xlsx 之前读它。
---
# 表格（GridCraft）怎么改

表格的改动写成 GridCraft 的官方命令：`office_propose` 的 `changes` 每一条是 `{"command": "命令", "params": {参数}}`，
按顺序执行（前一条插了列，后一条就能往新列里写）。命令和参数照抄 `office_commands(format="xlsx", search="关键词")` 查到的；
清单里没有、或者不在允许范围里的命令会被打回。用户批准后由服务端的官方命令行在最新一版上执行，存成新的一版。

## 先知道的几件事

- **命令作用在当前工作表**。多数命令的区域写 `A1:C3`，不带表名；要改别的表先 `sheet.activate {"sheet": "表名"}`。
  `home.insertSheet` 之后新表就成了当前表，回原来的表要再 `sheet.activate`。`range.setValues` 的 `range` 可以带表名（`Sheet1!A1:C3`）。
- 以 `=` 开头的字符串是公式；同比、占比、合计这类由格子算出来的数写成公式，不要自己算好填进去。
- **同一个公式往下填一整列**：只写第一格，再 `edit.autoFill {"source": "D2", "target": "D2:D362"}`（引用会跟着行号走；autoFill 的区域不能带表名）。不要把几百行公式逐个写进 `values`——参数太长会撞输出上限、JSON 也容易写坏。
- 写进去的数来自 cube_query 的结果（原值，不四舍五入、不换算）。写的是查到的数时，这一条带
  `"source": {"query_id": …, "columns": [区域从左到右每一列对应的查询列], "header": 第一行是不是表头}`；
  区域要包含查询的每个维度列。
- **带 source 时不写 `values`，`range` 只写左上角**（如 `Sheet1!A1`）：服务端按用户本人的权限重跑这次查询、
  取全所有行（最多 5000 行，超了会被打回，加筛选或分几块写）填进去，区域按行列数展开；`header: true` 时表头用列的显示名，
  要自己起表头就在 `values` 里只写表头那一行。几百、几千行的数据也是这样写——不用一页页翻着看结果，也不要把数抄进 `values`
  （抄的数要逐行对得上你看到的那段结果，参数又长，容易撞输出上限）。查询里别写比实际行数小的 `limit`（写了就只填前 limit 行）。
- `source` 和 `command`、`params` **并列**（不在 params 里）。代码会把查到的十进制字符串写成数、别的取值存成文字
  （`parse: false`，编码 `00123` 不会变成 123），批准执行后这块区域的来源记进文件：用户能在 Office 页签上「刷新」，
  以后问“这些数来自哪”时 `office_read` 概览的 `sources` 里看得到。
  日期照常用 timeDimensions + granularity 查；source 的 columns 里写结果里的列名（如 `sales_overview.event_date.day`），写进去就是 `2025-10-01`（按月是 `2025-10`）：不要为了改日期格式另加 post 计算列再查一次（那一列也不能当 source 的列）。
  所以查询的列要和写进去的列一一对应：只按时间段筛选、不按月份分行时，`timeDimensions` 不写 `granularity`（结果里就没有时间列，不用为它多查一次）。
- 参数里没写的键会被忽略、不报错，所以键名一定照清单写。命令出错时整次不存，回执里写着第几条、什么原因。

## 常用写法

查到的数写进表格（`query_id` 是 cube_query 结果里的；区域含查询的每个维度列；不写 values，服务端填）：

```jsonc
[
  {"command": "range.setValues",
   "params": {"range": "Sheet1!A1", "values": [["区域", "净销售收入"]]},
   "source": {"query_id": "call_xxx", "columns": ["sales_overview.region", "sales_overview.net_revenue"], "header": true}},
  {"command": "home.bold", "params": {"range": "A1:B1", "on": true}},
  {"command": "home.autofitColumnWidth", "params": {"cols": "A:B"}},
  {"command": "view.freezePanes", "params": {"cell": "A2"}}
]
```

（`values` 里只有表头那一行；不写 `values` 就用列的显示名当表头。查询有几行就填几行，后面命令里的区域照行数写，
比如 2 行数据时数字格式写 `B2:B3`。）自己写几个格子（不是查到的数）照常写满 `values`：

```json
[
  {"command": "range.setValues", "params": {"range": "Sheet1!A1:B2", "values": [["区域", "目标"], ["华东", 1000000]]}},
  {"command": "home.numberFormat", "params": {"range": "B2:B2", "code": "#,##0.00"}}
]
```

设了千分位 / 小数位、或写了长文字之后，最后 `home.autofitColumnWidth` 一下那几列：列太窄时数字显示成 `#######`。

别的常用命令：

```json
[
  {"command": "sheet.activate", "params": {"sheet": "Sheet1"}},
  {"command": "range.setValues", "params": {"range": "D1:D2", "values": [["毛利率"], ["=(B2-C2)/B2"]]}},
  {"command": "edit.autoFill", "params": {"source": "D2", "target": "D2:D3"}},
  {"command": "home.numberFormat", "params": {"range": "D2:D3", "format": "Percentage"}},
  {"command": "home.bold", "params": {"range": "A1:D1", "on": true}},
  {"command": "home.fillColor", "params": {"range": "A1:D1", "color": "#DDEBF7"}},
  {"command": "home.borders", "params": {"range": "A1:D3", "preset": "all", "style": "thin"}},
  {"command": "home.columnWidth", "params": {"cols": "A:D", "width": 90}},
  {"command": "data.sort", "params": {"range": "A1:D3", "header": true, "keys": [{"column": "B", "order": "desc"}]}},
  {"command": "insert.chart", "params": {"range": "A1:B3", "type": "column", "title": "收入", "at": "F2"}},
  {"command": "home.conditionalFormat", "params": {"range": "D2:D3", "rule": {"type": "cellIs", "operator": "lessThan", "value": 0.3, "preset": "lightRedFill"}}},
  {"command": "review.newComment", "params": {"cell": "B2", "text": "来自经营看板"}},
  {"command": "home.insertSheet", "params": {"name": "汇总"}},
  {"command": "insert.table", "params": {"range": "A1:D3", "name": "销售表"}}
]
```

- 插 / 删行列：`home.insertRows {"rows": "3:5"}`、`home.deleteRows`、`home.insertColumns {"cols": "B:B"}`、`home.deleteColumns`；
  隐藏：`home.hideRows` / `home.hideColumns`。合并：`home.mergeCells {"range": "A1:D1"}`。清空：`edit.clearContents {"range": …}`。
- 一个格子：`cell.set {"cell": "B2", "input": "=SUM(B3:B9)"}`。筛选：`data.filter {"range": "A1:D20"}` 再 `data.filterBy`。
- 表格名、工作表名不能长得像格子地址（`T1`、`A2` 都不行）。

## 不能做的

打开、保存、导出、打印（`file.*`）、宏和脚本（`macro.*`、`automate.*`、`python.*`、表单按钮的动作）、
读本地文件或网址（`data.fromTextCsv`、`data.getData`、`insert.picture`、`insert.link`、`pageLayout.background`）、外部连接刷新、
保护工作表 / 工作簿、换窗口。插图片暂时不支持。

<!-- craft:commands -->

能用的命令（按前缀分组；参数用 `office_commands(format, search)` 查）：

- `arrange.*`：`arrange.bringForward`、`arrange.sendBackward`、`arrange.selectionPane`、`arrange.align`、`arrange.group`、`arrange.rotate`
- `cell.*`：`cell.set`、`cell.get`、`cell.toggleCheckbox`
- `chart.*`：`chart.set`、`chart.switchRowColumn`、`chart.delete`、`chart.addElement`、`chart.quickLayout`、`chart.changeColors`、`chart.selectData`、`chart.setValuesRange`、`chart.changeType`、`chart.move`、`chart.formatSelection`、`chart.shapeFill` 等 13 条
- `data.*`：`data.sortAscending`、`data.sortDescending`、`data.sort`、`data.filter`、`data.filterBy`、`data.clearFilter`、`data.reapply`、`data.removeDuplicates`、`data.textToColumns`、`data.validation`、`data.validate`、`data.validationList` 等 38 条
- `document.*`：`document.inspect`
- `draw.*`：`draw.pen`、`draw.eraser`、`draw.lasso`、`draw.stroke`、`draw.inkToShape`
- `edit.*`：`edit.selectAll`、`edit.goTo`、`edit.goToSpecial`、`edit.undo`、`edit.redo`、`edit.copy`、`edit.cut`、`edit.paste`、`edit.pasteSpecial`、`edit.clearClipboard`、`edit.clearAll`、`edit.clearFormats` 等 26 条
- `equation.*`：`equation.edit`
- `formulas.*`：`formulas.autoSum`、`formulas.insertFunction`、`formulas.functions`、`formulas.defineName`、`formulas.deleteName`、`formulas.nameManager`、`formulas.createFromSelection`、`formulas.pasteName`、`formulas.tracePrecedents`、`formulas.traceDependents`、`formulas.traceError`、`formulas.selectPrecedents` 等 32 条
- `history.*`：`history.list`
- `home.*`：`home.bold`、`home.italic`、`home.underline`、`home.doubleUnderline`、`home.strikethrough`、`home.superscript`、`home.subscript`、`home.fontName`、`home.fontSize`、`home.increaseFontSize`、`home.decreaseFontSize`、`home.fontColor` 等 63 条
- `insert.*`：`insert.table`、`insert.chart`、`insert.recommendedCharts`、`insert.chartRecommendations`、`insert.sparkline`、`insert.shape`、`insert.icons`、`insert.textBox`、`insert.symbol`、`insert.equation`、`insert.checkbox`、`insert.pivotTable` 等 15 条
- `object.*`：`object.delete`、`object.move`、`object.setAnchorMode`
- `pageLayout.*`：`pageLayout.orientation`、`pageLayout.size`、`pageLayout.margins`、`pageLayout.printArea`、`pageLayout.printTitles`、`pageLayout.scaleToFit`、`pageLayout.printGridlines`、`pageLayout.printHeadings`、`pageLayout.breaks`、`pageLayout.headerFooter`、`pageLayout.theme`、`pageLayout.themeColors` 等 15 条
- `pivot.*`：`pivot.calculatedField`、`pivot.fields`、`pivot.fieldList`、`pivot.list`、`pivot.addField`、`pivot.removeField`、`pivot.moveField`、`pivot.valueSettings`、`pivot.filter`、`pivot.sort`、`pivot.group`、`pivot.collapse` 等 22 条
- `range.*`：`range.setValues`、`range.fill`、`range.move`
- `review.*`：`review.newNote`、`review.newComment`、`review.replyComment`、`review.resolveComment`、`review.deleteComment`、`review.showNote`、`review.workbookStatistics`、`review.checkAccessibility`、`review.previousComment`、`review.nextComment`、`review.showComments`、`review.showAllNotes` 等 17 条
- `selection.*`：`selection.set`、`selection.move`、`selection.next`、`selection.nextCorner`、`selection.currentRegion`、`selection.row`、`selection.column`、`selection.stats`
- `shape.*`：`shape.setText`
- `sheet.*`：`sheet.moveColumns`、`sheet.rename`、`sheet.move`、`sheet.tabColor`、`sheet.hide`、`sheet.unhide`、`sheet.activate`、`sheet.next`、`sheet.previous`、`sheet.read`
- `slicer.*`：`slicer.toggle`、`slicer.selectAll`、`slicer.clear`、`slicer.delete`
- `table.*`：`table.totalRow`、`table.bandedRows`、`table.bandedColumns`、`table.headerRow`、`table.firstColumn`、`table.lastColumn`、`table.style`、`table.rename`、`table.convertToRange`、`table.totalFunction`、`table.resize`、`table.removeDuplicates` 等 14 条
- `view.*`：`view.freezePanes`、`view.freezeTopRow`、`view.freezeFirstColumn`、`view.unfreezePanes`、`view.gridlines`、`view.headings`、`view.showZeros`、`view.showOutlineSymbols`、`view.showObjects`、`view.showSheetTabs`、`view.showHorizontalScrollBar`、`view.showVerticalScrollBar` 等 23 条

<!-- /craft:commands -->
