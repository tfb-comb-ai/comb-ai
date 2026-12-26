




shuzi.components.register("gauge@1", function (host, api) {
  var frame = api.frame("sz-gauge");
  var START = 150;
  var SWEEP = 240;
  function point(angle, r) {
    var rad = (angle * Math.PI) / 180;
    return [60 + r * Math.cos(rad), 60 + r * Math.sin(rad)];
  }
  function arc(from, to, r) {
    var a = point(from, r);
    var b = point(to, r);
    return "M" + a[0].toFixed(2) + " " + a[1].toFixed(2) + " A" + r + " " + r + " 0 " + (to - from > 180 ? 1 : 0) + " 1 " + b[0].toFixed(2) + " " + b[1].toFixed(2);
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.value, props.target, props.headline]);
      frame.sub.textContent = props.description || "";
      var row = rows[0];
      var show = function (value) {
        return api.number(value, { format: props.format || "amount", decimals: props.decimals, currency: props.currency, units: props.units || "none", short: true });
      };
      var raw = Number(row[props.value]);
      var rate = null;
      if (props.target) {
        var goal = Number(row[props.target]);
        if (isFinite(raw) && isFinite(goal) && goal > 0) rate = raw / goal;
      } else if (row[props.value] != null && row[props.value] !== "" && isFinite(raw)) {
        rate = props["percent-input"] === "points" ? raw / 100 : raw;
      }
      var fill = rate == null ? 0 : Math.max(0, Math.min(1, rate));
      var html = "";
      if (props.headline)
        html +=
          '<div class="sz-gauge-head"><span class="sz-kpi-label">' + kit.escape(kit.label(props.headline)) + '</span><b>' +
          kit.escape(row[props.headline] == null || row[props.headline] === "" ? "—" : show(row[props.headline])) + "</b></div>";
      var end = START + SWEEP * fill;
      var knob = point(end, 48);
      html +=
        '<svg class="sz-gauge-dial" viewBox="0 0 120 104" role="img" aria-label="' + kit.escape((props.label || "完成度") + " " + (rate == null ? "—" : kit.ratio(rate))) + '">' +
        '<path class="sz-gauge-track" d="' + arc(START, START + SWEEP, 48) + '"/>' +
        (fill > 0 ? '<path class="sz-gauge-fill" d="' + arc(START, Math.max(START + 0.5, end), 48) + '"/>' : "") +
        (fill > 0 ? '<circle class="sz-gauge-knob" cx="' + knob[0].toFixed(2) + '" cy="' + knob[1].toFixed(2) + '" r="5"/>' : "") +
        '<text class="sz-gauge-rate" x="60" y="66" text-anchor="middle">' + kit.escape(rate == null ? "—" : kit.ratio(rate)) + "</text>" +
        '<text class="sz-gauge-label" x="60" y="82" text-anchor="middle">' + kit.escape(props.label == null ? "完成度" : props.label) + "</text></svg>";
      if (props.target)
        html +=
          '<div class="sz-gauge-foot">' + kit.escape(kit.label(props.value)) + " " + kit.escape(show(row[props.value])) + " / " +
          kit.escape(kit.label(props.target)) + " " + kit.escape(show(row[props.target])) + "</div>";
      frame.content.innerHTML = html;
      host.setAttribute("data-over", String(rate != null && rate > 1));
      api.note(rate == null ? (props.target ? "目标不是正数，算不出完成度" : "没有比率") : rate > 1 ? "已超过 100%，弧画满" : "");
    },
  };
});
