shuzi.components.schema("findings@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"fields","type":"fields","label":"结论项","description":"每一行显示的字段（度量或维度，逗号分隔），取查询的第一行","required":true},{"name":"labels","type":"list","label":"项目名","description":"每一行左边的名字，和 fields 同顺序；不写用字段的显示名","maxLength":40},{"name":"highlight","type":"fields","label":"标红的项","description":"要强调的字段（逗号分隔，如首要问题）"},{"name":"percents","type":"fields","label":"百分比的项","description":"显示成百分比的字段（逗号分隔）"},{"name":"integers","type":"fields","label":"整数的项","description":"显示成整数的字段（逗号分隔）"},{"name":"decimals","type":"number","label":"小数位","description":"0–6；不写时 amount 两位、number 零位","min":0,"max":6,"step":1},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200}]);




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
