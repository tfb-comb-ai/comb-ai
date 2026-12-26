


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
