shuzi.components.schema("quadrant@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","label":"对象","description":"每个点是谁（维度）","required":true},{"name":"x","type":"field","label":"横轴","description":"横轴的度量","required":true},{"name":"y","type":"field","label":"纵轴","description":"纵轴的度量","required":true},{"name":"size","type":"field","label":"大小","description":"点的大小（度量，可选）"},{"name":"x-split","type":"number","label":"横轴分界","description":"横轴上的分界值（如 0.5）；和 x-split-field 二选一，都不写用图上各点的中位数"},{"name":"y-split","type":"number","label":"纵轴分界","description":"纵轴上的分界值；和 y-split-field 二选一，都不写用图上各点的中位数"},{"name":"x-split-field","type":"field","label":"横轴分界字段","description":"查询里算好的横轴分界（度量，如中位数），取第一行"},{"name":"y-split-field","type":"field","label":"纵轴分界字段","description":"查询里算好的纵轴分界（度量），取第一行"},{"name":"labels","type":"list","label":"象限名称","description":"四个象限的名字，顺序：右上,左上,左下,右下（如：立即处置,限期修复,持续观察,排期优化），写在四角和下方小卡上","maxLength":40},{"name":"tones","type":"list","label":"象限色调","description":"四个象限的色调，顺序同象限名：danger（警示）、warn（次警示）、accent（主色）、neutral（中性灰）、muted（淡灰）","default":["danger","warn","muted","neutral"],"maxLength":7,"pattern":"danger|warn|accent|neutral|muted","patternHint":"只能是 danger / warn / accent / neutral / muted"},{"name":"sum","type":"field","label":"合计度量","description":"象限小卡和标题行里要合计的度量（可选，如潜在损失、消费金额；不写用 size）"},{"name":"sum-format","type":"enum","enum":["currency","amount","number"],"default":"amount","label":"合计格式","description":"合计值的数字格式"},{"name":"unit","type":"string","default":"项","label":"计数单位","description":"小卡里个数的单位（如：项、人、个）","maxLength":8},{"name":"x-format","type":"enum","enum":["amount","number","percent"],"default":"number","label":"横轴格式","description":"横轴的数字格式"},{"name":"format","type":"enum","enum":["amount","number","percent"],"default":"number","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；percent 把比率显示成百分比"},{"name":"height","type":"number","default":320,"label":"高度","description":"绘图区高度（像素），160–1200","min":160,"max":1200,"step":1},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200}]);






shuzi.components.register("quadrant@1", function (host, api) {
  var frame = api.frame("sz-quad");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  var plot = document.createElement("div");
  plot.className = "sz-chart";
  var cards = document.createElement("div");
  cards.className = "sz-quad-cards";
  frame.content.appendChild(plot);
  frame.content.appendChild(cards);
  var chart = null;

  function mix(a, b, weight) {
    var pa = /^#([0-9a-f]{6})$/i.exec(a || "");
    var pb = /^#([0-9a-f]{6})$/i.exec(b || "");
    if (!pa || !pb) return a;
    var out = "#";
    for (var i = 0; i < 3; i++) {
      var x = parseInt(pa[1].substr(i * 2, 2), 16);
      var y = parseInt(pb[1].substr(i * 2, 2), 16);
      var v = Math.round(x * weight + y * (1 - weight)).toString(16);
      out += v.length < 2 ? "0" + v : v;
    }
    return out;
  }
  function median(list) {
    var sorted = list.slice().sort(function (a, b) {
      return a - b;
    });
    var mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var sumField = props.sum || props.size;
      kit.need(rows, [props.name, props.x, props.y, props.size, sumField, props["x-split-field"], props["y-split-field"]]);
      frame.sub.textContent = props.description || "";
      var whole = !info || info.complete !== false;
      var xsAll = [];
      var ysAll = [];
      for (var v = 0; v < rows.length; v++) {
        xsAll.push(Number(rows[v][props.x]) || 0);
        ysAll.push(Number(rows[v][props.y]) || 0);
      }
      var xs = props["x-split-field"] ? Number(rows[0][props["x-split-field"]]) : props["x-split"];
      var ys = props["y-split-field"] ? Number(rows[0][props["y-split-field"]]) : props["y-split"];
      var byMedian = xs == null || ys == null;
      if (byMedian) api.complete(info);
      if (xs == null) xs = median(xsAll);
      if (ys == null) ys = median(ysAll);
      if (!isFinite(xs)) throw new Error("横轴分界不是数：查一下 data-x-split-field 指的度量");
      if (!isFinite(ys)) throw new Error("纵轴分界不是数：查一下 data-y-split-field 指的度量");
      var names = props.labels && props.labels.length === 4 ? props.labels : ["右上", "左上", "左下", "右下"];
      var tones = props.tones && props.tones.length === 4 ? props.tones : ["danger", "warn", "muted", "neutral"];
      var palette = {
        danger: [kit.negative, 0.85],
        warn: [mix(kit.negative, kit.muted, 0.5), 0.8],
        accent: [kit.accent, 0.82],
        neutral: [kit.muted, 0.7],
        muted: [mix(kit.muted, kit.surface, 0.45), 0.75],
      };
      kit.height(plot);
      if (!chart) chart = api.chart(plot);
      var howX = props["x-format"] || "number";
      var largest = 0;
      if (props.size) for (var s = 0; s < rows.length; s++) largest = Math.max(largest, Math.abs(Number(rows[s][props.size]) || 0));
      var groups = [[], [], [], []];
      var stats = [
        { count: 0, sum: 0 },
        { count: 0, sum: 0 },
        { count: 0, sum: 0 },
        { count: 0, sum: 0 },
      ];
      var total = 0;
      for (var i = 0; i < rows.length; i++) {
        var x = xsAll[i];
        var y = ysAll[i];
        var q = y >= ys ? (x >= xs ? 0 : 1) : x >= xs ? 3 : 2;
        groups[q].push({ name: String(rows[i][props.name]), value: [x, y, props.size ? Number(rows[i][props.size]) || 0 : 0] });
        stats[q].count++;
        if (sumField) {
          stats[q].sum += Number(rows[i][sumField]) || 0;
          total += Number(rows[i][sumField]) || 0;
        }
      }
      var xAxis = kit.valueAxis(howX);
      delete xAxis.min;
      delete xAxis.max;
      xAxis.scale = true;
      xAxis.name = kit.label(props.x) + " →";
      xAxis.nameLocation = "end";
      xAxis.nameTextStyle = { color: kit.muted, fontSize: 11, align: "right", verticalAlign: "top", padding: [24, 0, 0, 0] };
      var yAxis = kit.valueAxis();
      yAxis.scale = true;
      yAxis.name = kit.label(props.y) + " →";
      yAxis.nameTextStyle = { color: kit.muted, fontSize: 11, align: "left" };
      var line = { color: kit.muted, type: [5, 4], width: 1 };
      var corner = { color: mix(kit.muted, kit.surface, 0.7), fontSize: 11 };
      function area(index, from, to, position) {
        return [
          { name: names[index], coord: from, itemStyle: { color: "transparent" }, label: { show: true, position: position, color: corner.color, fontSize: corner.fontSize } },
          { coord: to },
        ];
      }
      chart.setOption(
        {
          grid: { left: 4, right: 24, top: 30, bottom: 24, containLabel: true },
          tooltip: kit.tipBox("item", function (item) {
            if (item.componentType !== "series") return "";
            return kit.tip(item.name, [
              [item.color, kit.label(props.x), kit.full(item.value[0], howX)],
              [item.color, kit.label(props.y), kit.full(item.value[1])],
              ["", "象限", item.seriesName],
            ]);
          }),
          xAxis: xAxis,
          yAxis: yAxis,
          series: groups.map(function (data, index) {
            var tone = palette[tones[index]] || palette.neutral;
            var series = {
              name: names[index],
              type: "scatter",
              data: data,
              itemStyle: { color: tone[0], opacity: tone[1] },
              emphasis: { scale: 1.2 },
              symbolSize: function (value) {
                return props.size && largest ? 10 + 30 * Math.sqrt(Math.abs(value[2]) / largest) : 12;
              },
            };
            if (index === 0) {
              series.markLine = { silent: true, symbol: "none", label: { show: false }, lineStyle: line, data: [{ xAxis: xs }, { yAxis: ys }] };

              series.markArea = {
                silent: true,
                data: [
                  area(0, [xs, ys], [Infinity, Infinity], "insideTopRight"),
                  area(1, [-Infinity, ys], [xs, Infinity], "insideTopLeft"),
                  area(2, [-Infinity, -Infinity], [xs, ys], "insideBottomLeft"),
                  area(3, [xs, -Infinity], [Infinity, ys], "insideBottomRight"),
                ],
              };
            }
            return series;
          }),
        },
        true,
      );
      var notes = [];
      if (byMedian) notes.push("分界线是图上 " + rows.length + " 项的中位数");
      if (!whole) {
        summary.textContent = "";
        cards.innerHTML = "";
        notes.push("结果不完整（还有没取完的行），象限的个数和合计不算");
        api.note(notes.join("；"));
        return;
      }
      var unit = props.unit || "";
      var sumHow = { format: props["sum-format"] || "amount", decimals: props["sum-format"] === "amount" ? 2 : 0 };
      summary.innerHTML =
        rows.length + " " + kit.escape(unit) + (sumField ? " · 累计 " + kit.escape(kit.label(sumField)) + " <b>" + kit.escape(api.number(total.toFixed(6), sumHow)) + "</b>" : "");
      var html = "";
      for (var c = 0; c < 4; c++) {
        html +=
          '<div class="sz-quad-card" data-tone="' + kit.escape(tones[c] || "neutral") + '"><span>' + kit.escape(names[c]) + "</span><b>" + stats[c].count + " " +
          kit.escape(unit) + "</b>" +
          (sumField
            ? "<small>" + kit.escape(api.number(stats[c].sum.toFixed(6), sumHow)) + (total ? " · 占 " + kit.escape(kit.ratio(stats[c].sum / total)) : "") + "</small>"
            : "") +
          "</div>";
      }
      cards.innerHTML = html;
      notes.push("个数" + (sumField ? "、合计和占比" : "") + "按图上这 " + rows.length + " 项算");
      api.note(notes.join("；"));
    },
  };
});
