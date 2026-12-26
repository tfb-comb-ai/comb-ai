





shuzi.components.register("histogram@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  var total = 0;

  function bin(rows, field, count, kit) {
    var values = [];
    for (var i = 0; i < rows.length; i++) {
      var n = Number(rows[i][field]);
      if (rows[i][field] != null && rows[i][field] !== "" && isFinite(n)) values.push(n);
    }
    total = values.length;
    if (!values.length) return [];
    var low = Math.min.apply(null, values);
    var high = Math.max.apply(null, values);
    if (high === low) count = 1;
    var width = (high - low) / count || 1;
    var counts = [];
    for (var b = 0; b < count; b++) counts.push(0);
    for (var v = 0; v < values.length; v++) counts[Math.min(count - 1, Math.floor((values[v] - low) / width))]++;
    var out = [];
    for (var k = 0; k < count; k++)
      out.push({
        __range: kit.short((low + width * k).toFixed(6)) + "–" + kit.short((low + width * (k + 1)).toFixed(6)),
        __count: counts[k],
      });
    return out;
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var x = props.x;
      var y = props.y;
      if (props.value) {
        kit.need(rows, [props.value]);
        api.complete(info);
        rows = bin(rows, props.value, props.bins || 10, kit);
        x = "__range";
        y = "__count";
        api.note("按返回的 " + total + " 个样本在浏览器里分成 " + rows.length + " 个等宽区间");
      } else {
        kit.need(rows, [x, y]);
        api.note("");
      }
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      chart.setOption(
        {
          color: kit.colors,
          grid: kit.grid(1),
          tooltip: kit.tooltip("axis", props.value ? function () { return "integer"; } : null),
          xAxis: kit.categoryAxis(
            rows.map(function (row) {
              return String(row[x]);
            }),
            true,
          ),
          yAxis: kit.valueAxis(),
          series: [
            {
              name: props.value ? "数量" : kit.label(y),
              type: "bar",
              barWidth: "94%",
              itemStyle: { borderRadius: [kit.barRadius, kit.barRadius, 0, 0] },
              label: kit.labels("top"),
              data: rows.map(function (row) {
                return Number(row[y]) || 0;
              }),
            },
          ],
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return props.value ? null : rows[index][props["filter-field"] || x];
      });
    },
  };
});
