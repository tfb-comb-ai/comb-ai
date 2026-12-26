shuzi.components.schema("kpi-trend@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"x","type":"field","required":true,"label":"时间","description":"时间维度（查询里带粒度的那个），按时间升序"},{"name":"y","type":"field","required":true,"label":"度量","description":"要看的那个度量"},{"name":"value","type":"enum","enum":["last","sum","avg"],"default":"last","label":"大数字","description":"last 最后一期的值；sum 整段相加；avg 整段平均（sum / avg 在浏览器里算，结果被截断时不出数）"},{"name":"compare","type":"boolean","default":true,"label":"较前一期","description":"大数字下面写最后一期较前一期的变化率（value=last 时才有）"},{"name":"compare-label","type":"string","default":"较上期","maxLength":40,"label":"变化率说明","description":"如 较上月"},{"name":"good","type":"enum","enum":["up","down"],"default":"up","label":"哪个方向是好","description":"down：下降是好事（成本、退款），涨了标红"},{"name":"kind","type":"enum","enum":["area","line","bar"],"default":"area","label":"趋势画法","description":"area 面积；line 折线；bar 小柱（期数少时）"},{"name":"format","type":"enum","enum":["amount","number","currency","percent"],"default":"amount","label":"格式","description":"amount 带千分位和小数；number 默认不带小数；currency 带币种符号；percent 把比率显示成百分比"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时的币种代码"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount 两位、number 零位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"none","label":"显示单位","description":"大数字按万 / 亿 / 千（K）/ 百万（M）显示；auto 按数的大小选"},{"name":"unit","type":"string","default":"","maxLength":20,"label":"单位","description":"跟在数字后面的小字，如 元、单"},{"name":"spark-height","type":"number","default":72,"min":40,"max":240,"step":1,"label":"趋势高度","description":"迷你趋势的高度（像素），40–240"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"卡片底部的一行小字"}]);





shuzi.components.register("kpi-trend@1", function (host, api, body) {
  function el(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  host.classList.add("sz-card");
  host.classList.add("sz-kt");
  var label = el("div", "sz-kpi-label");
  label.textContent = host.getAttribute("data-card-title") || "";
  var value = el("div", "sz-kpi-value");
  var number = el("span");
  var unit = el("small", "sz-kpi-unit");
  value.appendChild(number);
  value.appendChild(unit);
  var foot = el("div", "sz-kpi-foot");
  var delta = el("span", "sz-delta");
  var note = el("span", "sz-card-sub");
  foot.appendChild(delta);
  foot.appendChild(note);
  var plot = el("div", "sz-kt-plot");
  var caption = el("div", "sz-card-sub sz-kpi-note");
  body.appendChild(label);
  body.appendChild(value);
  body.appendChild(foot);
  body.appendChild(plot);
  body.appendChild(caption);
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.x, props.y]);
      var how = props.format || "amount";
      var mode = props.value || "last";
      var raw;
      if (mode === "last") raw = rows[rows.length - 1][props.y];
      else {
        api.complete(info);
        var sum = 0;
        var n = 0;
        for (var i = 0; i < rows.length; i++) {
          var v = Number(rows[i][props.y]);
          if (rows[i][props.y] == null || rows[i][props.y] === "" || !isFinite(v)) continue;
          sum += v;
          n++;
        }
        raw = n ? (mode === "avg" ? sum / n : sum).toFixed(6) : null;
      }
      number.textContent =
        raw == null || raw === ""
          ? "—"
          : api.number(raw, { format: how, decimals: props.decimals, units: props.units || "none", currency: props.currency, short: how !== "percent" });
      unit.textContent = props.unit || "";
      caption.textContent = props.description || "";
      caption.hidden = !props.description;

      var change = null;
      if (mode === "last" && props.compare !== false && rows.length > 1) {
        var now = Number(rows[rows.length - 1][props.y]);
        var before = Number(rows[rows.length - 2][props.y]);
        if (isFinite(now) && isFinite(before) && before !== 0) change = (now - before) / Math.abs(before);
      }
      foot.hidden = change == null;
      if (change != null) {
        var good = props.good === "down" ? change < 0 : change > 0;
        delta.setAttribute("data-trend", change === 0 ? "flat" : good ? "up" : "down");
        delta.textContent = (change > 0 ? "↑ " : change < 0 ? "↓ " : "") + api.format.percent(Math.abs(change).toFixed(6));
        note.textContent = props["compare-label"] == null ? "较上期" : props["compare-label"];
      }

      plot.style.height = Math.max(40, Math.min(240, props["spark-height"] || 72)) + "px";
      if (!chart) chart = api.chart(plot);
      var labels = api.timeLabels(rows.map(function (row) { return row[props.x]; }));
      var color = kit.colors[0];
      var kind = props.kind || "area";
      var last = rows.length - 1;
      chart.setOption(
        {
          grid: { left: 2, right: 8, top: 8, bottom: 2 },
          tooltip: kit.tipBox("axis", function (items) {
            var item = items[0];
            return kit.tip(item.name, [[color, kit.label(props.y), kit.full(rows[item.dataIndex][props.y])]]);
          }),
          xAxis: { type: "category", data: labels, show: false, boundaryGap: kind === "bar" },
          yAxis: { type: "value", show: false, scale: kind !== "bar" },
          series: [
            kind === "bar"
              ? {
                  type: "bar",
                  barMaxWidth: 14,
                  itemStyle: { borderRadius: [kit.barRadius, kit.barRadius, 0, 0] },
                  data: rows.map(function (row, at) {

                    return { value: Number(row[props.y]), itemStyle: { color: at === last ? color : kit.fade(color, 0.35) } };
                  }),
                }
              : {
                  type: "line",
                  smooth: kit.line.smooth,
                  symbol: "circle",
                  symbolSize: 7,
                  showSymbol: false,
                  lineStyle: { width: kit.line.width, color: color },
                  itemStyle: { color: color },
                  areaStyle:
                    kind === "area"
                      ? {
                          color: {
                            type: "linear", x: 0, y: 0, x2: 0, y2: 1,
                            colorStops: [{ offset: 0, color: kit.fade(color, kit.area) }, { offset: 1, color: kit.fade(color, 0) }],
                          },
                        }
                      : undefined,

                  markPoint: {
                    symbol: "circle",
                    symbolSize: 8,
                    itemStyle: { color: color, borderColor: kit.surface, borderWidth: 2 },
                    label: { show: false },
                    data: [{ coord: [last, Number(rows[last][props.y])] }],
                  },
                  data: rows.map(function (row) { return Number(row[props.y]); }),
                },
          ],
        },
        true,
      );
    },
  };
});
