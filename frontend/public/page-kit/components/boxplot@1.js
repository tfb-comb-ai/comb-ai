shuzi.components.schema("boxplot@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","required":true,"label":"分组","description":"分组的维度"},{"name":"value","type":"field","required":false,"label":"原始数值","description":"每行一个样本的数值字段：在浏览器里按分组算五个数（结果完整才算，被截断时写明原因）；和 min / q1 / median / q3 / max 二选一"},{"name":"min","type":"field","required":false,"label":"最小","description":"最小值（度量）"},{"name":"q1","type":"field","required":false,"label":"下四分位","description":"下四分位数（度量）"},{"name":"median","type":"field","required":false,"label":"中位数","description":"中位数（度量）"},{"name":"q3","type":"field","required":false,"label":"上四分位","description":"上四分位数（度量）"},{"name":"max","type":"field","required":false,"label":"最大","description":"最大值（度量）"},{"name":"height","type":"number","default":300,"min":160,"max":1200,"step":1,"label":"图表高度","description":"绘图区高度（像素），160–1200"},{"name":"chart-title","type":"string","default":"","maxLength":80,"label":"图表内标题","description":"画在图表里面的一行标题（和图卡标题不同，导出图片时也在）；不写就没有"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字：口径、时间范围"},{"name":"legend","type":"enum","enum":["auto","bottom","top","left","right","none"],"default":"auto","label":"图例","description":"auto：多于一个系列才显示，放在下方；left / right 竖排在两侧"},{"name":"format","type":"enum","enum":["amount","number","integer","currency","percent","auto"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数（计数）；currency 带币种符号；percent 把比率显示成百分比；auto 去掉没有意义的末尾 0"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码（CNY、USD、EUR…），只管显示的符号，不换汇率"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位、auto 最多两位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"auto","label":"显示单位","description":"坐标轴和数值标签按万 / 亿 / 千（K）/ 百万（M）显示；auto 按大小选万或亿；提示框里始终是完整的数"},{"name":"labels","type":"boolean","default":false,"label":"数值标签","description":"在图形上标出数值；数据密时会互相遮挡，默认关"},{"name":"axis-min","type":"number","label":"轴最小值","description":"数值轴下界；不写就自动"},{"name":"axis-max","type":"number","label":"轴最大值","description":"数值轴上界，要比下界大；不写就自动"},{"name":"x-title","type":"string","default":"","maxLength":40,"label":"类目轴标题","description":"类目 / 时间那根轴的标题；有坐标轴的图才有"},{"name":"y-title","type":"string","default":"","maxLength":40,"label":"数值轴标题","description":"数值那根轴的标题；有坐标轴的图才有"},{"name":"axis-font-size","type":"number","default":12,"min":8,"max":24,"step":1,"label":"轴文字字号","description":"坐标轴文字的字号（像素），8–24"},{"name":"label-rotate","type":"number","default":0,"min":-90,"max":90,"step":1,"label":"类目标签旋转","description":"类目轴文字的旋转角度，−90–90；类目名长、挤在一起时用 30 或 45"},{"name":"axis-color","type":"string","default":"","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"轴文字颜色","description":"坐标轴文字的颜色；不写跟风格走。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"colors","type":"list","maxLength":40,"pattern":"#[0-9a-fA-F]{6}|var\\(--sz-[a-z0-9-]+\\)","patternHint":"颜色写 #RRGGBB 或风格变量 var(--sz-…)","label":"系列颜色","description":"按系列顺序的颜色，逗号分隔；没写到的系列用风格的配色。颜色写 #RRGGBB 或风格变量 var(--sz-…)"},{"name":"series-types","type":"list","maxLength":4,"pattern":"auto|line|bar|area","patternHint":"每一项写 auto（照组件原来的画法）、line（折线）、bar（柱）或 area（面积）","label":"系列类型","description":"按系列顺序的画法，逗号分隔：line 折线 / bar 柱 / area 面积 / auto 照组件原来的画法；没写到的系列也照原来的。只对折线、柱这类直角坐标的图有效"},{"name":"chart-style","type":"string","default":"","maxLength":2000,"pattern":"\\{.*\\}","patternHint":"一段 JSON 对象，如 {\"series\":[{\"lineType\":\"dashed\"}]}","label":"图表细节","description":"编辑面板「数据系列」写的一小段 JSON：series 逐系列 lineType（solid/dashed/dotted）、lineWidth（1–8）、smooth、symbol、symbolSize（2–20）、barWidth（4–120）、barRadius（0–24）、label、labelPosition、labelSize（10–32）、labelColor；yInteger（Y 轴只出整数刻度）；innerRadius（环形图内圈 0–90%）。只认这些，别的忽略；一般不用手写"},{"name":"filter-param","type":"string","default":"","maxLength":64,"label":"点图联动的参数","description":"写了它，点图上的一个类目就把它的值写进这个筛选参数，引用这个参数的查询跟着重取；再点一次取消。这张图自己的查询不要引用这个参数"},{"name":"filter-field","type":"field","required":false,"label":"联动用哪个字段的值","description":"不写就用类目轴上的那个值"},{"name":"detail-query","type":"string","default":"","maxLength":64,"label":"点图看明细的查询","description":"写了它，点图上的一个类目就用这个类目作筛选、另发一次这个查询，结果在图卡里的小表里显示（按查看者自己的权限取）。它要和这张图是同一个视图"},{"name":"detail-fields","type":"fields","of":"detail-query","label":"明细里显示哪些列","description":"明细查询里的字段，逗号分隔；配合 detail-query"}]);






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
