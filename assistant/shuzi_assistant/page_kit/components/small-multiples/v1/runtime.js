



shuzi.components.register("small-multiples@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.facet, props.x, props.y]);
      frame.sub.textContent = props.description || "";
      var facets = [];
      var xs = [];
      var at = {};
      var top = 0;
      for (var i = 0; i < rows.length; i++) {
        var facet = String(rows[i][props.facet]);
        var x = api.timeText(rows[i][props.x]);
        if (facets.indexOf(facet) < 0) facets.push(facet);
        if (xs.indexOf(x) < 0) xs.push(x);
        var value = Number(rows[i][props.y]) || 0;
        at[facet + "\u0001" + x] = value;
        top = Math.max(top, value);
      }
      var total = facets.length;
      facets = facets.slice(0, 12);
      var names = api.timeLabels(xs);
      var columns = Math.max(1, Math.min(6, Math.round(props.columns || 3)));
      var cell = Math.max(120, Math.min(320, props["cell-height"] || 170));
      var lines = Math.ceil(facets.length / columns);
      frame.content.style.height = lines * cell + "px";
      if (!chart) chart = api.chart(frame.content);
      var grids = [];
      var titles = [];
      var xAxes = [];
      var yAxes = [];
      var series = [];
      for (var f = 0; f < facets.length; f++) {
        var left = ((f % columns) * 100) / columns;
        var topPx = Math.floor(f / columns) * cell;
        grids.push({ left: left + 1 + "%", width: 100 / columns - 3 + "%", top: topPx + 30, height: cell - 62, containLabel: true });
        titles.push({ text: facets[f], left: left + 1 + "%", top: topPx + 4, textStyle: { color: kit.text, fontSize: 12, fontWeight: 600 } });
        var xAxis = kit.categoryAxis(names, props.kind === "bar");
        xAxis.gridIndex = f;
        xAxis.axisLabel.fontSize = 10;
        xAxis.axisLabel.hideOverlap = true;
        var yAxis = kit.valueAxis();
        yAxis.gridIndex = f;
        yAxis.splitNumber = 2;
        yAxis.axisLabel.fontSize = 10;
        if (props["shared-axis"] !== false && props["axis-max"] == null) yAxis.max = top;
        xAxes.push(xAxis);
        yAxes.push(yAxis);
        series.push({
          name: facets[f],
          type: props.kind === "bar" ? "bar" : "line",
          xAxisIndex: f,
          yAxisIndex: f,
          smooth: kit.line.smooth,
          showSymbol: false,
          barMaxWidth: 14,
          lineStyle: { width: kit.line.width },
          areaStyle: props.kind === "bar" ? undefined : { opacity: kit.area * 0.3 },
          itemStyle: { color: kit.colors[0], borderRadius: [kit.barRadius, kit.barRadius, 0, 0] },
          data: xs.map(function (x) {
            var value = at[facets[f] + "\u0001" + x];
            return value == null ? null : value;
          }),
        });
      }
      chart.setOption(
        {
          title: titles,
          grid: grids,
          xAxis: xAxes,
          yAxis: yAxes,
          tooltip: kit.tipBox("axis", function (items) {
            return kit.tip(items[0].seriesName + " · " + items[0].axisValueLabel, [[items[0].color, kit.label(props.y), kit.full(items[0].value)]]);
          }),
          series: series,
        },
        true,
      );
      chart.resize();
      api.note(total > facets.length ? "只画了前 12 个（查询返回了 " + total + " 个）" : "");
    },
  };
});
