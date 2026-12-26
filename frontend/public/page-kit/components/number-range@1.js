shuzi.components.schema("number-range@1",[{"name":"param-min","type":"string","required":true,"label":"最小值的参数","description":"最小值写进这个筛选参数（查询里 operator 用 gte）","maxLength":64},{"name":"param-max","type":"string","required":true,"label":"最大值的参数","description":"最大值写进这个筛选参数（查询里 operator 用 lte）","maxLength":64},{"name":"label","type":"string","default":"","label":"名称","description":"输入框前面的字；不写用图卡标题","maxLength":40},{"name":"unit","type":"string","default":"","label":"单位","description":"输入框后面的字，如 元","maxLength":20}]);




shuzi.components.register("number-range@1", function (host, api, body) {
  host.classList.add("sz-filter");
  var label = document.createElement("span");
  label.className = "sz-card-sub";
  var low = document.createElement("input");
  var high = document.createElement("input");
  low.type = high.type = "number";
  low.className = high.className = "sz-input sz-number";
  low.placeholder = "最小";
  high.placeholder = "最大";
  low.setAttribute("aria-label", "最小值");
  high.setAttribute("aria-label", "最大值");
  var dash = document.createElement("span");
  dash.className = "sz-card-sub";
  dash.textContent = "–";
  var unit = document.createElement("span");
  unit.className = "sz-card-sub";
  body.appendChild(label);
  body.appendChild(low);
  body.appendChild(dash);
  body.appendChild(high);
  body.appendChild(unit);
  var names = { low: "", high: "" };

  low.onchange = function () {
    if (names.low) api.setParam(names.low, low.value);
  };
  high.onchange = function () {
    if (names.high) api.setParam(names.high, high.value);
  };
  return {
    update: function (rows, props) {
      names.low = props["param-min"];
      names.high = props["param-max"];
      label.textContent = props.label || host.getAttribute("data-card-title") || "";
      unit.textContent = props.unit || "";
    },
  };
});
