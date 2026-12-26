



shuzi.components.register("findings@1", function (host, api) {
  var frame = api.frame("sz-findings");
  var text = document.createElement("div");
  text.className = "sz-findings-text";
  for (var i = 0; i < api.slot.length; i++) text.appendChild(api.slot[i]);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var fields = props.fields || [];
      kit.need(rows, fields);
      frame.sub.textContent = props.description || "";
      var labels = props.labels || [];
      var percents = props.percents || [];
      var integers = props.integers || [];
      var highlight = props.highlight || [];
      var measures = (info && info.annotation && info.annotation.measures) || {};
      var decimals = props.decimals == null ? 2 : Math.max(0, Math.min(6, props.decimals));
      var row = rows[0];
      frame.content.textContent = "";
      for (var f = 0; f < fields.length; f++) {
        var field = fields[f];
        var value = row[field];
        var shown;
        if (value == null) shown = "—";
        else if (percents.indexOf(field) >= 0 || (measures[field] && measures[field].format === "percent"))
          shown = api.format.percent(String(value));
        else if (field in measures || integers.indexOf(field) >= 0)
          shown = api.format.amount(String(value), integers.indexOf(field) >= 0 ? 0 : decimals);
        else shown = api.timeText(value);
        var line = document.createElement("div");
        line.className = "sz-findings-row";
        if (highlight.indexOf(field) >= 0) line.setAttribute("data-highlight", "");
        var name = document.createElement("span");
        name.textContent = labels[f] || kit.label(field);
        var data = document.createElement("b");
        data.textContent = shown;
        line.appendChild(name);
        line.appendChild(data);
        frame.content.appendChild(line);
      }
      if (text.childNodes.length) frame.content.appendChild(text);
    },
  };
});
