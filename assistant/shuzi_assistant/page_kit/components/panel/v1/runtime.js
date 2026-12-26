


shuzi.components.register("panel@1", function (host, api) {
  var frame = api.frame("sz-panel");
  for (var i = 0; i < api.slot.length; i++) frame.content.appendChild(api.slot[i]);
  return {
    update: function (rows, props) {
      frame.sub.textContent = props.description || "";
    },
  };
});
