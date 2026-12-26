shuzi.components.schema("event-axis@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"time","type":"field","label":"时间","description":"事件发生的时间（维度）","required":true},{"name":"title","type":"field","label":"标题","description":"事件的标题（维度）","required":true},{"name":"severity","type":"field","label":"严重度","description":"严重度（维度，可选）：取值 critical / warning / normal，或 严重 / 警告 / 一般；别的值按一般算并在图卡底部写明"},{"name":"detail","type":"field","label":"详情","description":"详情（维度，可选）：标题后面的一行小字"},{"name":"value","type":"field","label":"影响","description":"影响大小（度量，可选，如损失金额）：每条事件右侧显示"},{"name":"value-format","type":"enum","enum":["currency","amount","number"],"default":"currency","label":"影响格式","description":"currency 带货币符号；amount 带千分位；number 整数"},{"name":"currency","type":"string","default":"CNY","label":"币种","description":"货币代码（CNY、USD…），value-format=currency 时用","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR"},{"name":"decimals","type":"number","default":0,"label":"小数位","description":"影响金额的小数位，0–6","min":0,"max":6,"step":1},{"name":"buckets","type":"number","default":24,"label":"密度分段","description":"密度条把时间范围切成几段（6–96）","min":6,"max":96,"step":1},{"name":"limit","type":"number","default":30,"label":"最多列出","description":"列表最多列出最近的几条（1–200）；密度条和计数仍按全部事件","min":1,"max":200,"step":1},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200}]);






shuzi.components.register("event-axis@1", function (host, api) {
  var frame = api.frame("sz-ea");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  var LEVELS = { critical: "critical", "严重": "critical", warning: "warning", "警告": "warning", normal: "normal", "一般": "normal" };
  var NAMES = { critical: "严重", warning: "警告", normal: "一般" };
  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }
  function clock(ms, sameDay) {
    var d = new Date(ms);
    var time = pad(d.getHours()) + ":" + pad(d.getMinutes());
    return sameDay ? time : pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + time;
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.time, props.title, props.severity, props.detail, props.value]);
      frame.sub.textContent = props.description || "";
      var events = [];
      var odd = [];
      var unreadable = 0;
      for (var i = 0; i < rows.length; i++) {
        var at = Date.parse(String(rows[i][props.time]).replace(" ", "T"));
        if (!isFinite(at)) {
          unreadable++;
          continue;
        }
        var raw = props.severity ? String(rows[i][props.severity] == null ? "" : rows[i][props.severity]).replace(/^\s+|\s+$/g, "") : "normal";
        var level = LEVELS[raw.toLowerCase()];
        if (!level) {
          level = "normal";
          if (odd.indexOf(raw) < 0) odd.push(raw);
        }
        events.push({ at: at, level: level, row: rows[i] });
      }
      if (!events.length) throw new Error("时间列 " + props.time + " 里没有认得出的时间");
      events.sort(function (a, b) {
        return b.at - a.at;
      });
      var first = events[events.length - 1].at;
      var last = events[0].at;
      var sameDay = new Date(first).toDateString() === new Date(last).toDateString();
      var whole = !info || info.complete !== false;
      var density = "";
      if (whole) {
        var buckets = props.buckets || 24;
        var span = last - first || 1;
        var counts = [];
        var severe = [];
        for (var b = 0; b < buckets; b++) {
          counts.push(0);
          severe.push(false);
        }
        var critical = 0;
        for (var e = 0; e < events.length; e++) {
          var index = Math.min(buckets - 1, Math.floor(((events[e].at - first) / span) * buckets));
          counts[index]++;
          if (events[e].level === "critical") {
            severe[index] = true;
            critical++;
          }
        }
        var peak = 0;
        for (var p = 1; p < buckets; p++) if (counts[p] > counts[peak]) peak = p;
        density = '<div class="sz-ea-density">';
        for (var d = 0; d < buckets; d++) {
          var height = counts[d] ? Math.max(8, (counts[d] / counts[peak]) * 100) : 3;
          density +=
            '<span title="' + kit.escape(clock(first + (span * d) / buckets, sameDay) + "：" + counts[d] + " 起") + '" style="height:' + height.toFixed(1) + '%"' +
            (d === peak ? " data-peak" : "") + (severe[d] ? " data-severe" : "") + "></span>";
        }
        density +=
          '</div><div class="sz-ea-axis"><span>' + kit.escape(clock(first, sameDay)) + "</span><span>" + kit.escape(clock(first + span / 2, sameDay)) +
          "</span><span>" + kit.escape(clock(last, sameDay)) + "</span></div>";
        summary.innerHTML =
          "共 " + events.length + " 起 · 严重 " + critical + " 起 · 峰值时段 <b data-bad>" + kit.escape(clock(first + (span * (peak + 0.5)) / buckets, sameDay)) + "</b>";
      } else {
        summary.textContent = "已返回 " + events.length + " 起（结果不完整）";
        density = '<div class="sz-ea-gap">结果不完整（还有没取完的行），不画密度条：按时段数个数要全部事件</div>';
      }
      var limit = props.limit || 30;
      var list = '<div class="sz-ea-list">';
      for (var r = 0; r < events.length && r < limit; r++) {
        var row = events[r].row;
        var detail = props.detail && row[props.detail] != null ? String(row[props.detail]) : "";
        var impact = props.value && row[props.value] != null && row[props.value] !== "" ? row[props.value] : null;
        list +=
          '<div class="sz-ea-item" data-level="' + events[r].level + '" title="' + NAMES[events[r].level] + '"><span class="sz-ea-time">' +
          kit.escape(clock(events[r].at, false)) + '</span><i></i><span class="sz-ea-text"><b>' + kit.escape(String(row[props.title])) + "</b>" +
          (detail ? "<small>" + kit.escape(detail) + "</small>" : "") + '</span><span class="sz-ea-impact">' +
          (impact == null ? "" : kit.escape(api.number(impact, { format: props["value-format"] || "currency", decimals: props.decimals, currency: props.currency }))) +
          "</span></div>";
      }
      frame.content.innerHTML = density + list + "</div>";
      var notes = [];
      if (events.length > limit) notes.push("只列出最近的 " + limit + " 起，另有 " + (events.length - limit) + " 起没列出");
      if (odd.length) notes.push("不认识的严重度按一般算：" + odd.slice(0, 4).join("、") + (odd.length > 4 ? " 等" : ""));
      if (unreadable) notes.push(unreadable + " 行的时间认不出，没算进来");
      api.note(notes.join("；"));
    },
  };
});
