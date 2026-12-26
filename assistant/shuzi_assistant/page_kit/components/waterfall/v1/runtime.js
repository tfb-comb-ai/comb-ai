



shuzi.components.register("waterfall@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var names = [];
      var spans = [];
      var deltas = [];

      var start = Number(props.start) || 0;
      var repeated = false;

      if (props["start-field"]) {
        kit.need(rows, [props["start-field"]]);
        api.complete(info);
        start = 0;
        var pick = props["start-pick"] === "first" ? Math.min(rows.length, 1) : rows.length;
        for (var s = 0; s < pick; s++) start += Number(rows[s][props["start-field"]]) || 0;

        var first = String(rows[0][props["start-field"]]);
        for (var r = 1; r < rows.length && String(rows[r][props["start-field"]]) === first; r++);
        repeated = pick > 1 && r === rows.length && Number(first) !== 0;
      }
      var running = start;
      var startAt = -1;
      var offset = 0;
      if (start !== 0) {
        startAt = 0;
        offset = 1;
        names.push(props["start-label"] || "期初");
        spans.push([0, 0, start]);
        deltas.push(start);
      }
      for (var i = 0; i < rows.length; i++) {
        var delta = Number(rows[i][props.value]) || 0;
        names.push(String(rows[i][props.name]));
        spans.push([i + offset, running, running + delta]);
        deltas.push(delta);
        running += delta;
      }
      var totalAt = -1;
      if (props["total-label"]) {
        totalAt = names.length;
        names.push(props["total-label"]);
        spans.push([totalAt, 0, running]);
        deltas.push(running);
      }
      var colorOf = function (index) {
        return index === totalAt || index === startAt ? kit.colors[0] : deltas[index] >= 0 ? kit.positive : kit.negative;
      };
      chart.setOption(
        {
          grid: kit.grid(1),
          tooltip: kit.tipBox("item", function (item) {
            var at = item.dataIndex;
            var whole = at === totalAt || at === startAt;
            var lines = [[colorOf(at), whole ? names[at] : deltas[at] >= 0 ? "增加" : "减少", kit.full(deltas[at])]];
            if (!whole) lines.push(["", "累计到这里", kit.full(spans[at][2])]);
            return kit.tip(whole ? "" : names[at], lines);
          }),
          xAxis: kit.categoryAxis(names, true),
          yAxis: kit.valueAxis(),
          series: [
            {
              type: "custom",
              encode: { x: 0, y: [1, 2] },
              data: spans,
              renderItem: function (params, view) {
                var at = view.value(0);
                var from = view.coord([at, view.value(1)]);
                var to = view.coord([at, view.value(2)]);
                var width = Math.min(32, view.size([1, 0])[0] * 0.6);
                var top = Math.min(from[1], to[1]);
                var children = [
                  {
                    type: "rect",
                    shape: { x: from[0] - width / 2, y: top, width: width, height: Math.max(1, Math.abs(from[1] - to[1])), r: 3 },
                    style: { fill: colorOf(at) },
                  },
                ];
                if (props.labels === true)
                  children.push({
                    type: "text",
                    style: { text: kit.short(deltas[at]), x: from[0], y: top - 6, textAlign: "center", textVerticalAlign: "bottom", fill: kit.muted, fontSize: 11 },
                  });
                return { type: "group", children: children };
              },
            },
          ],
        },
        true,
      );
      api.note(
        [
          totalAt >= 0
            ? names[totalAt] + " = " + (startAt >= 0 ? names[startAt] + " + " : "") + "图上 " + rows.length + " 项相加"
            : "",
          repeated
            ? names[0] + " = 各行起点值相加（每行都是 " + first + "）：如果它是总数、不是按项拆开的，期初被放大了 " + rows.length + " 倍（要取一行用 start-pick=first）"
            : "",
        ]
          .filter(Boolean)
          .join("；"),
      );
      kit.pickable(chart, function (index) {
        return index === totalAt || index === startAt ? null : rows[index - offset][props["filter-field"] || props.name];
      });
    },
  };
});
