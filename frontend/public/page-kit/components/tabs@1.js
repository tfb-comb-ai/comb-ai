shuzi.components.schema("tabs@1",[{"name":"default","type":"string","default":"","label":"默认页","description":"打开时显示哪一页（写它的 data-tab 名字）；不写就是第一页","maxLength":40}]);




shuzi.components.register("tabs@1", function (host, api, body) {
  host.classList.add("sz-tabs");
  var bar = document.createElement("div");
  bar.className = "sz-tabs-bar";
  bar.setAttribute("role", "tablist");
  body.appendChild(bar);
  var pages = [];
  for (var i = 0; i < api.slot.length; i++) {
    var node = api.slot[i];
    if (node.nodeType !== 1) continue;
    body.appendChild(node);
    var name = node.getAttribute("data-tab");
    if (!name) continue;
    node.setAttribute("role", "tabpanel");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "sz-tab";
    button.setAttribute("role", "tab");
    button.textContent = name;
    bar.appendChild(button);
    pages.push({ name: name, node: node, button: button });
  }
  function show(name) {
    for (var p = 0; p < pages.length; p++) {
      var on = pages[p].name === name;
      pages[p].node.hidden = !on;
      pages[p].button.setAttribute("aria-selected", String(on));
    }
  }
  bar.onclick = function (event) {
    for (var p = 0; p < pages.length; p++) if (pages[p].button === event.target) show(pages[p].name);
  };
  var shown = false;
  return {
    update: function (rows, props) {
      if (shown) return;
      shown = true;
      if (!pages.length) throw new Error("没有页：每一页写成 <div data-tab=\"名字\">…</div>");
      var first = pages[0].name;
      for (var p = 0; p < pages.length; p++) if (pages[p].name === props["default"]) first = pages[p].name;
      show(first);
    },
  };
});
