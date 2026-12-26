shuzi.components.schema("tile-map@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"region","type":"field","label":"省份","description":"省份名（维度）","required":true},{"name":"value","type":"field","label":"数值","description":"格子里的度量","required":true},{"name":"growth","type":"field","label":"增长率","description":"环比 / 同比增长率（度量，可选，比率如 -0.05）：负增长的格子加红框"},{"name":"format","type":"enum","enum":["amount","number","percent"],"default":"amount","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；percent 把比率显示成百分比"},{"name":"decimals","type":"number","label":"小数位","description":"0–6；不写时 amount 两位、number 零位","min":0,"max":6,"step":1},{"name":"units","type":"enum","enum":["auto","none","wan","yi"],"default":"auto","label":"显示单位","description":"格子里按万 / 亿显示；提示里是完整的数"},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200}]);






shuzi.components.register("tile-map@1", function (host, api) {
  var TILES = {"黑龙江": [0, 8], "内蒙古": [1, 6], "吉林": [1, 8], "新疆": [2, 1], "甘肃": [2, 3], "北京": [2, 6], "辽宁": [2, 8], "青海": [3, 2], "宁夏": [3, 3], "山西": [3, 5], "河北": [3, 6], "天津": [3, 7], "西藏": [4, 1], "四川": [4, 3], "陕西": [4, 4], "河南": [4, 5], "山东": [4, 6], "重庆": [5, 3], "湖北": [5, 4], "安徽": [5, 5], "江苏": [5, 6], "上海": [5, 7], "云南": [6, 2], "贵州": [6, 3], "湖南": [6, 4], "江西": [6, 5], "浙江": [6, 6], "广西": [7, 3], "广东": [7, 4], "福建": [7, 5], "台湾": [7, 6], "海南": [8, 3], "澳门": [8, 4], "香港": [8, 5]};
  var frame = api.frame("sz-tiles");
  var summary = document.createElement("span");
  summary.className = "sz-scene-sum";
  frame.sub.parentNode.insertBefore(summary, frame.sub);
  var legend = document.createElement("div");
  legend.className = "sz-tiles-legend";
  frame.content.parentNode.appendChild(legend);
  function short(name) {
    return String(name)
      .replace(/(壮族|回族|维吾尔)?自治区$|特别行政区$|省$|市$/, "")
      .replace(/^内蒙$/, "内蒙古");
  }
  return {
    update: function (rows, props, info) {
      var kit = api.charts(info);
      kit.need(rows, [props.region, props.value, props.growth]);
      frame.sub.textContent = props.description || "";
      var values = {};
      var growth = {};
      var top = 0;
      var leader = null;
      var negatives = 0;
      var unknown = [];
      for (var i = 0; i < rows.length; i++) {
        var name = short(rows[i][props.region]);
        if (!TILES[name]) {
          unknown.push(String(rows[i][props.region]));
          continue;
        }
        values[name] = rows[i][props.value];
        if (props.growth && rows[i][props.growth] != null && rows[i][props.growth] !== "") {
          growth[name] = rows[i][props.growth];
          if (Number(growth[name]) < 0) negatives++;
        }
        if (leader == null || (Number(rows[i][props.value]) || 0) > (Number(values[leader]) || 0)) leader = name;
        top = Math.max(top, Math.abs(Number(rows[i][props.value]) || 0));
      }
      var html = "";
      for (var key in TILES) {
        if (!Object.prototype.hasOwnProperty.call(TILES, key)) continue;
        var spot = TILES[key];
        var value = values[key];
        var style = "grid-row:" + (spot[0] + 1) + ";grid-column:" + (spot[1] + 1);
        var extra = "";
        if (value != null) {
          var share = top ? Math.abs(Number(value) || 0) / top : 0;
          style += ";background:color-mix(in srgb,var(--sz-accent) " + Math.round(10 + share * 80) + "%,var(--sz-surface))";
          extra = " data-has" + (share > 0.55 ? " data-strong" : "") + (Number(growth[key]) < 0 ? " data-negative" : "");
        }
        var tip = key + (value != null ? "：" + kit.full(value) : "") + (growth[key] != null ? " · 增长 " + kit.full(growth[key], "percent") : "");
        html +=
          '<div class="sz-tile" data-region="' + key + '"' + extra + ' style="' + style + '" title="' +
          kit.escape(tip) + '"><b>' + key + "</b>" +
          (value != null ? "<span>" + kit.escape(kit.short(value, null, 0)) + "</span>" : "") + "</div>";
      }
      frame.content.innerHTML = html;
      legend.innerHTML = "<span>低</span><i></i><span>高</span>" + (props.growth ? "<em></em><span>负增长</span>" : "");
      var whole = !info || info.complete !== false;
      summary.innerHTML =
        whole && leader != null
          ? "规模第一 <b>" + kit.escape(leader) + "</b> · " + kit.escape(kit.short(values[leader], null, 0)) +
            (props.growth ? " · <b" + (negatives ? " data-bad" : "") + ">" + negatives + "</b> 个区域负增长" : "")
          : "";
      var notes = [];
      if (unknown.length) notes.push("没认出的省份名：" + unknown.slice(0, 6).join("、") + (unknown.length > 6 ? " 等 " + unknown.length + " 个" : ""));
      if (!whole) notes.push("结果不完整（还有没取完的行），没写规模第一和负增长个数");
      api.note(notes.join("；"));
    },
  };
});
