shuzi.components.schema("waterfall@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","required":true,"label":"增减项","description":"每一项的名字（维度）"},{"name":"value","type":"field","required":true,"label":"数值","description":"每一项的增减额（度量，可正可负）"},{"name":"total-label","type":"string","default":"合计","label":"合计的名字","description":"最后那根合计柱的名字；写空就不画合计","maxLength":20},{"name":"start","type":"number","default":0,"label":"起点值","description":"第一根从多少起（期初值）；0 = 从零累计。不是 0 时最前面多一根期初柱，合计 = 起点值 + 各项"},{"name":"start-field","type":"field","label":"起点值字段","description":"起点值从查询里取：这个度量在返回各行上的合计或第一行（见 start-pick；期初值和增减项在同一个查询里时用它，不用把数抄进页面）；写了就不看 start。只在查询结果完整时出数。期初度量不按增减项拆、每行都是总数时配 start-pick=first，否则会被加行数次"},{"name":"start-pick","type":"enum","enum":["sum","first"],"default":"sum","label":"起点值怎么取","description":"sum = start-field 在各行上相加（每行是那一项自己的期初）；first = 取第一行（期初度量不按增减项拆、每行都是同一个总数时用）"},{"name":"start-label","type":"string","default":"期初","maxLength":20,"label":"期初的名字","description":"期初那根柱的名字"},{"name":"height","type":"number","default":300,"min":160,"max":1200,"step":1,"label":"图表高度","description":"绘图区高度（像素），160–1200"},{"name":"chart-title","type":"string","default":"","maxLength":80,"label":"图表内标题","description":"画在图表里面的一行标题（和图卡标题不同，导出图片时也在）；不写就没有"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字：口径、时间范围"},{"name":"legend","type":"enum","enum":["auto","bottom","top","left","right","none"],"default":"auto","label":"图例","description":"auto：多于一个系列才显示，放在下方；left / right 竖排在两侧"},{"name":"format","type":"enum","enum":["amount","number","integer","currency","percent","auto"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数（计数）；currency 带币种符号；percent 把比率显示成百分比；auto 去掉没有意义的末尾 0"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码（CNY、USD、EUR…），只管显示的符号，不换汇率"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位、auto 最多两位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"auto","label":"显示单位","description":"坐标轴和数值标签按万 / 亿 / 千（K）/ 百万（M）显示；auto 按大小选万或亿；提示框里始终是完整的数"},{"name":"labels","type":"boolean","default":false,"label":"数值标签","description":"在图形上标出数值；数据密时会互相遮挡，默认关"},{"name":"axis-min","type":"number","label":"轴最小值","description":"数值轴下界；不写就自动"},{"name":"axis-max","type":"number","label":"轴最大值","description":"数值轴上界，要比下界大；不写就自动"},{"name":"x-title","type":"string","default":"","maxLength":40,"label":"类目轴标题","description":"类目 / 时间那根轴的标题；有坐标轴的图才有"},{"name":"y-title","type":"string","default":"","maxLength":40,"label":"数值轴标题","description":"数值那根轴的标题；有坐标轴的图才有"},{"name":"axis-font-size","type":"number","default":12,"min":8,"max":24,"step":1,"label":"轴文字字号","description":"坐标轴文字的字号（像素），8–24"},{"name":"label-rotate","type":"number","default":0,"min":-90,"max":90,"step":1,"label":"类目标签旋转","description":"类目轴文字的旋转角度，−90–90；类目名长、挤在一起时用 30 或 45"},{"name":"axis-color","type":"string","default":"","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"轴文字颜色","description":"坐标轴文字的颜色；不写跟风格走。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"colors","type":"list","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"系列颜色","description":"按系列顺序的颜色，逗号分隔；没写到的系列用风格的配色。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"series-types","type":"list","maxLength":4,"pattern":"auto|line|bar|area","patternHint":"每一项写 auto（照组件原来的画法）、line（折线）、bar（柱）或 area（面积）","label":"系列类型","description":"按系列顺序的画法，逗号分隔：line 折线 / bar 柱 / area 面积 / auto 照组件原来的画法；没写到的系列也照原来的。只对折线、柱这类直角坐标的图有效"},{"name":"chart-style","type":"string","default":"","maxLength":2000,"pattern":"\\{.*\\}","patternHint":"一段 JSON 对象，如 {\"series\":[{\"lineType\":\"dashed\"}]}","label":"图表细节","description":"编辑面板「数据系列」写的一小段 JSON：series 逐系列 lineType（solid/dashed/dotted）、lineWidth（1–8）、smooth、symbol、symbolSize（2–20）、barWidth（4–120）、barRadius（0–24）、label、labelPosition、labelSize（10–32）、labelColor；yInteger（Y 轴只出整数刻度）；innerRadius（环形图内圈 0–90%）。只认这些，别的忽略；一般不用手写"},{"name":"filter-param","type":"string","default":"","maxLength":64,"label":"点图联动的参数","description":"写了它，点图上的一个类目就把它的值写进这个筛选参数，引用这个参数的查询跟着重取；再点一次取消。这张图自己的查询不要引用这个参数"},{"name":"filter-field","type":"field","required":false,"label":"联动用哪个字段的值","description":"不写就用类目轴上的那个值"},{"name":"detail-query","type":"string","default":"","maxLength":64,"label":"点图看明细的查询","description":"写了它，点图上的一个类目就用这个类目作筛选、另发一次这个查询，结果在图卡里的小表里显示（按查看者自己的权限取）。它要和这张图是同一个视图"},{"name":"detail-fields","type":"fields","of":"detail-query","label":"明细里显示哪些列","description":"明细查询里的字段，逗号分隔；配合 detail-query"}]);




shuzi.components.register("waterfall@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var names = [];
      var spans = [];
      var deltas = [];

      var start = Number(props.start) || 0;
      var repeated = false;

      if (props["start-field"]) {
        kit.need(rows, [props["start-field"]]);
        api.complete(info);
        start = 0;
        var pick = props["start-pick"] === "first" ? Math.min(rows.length, 1) : rows.length;
        for (var s = 0; s < pick; s++) start += Number(rows[s][props["start-field"]]) || 0;

        var first = String(rows[0][props["start-field"]]);
        for (var r = 1; r < rows.length && String(rows[r][props["start-field"]]) === first; r++);
        repeated = pick > 1 && r === rows.length && Number(first) !== 0;
      }
      var running = start;
      var startAt = -1;
      var offset = 0;
      if (start !== 0) {
        startAt = 0;
        offset = 1;
        names.push(props["start-label"] || "期初");
        spans.push([0, 0, start]);
        deltas.push(start);
      }
      for (var i = 0; i < rows.length; i++) {
        var delta = Number(rows[i][props.value]) || 0;
        names.push(String(rows[i][props.name]));
        spans.push([i + offset, running, running + delta]);
        deltas.push(delta);
        running += delta;
      }
      var totalAt = -1;
      if (props["total-label"]) {
        totalAt = names.length;
        names.push(props["total-label"]);
        spans.push([totalAt, 0, running]);
        deltas.push(running);
      }
      var colorOf = function (index) {
        return index === totalAt || index === startAt ? kit.colors[0] : deltas[index] >= 0 ? kit.positive : kit.negative;
      };
      chart.setOption(
        {
          grid: kit.grid(1),
          tooltip: kit.tipBox("item", function (item) {
            var at = item.dataIndex;
            var whole = at === totalAt || at === startAt;
            var lines = [[colorOf(at), whole ? names[at] : deltas[at] >= 0 ? "增加" : "减少", kit.full(deltas[at])]];
            if (!whole) lines.push(["", "累计到这里", kit.full(spans[at][2])]);
            return kit.tip(whole ? "" : names[at], lines);
          }),
          xAxis: kit.categoryAxis(names, true),
          yAxis: kit.valueAxis(),
          series: [
            {
              type: "custom",
              encode: { x: 0, y: [1, 2] },
              data: spans,
              renderItem: function (params, view) {
                var at = view.value(0);
                var from = view.coord([at, view.value(1)]);
                var to = view.coord([at, view.value(2)]);
                var width = Math.min(32, view.size([1, 0])[0] * 0.6);
                var top = Math.min(from[1], to[1]);
                var children = [
                  {
                    type: "rect",
                    shape: { x: from[0] - width / 2, y: top, width: width, height: Math.max(1, Math.abs(from[1] - to[1])), r: 3 },
                    style: { fill: colorOf(at) },
                  },
                ];
                if (props.labels === true)
                  children.push({
                    type: "text",
                    style: { text: kit.short(deltas[at]), x: from[0], y: top - 6, textAlign: "center", textVerticalAlign: "bottom", fill: kit.muted, fontSize: 11 },
                  });
                return { type: "group", children: children };
              },
            },
          ],
        },
        true,
      );
      api.note(
        [
          totalAt >= 0
            ? names[totalAt] + " = " + (startAt >= 0 ? names[startAt] + " + " : "") + "图上 " + rows.length + " 项相加"
            : "",
          repeated
            ? names[0] + " = 各行起点值相加（每行都是 " + first + "）：如果它是总数、不是按项拆开的，期初被放大了 " + rows.length + " 倍（要取一行用 start-pick=first）"
            : "",
        ]
          .filter(Boolean)
          .join("；"),
      );
      kit.pickable(chart, function (index) {
        return index === totalAt || index === startAt ? null : rows[index - offset][props["filter-field"] || props.name];
      });
    },
  };
});
