



shuzi.components.register("pareto@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.x, props.y]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var values = rows.map(function (row) {
        return Math.max(0, Number(row[props.y]) || 0);
      });
      var total = 0;
      for (var i = 0; i < values.length; i++) total += values[i];
      var running = 0;
      var shares = values.map(function (value) {
        running += value;
        return total ? running / total : 0;
      });
      var right = kit.shareAxis();
      right.splitLine = { show: false };
      chart.setOption(
        {
          color: [kit.colors[0], kit.colors[2]],
          grid: kit.grid(2),
          legend: kit.legend(2),
          tooltip: kit.tipBox("axis", function (items) {
            var at = items[0].dataIndex;
            return kit.tip(items[0].axisValueLabel, [
              [kit.colors[0], kit.label(props.y), kit.full(rows[at][props.y])],
              [kit.colors[2], "累计占比", kit.ratio(shares[at])],
            ]);
          }),
          xAxis: kit.categoryAxis(
            rows.map(function (row) {
              return String(row[props.x]);
            }),
            true,
          ),
          yAxis: [kit.valueAxis(), right],
          series: [
            { name: kit.label(props.y), type: "bar", barMaxWidth: 28, itemStyle: { borderRadius: [kit.barRadius, kit.barRadius, 0, 0] }, label: kit.labels("top"), data: values },
            { name: "累计占比", type: "line", yAxisIndex: 1, symbolSize: 6, smooth: kit.line.smooth, lineStyle: { width: kit.line.width }, data: shares },
          ],
        },
        true,
      );
      api.note("累计占比按图上这 " + rows.length + " 项算");
      kit.pickable(chart, function (index) {
        return rows[index][props["filter-field"] || props.x];
      });
    },
  };
});
