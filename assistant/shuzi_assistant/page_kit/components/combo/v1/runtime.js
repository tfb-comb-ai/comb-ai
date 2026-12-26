


shuzi.components.register("combo@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  function keyOf(row, x) {
    if (x in row) return x;
    for (var key in row) if (key.indexOf(x + ".") === 0) return key;
    throw new Error("查询结果里没有 " + x);
  }
  return {
    update: function (rows, props, info) {
      var bars = props.bars || [];
      var lines = props.lines || [];
      if (!bars.length || !lines.length) throw new Error("柱（data-bars）和线（data-lines）都要写");
      var all = bars.concat(lines);
      for (var m = 0; m < all.length; m++) if (!(all[m] in rows[0])) throw new Error("查询结果里没有 " + all[m]);
      var x = keyOf(rows[0], props.x);
      var kit = api.charts(info);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var lineFormat = props["line-format"] || "percent";
      var right = kit.valueAxis(lineFormat);
      right.splitLine = { show: false };
      delete right.min;
      delete right.max;
      var grid = kit.grid(all.length);
      grid.right = 8;
      chart.setOption(
        {
          color: kit.colors,
          grid: grid,
          legend: kit.legend(all.length),
          tooltip: kit.tooltip("axis", function (index) {
            return index >= bars.length ? lineFormat : null;
          }),
          xAxis: kit.categoryAxis(
            rows.map(function (row) {
              var label = String(row[x]);
              return /^\d{4}-\d{2}-\d{2}T/.test(label) ? label.slice(0, 10) : label;
            }),
            true,
          ),
          yAxis: [kit.valueAxis(), right],
          series: bars
            .map(function (measure) {
              return {
                name: kit.label(measure),
                type: "bar",
                barMaxWidth: 28,
                itemStyle: { borderRadius: [kit.barRadius, kit.barRadius, 0, 0] },
                label: kit.labels("top"),
                data: rows.map(function (row) {
                  return Number(row[measure]);
                }),
              };
            })
            .concat(
              lines.map(function (measure) {
                return {
                  name: kit.label(measure),
                  type: "line",
                  yAxisIndex: 1,
                  smooth: kit.line.smooth,
                  symbol: "circle",
                  symbolSize: 7,
                  lineStyle: { width: kit.line.width },
                  label: kit.labels("top", lineFormat),
                  data: rows.map(function (row) {
                    return Number(row[measure]);
                  }),
                };
              }),
            ),
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return rows[index][props["filter-field"] || x];
      });
    },
  };
});
