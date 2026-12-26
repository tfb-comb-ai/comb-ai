



shuzi.components.register("sankey@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  function hasLoop(next) {
    var state = {};
    function walk(name) {
      if (state[name] === 1) return true;
      if (state[name] === 2) return false;
      state[name] = 1;
      var to = next[name] || [];
      for (var i = 0; i < to.length; i++) if (walk(to[i])) return true;
      state[name] = 2;
      return false;
    }
    for (var name in next) if (Object.prototype.hasOwnProperty.call(next, name) && walk(name)) return true;
    return false;
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.source, props.target, props.value]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var names = [];
      var links = [];
      var next = {};
      for (var i = 0; i < rows.length; i++) {
        var from = String(rows[i][props.source]);
        var to = String(rows[i][props.target]);
        var value = Number(rows[i][props.value]) || 0;
        if (value <= 0) continue;
        if (from === to) throw new Error("有一条流向的来源和去向是同一个（" + from + "）：桑基图画不了自己流向自己");
        if (names.indexOf(from) < 0) names.push(from);
        if (names.indexOf(to) < 0) names.push(to);
        (next[from] = next[from] || []).push(to);
        links.push({ source: from, target: to, value: value, row: rows[i] });
      }
      if (hasLoop(next)) throw new Error("流向里有回路（A→B→…→A）：桑基图只能画不绕回来的流向，在查询里把来源和去向分成两个不同的维度");
      chart.setOption(
        {
          color: kit.colors,
          tooltip: kit.tipBox("item", function (item) {
            if (item.dataType === "edge")
              return kit.tip(item.data.source + " → " + item.data.target, [[item.color, kit.label(props.value), kit.full(item.data.value)]]);
            return kit.tip(item.name, [[item.color, "经过它的" + kit.label(props.value), kit.full(item.value)]]);
          }),
          series: [
            {
              type: "sankey",
              left: 4,
              right: 96,
              top: 8,
              bottom: 8,
              nodeWidth: 12,
              nodeGap: 12,
              draggable: false,
              emphasis: { focus: "adjacency" },
              itemStyle: { borderWidth: 0, borderRadius: 3 },
              lineStyle: { color: "gradient", opacity: 0.32, curveness: 0.5 },
              label: { color: kit.text, fontSize: 12 },
              data: names.map(function (name) {
                return { name: name };
              }),
              links: links,
            },
          ],
        },
        true,
      );
    },
  };
});
