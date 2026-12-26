




shuzi.components.register("breakdown@1", function (host, api) {
  var frame = api.frame("sz-bd");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value, props.note, props.share]);
      frame.sub.textContent = props.description || "";
      var whole = !info || info.complete !== false;

      if (!props.share) api.complete(info);
      var sum = 0;
      for (var i = 0; i < rows.length; i++) sum += Math.max(0, Number(rows[i][props.value]) || 0);
      var how = props.format || "currency";
      var show = function (value, short) {
        return api.number(value, {
          format: how,
          decimals: props.decimals,
          currency: props.currency,
          units: props.units || "none",
          short: short,
        });
      };
      var label = props["total-label"] == null ? "合计" : props["total-label"];
      if (label && whole) summary.innerHTML = kit.escape(label) + " <b>" + kit.escape(show(sum.toFixed(6), true)) + "</b>";
      else summary.textContent = whole || !label ? "" : "已返回 " + rows.length + " 项（结果不完整，不写合计）";
      var limit = props.limit || 8;
      var html = "";
      for (var r = 0; r < rows.length && r < limit; r++) {
        var row = rows[r];
        var value = Number(row[props.value]) || 0;
        var share = props.share ? Number(row[props.share]) : sum > 0 ? Math.max(0, value) / sum : 0;
        if (!isFinite(share)) share = 0;
        var note = props.note && row[props.note] != null && row[props.note] !== "" ? String(row[props.note]) : "";
        html +=
          '<div class="sz-bd-item"><div class="sz-bd-head"><span class="sz-bd-name">' + kit.escape(String(row[props.name])) +
          '</span><span class="sz-bd-share">' + kit.escape(kit.ratio(share)) + '</span></div><div class="sz-bd-sub">' +
          (note ? kit.escape(note) + " · " : "") + kit.escape(show(row[props.value], false)) +
          '</div><div class="sz-bar"><i style="width:' + Math.max(0, Math.min(100, share * 100)).toFixed(1) + '%"></i></div></div>';
      }
      frame.content.innerHTML = html;
      api.note(rows.length > limit ? "只列出前 " + limit + " 项，另有 " + (rows.length - limit) + " 项没列出" : "");
    },
  };
});
