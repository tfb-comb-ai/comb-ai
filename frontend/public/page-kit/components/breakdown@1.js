shuzi.components.schema("breakdown@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"name","type":"field","required":true,"label":"去向","description":"每一项的名字（维度，如费用类别）"},{"name":"value","type":"field","required":true,"label":"数值","description":"每一项的数（度量，非负）"},{"name":"note","type":"field","label":"说明","description":"名字下面的一行小字（维度，可选，如“团队薪资与福利”）"},{"name":"share","type":"field","label":"占比","description":"查询里算好的占比（度量，比率 0.4 = 40%，可选）；不写时按返回的行相加算，结果被截断就不出数"},{"name":"total-label","type":"string","default":"合计","maxLength":20,"label":"合计的名字","description":"标题行右边那个合计的名字；写空就不显示合计"},{"name":"format","type":"enum","enum":["amount","number","integer","currency"],"default":"currency","label":"数字格式","description":"amount 带千分位和小数；number 默认不带小数；integer 一律不带小数；currency 带币种符号"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"format=currency 时用：三位大写币种代码，只管显示的符号"},{"name":"decimals","type":"number","min":0,"max":6,"step":1,"label":"小数位","description":"0–6；不写时 amount / currency 两位、number / integer 零位"},{"name":"units","type":"enum","enum":["auto","none","wan","yi","thousand","million"],"default":"none","label":"显示单位","description":"按万 / 亿 / 千（K）/ 百万（M）显示；auto 按数的大小选"},{"name":"limit","type":"number","default":8,"min":1,"max":20,"step":1,"label":"最多几项","description":"只列前几项（按查询返回的顺序），其余写在底部；占比和合计仍按全部返回的行算"},{"name":"description","type":"string","default":"","maxLength":200,"label":"口径说明","description":"标题下的一行小字"}]);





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
