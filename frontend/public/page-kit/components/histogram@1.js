shuzi.components.schema("histogram@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"x","type":"field","required":false,"label":"区间","description":"表示区间的维度（语义模型里分好箱的那个）；和 value 二选一"},{"name":"y","type":"field","required":false,"label":"数量","description":"每个区间里的数量（度量）；配合 x"},{"name":"value","type":"field","required":false,"label":"原始数值","description":"每行一个样本的数值字段：在浏览器里按 bins 等宽分箱数个数（结果完整才算，被截断时写明原因）；和 x / y 二选一"},{"name":"bins","type":"number","default":10,"min":1,"max":100,"step":1,"label":"分箱数","description":"配合 value：分成几个等宽的区间，1–100"},{"name":"height","type":"number","default":300,"min":160,"max":1200,"step":1,"label":"图表高度","description":"绘图区高度（像素），160–1200"},{"name":"chart-title","type":"string","default":"","maxLength":80,"label":"图表内标题","description":"画在图表里面的一行标题（和图卡标题不同，导出图片时也在）；不写就没有"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字：口径、时间范围"},{"name":"legend","type":"enum","enum":["auto","bottom","top","left","right","none"],"default":"auto","label":"图例","description":"auto：多于一个系列才显示，放在下方；left / right 竖排在两侧"},{"name":"format","type":"enum","enum":["amount","number","integer","currency","percent","auto"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数（计数）；currency 带币种符号；percent 把比率显示成百分比；auto 去掉没有意义的末尾 0"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码（CNY、USD、EUR…），只管显示的符号，不换汇率"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位、auto 最多两位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"auto","label":"显示单位","description":"坐标轴和数值标签按万 / 亿 / 千（K）/ 百万（M）显示；auto 按大小选万或亿；提示框里始终是完整的数"},{"name":"labels","type":"boolean","default":false,"label":"数值标签","description":"在图形上标出数值；数据密时会互相遮挡，默认关"},{"name":"axis-min","type":"number","label":"轴最小值","description":"数值轴下界；不写就自动"},{"name":"axis-max","type":"number","label":"轴最大值","description":"数值轴上界，要比下界大；不写就自动"},{"name":"x-title","type":"string","default":"","maxLength":40,"label":"类目轴标题","description":"类目 / 时间那根轴的标题；有坐标轴的图才有"},{"name":"y-title","type":"string","default":"","maxLength":40,"label":"数值轴标题","description":"数值那根轴的标题；有坐标轴的图才有"},{"name":"axis-font-size","type":"number","default":12,"min":8,"max":24,"step":1,"label":"轴文字字号","description":"坐标轴文字的字号（像素），8–24"},{"name":"label-rotate","type":"number","default":0,"min":-90,"max":90,"step":1,"label":"类目标签旋转","description":"类目轴文字的旋转角度，−90–90；类目名长、挤在一起时用 30 或 45"},{"name":"axis-color","type":"string","default":"","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"轴文字颜色","description":"坐标轴文字的颜色；不写跟风格走。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"colors","type":"list","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"系列颜色","description":"按系列顺序的颜色，逗号分隔；没写到的系列用风格的配色。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"series-types","type":"list","maxLength":4,"pattern":"auto|line|bar|area","patternHint":"每一项写 auto（照组件原来的画法）、line（折线）、bar（柱）或 area（面积）","label":"系列类型","description":"按系列顺序的画法，逗号分隔：line 折线 / bar 柱 / area 面积 / auto 照组件原来的画法；没写到的系列也照原来的。只对折线、柱这类直角坐标的图有效"},{"name":"chart-style","type":"string","default":"","maxLength":2000,"pattern":"\\{.*\\}","patternHint":"一段 JSON 对象，如 {\"series\":[{\"lineType\":\"dashed\"}]}","label":"图表细节","description":"编辑面板「数据系列」写的一小段 JSON：series 逐系列 lineType（solid/dashed/dotted）、lineWidth（1–8）、smooth、symbol、symbolSize（2–20）、barWidth（4–120）、barRadius（0–24）、label、labelPosition、labelSize（10–32）、labelColor；yInteger（Y 轴只出整数刻度）；innerRadius（环形图内圈 0–90%）。只认这些，别的忽略；一般不用手写"},{"name":"filter-param","type":"string","default":"","maxLength":64,"label":"点图联动的参数","description":"写了它，点图上的一个类目就把它的值写进这个筛选参数，引用这个参数的查询跟着重取；再点一次取消。这张图自己的查询不要引用这个参数"},{"name":"filter-field","type":"field","required":false,"label":"联动用哪个字段的值","description":"不写就用类目轴上的那个值"},{"name":"detail-query","type":"string","default":"","maxLength":64,"label":"点图看明细的查询","description":"写了它，点图上的一个类目就用这个类目作筛选、另发一次这个查询，结果在图卡里的小表里显示（按查看者自己的权限取）。它要和这张图是同一个视图"},{"name":"detail-fields","type":"fields","of":"detail-query","label":"明细里显示哪些列","description":"明细查询里的字段，逗号分隔；配合 detail-query"}]);






shuzi.components.register("histogram@1", function (host, api) {
  var frame = api.frame("sz-chart");
  var chart = null;
  var total = 0;

  function bin(rows, field, count, kit) {
    var values = [];
    for (var i = 0; i < rows.length; i++) {
      var n = Number(rows[i][field]);
      if (rows[i][field] != null && rows[i][field] !== "" && isFinite(n)) values.push(n);
    }
    total = values.length;
    if (!values.length) return [];
    var low = Math.min.apply(null, values);
    var high = Math.max.apply(null, values);
    if (high === low) count = 1;
    var width = (high - low) / count || 1;
    var counts = [];
    for (var b = 0; b < count; b++) counts.push(0);
    for (var v = 0; v < values.length; v++) counts[Math.min(count - 1, Math.floor((values[v] - low) / width))]++;
    var out = [];
    for (var k = 0; k < count; k++)
      out.push({
        __range: kit.short((low + width * k).toFixed(6)) + "–" + kit.short((low + width * (k + 1)).toFixed(6)),
        __count: counts[k],
      });
    return out;
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var x = props.x;
      var y = props.y;
      if (props.value) {
        kit.need(rows, [props.value]);
        api.complete(info);
        rows = bin(rows, props.value, props.bins || 10, kit);
        x = "__range";
        y = "__count";
        api.note("按返回的 " + total + " 个样本在浏览器里分成 " + rows.length + " 个等宽区间");
      } else {
        kit.need(rows, [x, y]);
        api.note("");
      }
      frame.sub.textContent = props.description || "";
      kit.height(frame.content);
      if (!chart) chart = api.chart(frame.content);
      chart.setOption(
        {
          color: kit.colors,
          grid: kit.grid(1),
          tooltip: kit.tooltip("axis", props.value ? function () { return "integer"; } : null),
          xAxis: kit.categoryAxis(
            rows.map(function (row) {
              return String(row[x]);
            }),
            true,
          ),
          yAxis: kit.valueAxis(),
          series: [
            {
              name: props.value ? "数量" : kit.label(y),
              type: "bar",
              barWidth: "94%",
              itemStyle: { borderRadius: [kit.barRadius, kit.barRadius, 0, 0] },
              label: kit.labels("top"),
              data: rows.map(function (row) {
                return Number(row[y]) || 0;
              }),
            },
          ],
        },
        true,
      );
      kit.pickable(chart, function (index) {
        return props.value ? null : rows[index][props["filter-field"] || x];
      });
    },
  };
});
