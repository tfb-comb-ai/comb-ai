



shuzi.components.register("sunburst@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;


  function treeOf(rows, path, value) {
    var root = [];
    for (var i = 0; i < rows.length; i++) {
      var level = root;
      for (var p = 0; p < path.length; p++) {
        var name = String(rows[i][path[p]]);
        var node = null;
        for (var n = 0; n < level.length; n++) if (level[n].name === name) node = level[n];
        if (!node) {
          node = { name: name };
          level.push(node);
        }
        if (p === path.length - 1) {
          node.value = (node.value || 0) + Math.max(0, Number(rows[i][value]) || 0);
          node.row = rows[i];
        } else {
          node.children = node.children || [];
          level = node.children;
        }
      }
    }
    return root;
  }

  return {
    update: function (rows, props, info) {
      var path = props.path || [];
      if (path.length < 2) throw new Error("旭日图至少要两层维度（data-path）；只有一层用 donut");
      var kit = api.charts(info);
      kit.need(rows, path.concat([props.value]));
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      chart.setOption(
        {
          color: kit.colors,
          tooltip: kit.tipBox("item", function (item) {
            var names = [];
            for (var i = 1; i < (item.treePathInfo || []).length; i++) names.push(item.treePathInfo[i].name);
            return kit.tip(names.join(" / "), [[item.color, kit.label(props.value), kit.full(item.value)]]);
          }),
          series: [
            {
              type: "sunburst",
              radius: ["16%", "94%"],
              sort: null,
              nodeClick: false,
              emphasis: { focus: "ancestor" },
              itemStyle: { borderColor: kit.surface, borderWidth: 2, borderRadius: 4 },
              label: { rotate: "radial", fontSize: 11, color: kit.surface, minAngle: 9 },
              data: treeOf(rows, path, props.value),
            },
          ],
        },
        true,
      );
      api.note("内圈 = 它外面各块相加（按已返回的 " + rows.length + " 行）");
      kit.pickable(chart, function (index, event) {
        var row = event.data && event.data.row;
        return row ? row[props["filter-field"] || path[path.length - 1]] : null;
      });
    },
  };
});
