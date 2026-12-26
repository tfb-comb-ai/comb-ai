



shuzi.components.register("trend@1", function (host, api, body) {
  var frame = api.frame("sz-chart");
  var sub = frame.sub;
  var plot = frame.content;
  var chart = null;


  function timeKey(row, x) {
    if (x in row) return x;
    for (var key in row) if (key.indexOf(x + ".") === 0) return key;
    throw new Error("查询结果里没有 " + x);
  }
  function labels(rows, key) {
    var out = [];
    var months = true;
    for (var i = 0; i < rows.length; i++) {
      var day = String(rows[i][key]).slice(0, 10);
      out.push(day);
      if (!/-01$/.test(day)) months = false;
    }

    if (months && out.length > 1) for (var j = 0; j < out.length; j++) out[j] = out[j].slice(0, 7);
    return out;
  }

  return {
    update: function (rows, props, info) {
      var measures = props.y || [];
      if (!measures.length) throw new Error("没有写要画哪些度量（data-y）");
      for (var m = 0; m < measures.length; m++)
        if (!(measures[m] in rows[0])) throw new Error("查询结果里没有 " + measures[m]);
      var key = timeKey(rows[0], props.x);
      var kit = api.charts(info);
      sub.textContent = props.description || "";
      kit.height(plot);
      if (!chart) chart = api.chart(plot);
      chart.setOption(
        {
          color: kit.colors,
          grid: kit.grid(measures.length),
          legend: kit.legend(measures.length),
          tooltip: kit.tooltip("axis"),
          xAxis: kit.categoryAxis(labels(rows, key), false),
          yAxis: kit.valueAxis(),
          series: measures.map(function (measure, index) {
            var color = kit.colors[index % kit.colors.length];
            return {
              name: kit.label(measure),
              type: "line",
              smooth: kit.line.smooth,
              symbol: "circle",
              symbolSize: 7,
              showSymbol: props.labels === true,
              lineStyle: { width: kit.line.width },

              stack: props.stacked === true ? "total" : undefined,
              emphasis: { focus: "series" },
              label: kit.labels("top"),
              areaStyle:
                props.area === false || kit.area <= 0
                  ? undefined
                  : {
                      color: {
                        type: "linear",
                        x: 0,
                        y: 0,
                        x2: 0,
                        y2: 1,
                        colorStops: [
                          { offset: 0, color: kit.fade(color, kit.area) },
                          { offset: 1, color: kit.fade(color, props.stacked === true ? kit.area : kit.area * 0.08) },
                        ],
                      },
                    },

              data: rows.map(function (row) {
                return Number(row[measure]);
              }),
            };
          }),
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return props["filter-field"] ? rows[index][props["filter-field"]] : rows[index][key];
      });
    },
  };
});
