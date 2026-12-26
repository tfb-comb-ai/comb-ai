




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
