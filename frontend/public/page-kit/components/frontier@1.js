shuzi.components.schema("frontier@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","label":"方案","description":"每个点是哪个方案（维度）","required":true},{"name":"x","type":"field","label":"横轴","description":"横轴的度量","required":true},{"name":"y","type":"field","label":"纵轴","description":"纵轴的度量","required":true},{"name":"size","type":"field","label":"大小","description":"点的大小（度量，可选）"},{"name":"x-better","type":"enum","enum":["low","high"],"default":"low","label":"横轴越…越好","description":"low：越小越好（如成本）；high：越大越好"},{"name":"y-better","type":"enum","enum":["low","high"],"default":"high","label":"纵轴越…越好","description":"high：越大越好（如覆盖）；low：越小越好"},{"name":"x-format","type":"enum","enum":["amount","number","percent"],"default":"number","label":"横轴格式","description":"横轴的数字格式"},{"name":"format","type":"enum","enum":["amount","number","percent"],"default":"number","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；percent 把比率显示成百分比"},{"name":"height","type":"number","default":320,"label":"高度","description":"绘图区高度（像素），160–1200","min":160,"max":1200,"step":1},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200}]);






shuzi.components.register("frontier@1", function (host, api) {
  var frame = api.frame("sz-pf");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  var plot = document.createElement("div");
  plot.className = "sz-chart";
  var list = document.createElement("div");
  list.className = "sz-pf-list";
  frame.content.appendChild(plot);
  frame.content.appendChild(list);
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.x, props.y, props.size]);
      frame.sub.textContent = props.description || "";
      kit.height(plot);
      if (!chart) chart = api.chart(plot);
      var sx = props["x-better"] === "high" ? 1 : -1;
      var sy = props["y-better"] === "low" ? -1 : 1;
      var points = rows.map(function (row) {
        return { name: String(row[props.name]), x: Number(row[props.x]), y: Number(row[props.y]), s: props.size ? Number(row[props.size]) || 0 : 0, row: row };
      });
      var front = points.filter(function (p) {
        return !points.some(function (q) {
          return q !== p && sx * q.x >= sx * p.x && sy * q.y >= sy * p.y && (sx * q.x > sx * p.x || sy * q.y > sy * p.y);
        });
      });
      front.sort(function (a, b) {
        return a.x - b.x;
      });

      var minX = Infinity;
      var maxX = -Infinity;
      var minY = Infinity;
      var maxY = -Infinity;
      for (var m = 0; m < points.length; m++) {
        minX = Math.min(minX, points[m].x);
        maxX = Math.max(maxX, points[m].x);
        minY = Math.min(minY, points[m].y);
        maxY = Math.max(maxY, points[m].y);
      }
      var pick = null;
      var best = Infinity;
      for (var f = 0; f < front.length; f++) {
        var nx = maxX > minX ? (front[f].x - minX) / (maxX - minX) : 1;
        var ny = maxY > minY ? (front[f].y - minY) / (maxY - minY) : 1;
        if (sx < 0) nx = 1 - nx;
        if (sy < 0) ny = 1 - ny;
        var distance = Math.sqrt((1 - nx) * (1 - nx) + (1 - ny) * (1 - ny));
        if (distance < best) {
          best = distance;
          pick = front[f];
        }
      }
      var largest = 0;
      for (var i = 0; i < points.length; i++) largest = Math.max(largest, Math.abs(points[i].s));
      var size = function (value) {
        return props.size && largest ? 9 + 26 * Math.sqrt(Math.abs(value[2]) / largest) : 11;
      };
      var howX = props["x-format"] || "number";
      var xAxis = kit.valueAxis(howX);
      delete xAxis.min;
      delete xAxis.max;
      xAxis.scale = true;
      xAxis.name = kit.label(props.x);
      xAxis.nameLocation = "end";
      xAxis.nameTextStyle = { color: kit.muted, fontSize: 11, align: "right", verticalAlign: "top", padding: [24, 0, 0, 0] };
      var yAxis = kit.valueAxis();
      yAxis.scale = true;
      yAxis.name = kit.label(props.y);
      yAxis.nameTextStyle = { color: kit.muted, fontSize: 11, align: "left" };
      var asData = function (list) {
        return list.map(function (p) {
          return { name: p.name, value: [p.x, p.y, p.s] };
        });
      };
      var rest = points.filter(function (p) {
        return front.indexOf(p) < 0;
      });
      var series = [
        { name: "被支配", type: "scatter", data: asData(rest), symbolSize: size, itemStyle: { color: kit.muted, opacity: 0.45 } },
        {
          name: "前沿（非支配）",
          type: "line",
          data: asData(front),
          symbolSize: size,
          showSymbol: true,
          smooth: false,
          lineStyle: { width: kit.line.width, color: kit.accent, opacity: 0.6 },
          itemStyle: { color: kit.accent },
          label: { show: true, position: "top", color: kit.text, fontSize: 11, formatter: function (item) { return item.name; } },
        },
      ];
      if (pick)
        series.push({
          name: "折中推荐",
          type: "scatter",
          data: asData([pick]),
          symbolSize: function (value) {
            return size(value) + 8;
          },
          itemStyle: { color: kit.accent, borderColor: kit.surface, borderWidth: 2, shadowBlur: 0 },
          label: {
            show: true,
            position: "bottom",
            distance: 8,
            formatter: "折中推荐",
            color: kit.surface,
            backgroundColor: kit.accent,
            padding: [2, 5],
            borderRadius: 2,
            fontSize: 10,
          },
          z: 5,
        });
      chart.setOption(
        {
          grid: { left: 4, right: 24, top: 30, bottom: 28, containLabel: true },
          legend: kit.legend(3),
          tooltip: kit.tipBox("item", function (item) {
            return kit.tip(item.name, [
              [item.color, kit.label(props.x), kit.full(item.value[0], howX)],
              [item.color, kit.label(props.y), kit.full(item.value[1])],
              ["", "", item.seriesName],
            ]);
          }),
          xAxis: xAxis,
          yAxis: yAxis,
          series: series,
        },
        true,
      );
      summary.innerHTML =
        "候选 " + points.length + " · 非支配解 " + front.length + (pick ? " · 推荐 <b>" + kit.escape(pick.name) + "</b>" : "");

      var ordered = points.slice().sort(function (a, b) {
        var ra = a === pick ? 0 : front.indexOf(a) >= 0 ? 1 : 2;
        var rb = b === pick ? 0 : front.indexOf(b) >= 0 ? 1 : 2;
        return ra - rb || sx * (b.x - a.x);
      });
      var html =
        '<div class="sz-pf-row sz-pf-head"><span>' + kit.escape(kit.label(props.name)) + "</span><span>" + kit.escape(kit.label(props.x)) + "</span><span>" +
        kit.escape(kit.label(props.y)) + "</span></div>";
      for (var r = 0; r < ordered.length; r++) {
        var p = ordered[r];
        var kind = p === pick ? "pick" : front.indexOf(p) >= 0 ? "front" : "dominated";
        html +=
          '<div class="sz-pf-row" data-kind="' + kind + '"><span><b>' + kit.escape(p.name) + "</b><em>" +
          (kind === "pick" ? "折中推荐" : kind === "front" ? "非支配" : "被支配") + "</em></span><span>" + kit.escape(kit.full(p.row[props.x], howX)) +
          "</span><span>" + kit.escape(kit.full(p.row[props.y])) + "</span></div>";
      }
      list.innerHTML = html;
      api.note("前沿按图上这 " + points.length + " 个方案算：前沿上的方案没有被别的方案在两个目标上同时比下去；折中推荐是前沿上离理想点最近的那个");
    },
  };
});
