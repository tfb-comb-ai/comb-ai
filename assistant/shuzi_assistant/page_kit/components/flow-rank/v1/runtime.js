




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
