



shuzi.components.register("donut@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      if (!(props.name in rows[0])) throw new Error("查询结果里没有 " + props.name);
      if (!(props.value in rows[0])) throw new Error("查询结果里没有 " + props.value);
      var kit = api.charts(info);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var total = 0;
      var data = rows.map(function (row) {
        var value = Number(row[props.value]);
        total += value;
        return { name: String(row[props.name]), value: value };
      });
      var legend = kit.legend(2);
      var shown = kit.legendShown(2);
      chart.setOption(
        {
          color: kit.colors,
          legend: legend,
          tooltip: kit.tooltip("item"),
          title: {
            text: kit.short(String(total), null, props.format === "percent" ? null : 0),
            subtext: props["total-label"] || "",
            left: kit.center(2)[0],
            textAlign: "center",
            top: shown && (props.legend === "auto" || props.legend === "bottom") ? "36%" : shown && props.legend === "top" ? "46%" : "40%",
            itemGap: 6,
            textStyle: { color: kit.text, fontSize: 22, fontWeight: 650 },
            subtextStyle: { color: kit.muted, fontSize: 12 },
          },
          series: [
            {
              type: "pie",
              radius: ["58%", "80%"],
              center: kit.center(2),
              padAngle: 2,
              itemStyle: { borderRadius: 6, borderColor: kit.surface, borderWidth: 2 },
              emphasis: { scaleSize: 4 },
              label: {
                show: props.labels === true,
                color: kit.muted,
                fontSize: 11,
                formatter: function (item) {
                  return item.name + " " + item.percent.toFixed(1) + "%";
                },
              },
              data: data,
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
