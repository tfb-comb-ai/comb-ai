shuzi.components.schema("progress@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","required":true,"label":"对象","description":"对象的名字（维度）"},{"name":"value","type":"field","required":true,"label":"实际","description":"实际值（度量）"},{"name":"target","type":"field","required":true,"label":"目标","description":"目标值（度量）"},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200},{"name":"format","type":"enum","enum":["amount","number","currency","percent"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；percent 把比率显示成百分比"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时的币种代码"},{"name":"decimals","type":"number","label":"小数位","description":"0–6；不写时 amount 两位、number 零位","min":0,"max":6,"step":1},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"none","label":"显示单位","description":"按万 / 亿显示"}]);



shuzi.components.register("progress@1", function (host, api) {
  var frame = api.frame("sz-progress");
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value, props.target]);
      frame.sub.textContent = props.description || "";
      frame.content.textContent = "";
      for (var i = 0; i < rows.length; i++) {
        var value = Number(rows[i][props.value]) || 0;
        var target = Number(rows[i][props.target]) || 0;
        var rate = target > 0 ? value / target : 0;
        var row = document.createElement("div");
        row.className = "sz-progress-row";
        row.setAttribute("data-reached", String(target > 0 && value >= target));
        var name = document.createElement("span");
        name.className = "sz-progress-name";
        name.textContent = String(rows[i][props.name]);
        var bar = document.createElement("div");
        bar.className = "sz-bar";
        var fill = document.createElement("i");
        fill.style.width = Math.max(0, Math.min(100, rate * 100)) + "%";
        bar.appendChild(fill);
        var text = document.createElement("span");
        text.className = "sz-progress-text";
        text.textContent = kit.short(rows[i][props.value]) + " / " + kit.short(rows[i][props.target]);
        var pill = document.createElement("span");
        pill.className = "sz-delta";
        pill.setAttribute("data-trend", target > 0 && value >= target ? "up" : "");
        pill.textContent = target > 0 ? kit.ratio(rate) : "没有目标";
        row.appendChild(name);
        row.appendChild(bar);
        row.appendChild(text);
        row.appendChild(pill);
        frame.content.appendChild(row);
      }
    },
  };
});
