shuzi.components.schema("filter@1",[{"name":"param","type":"string","required":true,"label":"参数名","description":"查询里用 {\"$param\": \"这个名字\"} 引用","maxLength":64},{"name":"label","type":"string","default":"","label":"名称","description":"控件前面的小字；不写用图卡标题","maxLength":40},{"name":"mode","type":"enum","enum":["select","chips","search"],"default":"select","label":"形态","description":"select 下拉（选项多、可搜索）；chips 平铺（选项少于七八个）；search 关键词输入"},{"name":"query","type":"string","required":false,"label":"选项来自哪个查询","description":"不写就用 data-options","maxLength":64},{"name":"field","type":"field","required":false,"label":"选项用哪个维度","description":"配合 data-query"},{"name":"options","type":"list","label":"写死的选项","description":"逗号分隔","maxLength":80},{"name":"multi","type":"boolean","default":false,"label":"多选","description":"值是数组"},{"name":"apply","type":"enum","enum":["auto","immediate","confirm"],"default":"auto","label":"何时生效","description":"auto：单选选了就生效，多选点「确定」才生效（免得每点一下都重新取数）"},{"name":"searchable","type":"boolean","default":true,"label":"可搜索","description":"下拉里有搜索框（单选也用可搜索的下拉）；false 时单选用原生下拉"},{"name":"select-all","type":"boolean","default":true,"label":"全选","description":"多选的下拉里有「全选」（选中当前搜到的全部）"}]);





shuzi.components.register("filter@1", function (host, api, body) {
  host.classList.add("sz-filter");
  var label = document.createElement("span");
  label.className = "sz-card-sub";
  var control = document.createElement("span");
  control.className = "sz-filter-options";
  body.appendChild(label);
  body.appendChild(control);
  var props = {};
  var options = [];
  var applied = null;
  var pending = null;
  var searched = "";

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function confirmFirst() {
    return props.apply === "confirm" || (props.apply !== "immediate" && props.multi === true);
  }
  function commit(value) {
    applied = value;
    pending = props.multi ? value.slice() : value;
    api.setParam(props.param, value);
    render();
  }
  function choose(value) {
    if (props.multi) {
      var at = pending.indexOf(value);
      if (at >= 0) pending.splice(at, 1);
      else pending.push(value);
    } else pending = pending === value ? "" : value;
    if (confirmFirst()) render();
    else commit(props.multi ? pending.slice() : pending);
  }
  function actions(into) {
    if (!confirmFirst()) return;
    var ok = el("button", "sz-chip sz-filter-ok", "确定");
    ok.type = "button";
    ok.disabled = same(pending, applied);
    ok.onclick = function () {
      commit(props.multi ? pending.slice() : pending);
    };
    var reset = el("button", "sz-chip", "清空");
    reset.type = "button";
    reset.onclick = function () {
      commit(props.multi ? [] : "");
    };
    into.appendChild(ok);
    into.appendChild(reset);
  }
  function picked(value) {
    return props.multi ? pending.indexOf(value) >= 0 : pending === value;
  }

  function renderChips() {
    if (!props.multi) {
      var all = el("button", "sz-chip", "全部");
      all.type = "button";
      all.setAttribute("aria-pressed", String(pending === ""));
      all.onclick = function () {
        choose("");
      };
      control.appendChild(all);
    }
    for (var i = 0; i < options.length; i++) {
      var chip = el("button", "sz-chip", options[i]);
      chip.type = "button";
      chip.setAttribute("aria-pressed", String(picked(options[i])));
      chip.onclick = (function (value) {
        return function () {
          choose(value);
        };
      })(options[i]);
      control.appendChild(chip);
    }
    actions(control);
  }
  function renderSelect() {
    if (!props.multi && props.searchable === false) {
      var select = el("select", "sz-input");
      select.setAttribute("aria-label", label.textContent);
      select.appendChild(new Option("全部", ""));
      for (var i = 0; i < options.length; i++) select.appendChild(new Option(options[i], options[i]));
      select.value = pending;
      select.onchange = function () {
        pending = select.value;
        if (confirmFirst()) render();
        else commit(pending);
      };
      control.appendChild(select);
      actions(control);
      return;
    }

    var box = el("details", "sz-menu");
    box.open = host.getAttribute("data-open") === "true";
    box.ontoggle = function () {
      host.setAttribute("data-open", String(box.open));
    };
    var summary = props.multi ? (pending.length ? "已选 " + pending.length + " 项" : "全部") : pending || "全部";
    box.appendChild(el("summary", "sz-input", summary));
    var panel = el("div", "sz-menu-panel");
    var list = el("div", "sz-menu-list");
    var keyword = searched;
    var visible = function () {
      var out = [];
      for (var i = 0; i < options.length; i++) if (!keyword || options[i].indexOf(keyword) >= 0) out.push(options[i]);
      return out;
    };
    var draw = function () {
      list.textContent = "";
      var shown = visible();
      if (!props.multi && !keyword) shown = [""].concat(shown);
      for (var i = 0; i < shown.length; i++) {
        var row = el("label", "sz-menu-item");
        var check = el("input");
        check.type = props.multi ? "checkbox" : "radio";
        check.name = "sz-filter-" + (props.param || "");
        check.checked = props.multi ? picked(shown[i]) : pending === shown[i];
        check.onchange = (function (value) {
          return function () {
            if (props.multi) return choose(value);
            pending = value;
            box.open = false;
            host.setAttribute("data-open", "false");
            if (confirmFirst()) render();
            else commit(value);
          };
        })(shown[i]);
        row.appendChild(check);
        row.appendChild(el("span", "", shown[i] === "" ? "全部" : shown[i]));
        list.appendChild(row);
      }
      if (!shown.length) list.appendChild(el("div", "sz-card-sub", "没有匹配的选项"));
    };
    if (props.searchable !== false || options.length > 8) {
      var find = el("input", "sz-input");
      find.type = "search";
      find.placeholder = "搜索选项";
      find.setAttribute("aria-label", "搜索选项");
      find.value = searched;
      find.oninput = function () {
        keyword = searched = find.value.replace(/^\s+|\s+$/g, "");
        draw();
      };
      panel.appendChild(find);
    }
    if (props.multi && props["select-all"] !== false) {

      var all = el("button", "sz-chip sz-filter-all", "全选");
      all.type = "button";
      all.onclick = function () {
        var shown = visible();
        for (var i = 0; i < shown.length; i++) if (pending.indexOf(shown[i]) < 0) pending.push(shown[i]);
        if (confirmFirst()) render();
        else commit(pending.slice());
      };
      panel.appendChild(all);
    }
    draw();
    panel.appendChild(list);
    var foot = el("div", "sz-menu-foot");
    actions(foot);
    panel.appendChild(foot);
    box.appendChild(panel);
    control.appendChild(box);
  }
  function renderSearch() {
    var input = el("input", "sz-input");
    input.type = "search";
    input.placeholder = "输入后回车";
    input.setAttribute("aria-label", label.textContent);
    input.value = applied || "";
    var go = function () {
      commit(input.value.replace(/^\s+|\s+$/g, ""));
    };
    input.onkeydown = function (event) {
      if (event.key === "Enter") go();
    };
    input.onsearch = go;
    control.appendChild(input);
  }
  function render() {
    control.textContent = "";
    if (props.mode === "search") renderSearch();
    else if (props.mode === "chips") renderChips();
    else renderSelect();
  }

  return {
    keepEmpty: true,
    update: function (rows, next) {
      props = next;
      label.textContent = props.label || host.getAttribute("data-card-title") || "";
      if (props.query && props.field) {

        options = [];
        for (var i = 0; i < rows.length; i++) {
          var value = rows[i][props.field];
          if (value != null && options.indexOf(String(value)) < 0) options.push(String(value));
        }
      } else options = (props.options || []).slice();
      if (applied === null) {
        applied = props.multi ? [] : "";
        pending = props.multi ? [] : "";
      }
      render();
    },

    sync: function (value) {
      var next = props.multi ? (Array.isArray(value) ? value.slice() : value ? [String(value)] : []) : Array.isArray(value) ? value[0] || "" : value || "";
      if (same(next, applied)) return;
      applied = next;
      pending = props.multi ? next.slice() : next;
      render();
    },
  };
});
