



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
