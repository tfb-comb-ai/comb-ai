



shuzi.components.register("treemap@1", function (host, api) {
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
      if (!path.length) throw new Error("没有写层级的维度（data-path）");
      var kit = api.charts(info);
      kit.need(rows, path.concat([props.value]));
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var deep = path.length > 1;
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
              type: "treemap",
              name: "全部",
              left: 0,
              right: 0,
              top: 0,
              bottom: deep ? 28 : 0,
              roam: false,
              nodeClick: deep ? "zoomToNode" : false,
              breadcrumb: { show: deep, bottom: 0, height: 20, itemStyle: { color: kit.surface, borderColor: kit.border, textStyle: { color: kit.muted } } },
              label: {
                show: true,
                fontSize: 12,
                formatter: function (item) {
                  return item.name + "\n" + kit.short(item.value);
                },
              },
              upperLabel: { show: deep, height: 22, color: kit.surface, fontSize: 12 },
              itemStyle: { borderColor: kit.surface, borderWidth: 2, gapWidth: 2 },
              levels: [{ itemStyle: { borderWidth: 0, gapWidth: 4 } }, { itemStyle: { gapWidth: 2 } }, { colorSaturation: [0.35, 0.6], itemStyle: { gapWidth: 1, borderColorSaturation: 0.6 } }],
              data: treeOf(rows, path, props.value),
            },
          ],
        },
        true,
      );
      api.note(deep ? "上层方块 = 它下面各块相加（按已返回的 " + rows.length + " 行）" : "");
      kit.pickable(chart, function (index, event) {
        var row = event.data && event.data.row;
        return row ? row[props["filter-field"] || path[path.length - 1]] : null;
      });
    },
  };
});
