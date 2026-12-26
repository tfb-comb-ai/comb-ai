





shuzi.components.register("cohort@1", function (host, api) {
  var frame = api.frame("sz-cohort-wrap");

  var legend = document.createElement("span");
  legend.className = "sz-scene-sum sz-cohort-legend";
  legend.innerHTML = "<span>低</span><i></i><span>高</span>";
  frame.sub.parentNode.insertBefore(legend, frame.sub);
  function shade(share) {
    return "background:color-mix(in srgb,var(--sz-accent) " + Math.round(10 + share * 85) + "%,var(--sz-surface))";
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.cohort, props.period, props.value, props.size]);
      frame.sub.textContent = props.description || "";
      var limit = props["max-periods"] || 12;
      var periods = [];
      var cohorts = [];
      var cells = {};
      var sizes = {};
      var top = 0;
      for (var i = 0; i < rows.length; i++) {
        var cohort = api.timeText(rows[i][props.cohort]);
        var period = api.timeText(rows[i][props.period]);
        if (periods.indexOf(period) < 0) {
          if (periods.length >= limit) continue;
          periods.push(period);
        }
        if (!cells[cohort]) {
          cells[cohort] = {};
          cohorts.push(cohort);
        }
        if (period in cells[cohort]) throw new Error("同期群 " + cohort + " 的 " + period + " 出现了两行：查询要按同期群和期数分组");
        cells[cohort][period] = rows[i][props.value];
        if (props.size && sizes[cohort] == null) sizes[cohort] = rows[i][props.size];
        top = Math.max(top, Math.abs(Number(rows[i][props.value]) || 0));
      }
      function cell(value, extra) {
        if (value == null) return '<td class="sz-cohort-none"></td>';
        var share = top ? Math.min(1, Math.abs(Number(value) || 0) / top) : 0;
        return (
          '<td class="sz-cohort-cell' + (extra || "") + '"' + (share > 0.55 ? " data-strong" : "") + ' style="' + shade(share) + '">' +
          kit.escape(kit.full(value)) + "</td>"
        );
      }
      var head = '<thead><tr><th class="sz-cohort-name">' + kit.escape(kit.label(props.cohort)) + "</th>";
      for (var p = 0; p < periods.length; p++)
        head += "<th>" + kit.escape(/^\d+$/.test(periods[p]) ? "第 " + periods[p] + " 期" : periods[p]) + "</th>";
      var body = "</tr></thead><tbody>";
      for (var c = 0; c < cohorts.length; c++) {
        body += '<tr><th class="sz-cohort-name">' + kit.escape(cohorts[c]);
        if (props.size && sizes[cohorts[c]] != null)
          body += "<small>" + kit.escape(api.number(sizes[cohorts[c]], { format: "integer" }) + " " + (props["size-unit"] || "")) + "</small>";
        body += "</th>";
        for (var q = 0; q < periods.length; q++) body += cell(cells[cohorts[c]][periods[q]]);
        body += "</tr>";
      }
      body += "</tbody>";
      var whole = !info || info.complete !== false;
      var foot = "";
      if (props.average !== false && whole && cohorts.length > 1) {
        foot = '<tfoot><tr><th class="sz-cohort-name">整体平均</th>';
        for (var a = 0; a < periods.length; a++) {
          var sum = 0;
          var count = 0;
          for (var k = 0; k < cohorts.length; k++) {
            var value = cells[cohorts[k]][periods[a]];
            if (value == null || !isFinite(Number(value))) continue;
            sum += Number(value);
            count++;
          }
          foot += cell(count ? (sum / count).toFixed(6) : null, " sz-cohort-avg");
        }
        foot += "</tr></tfoot>";
      }
      var table = document.createElement("table");
      table.className = "sz-cohort";
      table.innerHTML = head + body + foot;
      frame.content.textContent = "";
      frame.content.appendChild(table);
      if (props.average === false || cohorts.length < 2) api.note("");
      else if (!whole) api.note("结果不完整（还有没取完的行），没算整体平均");
      else api.note("整体平均 = 每一期里各同期群的简单平均（按图上 " + cohorts.length + " 个同期群算，不按规模加权）");
    },
  };
});
