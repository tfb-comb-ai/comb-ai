shuzi.components.schema("contribution@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","required":true,"label":"贡献因子","description":"每一行的因子名（维度，如渠道）"},{"name":"value","type":"field","required":true,"label":"贡献值","description":"每个因子带来的变化（度量，可正可负）"},{"name":"sort","type":"enum","enum":["impact","none"],"default":"impact","label":"排序","description":"impact 按影响的绝对值从大到小；none 照查询返回的顺序"},{"name":"net-label","type":"string","default":"净变化","maxLength":20,"label":"净变化的名字","description":"右上角那个合计的名字；写空就不显示净变化和最大驱动"},{"name":"format","type":"enum","enum":["amount","number","integer","currency","percent"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数；currency 带币种符号；percent 把比率显示成百分比"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码，只管显示的符号"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字"}]);




shuzi.components.register("contribution@1", function (host, api) {
  var frame = api.frame("sz-contrib");
  var summary = document.createElement("div");
  summary.className = "sz-contrib-summary";
  frame.sub.parentNode.appendChild(summary);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value]);
      frame.sub.textContent = props.description || "";
      var items = [];
      for (var i = 0; i < rows.length; i++) {
        var raw = rows[i][props.value];
        var number = Number(raw);
        items.push({ name: api.timeText(rows[i][props.name]), raw: raw, value: isFinite(number) ? number : 0, at: i });
      }
      if (props.sort !== "none")
        items.sort(function (a, b) {
          return Math.abs(b.value) - Math.abs(a.value) || a.at - b.at;
        });
      var net = 0;
      var top = 0;
      var driver = null;
      for (var n = 0; n < items.length; n++) {
        net = net + items[n].value;
        if (!driver || Math.abs(items[n].value) > Math.abs(driver.value)) driver = items[n];
        top = Math.max(top, Math.abs(items[n].value));
      }
      var signed = function (value, raw) {
        var text = kit.full(raw);
        return value > 0 && text.charAt(0) !== "+" ? "+" + text : text;
      };
      var sign = function (value) {
        return value > 0 ? "pos" : value < 0 ? "neg" : "zero";
      };
      var html = "";
      for (var r = 0; r < items.length; r++) {
        var item = items[r];
        var width = top ? (Math.abs(item.value) / top) * 50 : 0;
        var text = signed(item.value, item.raw);
        html +=
          '<div class="sz-contrib-row" data-sign="' +
          sign(item.value) +
          '" title="' +
          kit.escape(item.name + "：" + text) +
          '"><span class="sz-contrib-name">' +
          kit.escape(item.name) +
          '</span><span class="sz-contrib-track"><i style="width:' +
          width.toFixed(2) +
          '%"></i></span><b class="sz-contrib-value">' +
          kit.escape(text) +
          "</b></div>";
      }
      frame.content.innerHTML = html;
      var label = props["net-label"];
      if (label && items.length) {
        summary.innerHTML =
          '<b data-sign="' +
          sign(net) +
          '">' +
          kit.escape(label + " " + signed(net, net.toFixed(6))) +
          "</b>" +
          (driver ? "<span>最大驱动：" + kit.escape(driver.name) + "</span>" : "");
        api.note(label + " = 图上 " + items.length + " 项相加");
      } else {
        summary.innerHTML = "";
        api.note("");
      }
    },
  };
});
