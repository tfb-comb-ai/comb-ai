



shuzi.components.register("radar@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var measures = props.y || [];
      if (measures.length < 3) throw new Error("雷达图至少要三个度量（data-y）");
      var kit = api.charts(info);
      kit.need(rows, [props.name].concat(measures));
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var shown = rows.slice(0, 8);
      var legend = kit.legend(shown.length);
      var hasLegend = kit.legendShown(shown.length);
      chart.setOption(
        {
          color: kit.colors,
          legend: legend,
          tooltip: kit.tipBox("item", function (item) {
            return kit.tip(
              item.name,
              measures.map(function (measure, index) {
                return [item.color, kit.label(measure), kit.full(shown[item.dataIndex][measure])];
              }),
            );
          }),
          radar: {
            radius: hasLegend ? "62%" : "70%",
            center: kit.center(shown.length),
            axisName: { color: kit.muted, fontSize: 12 },
            axisLine: { lineStyle: { color: kit.border } },
            splitLine: { lineStyle: { color: kit.border } },
            splitArea: { show: false },
            indicator: measures.map(function (measure) {
              var top = 0;
              for (var i = 0; i < shown.length; i++) top = Math.max(top, Number(shown[i][measure]) || 0);
              return { name: kit.label(measure), max: top ? top * 1.1 : 1 };
            }),
          },
          series: [
            {
              type: "radar",
              symbolSize: 4,
              areaStyle: { opacity: kit.area * 0.4 },
              lineStyle: { width: kit.line.width },
              data: shown.map(function (row) {
                return {
                  name: String(row[props.name]),
                  value: measures.map(function (measure) {
                    return Number(row[measure]) || 0;
                  }),
                };
              }),
            },
          ],
        },
        true,
      );
      api.note(rows.length > shown.length ? "只画了前 8 个（查询返回了 " + rows.length + " 个）" : "");
    },
  };
});
