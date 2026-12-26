shuzi.components.schema("flow-rank@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"from","type":"field","required":true,"label":"起点","description":"从哪里（维度，如发货省份）"},{"name":"to","type":"field","required":true,"label":"终点","description":"到哪里（维度，如收货省份）"},{"name":"value","type":"field","required":true,"label":"流量","description":"这条线路的量（度量，如订单数）"},{"name":"growth","type":"field","label":"环比","description":"这条线路的环比（度量，比率，可选）：负的标红"},{"name":"metric","type":"field","label":"附加指标","description":"行末再写一个数（度量，可选，如平均时效）"},{"name":"metric-unit","type":"string","default":"","maxLength":8,"label":"附加指标的单位","description":"附加指标后面的单位，如 h、天"},{"name":"top","type":"number","default":10,"min":1,"max":50,"step":1,"label":"显示条数","description":"按流量取前几条线路（1–50）"},{"name":"balance","type":"number","default":0.65,"min":0,"max":1,"step":0.05,"label":"对流门槛","description":"往返两条线路里，较小的一条 ≥ 较大一条的这个比例算“对流”，否则算“单向”"},{"name":"format","type":"enum","enum":["integer","number","amount"],"default":"integer","label":"数字格式","description":"流量的写法：integer 不带小数；number 默认不带小数；amount 带两位小数"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 integer / number 零位、amount 两位"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题旁的一行小字"}]);





shuzi.components.register("flow-rank@1", function (host, api) {
  var frame = api.frame("sz-flow");
  var summary = document.createElement("div");
  summary.className = "sz-flow-summary";
  frame.sub.parentNode.appendChild(summary);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.from, props.to, props.value, props.growth, props.metric]);
      frame.sub.textContent = props.description || "";
      var flows = [];
      var byRoute = {};
      for (var i = 0; i < rows.length; i++) {
        var from = api.timeText(rows[i][props.from]);
        var to = api.timeText(rows[i][props.to]);
        var key = from + "\u0000" + to;
        if (byRoute[key]) throw new Error("线路 " + from + " → " + to + " 出现了两行：查询要按起点和终点分组");
        var value = Number(rows[i][props.value]);
        var flow = { from: from, to: to, raw: rows[i][props.value], value: isFinite(value) ? value : 0, row: rows[i], at: i };
        byRoute[key] = flow;
        if (flow.value > 0) flows.push(flow);
      }
      flows.sort(function (a, b) {
        return b.value - a.value || a.at - b.at;
      });
      var top = Math.max(1, Math.min(50, Math.round(props.top || 10)));
      var view = flows.slice(0, top);
      var balance = props.balance == null ? 0.65 : props.balance;
      var balanced = 0;
      for (var v = 0; v < view.length; v++) {
        var f = view[v];
        var back = f.from !== f.to ? byRoute[f.to + "\u0000" + f.from] : null;
        var small = back ? Math.min(f.value, back.value) : 0;
        var big = back ? Math.max(f.value, back.value) : 0;
        f.balanced = !!back && back.value > 0 && small >= big * balance;
        if (f.balanced) balanced++;
      }
      if (!view.length) {
        frame.content.innerHTML = '<div class="sz-flow-none">没有流量大于 0 的线路</div>';
        summary.textContent = "";
        api.note("");
        return;
      }
      var unit = props["metric-unit"] || "";
      var html = "";
      for (var r = 0; r < view.length; r++) {
        var item = view[r];
        var nums = ["<b>" + kit.escape(kit.full(item.raw)) + "</b>"];
        if (props.growth) {
          var g = item.row[props.growth];
          var gv = Number(g);
          if (g != null && g !== "" && isFinite(gv))
            nums.push(
              '<span data-sign="' +
                (gv < 0 ? "neg" : "pos") +
                '">' +
                (gv < 0 ? "↓" : "↑") +
                kit.escape(kit.full(String(g).replace(/^[-+]/, ""), "percent")) +
                "</span>",
            );
        }
        if (props.metric) {
          var m = item.row[props.metric];
          if (m != null && m !== "")
            nums.push(kit.escape((isFinite(Number(m)) ? api.number(m, { format: "auto", decimals: 1 }) : String(m)) + unit));
        }
        html +=
          '<div class="sz-flow-item" data-mode="' +
          (item.balanced ? "balanced" : "oneway") +
          '"><div class="sz-flow-meta"><span class="sz-flow-route">' +
          kit.escape(item.from) +
          '<i class="sz-flow-arrow">→</i>' +
          kit.escape(item.to) +
          '<em class="sz-flow-tag">' +
          (item.balanced ? "对流" : "单向") +
          '</em></span><span class="sz-flow-nums">' +
          nums.join(" · ") +
          '</span></div><div class="sz-flow-track"><i style="width:' +
          ((item.value / view[0].value) * 100).toFixed(2) +
          '%"></i></div></div>';
      }
      frame.content.innerHTML = html;
      summary.innerHTML =
        "Top " + view.length + " 条线路 · 对流 <b>" + balanced + "</b> 条 · 单向 " + (view.length - balanced) + " 条";
      api.note("对流 / 单向按已返回的 " + rows.length + " 条线路判断：反方向那条没返回就算单向");
    },
  };
});
