shuzi.components.schema("activity@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"title","type":"field","required":true,"label":"标题","description":"每条动态的标题（维度，如对方、门店、渠道）"},{"name":"category","type":"field","label":"类别","description":"标题下面那行的类别（维度，可选，如 收入 / 支出）"},{"name":"time","type":"field","label":"时间","description":"发生时间（维度或时间维度，可选），写在类别后面"},{"name":"value","type":"field","label":"数值","description":"右边的数（度量，可选）：金额可正可负；变化率是比率（0.0245 = 2.45%）"},{"name":"value-format","type":"enum","enum":["currency","amount","number","percent"],"default":"currency","label":"数值格式","description":"currency 带货币符号；amount 带千分位；number 整数；percent 比率显示成百分比（画成小标签）"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"value-format=currency 时用"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时金额两位、number 零位、百分比两位"},{"name":"signed","type":"boolean","default":true,"label":"正负着色","description":"正数前面写 +、绿色，负数红色；关掉就照原样、不着色"},{"name":"avatar","type":"enum","enum":["initial","none"],"default":"initial","label":"头像","description":"initial 用标题的第一个字画一个圆头像；none 不画"},{"name":"limit","type":"number","default":6,"min":1,"max":50,"step":1,"label":"最多几条","description":"按查询返回的顺序取前几条"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字"}]);




shuzi.components.register("activity@1", function (host, api) {
  var frame = api.frame("sz-act");
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.title, props.category, props.time, props.value]);
      frame.sub.textContent = props.description || "";
      var how = props["value-format"] || "currency";
      var limit = props.limit || 6;
      var html = "";
      for (var r = 0; r < rows.length && r < limit; r++) {
        var row = rows[r];
        var title = String(row[props.title] == null ? "" : row[props.title]);
        var meta = [];
        if (props.category && row[props.category] != null && row[props.category] !== "") meta.push(String(row[props.category]));
        if (props.time && row[props.time] != null && row[props.time] !== "") meta.push(api.timeText(row[props.time]));
        var raw = props.value ? row[props.value] : null;
        var value = "";
        var trend = "";
        if (raw != null && raw !== "") {
          var n = Number(raw);
          value =
            how === "percent"
              ? api.number(String(raw).replace(/^\+/, ""), { format: "percent", decimals: props.decimals })
              : api.number(raw, { format: how, decimals: props.decimals, currency: props.currency });
          if (props.signed !== false && isFinite(n) && n !== 0) {
            trend = n > 0 ? "up" : "down";
            if (n > 0 && value.charAt(0) !== "+") value = "+" + value;
          }
        }

        var first = /^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S])/.exec(title);
        var initial = first ? first[0] : "·";
        var hash = 0;
        for (var c = 0; c < title.length; c++) hash = (hash * 31 + title.charCodeAt(c)) % 997;
        html +=
          '<div class="sz-act-item">' +
          (props.avatar === "none"
            ? ""
            : '<span class="sz-act-avatar" style="--sz-act-c:' + kit.colors[hash % 4] + '">' + kit.escape(initial) + "</span>") +
          '<span class="sz-act-text"><b>' + kit.escape(title) + "</b>" + (meta.length ? "<small>" + kit.escape(meta.join(" · ")) + "</small>" : "") +
          "</span>" +
          (value
            ? '<span class="sz-act-value"' + (how === "percent" ? " data-chip" : "") + (trend ? ' data-trend="' + trend + '"' : "") + ">" +
              kit.escape(value) + "</span>"
            : "") +
          "</div>";
      }
      frame.content.innerHTML = html;
      api.note(rows.length > limit ? "只列出前 " + limit + " 条，另有 " + (rows.length - limit) + " 条没列出" : "");
    },
  };
});
