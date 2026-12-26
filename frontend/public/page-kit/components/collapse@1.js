shuzi.components.schema("collapse@1",[{"name":"open","type":"boolean","default":true,"label":"默认展开","description":"页面打开时是不是展开的"}]);



shuzi.components.register("collapse@1", function (host, api, body) {
  host.classList.add("sz-card");
  var details = document.createElement("details");
  details.className = "sz-collapse";
  var summary = document.createElement("summary");
  summary.className = "sz-card-title";
  summary.textContent = host.getAttribute("data-card-title") || "";
  var content = document.createElement("div");
  content.className = "sz-collapse-body";
  for (var i = 0; i < api.slot.length; i++) content.appendChild(api.slot[i]);
  details.appendChild(summary);
  details.appendChild(content);
  body.appendChild(details);
  var set = false;
  return {
    update: function (rows, props) {
      if (set) return;
      set = true;
      details.open = props.open !== false;
    },
  };
});
