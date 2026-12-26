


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
