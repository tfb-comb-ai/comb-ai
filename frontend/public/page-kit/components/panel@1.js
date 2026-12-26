shuzi.components.schema("panel@1",[{"name":"description","type":"string","default":"","label":"说明","description":"标题旁的一行小字","maxLength":200}]);



shuzi.components.register("panel@1", function (host, api) {
  var frame = api.frame("sz-panel");
  for (var i = 0; i < api.slot.length; i++) frame.content.appendChild(api.slot[i]);
  return {
    update: function (rows, props) {
      frame.sub.textContent = props.description || "";
    },
  };
});
