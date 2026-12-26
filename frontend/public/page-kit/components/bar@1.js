shuzi.components.schema("bar@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"x","type":"field","required":true,"label":"类目","description":"维度"},{"name":"y","type":"fields","required":true,"label":"度量","description":"一到四个度量，逗号分隔；单位要相同（不同单位用线柱组合）"},{"name":"stacked","type":"boolean","default":false,"label":"堆叠","description":"多个度量叠成一根柱"},{"name":"horizontal","type":"boolean","default":false,"label":"横向","description":"类目在纵轴"},{"name":"highlight","type":"enum","enum":["none","max","min","last"],"default":"none","label":"突出一根","description":"把一根柱子用主色突出、其余变淡，并在它上方写类目和数：max 最大的、min 最小的、last 最后一根（按第一个度量）；none 不突出"},{"name":"height","type":"number","default":300,"min":160,"max":1200,"step":1,"label":"图表高度","description":"绘图区高度（像素），160–1200"},{"name":"chart-title","type":"string","default":"","maxLength":80,"label":"图表内标题","description":"画在图表里面的一行标题（和图卡标题不同，导出图片时也在）；不写就没有"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字：口径、时间范围"},{"name":"legend","type":"enum","enum":["auto","bottom","top","left","right","none"],"default":"auto","label":"图例","description":"auto：多于一个系列才显示，放在下方；left / right 竖排在两侧"},{"name":"format","type":"enum","enum":["amount","number","integer","currency","percent","auto"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数（计数）；currency 带币种符号；percent 把比率显示成百分比；auto 去掉没有意义的末尾 0"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码（CNY、USD、EUR…），只管显示的符号，不换汇率"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位、auto 最多两位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"auto","label":"显示单位","description":"坐标轴和数值标签按万 / 亿 / 千（K）/ 百万（M）显示；auto 按大小选万或亿；提示框里始终是完整的数"},{"name":"labels","type":"boolean","default":false,"label":"数值标签","description":"在图形上标出数值；数据密时会互相遮挡，默认关"},{"name":"axis-min","type":"number","label":"轴最小值","description":"数值轴下界；不写就自动"},{"name":"axis-max","type":"number","label":"轴最大值","description":"数值轴上界，要比下界大；不写就自动"},{"name":"x-title","type":"string","default":"","maxLength":40,"label":"类目轴标题","description":"类目 / 时间那根轴的标题；有坐标轴的图才有"},{"name":"y-title","type":"string","default":"","maxLength":40,"label":"数值轴标题","description":"数值那根轴的标题；有坐标轴的图才有"},{"name":"axis-font-size","type":"number","default":12,"min":8,"max":24,"step":1,"label":"轴文字字号","description":"坐标轴文字的字号（像素），8–24"},{"name":"label-rotate","type":"number","default":0,"min":-90,"max":90,"step":1,"label":"类目标签旋转","description":"类目轴文字的旋转角度，−90–90；类目名长、挤在一起时用 30 或 45"},{"name":"axis-color","type":"string","default":"","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"轴文字颜色","description":"坐标轴文字的颜色；不写跟风格走。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"colors","type":"list","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"系列颜色","description":"按系列顺序的颜色，逗号分隔；没写到的系列用风格的配色。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"series-types","type":"list","maxLength":4,"pattern":"auto|line|bar|area","patternHint":"每一项写 auto（照组件原来的画法）、line（折线）、bar（柱）或 area（面积）","label":"系列类型","description":"按系列顺序的画法，逗号分隔：line 折线 / bar 柱 / area 面积 / auto 照组件原来的画法；没写到的系列也照原来的。只对折线、柱这类直角坐标的图有效"},{"name":"chart-style","type":"string","default":"","maxLength":2000,"pattern":"\\{.*\\}","patternHint":"一段 JSON 对象，如 {\"series\":[{\"lineType\":\"dashed\"}]}","label":"图表细节","description":"编辑面板「数据系列」写的一小段 JSON：series 逐系列 lineType（solid/dashed/dotted）、lineWidth（1–8）、smooth、symbol、symbolSize（2–20）、barWidth（4–120）、barRadius（0–24）、label、labelPosition、labelSize（10–32）、labelColor；yInteger（Y 轴只出整数刻度）；innerRadius（环形图内圈 0–90%）。只认这些，别的忽略；一般不用手写"},{"name":"filter-param","type":"string","default":"","maxLength":64,"label":"点图联动的参数","description":"写了它，点图上的一个类目就把它的值写进这个筛选参数，引用这个参数的查询跟着重取；再点一次取消。这张图自己的查询不要引用这个参数"},{"name":"filter-field","type":"field","required":false,"label":"联动用哪个字段的值","description":"不写就用类目轴上的那个值"},{"name":"detail-query","type":"string","default":"","maxLength":64,"label":"点图看明细的查询","description":"写了它，点图上的一个类目就用这个类目作筛选、另发一次这个查询，结果在图卡里的小表里显示（按查看者自己的权限取）。它要和这张图是同一个视图"},{"name":"detail-fields","type":"fields","of":"detail-query","label":"明细里显示哪些列","description":"明细查询里的字段，逗号分隔；配合 detail-query"}]);




shuzi.components.register("bar@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var measures = props.y || [];
      if (!measures.length) throw new Error("没有写要画哪些度量（data-y）");
      if (!(props.x in rows[0])) throw new Error("查询结果里没有 " + props.x);
      for (var m = 0; m < measures.length; m++)
        if (!(measures[m] in rows[0])) throw new Error("查询结果里没有 " + measures[m]);
      var kit = api.charts(info);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var flat = props.horizontal === true;

      var data = flat ? rows.slice().reverse() : rows;
      var category = kit.categoryAxis(
        data.map(function (row) {
          return String(row[props.x]);
        }),
        true,
      );
      var value = kit.valueAxis();
      var r = kit.barRadius;

      var mark = -1;
      var how = props.highlight || "none";
      if (how === "last") mark = data.length - 1;
      else if (how === "max" || how === "min")
        for (var h = 0; h < data.length; h++) {
          var v = Number(data[h][measures[0]]);
          if (!isFinite(v)) continue;
          if (mark < 0 || (how === "max" ? v > Number(data[mark][measures[0]]) : v < Number(data[mark][measures[0]]))) mark = h;
        }
      if (how === "last" && flat) mark = 0;

      var room = function (grid) {
        if (mark < 0) return grid;
        if (flat) grid.right = (typeof grid.right === "number" ? grid.right : 20) + 72;
        else grid.top = (typeof grid.top === "number" ? grid.top : 16) + 22;
        return grid;
      };
      var radius = flat ? [0, r, r, 0] : [r, r, 0, 0];
      chart.setOption(
        {
          color: kit.colors,
          grid: room(kit.grid(measures.length)),
          legend: kit.legend(measures.length),
          tooltip: kit.tooltip("axis"),
          xAxis: flat ? value : category,
          yAxis: flat ? category : value,
          series: measures.map(function (measure, index) {
            var last = index === measures.length - 1;
            return {
              name: kit.label(measure),
              type: "bar",
              stack: props.stacked === true ? "all" : undefined,
              barMaxWidth: 28,

              itemStyle: { borderRadius: props.stacked === true && !last ? 0 : radius },
              emphasis: { focus: "series" },
              label: kit.labels(flat ? "right" : "top"),
              data: data.map(function (row, at) {
                var n = Number(row[measure]);
                if (mark < 0) return n;
                if (at !== mark) return { value: n, itemStyle: { opacity: 0.32 } };
                return {
                  value: n,
                  label:
                    index === 0
                      ? {
                          show: true,
                          position: flat ? "right" : "top",
                          padding: [3, 6],
                          borderRadius: 4,
                          color: kit.surface,
                          backgroundColor: kit.text,
                          fontSize: 11,
                          formatter: (function (text) {
                            return function () {
                              return text;
                            };
                          })(String(row[props.x]) + " " + kit.short(row[measure])),
                        }
                      : undefined,
                };
              }),
            };
          }),
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return data[index][props["filter-field"] || props.x];
      });
    },
  };
});
