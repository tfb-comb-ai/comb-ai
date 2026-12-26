shuzi.components.schema("gauge@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"value","type":"field","required":true,"label":"实际 / 比率","description":"度量：给了 target 时是实际值，没给时就是比率本身"},{"name":"target","type":"field","label":"目标","description":"目标值（度量，可选）：完成度 = value / target"},{"name":"percent-input","type":"enum","enum":["ratio","points"],"default":"ratio","label":"比率的写法","description":"没给 target 时：ratio 是 0.8 = 80%；points 是查询里已经乘过 100（80）"},{"name":"label","type":"string","default":"完成度","maxLength":20,"label":"说明","description":"百分比下面那一小行"},{"name":"headline","type":"field","label":"大数字","description":"弧上方的一个大数字（度量，可选，如 总支出）；名字取语义模型里的显示名"},{"name":"format","type":"enum","enum":["amount","number","currency"],"default":"amount","label":"大数字格式","description":"大数字和“实际 / 目标”的格式：amount 带千分位和小数；number 默认不带小数；currency 带币种符号"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时的币种代码"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number 零位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"none","label":"显示单位","description":"大数字按万 / 亿 / 千（K）/ 百万（M）显示；auto 按数的大小选"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字"}]);





shuzi.components.register("gauge@1", function (host, api) {
  var frame = api.frame("sz-gauge");
  var START = 150;
  var SWEEP = 240;
  function point(angle, r) {
    var rad = (angle * Math.PI) / 180;
    return [60 + r * Math.cos(rad), 60 + r * Math.sin(rad)];
  }
  function arc(from, to, r) {
    var a = point(from, r);
    var b = point(to, r);
    return "M" + a[0].toFixed(2) + " " + a[1].toFixed(2) + " A" + r + " " + r + " 0 " + (to - from > 180 ? 1 : 0) + " 1 " + b[0].toFixed(2) + " " + b[1].toFixed(2);
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.value, props.target, props.headline]);
      frame.sub.textContent = props.description || "";
      var row = rows[0];
      var show = function (value) {
        return api.number(value, { format: props.format || "amount", decimals: props.decimals, currency: props.currency, units: props.units || "none", short: true });
      };
      var raw = Number(row[props.value]);
      var rate = null;
      if (props.target) {
        var goal = Number(row[props.target]);
        if (isFinite(raw) && isFinite(goal) && goal > 0) rate = raw / goal;
      } else if (row[props.value] != null && row[props.value] !== "" && isFinite(raw)) {
        rate = props["percent-input"] === "points" ? raw / 100 : raw;
      }
      var fill = rate == null ? 0 : Math.max(0, Math.min(1, rate));
      var html = "";
      if (props.headline)
        html +=
          '<div class="sz-gauge-head"><span class="sz-kpi-label">' + kit.escape(kit.label(props.headline)) + '</span><b>' +
          kit.escape(row[props.headline] == null || row[props.headline] === "" ? "—" : show(row[props.headline])) + "</b></div>";
      var end = START + SWEEP * fill;
      var knob = point(end, 48);
      html +=
        '<svg class="sz-gauge-dial" viewBox="0 0 120 104" role="img" aria-label="' + kit.escape((props.label || "完成度") + " " + (rate == null ? "—" : kit.ratio(rate))) + '">' +
        '<path class="sz-gauge-track" d="' + arc(START, START + SWEEP, 48) + '"/>' +
        (fill > 0 ? '<path class="sz-gauge-fill" d="' + arc(START, Math.max(START + 0.5, end), 48) + '"/>' : "") +
        (fill > 0 ? '<circle class="sz-gauge-knob" cx="' + knob[0].toFixed(2) + '" cy="' + knob[1].toFixed(2) + '" r="5"/>' : "") +
        '<text class="sz-gauge-rate" x="60" y="66" text-anchor="middle">' + kit.escape(rate == null ? "—" : kit.ratio(rate)) + "</text>" +
        '<text class="sz-gauge-label" x="60" y="82" text-anchor="middle">' + kit.escape(props.label == null ? "完成度" : props.label) + "</text></svg>";
      if (props.target)
        html +=
          '<div class="sz-gauge-foot">' + kit.escape(kit.label(props.value)) + " " + kit.escape(show(row[props.value])) + " / " +
          kit.escape(kit.label(props.target)) + " " + kit.escape(show(row[props.target])) + "</div>";
      frame.content.innerHTML = html;
      host.setAttribute("data-over", String(rate != null && rate > 1));
      api.note(rate == null ? (props.target ? "目标不是正数，算不出完成度" : "没有比率") : rate > 1 ? "已超过 100%，弧画满" : "");
    },
  };
});
