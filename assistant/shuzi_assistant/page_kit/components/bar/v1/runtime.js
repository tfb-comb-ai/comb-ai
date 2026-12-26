



shuzi.components.register("bar@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var measures = props.y || [];
      if (!measures.length) throw new Error("没有写要画哪些度量（data-y）");
      if (!(props.x in rows[0])) throw new Error("查询结果里没有 " + props.x);
      for (var m = 0; m < measures.length; m++)
        if (!(measures[m] in rows[0])) throw new Error("查询结果里没有 " + measures[m]);
      var kit = api.charts(info);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var flat = props.horizontal === true;

      var data = flat ? rows.slice().reverse() : rows;
      var category = kit.categoryAxis(
        data.map(function (row) {
          return String(row[props.x]);
        }),
        true,
      );
      var value = kit.valueAxis();
      var r = kit.barRadius;

      var mark = -1;
      var how = props.highlight || "none";
      if (how === "last") mark = data.length - 1;
      else if (how === "max" || how === "min")
        for (var h = 0; h < data.length; h++) {
          var v = Number(data[h][measures[0]]);
          if (!isFinite(v)) continue;
          if (mark < 0 || (how === "max" ? v > Number(data[mark][measures[0]]) : v < Number(data[mark][measures[0]]))) mark = h;
        }
      if (how === "last" && flat) mark = 0;

      var room = function (grid) {
        if (mark < 0) return grid;
        if (flat) grid.right = (typeof grid.right === "number" ? grid.right : 20) + 72;
        else grid.top = (typeof grid.top === "number" ? grid.top : 16) + 22;
        return grid;
      };
      var radius = flat ? [0, r, r, 0] : [r, r, 0, 0];
      chart.setOption(
        {
          color: kit.colors,
          grid: room(kit.grid(measures.length)),
          legend: kit.legend(measures.length),
          tooltip: kit.tooltip("axis"),
          xAxis: flat ? value : category,
          yAxis: flat ? category : value,
          series: measures.map(function (measure, index) {
            var last = index === measures.length - 1;
            return {
              name: kit.label(measure),
              type: "bar",
              stack: props.stacked === true ? "all" : undefined,
              barMaxWidth: 28,

              itemStyle: { borderRadius: props.stacked === true && !last ? 0 : radius },
              emphasis: { focus: "series" },
              label: kit.labels(flat ? "right" : "top"),
              data: data.map(function (row, at) {
                var n = Number(row[measure]);
                if (mark < 0) return n;
                if (at !== mark) return { value: n, itemStyle: { opacity: 0.32 } };
                return {
                  value: n,
                  label:
                    index === 0
                      ? {
                          show: true,
                          position: flat ? "right" : "top",
                          padding: [3, 6],
                          borderRadius: 4,
                          color: kit.surface,
                          backgroundColor: kit.text,
                          fontSize: 11,
                          formatter: (function (text) {
                            return function () {
                              return text;
                            };
                          })(String(row[props.x]) + " " + kit.short(row[measure])),
                        }
                      : undefined,
                };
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
