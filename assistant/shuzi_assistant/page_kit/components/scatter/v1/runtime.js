


shuzi.components.register("scatter@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.x, props.y, props.name, props.size, props.group]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var howX = props["x-format"] || "number";
      var largest = 0;
      if (props.size) for (var i = 0; i < rows.length; i++) largest = Math.max(largest, Number(rows[i][props.size]) || 0);
      var names = [];
      var groups = {};
      for (var r = 0; r < rows.length; r++) {
        var group = props.group ? String(rows[r][props.group]) : "";
        if (!groups[group]) {
          if (names.length >= 8) throw new Error("分组多于八个：换一个取值少的维度，或者不分组");
          groups[group] = [];
          names.push(group);
        }
        groups[group].push({
          name: String(rows[r][props.name]),
          value: [Number(rows[r][props.x]), Number(rows[r][props.y]), props.size ? Number(rows[r][props.size]) || 0 : 0],
          row: rows[r],
        });
      }
      var xAxis = kit.valueAxis(howX);
      delete xAxis.min;
      delete xAxis.max;
      xAxis.scale = true;
      xAxis.name = kit.label(props.x);
      xAxis.nameLocation = "end";
      xAxis.nameGap = 6;
      xAxis.nameTextStyle = { color: kit.muted, fontSize: 11, align: "right", verticalAlign: "bottom", padding: [0, 0, 6, 0] };
      var yAxis = kit.valueAxis();
      yAxis.scale = true;
      chart.setOption(
        {
          color: kit.colors,
          grid: kit.grid(props.group ? names.length : 1),
          legend: kit.legend(props.group ? names.length : 1),
          tooltip: kit.tipBox("item", function (item) {
            var lines = [
              [item.color, kit.label(props.x), kit.full(item.value[0], howX)],
              [item.color, kit.label(props.y), kit.full(item.value[1])],
            ];
            if (props.size) lines.push(["", kit.label(props.size), kit.full(item.value[2], "number")]);
            return kit.tip(item.name, lines);
          }),
          xAxis: xAxis,
          yAxis: yAxis,
          series: names.map(function (name) {
            return {
              name: name || kit.label(props.y),
              type: "scatter",
              itemStyle: { opacity: 0.78 },
              emphasis: { focus: "series" },
              symbolSize: function (value) {
                return props.size && largest ? 8 + 32 * Math.sqrt(Math.max(0, value[2]) / largest) : 11;
              },
              data: groups[name],
            };
          }),
        },
        true,
      );
      kit.pickable(chart, function (index, event) {
        var row = event.data && event.data.row;
        return row ? row[props["filter-field"] || props.name] : null;
      });
    },
  };
});
