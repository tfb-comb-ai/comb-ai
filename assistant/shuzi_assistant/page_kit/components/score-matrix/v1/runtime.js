




shuzi.components.register("score-matrix@1", function (host, api) {
  var frame = api.frame("sz-score-wrap");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);

  function weightText(text) {
    text = String(text).replace(/\s+/g, "");
    if (/%$/.test(text)) return text;
    var number = Number(text);
    if (!isFinite(number)) return text;
    return (number <= 1 ? Math.round(number * 1000) / 10 : number) + "%";
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      var scores = props.scores || [];
      if (!scores.length) throw new Error("没有写准则得分（data-scores）");
      kit.need(rows, [props.name, props.total].concat(scores));
      frame.sub.textContent = props.description || "";
      var weights = props.weights || [];
      var tops = [];
      var lows = [];
      for (var c0 = 0; c0 < scores.length; c0++) {
        var top = -Infinity;
        var low = Infinity;
        for (var i = 0; i < rows.length; i++) {
          var v = Number(rows[i][scores[c0]]);
          if (!isFinite(v)) continue;
          top = Math.max(top, v);
          low = Math.min(low, v);
        }
        tops.push(top);
        lows.push(low);
      }

      var first = -1;
      var second = -1;
      if (props.total)
        for (var t = 0; t < rows.length; t++) {
          var total = Number(rows[t][props.total]);
          if (!isFinite(total)) continue;
          if (first < 0 || total > Number(rows[first][props.total])) {
            second = first;
            first = t;
          } else if (second < 0 || total > Number(rows[second][props.total])) second = t;
        }
      if (first >= 0)
        summary.innerHTML =
          "首选 <b>" + kit.escape(String(rows[first][props.name])) + "</b>" +
          (second >= 0
            ? " · 领先第二名 " + kit.escape(kit.full((Number(rows[first][props.total]) - Number(rows[second][props.total])).toFixed(6))) + " 分"
            : "");
      else summary.innerHTML = "";
      var html = '<table class="sz-score"><thead><tr><th class="sz-score-name">' + kit.escape(kit.label(props.name)) + "</th>";
      for (var s = 0; s < scores.length; s++)
        html += "<th>" + kit.escape(kit.label(scores[s])) + (weights[s] ? "<small>权重 " + kit.escape(weightText(weights[s])) + "</small>" : "") + "</th>";
      if (props.total) html += '<th class="sz-score-total">' + kit.escape(kit.label(props.total)) + "</th>";
      html += "</tr></thead><tbody>";
      for (var r = 0; r < rows.length; r++) {
        var wins = [];
        var cells = "";
        for (var c = 0; c < scores.length; c++) {
          var value = Number(rows[r][scores[c]]);
          var span = tops[c] - lows[c];

          var share = !isFinite(value) ? 0 : span > 0 ? (value - lows[c]) / span : 1;
          var winner = isFinite(value) && value === tops[c] && rows.length > 1;
          if (winner) wins.push(kit.label(scores[c]));
          cells +=
            "<td" + (share > 0.55 ? " data-strong" : "") + (winner ? " data-best" : "") +
            ' style="background:color-mix(in srgb,var(--sz-accent) ' + Math.round(10 + share * 82) + '%,var(--sz-surface))">' +
            kit.escape(kit.full(rows[r][scores[c]])) + "</td>";
        }
        html +=
          "<tr" + (r === first ? " data-top" : "") + '><th class="sz-score-name">' + kit.escape(String(rows[r][props.name])) +
          (wins.length ? "<small>" + kit.escape(wins.join(" · ")) + " 第一</small>" : "") + "</th>" + cells;
        if (props.total) html += '<td class="sz-score-total">' + kit.escape(kit.full(rows[r][props.total])) + "</td>";
        html += "</tr>";
      }
      frame.content.innerHTML = html + "</tbody></table>";
    },
  };
});
