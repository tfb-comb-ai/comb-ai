





shuzi.components.register("pivot@1", function (host, api) {
  var frame = api.frame("sz-pivot-wrap");
  var SEP = "\u0001";

  function combine(how, cell) {
    if (!cell || !cell.count) return null;
    if (how === "count") return cell.count;
    if (how === "average") return cell.sum / cell.count;
    return cell.sum;
  }

  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var dims = props.rows || [];
      var cols = props.column || [];
      if (!dims.length) throw new Error("没有写作行的维度（data-rows）");
      if (!cols.length) throw new Error("没有写作列的维度（data-column）");
      if (cols.length > 2) throw new Error("作列的维度最多两个");
      kit.need(rows, dims.concat(cols, [props.value]));
      var how = props.aggregate || "none";
      var totals = props.totals === true;
      if (how !== "none" || totals) api.complete(info);
      frame.sub.textContent = props.description || "";
      var columns = [];
      var columnAt = {};
      var lines = [];
      var lineAt = {};
      var top = 0;
      var rowTotals = {};
      var colTotals = {};
      var grand = { sum: 0, count: 0 };
      var add = function (bucket, number) {
        bucket.sum += number;
        bucket.count += 1;
      };
      for (var i = 0; i < rows.length; i++) {
        var path = cols.map(function (dim) {
          return api.timeText(rows[i][dim]);
        });
        var columnKey = path.join(SEP);
        if (columnAt[columnKey] == null) {
          columnAt[columnKey] = columns.length;
          columns.push(path);
        }
        var names = dims.map(function (dim) {
          return api.timeText(rows[i][dim]);
        });
        var key = names.join(SEP);
        if (lineAt[key] == null) {
          lineAt[key] = lines.length;
          lines.push({ key: key, names: names, cells: {} });
        }
        var raw = rows[i][props.value];
        var line = lines[lineAt[key]];
        if (how === "none") {
          line.cells[columnKey] = raw;
        } else {
          var bucket = line.cells[columnKey] || (line.cells[columnKey] = { sum: 0, count: 0 });
          if (raw != null && raw !== "" && isFinite(Number(raw))) add(bucket, Number(raw));
        }
        if (totals && raw != null && raw !== "" && isFinite(Number(raw))) {
          add(rowTotals[key] || (rowTotals[key] = { sum: 0, count: 0 }), Number(raw));
          add(colTotals[columnKey] || (colTotals[columnKey] = { sum: 0, count: 0 }), Number(raw));
          add(grand, Number(raw));
        }
      }
      if (columns.length > 30) throw new Error("列太多（" + columns.length + " 个）：先在查询里把作列的维度筛少一些");

      var valueOf = function (line, columnKey) {
        var cell = line.cells[columnKey];
        if (how === "none") return cell == null || cell === "" ? null : cell;
        var n = combine(how, cell);
        return n == null ? null : n.toFixed(6);
      };
      var totalOf = function (bucket) {
        var n = combine(how === "none" ? "sum" : how, bucket);
        return n == null ? null : n.toFixed(6);
      };
      for (var l = 0; l < lines.length; l++)
        for (var c0 = 0; c0 < columns.length; c0++) {
          var v = valueOf(lines[l], columns[c0].join(SEP));
          if (v != null) top = Math.max(top, Math.abs(Number(v)) || 0);
        }
      var show = function (value) {
        if (value == null) return "";
        return how === "count" ? api.number(value, { format: "integer" }) : kit.short(value);
      };

      var table = document.createElement("table");
      table.className = "sz-table sz-pivot";
      var cell = function (row, tag, text, className) {
        var node = document.createElement(tag);
        node.textContent = text;
        if (className) node.className = className;
        row.appendChild(node);
        return node;
      };
      var thead = table.createTHead();

      var first = cols.length > 1 ? thead.insertRow() : null;
      var head = thead.insertRow();
      var firstLabels = api.timeLabels(
        columns.map(function (path) {
          return path[0];
        }),
      );
      var lastLabels = api.timeLabels(
        columns.map(function (path) {
          return path[path.length - 1];
        }),
      );
      if (first) {
        cell(first, "th", "").colSpan = dims.length;
        for (var g = 0; g < columns.length; ) {
          var span = 1;
          while (g + span < columns.length && columns[g + span][0] === columns[g][0]) span++;
          cell(first, "th", firstLabels[g]).colSpan = span;
          g += span;
        }
        if (totals) cell(first, "th", "");
      }
      for (var d = 0; d < dims.length; d++) cell(head, "th", kit.label(dims[d]));
      for (var c = 0; c < columns.length; c++) cell(head, "th", lastLabels[c], "sz-num");
      if (totals) cell(head, "th", "合计", "sz-num sz-total");
      var body = table.createTBody();
      for (var r = 0; r < lines.length; r++) {
        var row = body.insertRow();
        for (var n = 0; n < lines[r].names.length; n++) cell(row, "th", lines[r].names[n]);
        for (var k = 0; k < columns.length; k++) {
          var value = valueOf(lines[r], columns[k].join(SEP));
          var node = cell(row, "td", show(value), "sz-num");
          if (props.heat === true && top && value != null)
            node.style.background =
              "color-mix(in srgb, var(--sz-accent) " + Math.round(4 + 40 * (Math.abs(Number(value)) / top)) + "%, transparent)";
        }
        if (totals) cell(row, "td", show(totalOf(rowTotals[lines[r].key])), "sz-num sz-total");
      }
      if (totals) {
        var foot = table.createTFoot().insertRow();
        var label = cell(foot, "th", "合计");
        label.colSpan = dims.length;
        for (var t = 0; t < columns.length; t++) cell(foot, "td", show(totalOf(colTotals[columns[t].join(SEP)])), "sz-num");
        cell(foot, "td", show(totalOf(grand)), "sz-num sz-total");
      }
      frame.content.textContent = "";
      frame.content.appendChild(table);
      var said = { none: "每格是查询返回的那一行", sum: "每格是返回的行求和", count: "每格是返回的行数", average: "每格是返回的行求平均" }[how];
      api.note(
        "共 " +
          lines.length +
          " 行 × " +
          columns.length +
          " 列；" +
          said +
          (totals ? "；合计按返回的全部 " + rows.length + " 行" + (how === "none" ? "相加" : "算") : "，不含合计"),
      );
    },
  };
});
