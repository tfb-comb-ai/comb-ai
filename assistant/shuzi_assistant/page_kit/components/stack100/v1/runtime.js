



shuzi.components.register("stack100@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var measures = props.y || [];
      if (measures.length < 2) throw new Error("百分比堆叠至少要两个度量（data-y）");
      var kit = api.charts(info);
      kit.need(rows, [props.x].concat(measures));
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var flat = props.horizontal === true;
      var data = flat ? rows.slice().reverse() : rows;
      var part = function (row, measure) {
        return Math.max(0, Number(row[measure]) || 0);
      };
      var totals = data.map(function (row) {
        var total = 0;
        for (var m = 0; m < measures.length; m++) total += part(row, measures[m]);
        return total;
      });
      var category = kit.categoryAxis(
        data.map(function (row) {
          return String(row[props.x]);
        }),
        true,
      );
      var value = kit.shareAxis();
      chart.setOption(
        {
          color: kit.colors,
          grid: kit.grid(measures.length),
          legend: kit.legend(measures.length),
          tooltip: kit.tipBox("axis", function (items) {
            var at = items[0].dataIndex;
            return kit.tip(
              items[0].axisValueLabel,
              items.map(function (item) {
                var raw = data[at][measures[item.seriesIndex]];
                return [item.color, item.seriesName, kit.full(raw) + " · " + kit.ratio(item.value)];
              }),
            );
          }),
          xAxis: flat ? value : category,
          yAxis: flat ? category : value,
          series: measures.map(function (measure) {
            return {
              name: kit.label(measure),
              type: "bar",
              stack: "all",
              barMaxWidth: 48,
              emphasis: { focus: "series" },
              label: {
                show: props.labels === true,
                position: "inside",
                fontSize: 11,
                color: kit.surface,
                formatter: function (item) {

                  return item.value >= 0.06 ? Math.round(item.value * 100) + "%" : "";
                },
              },
              data: data.map(function (row, index) {
                return totals[index] ? part(row, measure) / totals[index] : 0;
              }),
            };
          }),
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return data[index][props["filter-field"] || props.x];
      });
    },
  };
});
