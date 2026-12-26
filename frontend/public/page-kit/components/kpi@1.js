shuzi.components.schema("kpi@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"value","type":"field","required":false,"label":"数值","description":"要显示的度量（或一个维度：编号、状态、日期）；和 formula 二选一"},{"name":"format","type":"enum","enum":["amount","number","currency","percent","text","date"],"default":"amount","label":"格式","description":"amount 带千分位和小数；number 默认不带小数；currency 带币种符号；percent 把比率显示成百分比；text 原样显示（编号、状态）；date 只显示到日"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时的币种代码（CNY、USD…），只管显示的符号"},{"name":"percent-input","type":"enum","enum":["ratio","points"],"default":"ratio","label":"百分比的输入","description":"ratio：0.3981 显示成 39.81%；points：查询里已经乘过 100（39.81）"},{"name":"decimals","type":"number","label":"小数位","description":"0–6；不写时 amount 两位、number 零位","min":0,"max":6,"step":1},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"none","label":"显示单位","description":"按万 / 亿 / 千（K）/ 百万（M）显示；auto 按数的大小选万或亿"},{"name":"unit","type":"string","default":"","label":"单位","description":"跟在数字后面的小字，如 元、单","maxLength":20},{"name":"signed","type":"boolean","default":false,"label":"正负着色","description":"数值本身正数前面写 +、用正向色，负数用负向色（差额、增减额、变化率）；默认不着色（变化那一行本来就着色）"},{"name":"compare","type":"field","required":false,"label":"变化率","description":"同比 / 环比的比率字段（0.12 = 12%），在查询里算好；不填就不显示。和 previous 二选一"},{"name":"previous","type":"field","required":false,"label":"上期值","description":"和数值同口径的上期原值（同一行里的另一个度量）；写了就自动算较上期的变化率，不用 compare"},{"name":"delta","type":"enum","enum":["rate","points"],"default":"rate","label":"变化的口径","description":"rate：变化率（↑ 12.00%）；points：百分点（↑ 1.20pp）——数值本身是比率（转化率、毛利率）时用，previous 时按两期之差算"},{"name":"compare-label","type":"string","default":"","label":"变化率说明","description":"如 较去年同期","maxLength":40},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"指标的口径或备注，卡片底部的一行小字"},{"name":"good","type":"enum","enum":["up","down"],"default":"up","label":"哪个方向是好","description":"down：下降是好事（退款率、成本），涨了标红"},{"name":"formula","type":"string","formula":true,"default":"","maxLength":200,"label":"公式","description":"在浏览器里对查询返回的全部行算一个数，如 sum(orders.gmv) / sum(orders.orders)。只认 + - * / 括号、数字和 sum / avg / count / min / max(字段)；结果被截断（还有没取完的行）时不算、图卡写明原因。能在查询里算的优先在查询里算"},{"name":"compare-formula","type":"string","formula":true,"default":"","maxLength":200,"label":"变化率公式","description":"同 formula，算出的是变化率（比率，0.12 = 12%）"}]);






shuzi.components.register("kpi@1", function (host, api, body) {
  function el(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  host.classList.add("sz-card");
  var label = el("div", "sz-kpi-label");
  label.textContent = host.getAttribute("data-card-title") || "";
  var value = el("div", "sz-kpi-value");
  var number = el("span");
  var unit = el("small", "sz-kpi-unit");
  value.appendChild(number);
  value.appendChild(unit);
  var foot = el("div", "sz-kpi-foot");
  var delta = el("span", "sz-delta");
  var note = el("span", "sz-card-sub");
  foot.appendChild(delta);
  foot.appendChild(note);
  var caption = el("div", "sz-card-sub sz-kpi-note");
  body.appendChild(label);
  body.appendChild(value);
  body.appendChild(foot);
  body.appendChild(caption);


  function points(ratio) {
    return api.format.percent(ratio).replace(/%$/, "") + "pp";
  }

  return {
    update: function (rows, props, info) {
      var row = rows[0];
      var raw;
      if (props.formula) {
        api.complete(info);
        var computed = api.formula(props.formula, rows).value;
        raw = computed == null ? null : computed.toFixed(6);
      } else {
        if (!props.value) throw new Error("没有写要显示哪个字段（data-value）或公式（data-formula）");
        raw = row[props.value];
        if (raw === undefined) throw new Error("查询结果里没有 " + props.value);
      }
      var how = props.format || "amount";
      number.textContent =
        raw == null || raw === ""
          ? "—"
          : how === "text"
            ? String(raw)
            : how === "date"
              ? String(raw).slice(0, 10)
              : api.number(raw, {
                  format: how,
                  decimals: props.decimals,
                  units: props.units || "none",
                  currency: props.currency,
                  percentInput: props["percent-input"],
                  short: how !== "percent",
                });
      unit.textContent = props.unit || "";
      var n = Number(raw);
      var sign = props.signed === true && raw != null && raw !== "" && isFinite(n) && /[1-9]/.test(number.textContent) ? (n > 0 ? 1 : -1) : 0;
      if (sign > 0) number.textContent = "+" + number.textContent;
      value.style.color = sign ? (sign > 0 ? "var(--sz-positive)" : "var(--sz-negative)") : "";
      caption.textContent = props.description || "";
      caption.hidden = !props.description;


      var change = null;
      if (props["compare-formula"]) {
        api.complete(info);
        change = api.formula(props["compare-formula"], rows).value;
      } else if (props.previous) {
        var before = Number(row[props.previous]);
        var now = Number(raw);
        if (row[props.previous] != null && row[props.previous] !== "" && isFinite(before) && isFinite(now)) {
          var scale = how === "percent" && props["percent-input"] === "points" ? 100 : 1;
          if (props.delta === "points") change = (now - before) / scale;
          else if (before !== 0) change = (now - before) / Math.abs(before);
        }
      } else if (props.compare) {
        var rate = row[props.compare];
        if (rate != null && rate !== "" && isFinite(Number(rate))) change = Number(rate);
      }
      foot.hidden = change == null || !isFinite(change);
      if (foot.hidden) return;

      var rising = change > 0;
      var good = props.good === "down" ? !rising : rising;
      var size = Math.abs(change).toFixed(6);
      delta.setAttribute("data-trend", change === 0 ? "flat" : good ? "up" : "down");
      delta.textContent =
        (change > 0 ? "↑ " : change < 0 ? "↓ " : "") + (props.delta === "points" ? points(size) : api.format.percent(size));
      note.textContent = props["compare-label"] || "";
    },
  };
});
