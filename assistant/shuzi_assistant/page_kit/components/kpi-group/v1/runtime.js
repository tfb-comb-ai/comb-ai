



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
