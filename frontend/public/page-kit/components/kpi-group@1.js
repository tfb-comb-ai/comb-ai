shuzi.components.schema("kpi-group@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"fields","type":"fields","required":true,"label":"指标","description":"两到八个度量，逗号分隔，按这个顺序排"},{"name":"format","type":"enum","enum":["amount","number","currency","percent"],"default":"amount","label":"格式","description":"指标的默认格式；个别指标要别的格式写在 data-formats 里"},{"name":"formats","type":"list","keyed":"field","maxLength":400,"pattern":"[^=]+=(amount|number|currency|percent)","patternHint":"写成 字段=格式（amount / number / currency / percent），逗号分隔","label":"单个指标的格式","description":"金额和比率放在同一组时，单独定某几个指标的格式：字段=percent，逗号分隔；没写的用 format。percent 的指标不按 units 换单位"},{"name":"signed","type":"fields","label":"正负着色的指标","description":"这些指标正数前面写 +、用正向色，负数用负向色（差额、增减额、变化率）；默认不着色"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时的币种代码"},{"name":"decimals","type":"number","label":"小数位","description":"0–6","min":0,"max":6,"step":1},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"none","label":"显示单位","description":"按万 / 亿显示；auto 按数的大小选"},{"name":"layout","type":"enum","enum":["grid","strip"],"default":"grid","label":"排法","description":"grid 指标各占一格、大数字；strip 一条横带：标题在左，“名称 数值”一串排在右边（订单 / 会话这类状态汇总）"}]);




shuzi.components.register("kpi-group@1", function (host, api) {
  var frame = api.frame("sz-kpi-group");
  return {
    update: function (rows, props, info) {
      var row = rows[0];
      var kit = api.charts(info);
      host.setAttribute("data-layout", props.layout === "strip" ? "strip" : "grid");
      var fields = props.fields || [];
      if (!fields.length) throw new Error("没有写要显示哪些指标（data-fields）");

      var formats = {};
      var list = props.formats || [];
      for (var f = 0; f < list.length; f++) {
        var at = list[f].indexOf("=");
        if (at > 0) formats[list[f].slice(0, at).replace(/\s+$/, "")] = list[f].slice(at + 1).replace(/^\s+/, "");
      }
      frame.content.textContent = "";
      for (var i = 0; i < fields.length; i++) {
        if (!(fields[i] in row)) throw new Error("查询结果里没有 " + fields[i]);
        var item = document.createElement("div");
        var label = document.createElement("div");
        label.className = "sz-kpi-label";
        label.textContent = kit.label(fields[i]);
        var value = document.createElement("div");
        value.className = "sz-kpi-value";
        var format = formats[fields[i]] || props.format;
        var decimals = props.decimals == null ? (format === "number" ? 0 : 2) : Math.max(0, Math.min(6, props.decimals));
        value.textContent = api.number(row[fields[i]], {
          format: format,
          decimals: decimals,
          units: formats[fields[i]] === "percent" ? "none" : props.units || "none",
          currency: props.currency,
          short: true,
        });
        var n = Number(row[fields[i]]);
        if ((props.signed || []).indexOf(fields[i]) >= 0 && row[fields[i]] != null && row[fields[i]] !== "" && isFinite(n) && /[1-9]/.test(value.textContent)) {
          if (n > 0) value.textContent = "+" + value.textContent;
          value.style.color = n > 0 ? "var(--sz-positive)" : "var(--sz-negative)";
        }
        item.appendChild(label);
        item.appendChild(value);
        frame.content.appendChild(item);
      }
    },
  };
});
