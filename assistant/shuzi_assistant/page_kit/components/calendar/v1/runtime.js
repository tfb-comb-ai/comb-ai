


shuzi.components.register("calendar@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.date, props.value]);
      frame.sub.textContent = props.description || "";
      var years = {};
      var order = [];
      var high = 0;
      for (var i = 0; i < rows.length; i++) {
        var day = String(rows[i][props.date]).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(props.date + " 不是日期：日历图要按天粒度的时间维度");
        var value = Number(rows[i][props.value]) || 0;
        var year = day.slice(0, 4);
        if (!years[year]) {
          years[year] = [];
          order.push(year);
        }
        years[year].push([day, value]);
        high = Math.max(high, value);
      }
      order.sort();
      var total = order.length;
      order = order.slice(-3);
      var band = 150;
      frame.content.style.height = order.length * band + 16 + "px";
      if (!chart) chart = api.chart(frame.content);
      chart.setOption(
        {
          tooltip: kit.tipBox("item", function (item) {
            return kit.tip(item.value[0], [[kit.colors[0], kit.label(props.value), kit.full(item.value[1])]]);
          }),
          visualMap: { show: false, min: 0, max: high || 1, dimension: 1, inRange: { color: [kit.colors[0]], colorAlpha: [0.1, 1] } },
          calendar: order.map(function (year, index) {
            var days = years[year].map(function (item) {
              return item[0];
            });
            days.sort();
            return {
              top: index * band + 30,
              left: 44,
              right: 8,
              cellSize: ["auto", 15],
              range: [days[0].slice(0, 7), days[days.length - 1].slice(0, 7)],
              splitLine: { lineStyle: { color: kit.border } },
              itemStyle: { color: "transparent", borderColor: kit.border, borderWidth: 1 },
              dayLabel: { firstDay: 1, nameMap: "ZH", color: kit.muted, fontSize: 10 },
              monthLabel: { nameMap: "ZH", color: kit.muted, fontSize: 11 },
              yearLabel: { show: true, color: kit.muted, fontSize: 12, margin: 28 },
            };
          }),
          series: order.map(function (year, index) {
            return { type: "heatmap", coordinateSystem: "calendar", calendarIndex: index, data: years[year] };
          }),
        },
        true,
      );
      chart.resize();
      api.note(total > order.length ? "只画了最近 3 年（查询返回了 " + total + " 年）" : "");
    },
  };
});
