




shuzi.components.register("dropoff@1", function (host, api) {
  var frame = api.frame("sz-drop");
  var summary = document.createElement("div");
  summary.className = "sz-drop-summary";
  frame.sub.parentNode.appendChild(summary);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.step, props.drop, props.rate, props.reason]);
      frame.sub.textContent = props.description || "";
      var items = [];
      var seen = {};
      for (var i = 0; i < rows.length; i++) {
        var step = api.timeText(rows[i][props.step]);
        if (seen[step]) throw new Error("环节 " + step + " 出现了两行：查询要按环节分组（流失原因每个环节只能有一个）");
        seen[step] = true;
        var drop = Number(rows[i][props.drop]);
        if (!isFinite(drop) || drop <= 0) continue;
        var rate = props.rate ? Number(rows[i][props.rate]) : NaN;
        items.push({
          step: step,
          raw: rows[i][props.drop],
          drop: drop,

          rate: isFinite(rate) && rows[i][props.rate] != null && rows[i][props.rate] !== "" ? (rate > 1 ? rate / 100 : rate) : null,
          reason: props.reason && rows[i][props.reason] != null ? String(rows[i][props.reason]) : "",
          at: i,
        });
      }
      items.sort(function (a, b) {
        return b.drop - a.drop || a.at - b.at;
      });
      var total = 0;
      for (var t = 0; t < items.length; t++) total = total + items[t].drop;
      var unit = props.unit || "";
      var count = function (raw) {
        return kit.full(raw) + (unit ? " " + unit : "");
      };
      if (!items.length) {
        frame.content.innerHTML = '<div class="sz-drop-none">各环节都没有流失</div>';
        summary.textContent = "";
        api.note("");
        return;
      }
      var html = "";
      for (var r = 0; r < items.length; r++) {
        var item = items[r];
        var primary = r === 0 && props["primary-label"];
        var nums = [];
        if (item.rate != null) nums.push("流失率 " + kit.escape(kit.ratio(item.rate)));
        nums.push("<b>" + kit.escape(kit.full(item.raw)) + "</b>" + (unit ? " " + kit.escape(unit) : ""));
        nums.push("占总流失 " + kit.escape(kit.ratio(total ? item.drop / total : 0)));
        html +=
          '<div class="sz-drop-item"' +
          (r === 0 ? " data-primary" : "") +
          '><div class="sz-drop-meta"><span class="sz-drop-step">' +
          kit.escape(item.step) +
          (primary ? '<em class="sz-drop-badge">' + kit.escape(props["primary-label"]) + "</em>" : "") +
          '</span><span class="sz-drop-nums">' +
          nums.join(" · ") +
          '</span></div><div class="sz-drop-track"><i style="width:' +
          ((item.drop / items[0].drop) * 100).toFixed(2) +
          '%"></i></div>' +
          (item.reason ? '<div class="sz-drop-reason">' + kit.escape(item.reason) + "</div>" : "") +
          "</div>";
      }
      frame.content.innerHTML = html;
      var label = props["total-label"];
      summary.textContent = label ? label + " " + count(total.toFixed(6)) : "";
      api.note((label || "累计流失") + "和占总流失按图上 " + items.length + " 个环节相加算");
    },
  };
});
