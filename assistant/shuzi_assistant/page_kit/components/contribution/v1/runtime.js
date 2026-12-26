



shuzi.components.register("contribution@1", function (host, api) {
  var frame = api.frame("sz-contrib");
  var summary = document.createElement("div");
  summary.className = "sz-contrib-summary";
  frame.sub.parentNode.appendChild(summary);
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.name, props.value]);
      frame.sub.textContent = props.description || "";
      var items = [];
      for (var i = 0; i < rows.length; i++) {
        var raw = rows[i][props.value];
        var number = Number(raw);
        items.push({ name: api.timeText(rows[i][props.name]), raw: raw, value: isFinite(number) ? number : 0, at: i });
      }
      if (props.sort !== "none")
        items.sort(function (a, b) {
          return Math.abs(b.value) - Math.abs(a.value) || a.at - b.at;
        });
      var net = 0;
      var top = 0;
      var driver = null;
      for (var n = 0; n < items.length; n++) {
        net = net + items[n].value;
        if (!driver || Math.abs(items[n].value) > Math.abs(driver.value)) driver = items[n];
        top = Math.max(top, Math.abs(items[n].value));
      }
      var signed = function (value, raw) {
        var text = kit.full(raw);
        return value > 0 && text.charAt(0) !== "+" ? "+" + text : text;
      };
      var sign = function (value) {
        return value > 0 ? "pos" : value < 0 ? "neg" : "zero";
      };
      var html = "";
      for (var r = 0; r < items.length; r++) {
        var item = items[r];
        var width = top ? (Math.abs(item.value) / top) * 50 : 0;
        var text = signed(item.value, item.raw);
        html +=
          '<div class="sz-contrib-row" data-sign="' +
          sign(item.value) +
          '" title="' +
          kit.escape(item.name + "：" + text) +
          '"><span class="sz-contrib-name">' +
          kit.escape(item.name) +
          '</span><span class="sz-contrib-track"><i style="width:' +
          width.toFixed(2) +
          '%"></i></span><b class="sz-contrib-value">' +
          kit.escape(text) +
          "</b></div>";
      }
      frame.content.innerHTML = html;
      var label = props["net-label"];
      if (label && items.length) {
        summary.innerHTML =
          '<b data-sign="' +
          sign(net) +
          '">' +
          kit.escape(label + " " + signed(net, net.toFixed(6))) +
          "</b>" +
          (driver ? "<span>最大驱动：" + kit.escape(driver.name) + "</span>" : "");
        api.note(label + " = 图上 " + items.length + " 项相加");
      } else {
        summary.innerHTML = "";
        api.note("");
      }
    },
  };
});
