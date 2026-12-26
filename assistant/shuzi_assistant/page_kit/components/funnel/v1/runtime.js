



shuzi.components.register("funnel@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var values = rows.map(function (row) {
        return Math.max(0, Number(row[props.value]) || 0);
      });
      chart.setOption(
        {
          color: kit.colors,
          tooltip: kit.tipBox("item", function (item) {
            var at = item.dataIndex;
            var lines = [[item.color, kit.label(props.value), kit.full(rows[at][props.value])]];
            if (at > 0 && values[at - 1]) lines.push(["", "相对上一步", kit.ratio(values[at] / values[at - 1])]);
            if (at > 0 && values[0]) lines.push(["", "相对第一步", kit.ratio(values[at] / values[0])]);
            return kit.tip(item.name, lines);
          }),
          series: [
            {
              type: "funnel",
              sort: "none",
              left: "6%",
              right: "6%",
              top: 8,
              bottom: 8,
              gap: 3,
              minSize: "10%",
              itemStyle: { borderColor: kit.surface, borderWidth: 0, borderRadius: 4 },
              label: {
                position: "inside",
                color: kit.surface,
                fontSize: 12,
                formatter: function (item) {
                  return item.name + "  " + kit.short(item.value);
                },
              },
              data: rows.map(function (row, index) {
                return { name: String(row[props.name]), value: values[index] };
              }),
            },
          ],
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return rows[index][props["filter-field"] || props.name];
      });
    },
  };
});
