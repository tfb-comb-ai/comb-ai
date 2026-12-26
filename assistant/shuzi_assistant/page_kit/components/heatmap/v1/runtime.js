



shuzi.components.register("heatmap@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.x, props.y, props.value]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var xs = [];
      var ys = [];
      var low = Infinity;
      var high = -Infinity;
      var cells = rows.map(function (row) {
        var x = String(row[props.x]);
        var y = String(row[props.y]);
        if (xs.indexOf(x) < 0) xs.push(x);
        if (ys.indexOf(y) < 0) ys.push(y);
        var value = Number(row[props.value]) || 0;
        low = Math.min(low, value);
        high = Math.max(high, value);
        return { value: [xs.indexOf(x), ys.indexOf(y), value], row: row };
      });
      var xAxis = kit.categoryAxis(xs, true);
      var yAxis = kit.categoryAxis(ys, true);
      yAxis.inverse = true;
      chart.setOption(
        {
          grid: { left: 4, right: 12, top: 8, bottom: 8, containLabel: true },
          tooltip: kit.tipBox("item", function (item) {
            return kit.tip(api.timeLabels(ys)[item.value[1]] + " · " + api.timeLabels(xs)[item.value[0]], [
              [kit.colors[0], kit.label(props.value), kit.full(item.value[2])],
            ]);
          }),
          xAxis: xAxis,
          yAxis: yAxis,
          visualMap: { show: false, min: low, max: high === low ? low + 1 : high, dimension: 2, inRange: { color: [kit.colors[0]], colorAlpha: [0.1, 1] } },
          series: [
            {
              type: "heatmap",
              data: cells,
              itemStyle: { borderColor: kit.surface, borderWidth: 2, borderRadius: 4 },
              emphasis: { itemStyle: { borderColor: kit.text, borderWidth: 1 } },
              label: {
                show: props.labels === true,
                fontSize: 11,
                color: kit.text,
                formatter: function (item) {
                  return kit.short(item.value[2]);
                },
              },
            },
          ],
        },
        true,
      );
      kit.pickable(chart, function (index, event) {
        var row = event.data && event.data.row;
        return row ? row[props["filter-field"] || props.x] : null;
      });
    },
  };
});
