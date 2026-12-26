---
name: wordcraft
description: 改用户的 Word 文档（docx）：用 WordCraft 的官方命令替换文字、加段落和标题、套样式、加表格、批注和修订。要 office_propose 一份 docx 之前读它。
---
# 文档（WordCraft）怎么改

文档的改动写成 WordCraft 的官方命令：`office_propose` 的 `changes` 每一条是 `{"command": "命令", "params": {参数}}`，按顺序执行。
命令和参数照抄 `office_commands(format="docx", search="关键词")` 查到的；清单外、不允许的命令会被打回。用户批准后由服务端的官方命令行在最新一版上执行。

## 先知道的几件事

- WordCraft 像人在 Word 里打字：**先把光标放到位置、或者选中一段文字，再输入或设格式**。
  定位最稳的是按文字找：`select.text {"text": "原文里的一句话"}`（同一句出现多次加 `"occurrence": 2`）；
  之后 `text.insert` 会把选中的换掉，`caret.end` / `caret.home` 移到这一行的末尾 / 开头，`caret.docEnd` 到文档末尾。
- 整篇替换某个词用 `edit.replaceAll {"text": "旧", "with": "新"}`。
- 新段落：先到位置，`text.newParagraph` 再 `text.insert`；套样式 `para.style {"style": "Heading 1"}`（`Normal`、`Heading 1`…`Heading 3`、`Title`，或文档里已有的样式名）。
- 用户要“修订模式 / 留痕”时，先 `review.trackChanges {"value": true}`，之后的改动都记成修订（Word 里能逐条接受或拒绝），作者记为 AI。
- 结论里的数要来自 cube_query 的结果，写明出处。参数里没写的键会被忽略、不报错，键名照清单写。

## 常用写法

```json
[
  {"command": "edit.replaceAll", "params": {"text": "Summary", "with": "摘要"}},
  {"command": "select.text", "params": {"text": "Summarise the findings in two or three sentences."}},
  {"command": "text.insert", "params": {"text": "本季度收入同比增长 5.6%。"}},
  {"command": "select.text", "params": {"text": "Background"}},
  {"command": "caret.end"},
  {"command": "text.newParagraph"},
  {"command": "text.insert", "params": {"text": "新的一段"}},
  {"command": "para.style", "params": {"style": "Normal"}},
  {"command": "select.paragraph"},
  {"command": "format.bold", "params": {"value": true}},
  {"command": "review.newComment", "params": {"text": "请核对口径"}}
]
```

插一张表（表头加粗）：`insert.table` 之后光标在第一格，**逐格写、用 `text.tab` 到下一格**（到行尾自动换到下一行的第一格）：

```json
[
  {"command": "caret.docEnd"},
  {"command": "text.newParagraph"},
  {"command": "insert.table", "params": {"rows": 3, "cols": 2, "style": "Table Grid"}},
  {"command": "text.insert", "params": {"text": "区域"}},
  {"command": "text.tab"},
  {"command": "text.insert", "params": {"text": "净销售收入"}},
  {"command": "table.selectRow"},
  {"command": "format.bold", "params": {"value": true}},
  {"command": "caret.end"},
  {"command": "text.tab"},
  {"command": "text.insert", "params": {"text": "华东"}},
  {"command": "text.tab"},
  {"command": "text.insert", "params": {"text": "969,338.86"}},
  {"command": "text.tab"},
  {"command": "text.insert", "params": {"text": "华北"}},
  {"command": "text.tab"},
  {"command": "text.insert", "params": {"text": "1,178,230.36"}}
]
```

- 表格的行数 = 表头 + 数据行数，一开始就建够；**不要用 `caret.down` / `caret.right` 换格**（`caret.down` 留在同一列、`caret.right` 只挪一个字，写出来的数会错行）。
  要加行：`table.insertRowBelow`。
- 删掉选中的内容：`select.text` 之后 `text.delete`；整段 `select.paragraph` 再 `text.delete`。
- 字号、颜色：`format.size {"size": 14}`、`format.color {"color": "C00000"}`（不带 #）；对齐 `para.align {"value": "center"}`。

## 不能做的

打开、保存、导出、打印（`file.*`）、宏（`tools.*`）、邮件合并（`mailings.*`）、模板、语言包、朗读、内容控件、
读本地文件或网址（插图片、`insert.link`、`insert.textFromFile`、`insert.object`、比较 / 合并文档）、换到另一份文档。插图片暂时不支持。

<!-- craft:commands -->

能用的命令（按前缀分组；参数用 `office_commands(format, search)` 查）：

- `arrange.*`：`arrange.rotate`、`arrange.rotation`、`arrange.wrap`、`arrange.wrapText`、`arrange.moveWithText`、`arrange.position`、`arrange.bringForward`、`arrange.sendBackward`、`arrange.align`、`arrange.selectionPane`、`arrange.bounds`、`arrange.copyTo` 等 15 条
- `canvas.*`：`canvas.fit`、`canvas.expand`、`canvas.scale`、`canvas.member`
- `caret.*`：`caret.left`、`caret.right`、`caret.up`、`caret.down`、`caret.wordLeft`、`caret.wordRight`、`caret.home`、`caret.end`、`caret.paraUp`、`caret.paraDown`、`caret.docStart`、`caret.docEnd` 等 16 条
- `chart.*`：`chart.type`、`chart.editData`、`chart.title`、`chart.legend`、`chart.dataLabels`
- `design.*`：`design.theme`、`design.themeFonts`、`design.themeColors`、`design.styleSet`、`design.paragraphSpacing`、`design.scaleFontSizes`、`design.watermark`、`design.pageColor`、`design.pageBorders`、`design.setDefault`、`design.themes`、`design.effects`
- `document.*`：`document.inspect`、`document.text`、`document.paragraph`、`document.selection`、`document.layout`、`document.setText`
- `draw.*`：`draw.select`、`draw.lasso`、`draw.lassoMove`、`draw.lassoDelete`、`draw.lassoColor`、`draw.eraser`、`draw.pen`、`draw.pencil`、`draw.highlighter`、`draw.addPen`、`draw.removePen`、`draw.stroke` 等 16 条
- `edit.*`：`edit.undo`、`edit.undoTo`、`edit.undoHistory`、`edit.redo`、`edit.cut`、`edit.copy`、`edit.spike`、`edit.insertSpike`、`edit.paste`、`edit.pasteText`、`edit.pasteMerge`、`edit.clipboardPane` 等 31 条
- `equation.*`：`equation.edit`、`equation.exit`、`equation.type`、`equation.insertStructure`、`equation.insertSymbol`、`equation.move`、`equation.backspace`、`equation.delete`、`equation.deleteSurrounding`、`equation.enter`、`equation.convert`、`equation.inputFormat` 等 21 条
- `fields.*`：`fields.toggleCode`、`fields.setCode`、`fields.unlink`、`fields.lock`、`fields.unlock`、`fields.next`、`fields.previous`、`fields.selected`
- `font.*`：`font.list`、`font.missing`
- `format.*`：`format.bold`、`format.italic`、`format.underline`、`format.doubleUnderline`、`format.wordUnderline`、`format.strikethrough`、`format.border`、`format.doubleStrikethrough`、`format.subscript`、`format.superscript`、`format.allCaps`、`format.smallCaps` 等 41 条
- `hf.*`：`hf.next`、`hf.previous`、`hf.position`
- `insert.*`：`insert.pageBreak`、`insert.blankPage`、`insert.coverPage`、`insert.table`、`insert.icon`、`insert.shape`、`insert.textBox`、`insert.removeLink`、`insert.bookmark`、`insert.deleteBookmark`、`insert.header`、`insert.footer` 等 38 条
- `layout.*`：`layout.margins`、`layout.orientation`、`layout.size`、`layout.columns`、`layout.break`、`layout.lineNumbers`、`layout.hyphenation`、`layout.manualHyphenation`、`layout.fitOnePage`、`layout.pageSetup`、`layout.verticalAlign`、`layout.sectionRtl` 等 19 条
- `list.*`：`list.define`、`list.get`、`list.multilevelPreset`
- `outline.*`：`outline.promoteToHeading1`、`outline.promote`、`outline.demote`、`outline.demoteToBody`、`outline.level`、`outline.moveUp`、`outline.moveDown`、`outline.expand`、`outline.collapse`、`outline.toggle`、`outline.selectSubtree`、`outline.showLevel` 等 26 条
- `para.*`：`para.alignLeft`、`para.alignCenter`、`para.alignRight`、`para.justify`、`para.distribute`、`para.align`、`para.rtl`、`para.ltr`、`para.indent`、`para.outdent`、`para.hangingIndent`、`para.removeHanging` 等 59 条
- `picture.*`：`picture.size`、`picture.crop`、`picture.altText`、`picture.corrections`、`picture.color`、`picture.iconColor`、`picture.effects`、`picture.transparency`、`picture.removeBackground`、`picture.compress`、`picture.reset`、`picture.style` 等 13 条
- `references.*`：`references.toc`、`references.updateToc`、`references.removeToc`、`references.addText`、`references.footnote`、`references.endnote`、`references.convertNotes`、`references.nextFootnote`、`references.notes`、`references.caption`、`references.updateFields`、`references.citation` 等 24 条
- `review.*`：`review.newComment`、`review.reply`、`review.editComment`、`review.deleteComment`、`review.resolveComment`、`review.nextComment`、`review.previousComment`、`review.comments`、`review.trackChanges`、`review.acceptAll`、`review.rejectAll`、`review.accept` 等 32 条
- `select.*`：`select.all`、`select.range`、`select.word`、`select.sentence`、`select.paragraph`、`select.dragUnit`、`select.line`、`select.text`、`select.collapse`、`select.column`、`select.addObject`、`select.objects` 等 15 条
- `shape.*`：`shape.outline`、`shape.effects`、`shape.change`、`shape.textDirection`、`shape.alignText`、`shape.breakLink`、`shape.fill`、`shape.connect`
- `smartArt.*`：`smartArt.items`、`smartArt.textPane`、`smartArt.addShape`、`smartArt.promote`、`smartArt.demote`、`smartArt.layout`、`smartArt.colors`、`smartArt.itemColor`、`smartArt.reset`
- `styles.*`：`styles.create`、`styles.modify`、`styles.updateToMatch`、`styles.delete`、`styles.manage`、`styles.setVisibility`、`styles.list`、`styles.pane`、`styles.apply`、`styles.addToGallery`、`styles.inspector`、`styles.inspect` 等 14 条
- `table.*`：`table.viewGridlines`、`table.insertRowAbove`、`table.insertRowBelow`、`table.insertColumnLeft`、`table.insertColumnRight`、`table.deleteRow`、`table.deleteColumn`、`table.deleteTable`、`table.deleteCells`、`table.merge`、`table.split`、`table.splitTable` 等 48 条
- `text.*`：`text.insert`、`text.newParagraph`、`text.lineBreak`、`text.pageBreak`、`text.columnBreak`、`text.tab`、`text.backTab`、`text.insertTab`、`text.backspace`、`text.delete`、`text.deleteWordBack`、`text.deleteSentenceBack` 等 24 条
- `view.*`：`view.marks`、`view.printLayout`、`view.webLayout`、`view.draft`、`view.outline`、`view.readMode`、`view.readColumnWidth`、`view.readTextSize`、`view.readLineSpacing`、`view.readPageColor`、`view.paperColor`、`view.hideWhiteSpace` 等 39 条
- `wordArt.*`：`wordArt.style`、`wordArt.textFill`、`wordArt.textOutline`、`wordArt.transform`

<!-- /craft:commands -->
