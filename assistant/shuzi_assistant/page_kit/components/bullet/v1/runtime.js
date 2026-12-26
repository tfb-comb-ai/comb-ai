



shuzi.components.register("bullet@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value, props.target]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var data = rows.slice().reverse();
      var number = function (row, field) {
        return Number(row[field]) || 0;
      };
      chart.setOption(
        {
          grid: kit.grid(1),
          tooltip: kit.tipBox("axis", function (items) {
            var row = data[items[0].dataIndex];
            var target = number(row, props.target);
            var lines = [
              [kit.colors[0], kit.label(props.value), kit.full(row[props.value])],
              [kit.text, kit.label(props.target), kit.full(row[props.target])],
            ];
            if (target) lines.push(["", "达成", kit.ratio(number(row, props.value) / target)]);
            return kit.tip(items[0].axisValueLabel, lines);
          }),
          xAxis: kit.valueAxis(),
          yAxis: kit.categoryAxis(
            data.map(function (row) {
              return String(row[props.name]);
            }),
            true,
          ),
          series: [
            {
              type: "bar",
              barWidth: 12,
              label: kit.labels("right"),
              data: data.map(function (row) {
                var reached = number(row, props.target) > 0 && number(row, props.value) >= number(row, props.target);
                return { value: number(row, props.value), itemStyle: { color: reached ? kit.positive : kit.colors[0], borderRadius: [0, 4, 4, 0] } };
              }),
            },
            {
              type: "scatter",
              symbol: "rect",
              symbolSize: [3, 24],
              itemStyle: { color: kit.text },
              z: 3,
              data: data.map(function (row) {
                return number(row, props.target);
              }),
            },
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
