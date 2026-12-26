shuzi.components.schema("timeline@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"time","type":"field","required":true,"label":"时间","description":"事件的时间（维度）"},{"name":"title","type":"field","required":true,"label":"标题","description":"事件的标题（维度）"},{"name":"text","type":"field","label":"说明","description":"标题下面的一段话（维度，可选）"},{"name":"tag","type":"field","label":"标签","description":"标题旁的小标签，如类型（维度，可选）"},{"name":"description","type":"string","default":"","label":"口径说明","description":"图卡标题旁的一行小字","maxLength":200}]);



shuzi.components.register("timeline@1", function (host, api) {
  var frame = api.frame("sz-timeline");
  return {
    update: function (rows, props, info) {
      api.charts(info).need(rows, [props.time, props.title, props.text, props.tag]);
      frame.sub.textContent = props.description || "";
      frame.content.textContent = "";
      var add = function (parent, tag, className, text) {
        var node = document.createElement(tag);
        node.className = className;
        node.textContent = text;
        parent.appendChild(node);
        return node;
      };
      for (var i = 0; i < rows.length; i++) {
        var item = add(frame.content, "div", "sz-timeline-item", "");
        add(item, "time", "sz-timeline-time", api.timeText(rows[i][props.time]));
        var main = add(item, "div", "sz-timeline-main", "");
        var head = add(main, "div", "sz-timeline-head", "");
        add(head, "span", "sz-timeline-title", String(rows[i][props.title]));
        if (props.tag && rows[i][props.tag] != null && rows[i][props.tag] !== "") add(head, "span", "sz-delta", String(rows[i][props.tag]));
        if (props.text && rows[i][props.text] != null && rows[i][props.text] !== "")
          add(main, "div", "sz-timeline-text", String(rows[i][props.text]));
      }
    },
  };
});
