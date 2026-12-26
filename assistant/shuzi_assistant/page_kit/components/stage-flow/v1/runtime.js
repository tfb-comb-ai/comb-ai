




shuzi.components.register("stage-flow@1", function (host, api) {
  var frame = api.frame("sz-sf");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.stage, props.order, props.value, props.churn, props.reactivate]);
      frame.sub.textContent = props.description || "";
      var stages = [];
      var seen = {};
      for (var i = 0; i < rows.length; i++) {
        var name = String(rows[i][props.stage]);
        if (seen[name]) throw new Error("阶段 " + name + " 出现了两行：查询要按阶段分组，每个阶段一行");
        seen[name] = true;
        stages.push({
          name: name,
          at: i,
          order: props.order ? Number(rows[i][props.order]) : i,
          users: Math.max(0, Number(rows[i][props.value]) || 0),
          row: rows[i],
        });
      }
      if (props.order)
        stages.sort(function (a, b) {
          var x = isFinite(a.order) ? a.order : Infinity;
          var y = isFinite(b.order) ? b.order : Infinity;
          return x - y || a.at - b.at;
        });
      var top = 0;
      for (var t = 0; t < stages.length; t++) top = Math.max(top, stages[t].users);
      var worst = -1;
      var worstLoss = 0;
      for (var s = 1; s < stages.length; s++) {
        var before = stages[s - 1].users;
        if (before > 0 && 1 - stages[s].users / before > worstLoss) {
          worstLoss = 1 - stages[s].users / before;
          worst = s;
        }
      }
      summary.innerHTML =
        worst > 0
          ? "最大流失跃迁 <b data-bad>" + kit.escape(stages[worst - 1].name + " → " + stages[worst].name) + "</b> 流失 " + kit.escape(kit.ratio(worstLoss))
          : "";
      var unit = props.unit ? " " + kit.escape(props.unit) : "";
      var html = "";
      for (var k = 0; k < stages.length; k++) {
        var stage = stages[k];
        var stats = "<b>" + kit.escape(kit.full(stage.row[props.value])) + "</b>" + unit;
        if (props.churn && stage.row[props.churn] != null)
          stats += ' · <span data-churn>流失 ' + kit.escape(kit.full(stage.row[props.churn])) + "</span>";
        if (props.reactivate && stage.row[props.reactivate] != null)
          stats += ' · <span data-back>回流 ' + kit.escape(kit.full(stage.row[props.reactivate])) + "</span>";
        html +=
          '<div class="sz-sf-stage"><div class="sz-sf-meta"><span>' + kit.escape(stage.name) + "</span><span>" + stats +
          '</span></div><div class="sz-sf-track"><i style="width:' + (top ? (stage.users / top) * 100 : 0).toFixed(2) + '%"></i></div>';
        if (k > 0) {
          var prev = stages[k - 1].users;
          html +=
            '<div class="sz-sf-step"' + (k === worst ? " data-worst" : "") + ">↑ 为上一阶段的 <b>" +
            kit.escape(prev > 0 ? kit.ratio(stage.users / prev) : "—") + "</b></div>";
        }
        html += "</div>";
      }
      frame.content.innerHTML = html;
      api.note(stages.length > 1 ? "比例 = 这一阶段 / 上一阶段的人数；阶段是存量口径时它只是规模比，超过 100% 也正常" : "");
    },
  };
});
