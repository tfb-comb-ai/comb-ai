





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
