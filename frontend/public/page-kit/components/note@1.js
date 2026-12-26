shuzi.components.schema("note@1",[{"name":"tone","type":"enum","enum":["info","success","warning","danger","accent"],"default":"info","label":"语气","description":"提示 / 好消息 / 需要注意 / 风险 / 主色强调（accent：主色铺底，放一句最重要的结论）"}]);



shuzi.components.register("note@1", function (host, api, body) {
  host.classList.add("sz-note");
  var title = document.createElement("div");
  title.className = "sz-note-title";
  title.textContent = host.getAttribute("data-card-title") || "";
  var text = document.createElement("div");
  text.className = "sz-note-text";
  for (var i = 0; i < api.slot.length; i++) text.appendChild(api.slot[i]);
  body.appendChild(title);
  body.appendChild(text);
  return {
    update: function (rows, props) {
      host.setAttribute("data-tone", props.tone || "info");
    },
  };
});
