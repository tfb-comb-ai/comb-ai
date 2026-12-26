





shuzi.components.register("kpi@1", function (host, api, body) {
  function el(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }
  host.classList.add("sz-card");
  var label = el("div", "sz-kpi-label");
  label.textContent = host.getAttribute("data-card-title") || "";
  var value = el("div", "sz-kpi-value");
  var number = el("span");
  var unit = el("small", "sz-kpi-unit");
  value.appendChild(number);
  value.appendChild(unit);
  var foot = el("div", "sz-kpi-foot");
  var delta = el("span", "sz-delta");
  var note = el("span", "sz-card-sub");
  foot.appendChild(delta);
  foot.appendChild(note);
  var caption = el("div", "sz-card-sub sz-kpi-note");
  body.appendChild(label);
  body.appendChild(value);
  body.appendChild(foot);
  body.appendChild(caption);


  function points(ratio) {
    return api.format.percent(ratio).replace(/%$/, "") + "pp";
  }

  return {
    update: function (rows, props, info) {
      var row = rows[0];
      var raw;
      if (props.formula) {
        api.complete(info);
        var computed = api.formula(props.formula, rows).value;
        raw = computed == null ? null : computed.toFixed(6);
      } else {
        if (!props.value) throw new Error("没有写要显示哪个字段（data-value）或公式（data-formula）");
        raw = row[props.value];
        if (raw === undefined) throw new Error("查询结果里没有 " + props.value);
      }
      var how = props.format || "amount";
      number.textContent =
        raw == null || raw === ""
          ? "—"
          : how === "text"
            ? String(raw)
            : how === "date"
              ? String(raw).slice(0, 10)
              : api.number(raw, {
                  format: how,
                  decimals: props.decimals,
                  units: props.units || "none",
                  currency: props.currency,
                  percentInput: props["percent-input"],
                  short: how !== "percent",
                });
      unit.textContent = props.unit || "";
      var n = Number(raw);
      var sign = props.signed === true && raw != null && raw !== "" && isFinite(n) && /[1-9]/.test(number.textContent) ? (n > 0 ? 1 : -1) : 0;
      if (sign > 0) number.textContent = "+" + number.textContent;
      value.style.color = sign ? (sign > 0 ? "var(--sz-positive)" : "var(--sz-negative)") : "";
      caption.textContent = props.description || "";
      caption.hidden = !props.description;


      var change = null;
      if (props["compare-formula"]) {
        api.complete(info);
        change = api.formula(props["compare-formula"], rows).value;
      } else if (props.previous) {
        var before = Number(row[props.previous]);
        var now = Number(raw);
        if (row[props.previous] != null && row[props.previous] !== "" && isFinite(before) && isFinite(now)) {
          var scale = how === "percent" && props["percent-input"] === "points" ? 100 : 1;
          if (props.delta === "points") change = (now - before) / scale;
          else if (before !== 0) change = (now - before) / Math.abs(before);
        }
      } else if (props.compare) {
        var rate = row[props.compare];
        if (rate != null && rate !== "" && isFinite(Number(rate))) change = Number(rate);
      }
      foot.hidden = change == null || !isFinite(change);
      if (foot.hidden) return;

      var rising = change > 0;
      var good = props.good === "down" ? !rising : rising;
      var size = Math.abs(change).toFixed(6);
      delta.setAttribute("data-trend", change === 0 ? "flat" : good ? "up" : "down");
      delta.textContent =
        (change > 0 ? "↑ " : change < 0 ? "↓ " : "") + (props.delta === "points" ? points(size) : api.format.percent(size));
      note.textContent = props["compare-label"] || "";
    },
  };
});
