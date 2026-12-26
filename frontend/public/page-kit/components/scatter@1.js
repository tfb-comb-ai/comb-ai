shuzi.components.schema("scatter@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"x","type":"field","required":true,"label":"横轴","description":"横轴的度量"},{"name":"y","type":"field","required":true,"label":"纵轴","description":"纵轴的度量（数字格式、单位这些公共参数管的是它）"},{"name":"name","type":"field","required":true,"label":"对象","description":"每个点是谁（维度），提示框里显示"},{"name":"size","type":"field","label":"大小","description":"用点的大小表示的度量（可选）"},{"name":"group","type":"field","label":"分组","description":"按这个维度分颜色（可选，最多八组）"},{"name":"x-format","type":"enum","enum":["amount","number","percent"],"default":"number","label":"横轴格式","description":"横轴的数字格式"},{"name":"height","type":"number","default":300,"min":160,"max":1200,"step":1,"label":"图表高度","description":"绘图区高度（像素），160–1200"},{"name":"chart-title","type":"string","default":"","maxLength":80,"label":"图表内标题","description":"画在图表里面的一行标题（和图卡标题不同，导出图片时也在）；不写就没有"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字：口径、时间范围"},{"name":"legend","type":"enum","enum":["auto","bottom","top","left","right","none"],"default":"auto","label":"图例","description":"auto：多于一个系列才显示，放在下方；left / right 竖排在两侧"},{"name":"format","type":"enum","enum":["amount","number","integer","currency","percent","auto"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数（计数）；currency 带币种符号；percent 把比率显示成百分比；auto 去掉没有意义的末尾 0"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码（CNY、USD、EUR…），只管显示的符号，不换汇率"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位、auto 最多两位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"auto","label":"显示单位","description":"坐标轴和数值标签按万 / 亿 / 千（K）/ 百万（M）显示；auto 按大小选万或亿；提示框里始终是完整的数"},{"name":"labels","type":"boolean","default":false,"label":"数值标签","description":"在图形上标出数值；数据密时会互相遮挡，默认关"},{"name":"axis-min","type":"number","label":"轴最小值","description":"数值轴下界；不写就自动"},{"name":"axis-max","type":"number","label":"轴最大值","description":"数值轴上界，要比下界大；不写就自动"},{"name":"x-title","type":"string","default":"","maxLength":40,"label":"类目轴标题","description":"类目 / 时间那根轴的标题；有坐标轴的图才有"},{"name":"y-title","type":"string","default":"","maxLength":40,"label":"数值轴标题","description":"数值那根轴的标题；有坐标轴的图才有"},{"name":"axis-font-size","type":"number","default":12,"min":8,"max":24,"step":1,"label":"轴文字字号","description":"坐标轴文字的字号（像素），8–24"},{"name":"label-rotate","type":"number","default":0,"min":-90,"max":90,"step":1,"label":"类目标签旋转","description":"类目轴文字的旋转角度，−90–90；类目名长、挤在一起时用 30 或 45"},{"name":"axis-color","type":"string","default":"","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"轴文字颜色","description":"坐标轴文字的颜色；不写跟风格走。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"colors","type":"list","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"系列颜色","description":"按系列顺序的颜色，逗号分隔；没写到的系列用风格的配色。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"series-types","type":"list","maxLength":4,"pattern":"auto|line|bar|area","patternHint":"每一项写 auto（照组件原来的画法）、line（折线）、bar（柱）或 area（面积）","label":"系列类型","description":"按系列顺序的画法，逗号分隔：line 折线 / bar 柱 / area 面积 / auto 照组件原来的画法；没写到的系列也照原来的。只对折线、柱这类直角坐标的图有效"},{"name":"chart-style","type":"string","default":"","maxLength":2000,"pattern":"\\{.*\\}","patternHint":"一段 JSON 对象，如 {\"series\":[{\"lineType\":\"dashed\"}]}","label":"图表细节","description":"编辑面板「数据系列」写的一小段 JSON：series 逐系列 lineType（solid/dashed/dotted）、lineWidth（1–8）、smooth、symbol、symbolSize（2–20）、barWidth（4–120）、barRadius（0–24）、label、labelPosition、labelSize（10–32）、labelColor；yInteger（Y 轴只出整数刻度）；innerRadius（环形图内圈 0–90%）。只认这些，别的忽略；一般不用手写"},{"name":"filter-param","type":"string","default":"","maxLength":64,"label":"点图联动的参数","description":"写了它，点图上的一个类目就把它的值写进这个筛选参数，引用这个参数的查询跟着重取；再点一次取消。这张图自己的查询不要引用这个参数"},{"name":"filter-field","type":"field","required":false,"label":"联动用哪个字段的值","description":"不写就用类目轴上的那个值"},{"name":"detail-query","type":"string","default":"","maxLength":64,"label":"点图看明细的查询","description":"写了它，点图上的一个类目就用这个类目作筛选、另发一次这个查询，结果在图卡里的小表里显示（按查看者自己的权限取）。它要和这张图是同一个视图"},{"name":"detail-fields","type":"fields","of":"detail-query","label":"明细里显示哪些列","description":"明细查询里的字段，逗号分隔；配合 detail-query"}]);



shuzi.components.register("scatter@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.x, props.y, props.name, props.size, props.group]);
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      var howX = props["x-format"] || "number";
      var largest = 0;
      if (props.size) for (var i = 0; i < rows.length; i++) largest = Math.max(largest, Number(rows[i][props.size]) || 0);
      var names = [];
      var groups = {};
      for (var r = 0; r < rows.length; r++) {
        var group = props.group ? String(rows[r][props.group]) : "";
        if (!groups[group]) {
          if (names.length >= 8) throw new Error("分组多于八个：换一个取值少的维度，或者不分组");
          groups[group] = [];
          names.push(group);
        }
        groups[group].push({
          name: String(rows[r][props.name]),
          value: [Number(rows[r][props.x]), Number(rows[r][props.y]), props.size ? Number(rows[r][props.size]) || 0 : 0],
          row: rows[r],
        });
      }
      var xAxis = kit.valueAxis(howX);
      delete xAxis.min;
      delete xAxis.max;
      xAxis.scale = true;
      xAxis.name = kit.label(props.x);
      xAxis.nameLocation = "end";
      xAxis.nameGap = 6;
      xAxis.nameTextStyle = { color: kit.muted, fontSize: 11, align: "right", verticalAlign: "bottom", padding: [0, 0, 6, 0] };
      var yAxis = kit.valueAxis();
      yAxis.scale = true;
      chart.setOption(
        {
          color: kit.colors,
          grid: kit.grid(props.group ? names.length : 1),
          legend: kit.legend(props.group ? names.length : 1),
          tooltip: kit.tipBox("item", function (item) {
            var lines = [
              [item.color, kit.label(props.x), kit.full(item.value[0], howX)],
              [item.color, kit.label(props.y), kit.full(item.value[1])],
            ];
            if (props.size) lines.push(["", kit.label(props.size), kit.full(item.value[2], "number")]);
            return kit.tip(item.name, lines);
          }),
          xAxis: xAxis,
          yAxis: yAxis,
          series: names.map(function (name) {
            return {
              name: name || kit.label(props.y),
              type: "scatter",
              itemStyle: { opacity: 0.78 },
              emphasis: { focus: "series" },
              symbolSize: function (value) {
                return props.size && largest ? 8 + 32 * Math.sqrt(Math.max(0, value[2]) / largest) : 11;
              },
              data: groups[name],
            };
          }),
        },
        true,
      );
      kit.pickable(chart, function (index, event) {
        var row = event.data && event.data.row;
        return row ? row[props["filter-field"] || props.name] : null;
      });
    },
  };
});
