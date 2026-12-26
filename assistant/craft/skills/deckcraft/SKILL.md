---
name: deckcraft
description: 改用户的 PPT 演示（pptx）：用 DeckCraft 的官方命令改文字、加页、加文本框 / 表格 / 图表、挪位置、改字号颜色、加批注。要 office_propose 一份 pptx 之前读它。
---
# 演示（DeckCraft）怎么改

演示的改动写成 DeckCraft 的官方命令：`office_propose` 的 `changes` 每一条是 `{"command": "命令", "params": {参数}}`，按顺序执行。
命令和参数照抄 `office_commands(format="pptx", search="关键词")` 查到的；清单外、不允许的命令会被打回。用户批准后由服务端的官方命令行在最新一版上执行。

## 先知道的几件事

- 位置和大小用磅，页面是 960×540，`rect` / 框写 `[x, y, 宽, 高]`。
- **页从 0 数**：`slide.go {"index": 0}` 是第 1 页。命令作用在当前页；`slide.new` 插在当前页后面并成为当前页。
- 形状编号：office_read 给的元素编号 `s3-sp72` 里，`72` 就是 DeckCraft 的形状 id（只在它所在的那一页有效，先 `slide.go {"index": 2}`）。
- 加形状的命令（`insert.textBox`、`insert.table`、`insert.chart`、`shape.insert`）会选中新形状；`format.*` 作用在选中的形状或文字上，
  选别的用 `edit.select {"ids": [72]}`。
- 字体：`format.font` 的 `family` 只管西文，中文字体写 `eastAsia`（如 `{"family": "Arial", "eastAsia": "微软雅黑"}`）。
- 页上的数要来自 cube_query 的结果。参数里没写的键会被忽略、不报错，键名照清单写（`describe` 的参数名见 office_commands）。

## 常用写法

```json
[
  {"command": "slide.go", "params": {"index": 0}},
  {"command": "text.set", "params": {"id": 258, "text": "北极光"}},
  {"command": "edit.select", "params": {"ids": [259]}},
  {"command": "format.size", "params": {"size": 24}},
  {"command": "format.color", "params": {"color": "#C00000"}},
  {"command": "shape.setBounds", "params": {"x": 120, "y": 300, "w": 720, "h": 100, "ids": [259]}},
  {"command": "slide.new", "params": {"layout": "titleAndContent", "title": "季度收入", "body": "华东 120\n华北 90"}},
  {"command": "insert.chart", "params": {"type": "column", "rect": [480, 140, 440, 320], "categories": ["华东", "华北"], "series": [{"name": "收入", "values": [120, 90]}]}},
  {"command": "chart.options", "params": {"title": "各区域收入", "dataLabels": true}},
  {"command": "insert.textBox", "params": {"rect": [60, 480, 400, 40], "text": "数据来源：经营看板"}},
  {"command": "text.replace", "params": {"text": "aurora", "with": "极光"}},
  {"command": "comment.add", "params": {"text": "请核对", "id": 258}},
  {"command": "slide.move", "params": {"from": 1, "to": 2}}
]
```

- 图表的标题要另写 `chart.options {"title": …}`（紧跟在 `insert.chart` 后面，作用在刚插的图上），不写的话图上是英文的 “Chart Title”。
- 表格：`insert.table {"rows": 3, "cols": 2, "rect": [60, 140, 400, 120]}`，格子文字 `text.set {"cell": [行, 列], "text": "…"}`（行列从 0 数，作用在刚插的表格上；别的表格带 `"id": 表格 id`）。
- 删页 `slide.delete {"index": 3}`，复制页 `slide.duplicate`，换版式 `slide.layout {"layout": "titleOnly"}`，隐藏 `slide.hide`。
- 删形状：`edit.select {"ids": [72]}` 再 `edit.delete`。

## 不能做的

打开、保存、导出（`file.*`）、放映（`show.*`）、音视频和图片文件（`insert.picture`、`insert.audio`、`insert.video`、`picture.change`）、
超链接和动作（`insert.hyperlink`、`shape.action`）、从别的文件复用页或主题、比较文档、加字体。插图片暂时不支持。

<!-- craft:commands -->

能用的命令（按前缀分组；参数用 `office_commands(format, search)` 查）：

- `animation.*`：`animation.set`、`animation.add`、`animation.remove`、`animation.move`、`animation.timing`、`animation.options`、`animation.clear`、`animation.painter`、`animation.painterApply`、`animation.list`、`animation.get`
- `arrange.*`：`arrange.bringToFront`、`arrange.bringForward`、`arrange.sendBackward`、`arrange.sendToBack`、`arrange.reorder`、`arrange.group`、`arrange.ungroup`、`arrange.regroup`、`arrange.align`、`arrange.distribute`、`arrange.rotateLeft`、`arrange.rotateRight` 等 15 条
- `chart.*`：`chart.type`、`chart.data`、`chart.options`
- `comment.*`：`comment.add`、`comment.reply`、`comment.delete`、`comment.resolve`、`comment.list`、`comment.next`、`comment.prev`
- `design.*`：`design.theme`、`design.themes`、`design.colors`、`design.variant`、`design.variants`、`design.fonts`、`design.effects`、`design.background`、`design.hideBackgroundGraphics`、`design.slideSize`、`design.headerFooter`、`design.ideas` 等 13 条
- `document.*`：`document.inspect`
- `draw.*`：`draw.inkToShape`
- `edit.*`：`edit.undo`、`edit.redo`、`edit.cut`、`edit.copy`、`edit.paste`、`edit.pasteSpecial`、`edit.pasteText`、`edit.duplicate`、`edit.delete`、`edit.selectAll`、`edit.deselect`、`edit.select`
- `font.*`：`font.used`、`font.replace`
- `format.*`：`format.bold`、`format.italic`、`format.underline`、`format.strikethrough`、`format.superscript`、`format.subscript`、`format.font`、`format.size`、`format.grow`、`format.shrink`、`format.color`、`format.textTransparency` 等 47 条
- `guide.*`：`guide.add`、`guide.move`、`guide.delete`、`guide.list`
- `insert.*`：`insert.icon`、`insert.icons`、`insert.textBox`、`insert.table`、`insert.chart`、`insert.wordArt`、`insert.slideNumber`、`insert.dateTime`、`insert.symbol`、`insert.smartArt`、`insert.zoom`
- `master.*`：`master.insertLayout`、`master.renameLayout`、`master.deleteLayout`、`master.insertPlaceholder`、`master.preserve`、`master.placeholders`
- `picture.*`：`picture.crop`、`picture.adjust`、`picture.reset`、`picture.removeBackground`、`picture.style`、`picture.styles`、`picture.recolor`、`picture.recolors`、`picture.transparentColor`、`picture.artisticEffect`、`picture.compress`
- `review.*`：`review.accessibility`、`review.spelling`、`review.spellingChange`、`review.thesaurus`、`review.replaceWord`
- `section.*`：`section.add`、`section.rename`、`section.remove`、`section.removeAll`、`section.move`
- `selection.*`：`selection.select`、`selection.showAll`、`selection.hideAll`
- `shape.*`：`shape.insert`、`shape.presets`、`shape.connect`、`shape.freeform`、`shape.sites`、`shape.move`、`shape.resize`、`shape.setBounds`、`shape.rotate`、`shape.sizePosition`、`shape.flip`、`shape.adjust` 等 36 条
- `slide.*`：`slide.new`、`slide.duplicate`、`slide.delete`、`slide.move`、`slide.go`、`slide.next`、`slide.previous`、`slide.first`、`slide.last`、`slide.selectRange`、`slide.selectSlides`、`slide.hide` 等 18 条
- `smartArt.*`：`smartArt.nodes`、`smartArt.setNodes`、`smartArt.addNode`、`smartArt.removeNode`、`smartArt.promote`、`smartArt.demote`、`smartArt.layout`、`smartArt.fromText`、`smartArt.toText`、`smartArt.toShapes`、`smartArt.style`、`smartArt.colors`
- `table.*`：`table.insertRowAbove`、`table.insertRowBelow`、`table.insertColumnLeft`、`table.insertColumnRight`、`table.deleteRow`、`table.deleteColumn`、`table.merge`、`table.split`、`table.style`、`table.options`、`table.cellFill`、`table.borders` 等 21 条
- `text.*`：`text.edit`、`text.exit`、`text.autocorrect`、`text.insert`、`text.compose`、`text.commit`、`text.delete`、`text.deleteSurrounding`、`text.move`、`text.select`、`text.selectAll`、`text.selectWord` 等 17 条
- `transition.*`：`transition.set`、`transition.options`、`transition.timing`、`transition.applyAll`、`transition.list`

<!-- /craft:commands -->
