shuzi.components.schema("funnel-compare@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"series","type":"field","label":"支线","description":"每条漏斗是谁（维度，如渠道）","required":true},{"name":"step","type":"field","label":"步骤","description":"漏斗的步骤（维度，按查询返回的先后排列）","required":true},{"name":"value","type":"field","label":"人数","description":"每一步的数（度量）","required":true},{"name":"max-series","type":"number","default":4,"label":"最多支线","description":"最多并排几条支线（1–8），多的按首步人数取前几条","min":1,"max":8,"step":1},{"name":"format","type":"enum","enum":["amount","number","percent"],"default":"number","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；percent 把比率显示成百分比"},{"name":"decimals","type":"number","label":"小数位","description":"0–6；不写时 amount 两位、number 零位","min":0,"max":6,"step":1},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200}]);






shuzi.components.register("funnel-compare@1", function (host, api) {
  var frame = api.frame("sz-fc");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.series, props.step, props.value]);
      frame.sub.textContent = props.description || "";
      var names = [];
      var steps = [];
      var cells = {};
      for (var i = 0; i < rows.length; i++) {
        var name = String(rows[i][props.series]);
        var step = String(rows[i][props.step]);
        if (names.indexOf(name) < 0) names.push(name);
        if (steps.indexOf(step) < 0) steps.push(step);
        var key = name + "\u0000" + step;
        if (key in cells) throw new Error("支线 " + name + " 的 " + step + " 出现了两行：查询要按支线和步骤分组");
        cells[key] = rows[i][props.value];
      }
      function at(name, step) {
        var raw = cells[name + "\u0000" + step];
        return raw == null ? null : Math.max(0, Number(raw) || 0);
      }

      var limit = props["max-series"] || 4;
      var dropped = 0;
      if (names.length > limit) {
        dropped = names.length - limit;
        names.sort(function (a, b) {
          return (at(b, steps[0]) || 0) - (at(a, steps[0]) || 0);
        });
        names = names.slice(0, limit);
      }

      var weak = "";
      var weakRate = Infinity;
      for (var n = 0; n < names.length; n++) {
        var head = at(names[n], steps[0]);
        var tail = at(names[n], steps[steps.length - 1]);
        if (!head || tail == null || steps.length < 2) continue;
        if (tail / head < weakRate) {
          weakRate = tail / head;
          weak = names[n];
        }
      }

      var whole = !info || info.complete !== false;
      var neck = -1;
      var neckDrop = 0;
      if (whole)
        for (var s = 1; s < steps.length; s++) {
          var before = 0;
          var after = 0;
          for (var m = 0; m < names.length; m++) {
            before += Number(at(names[m], steps[s - 1]) || 0);
            after += Number(at(names[m], steps[s]) || 0);
          }
          if (before > 0 && 1 - after / before > neckDrop) {
            neckDrop = 1 - after / before;
            neck = s;
          }
        }
      var parts = [];
      if (whole && weak && names.length > 1) parts.push("最弱支线 <b data-bad>" + kit.escape(weak) + "</b> 整体转化 " + kit.escape(kit.ratio(weakRate)));
      if (neck > 0) parts.push("最大瓶颈 <b data-bad>" + kit.escape(steps[neck]) + "</b> 流失 " + kit.escape(kit.ratio(neckDrop)));
      summary.innerHTML = parts.join(" · ");

      var columns = "grid-template-columns:minmax(104px,auto) repeat(" + names.length + ",minmax(96px,1fr))";
      var html = '<div class="sz-fc-row sz-fc-header" style="' + columns + '"><span class="sz-fc-step">环节</span>';
      for (var h = 0; h < names.length; h++) html += "<span>" + kit.escape(names[h]) + "</span>";
      html += "</div>";
      for (var r = 0; r < steps.length; r++) {
        html +=
          '<div class="sz-fc-row"' + (r === neck ? " data-neck" : "") + ' style="' + columns + '"><span class="sz-fc-step" title="' +
          kit.escape(steps[r]) + '">' + (r === neck ? "<em>最大瓶颈</em>" : "") + kit.escape(steps[r]) + "</span>";
        for (var c = 0; c < names.length; c++) {
          var value = at(names[c], steps[r]);
          if (value == null) {
            html += '<span class="sz-fc-cell" data-none><span class="sz-fc-text"><b>—</b></span></span>';
            continue;
          }
          var first = at(names[c], steps[0]);
          var width = first ? Math.min(100, (value / first) * 100) : 0;
          var prev = r > 0 ? at(names[c], steps[r - 1]) : null;
          var rate = r === 0 ? kit.ratio(1) : prev ? kit.ratio(value / prev) : "—";
          html +=
            '<span class="sz-fc-cell"' + (names[c] === weak && names.length > 1 ? " data-weak" : "") + '><i style="width:' + width.toFixed(2) + '%"></i>' +
            '<span class="sz-fc-text"><b>' + kit.escape(kit.full(cells[names[c] + "\u0000" + steps[r]])) + "</b><span>" + kit.escape(rate) + "</span></span></span>";
        }
        html += "</div>";
      }
      frame.content.innerHTML = html;
      var notes = ["条宽 = 这一步 / 本支线第一步；百分比是相对上一步的转化率"];
      if (!whole) notes.push("结果不完整（还有没取完的行），没算最弱支线和最大瓶颈");
      else if (neck > 0) notes.push("最大瓶颈按图上 " + names.length + " 条支线同一步相加后算");
      if (dropped) notes.push("另有 " + dropped + " 条支线没列出（按首步的数取前 " + limit + " 条）");
      api.note(notes.join("；"));
    },
  };
});
