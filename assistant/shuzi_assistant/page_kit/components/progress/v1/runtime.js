


shuzi.components.register("progress@1", function (host, api) {
  var frame = api.frame("sz-progress");
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value, props.target]);
      frame.sub.textContent = props.description || "";
      frame.content.textContent = "";
      for (var i = 0; i < rows.length; i++) {
        var value = Number(rows[i][props.value]) || 0;
        var target = Number(rows[i][props.target]) || 0;
        var rate = target > 0 ? value / target : 0;
        var row = document.createElement("div");
        row.className = "sz-progress-row";
        row.setAttribute("data-reached", String(target > 0 && value >= target));
        var name = document.createElement("span");
        name.className = "sz-progress-name";
        name.textContent = String(rows[i][props.name]);
        var bar = document.createElement("div");
        bar.className = "sz-bar";
        var fill = document.createElement("i");
        fill.style.width = Math.max(0, Math.min(100, rate * 100)) + "%";
        bar.appendChild(fill);
        var text = document.createElement("span");
        text.className = "sz-progress-text";
        text.textContent = kit.short(rows[i][props.value]) + " / " + kit.short(rows[i][props.target]);
        var pill = document.createElement("span");
        pill.className = "sz-delta";
        pill.setAttribute("data-trend", target > 0 && value >= target ? "up" : "");
        pill.textContent = target > 0 ? kit.ratio(rate) : "没有目标";
        row.appendChild(name);
        row.appendChild(bar);
        row.appendChild(text);
        row.appendChild(pill);
        frame.content.appendChild(row);
      }
    },
  };
});
