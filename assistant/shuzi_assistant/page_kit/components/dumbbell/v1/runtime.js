



shuzi.components.register("dumbbell@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.before, props.after]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var data = rows.slice().reverse();
      var number = function (row, field) {
        return Number(row[field]) || 0;
      };
      var beforeName = props["before-label"] || kit.label(props.before);
      var afterName = props["after-label"] || kit.label(props.after);
      var xAxis = kit.valueAxis();
      xAxis.scale = true;
      var point = function (name, field, color) {
        return {
          name: name,
          type: "scatter",
          symbolSize: 12,
          itemStyle: { color: color },
          z: 3,
          data: data.map(function (row) {
            return number(row, field);
          }),
        };
      };
      chart.setOption(
        {
          grid: kit.grid(2),
          legend: kit.legend(2),
          tooltip: kit.tipBox("axis", function (items) {
            var row = data[items[0].dataIndex];
            return kit.tip(items[0].axisValueLabel, [
              [kit.muted, beforeName, kit.full(row[props.before])],
              [kit.colors[0], afterName, kit.full(row[props.after])],
              ["", "变化", kit.full(number(row, props.after) - number(row, props.before))],
            ]);
          }),
          xAxis: xAxis,
          yAxis: kit.categoryAxis(
            data.map(function (row) {
              return String(row[props.name]);
            }),
            true,
          ),
          series: [
            {
              type: "custom",
              silent: true,
              encode: { y: 0, x: [1, 2] },
              data: data.map(function (row, index) {
                return [index, number(row, props.before), number(row, props.after)];
              }),
              renderItem: function (params, view) {
                var from = view.coord([view.value(1), view.value(0)]);
                var to = view.coord([view.value(2), view.value(0)]);
                return { type: "line", shape: { x1: from[0], y1: from[1], x2: to[0], y2: to[1] }, style: { stroke: kit.border, lineWidth: 3 } };
              },
            },
            point(beforeName, props.before, kit.muted),
            point(afterName, props.after, kit.colors[0]),
          ],
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return data[index][props["filter-field"] || props.name];
      });
    },
  };
});
