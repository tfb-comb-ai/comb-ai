





shuzi.components.register("boxplot@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  var NAMES = ["最小", "下四分位", "中位数", "上四分位", "最大"];

  function quantile(sorted, p) {
    var at = (sorted.length - 1) * p;
    var low = Math.floor(at);
    var high = Math.ceil(at);
    return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
  }

  function summarize(rows, props) {
    var groups = [];
    var at = {};
    for (var i = 0; i < rows.length; i++) {
      var number = Number(rows[i][props.value]);
      if (rows[i][props.value] == null || rows[i][props.value] === "" || !isFinite(number)) continue;
      var key = String(rows[i][props.name]);
      if (at[key] == null) {
        at[key] = groups.length;
        groups.push({ name: rows[i][props.name], values: [] });
      }
      groups[at[key]].values.push(number);
    }
    return groups.map(function (group) {
      var sorted = group.values.sort(function (a, b) {
        return a - b;
      });
      var row = { __n: sorted.length };
      row[props.name] = group.name;
      var marks = [0, 0.25, 0.5, 0.75, 1];
      for (var m = 0; m < marks.length; m++) row["__" + m] = quantile(sorted, marks[m]).toFixed(6);
      return row;
    });
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var fields = [props.min, props.q1, props.median, props.q3, props.max];
      if (props.value) {
        kit.need(rows, [props.name, props.value]);
        api.complete(info);
        rows = summarize(rows, props);
        fields = ["__0", "__1", "__2", "__3", "__4"];
        api.note("五个数按返回的样本在浏览器里算（每组的样本数见提示框）");
      } else {
        kit.need(rows, [props.name].concat(fields));
        api.note("");
      }
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var yAxis = kit.valueAxis();
      yAxis.scale = true;
      chart.setOption(
        {
          grid: kit.grid(1),
          tooltip: kit.tipBox("item", function (item) {
            var row = rows[item.dataIndex];
            var lines = [];
            for (var i = fields.length - 1; i >= 0; i--) lines.push([i === 2 ? kit.colors[0] : "", NAMES[i], kit.full(row[fields[i]])]);
            if (row.__n != null) lines.push(["", "样本数", api.number(row.__n, { format: "integer" })]);
            return kit.tip(String(row[props.name]), lines);
          }),
          xAxis: kit.categoryAxis(
            rows.map(function (row) {
              return String(row[props.name]);
            }),
            true,
          ),
          yAxis: yAxis,
          series: [
            {
              type: "boxplot",
              boxWidth: [8, 36],
              itemStyle: { color: "transparent", borderColor: kit.colors[0], borderWidth: 1.5 },
              data: rows.map(function (row) {
                return fields.map(function (field) {
                  return Number(row[field]) || 0;
                });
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
