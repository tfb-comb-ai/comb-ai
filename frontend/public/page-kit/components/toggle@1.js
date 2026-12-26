shuzi.components.schema("toggle@1",[{"name":"param","type":"string","required":true,"label":"参数","description":"写进哪个筛选参数","maxLength":64},{"name":"on","type":"list","required":true,"label":"打开时的值","description":"打开时写进参数的值；多个用逗号分隔","maxLength":80},{"name":"off","type":"list","label":"关上时的值","description":"关上时写的值；不写 = 关上就不筛选","maxLength":80},{"name":"label","type":"string","default":"","label":"名称","description":"开关旁边的字；不写用图卡标题","maxLength":40},{"name":"default","type":"boolean","default":false,"label":"默认打开","description":"页面打开时是不是开着"}]);



shuzi.components.register("toggle@1", function (host, api, body) {
  host.classList.add("sz-filter");
  var wrap = document.createElement("label");
  wrap.className = "sz-toggle";
  var input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  var track = document.createElement("i");
  var text = document.createElement("span");
  wrap.appendChild(input);
  wrap.appendChild(track);
  wrap.appendChild(text);
  body.appendChild(wrap);
  var current = null;
  var booted = false;
  function write() {
    if (current) api.setParam(current.param, input.checked ? current.on || [] : current.off || "");
  }
  input.onchange = write;
  return {
    update: function (rows, props) {
      current = props;
      text.textContent = props.label || host.getAttribute("data-card-title") || "";
      if (!booted) {
        booted = true;
        input.checked = props["default"] === true;
        if (input.checked || (props.off && props.off.length)) write();
      }
    },

    sync: function (value) {
      var now = Array.isArray(value) ? value.join(",") : String(value == null ? "" : value);
      input.checked = !!current && now !== "" && now === (current.on || []).join(",");
    },
  };
});
