shuzi.components.schema("table@1",[{"name":"query","type":"string","required":true,"label":"查询","description":"页面里声明的查询名","maxLength":64},{"name":"columns","type":"fields","required":true,"label":"列","description":"维度和度量，逗号分隔，按这个顺序排"},{"name":"description","type":"string","default":"","label":"口径说明","description":"标题旁的一行小字","maxLength":200},{"name":"rank","type":"boolean","default":false,"label":"排行形态","description":"多一列名次，第一个度量画成条（按返回的顺序，不重排）"},{"name":"percents","type":"fields","label":"百分比列","description":"这些列的值是比率，显示成百分比"},{"name":"integers","type":"fields","label":"整数列","description":"这些列不带小数（单量、人数）"},{"name":"currencies","type":"fields","label":"金额列","description":"这些列带币种符号（币种见 currency）"},{"name":"signed","type":"fields","label":"正负着色的列","description":"这些列正数前面写 +、用正向色，负数用负向色（差额、增减额、变化率）；默认不着色"},{"name":"currency","type":"string","default":"CNY","maxLength":3,"pattern":"[A-Z]{3}","patternHint":"三位大写币种代码，如 CNY、USD、EUR","label":"币种","description":"金额列的币种代码（CNY、USD…），只管显示的符号"},{"name":"column-labels","type":"list","keyed":"field","maxLength":80,"pattern":"[^=]+=.{1,40}","patternHint":"写成 字段=显示名，逗号分隔","label":"列的显示名","description":"要改名的列，写成 字段=显示名，逗号分隔（如 orders.gmv=销售额）；没写的用语义模型里的名字"},{"name":"badges","type":"fields","label":"标签列","description":"这些列的值画成小标签（状态、类型、会员等级）；颜色按 badge-tones，没写到的值用中性色"},{"name":"badge-tones","type":"list","maxLength":80,"pattern":"[^=]{1,40}=(positive|negative|warning|neutral|accent)","patternHint":"写成 值=颜色，颜色是 positive / negative / warning / neutral / accent 之一，逗号分隔","label":"标签颜色","description":"标签列里哪个值用什么颜色，写成 值=颜色（如 已完成=positive,待发货=warning,退款=negative）；positive 好、negative 坏、warning 注意、accent 主色、neutral 中性"},{"name":"column-decimals","type":"list","keyed":"field","maxLength":80,"pattern":"[^=]+=[0-6]","patternHint":"写成 字段=位数（0–6），逗号分隔","label":"列的小数位","description":"单独定某几列的小数位，写成 字段=位数（0–6），逗号分隔；没写的用 decimals"},{"name":"decimals","type":"number","default":2,"label":"小数位","description":"其余数字列的小数位，0–6","min":0,"max":6,"step":1},{"name":"page-size","type":"number","default":10,"label":"每页行数","description":"每页行数（0 = 不分页）；页脚可以换每页行数、跳到第几页","min":0,"max":500,"step":1},{"name":"search","type":"boolean","default":true,"label":"搜索框","description":"在已返回的行里按文字找"},{"name":"frozen","type":"number","default":1,"label":"冻结左边几列","description":"横向滚动时不动","min":0,"max":10,"step":1},{"name":"freeze-menu","type":"boolean","default":false,"label":"冻结列下拉","description":"工具条上放一个「冻结 N 列」下拉，看的人自己选冻结左边几列（初始是 frozen）；只改这一页的显示"},{"name":"density","type":"enum","enum":["compact","normal","comfortable"],"default":"normal","label":"行高","description":"compact 紧凑、normal 标准、comfortable 宽松"},{"name":"sticky","type":"boolean","default":true,"label":"表头吸顶","description":"行多时表格在最大高度里滚动、表头不动；关掉 = 整表展开"},{"name":"max-height","type":"number","default":480,"min":120,"max":1200,"step":1,"label":"最大高度","description":"表格区域的最大高度（像素），120–1200；超过就在框里滚动"},{"name":"striped","type":"boolean","default":false,"label":"斑马纹","description":"隔行换底色"},{"name":"column-filter","type":"boolean","default":false,"label":"按列筛选","description":"每列表头下多一个筛选框：文字列按包含，数字列可写 >100、<=5、10~20，日期列可写 2026-01 或 2026-01-01~2026-03-31；只在已返回的行里筛"},{"name":"limit","type":"number","default":0,"min":0,"max":500,"step":1,"label":"只显示前几行","description":"排行形态常用（如 10）；0 = 全部。按查询返回的顺序取，排序要在查询里定"}]);







shuzi.components.register("table@1", function (host, api) {
  var frame = api.frame("sz-table-wrap");
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  var tools = el("div", "sz-table-tools");
  var find = el("input", "sz-input");
  find.type = "search";
  find.placeholder = "在已返回的行里搜索";
  find.setAttribute("aria-label", "在已返回的行里搜索");
  var menu = el("details", "sz-menu sz-table-columns");
  var menuButton = el("summary", "sz-chip", "列");
  menuButton.setAttribute("aria-label", "显示哪些列");
  var menuPanel = el("div", "sz-menu-panel");
  menu.appendChild(menuButton);
  menu.appendChild(menuPanel);
  var save = el("button", "sz-chip", "导出 CSV");
  save.type = "button";

  var freeze = el("select", "sz-input sz-table-freeze");
  freeze.setAttribute("aria-label", "冻结左边几列");
  tools.appendChild(find);
  tools.appendChild(freeze);
  tools.appendChild(menu);
  tools.appendChild(save);
  var mount = el("div");
  var foot = el("div", "sz-table-foot");
  var count = el("span", "sz-table-count");
  var jump = el("label", "sz-table-jump");
  var jumpInput = el("input", "sz-input");
  jumpInput.type = "number";
  jumpInput.min = "1";
  jumpInput.setAttribute("aria-label", "跳到第几页");
  jump.appendChild(document.createTextNode("跳到第 "));
  jump.appendChild(jumpInput);
  jump.appendChild(document.createTextNode(" 页"));
  foot.appendChild(count);
  foot.appendChild(jump);
  frame.content.appendChild(tools);
  frame.content.appendChild(mount);
  frame.content.appendChild(foot);
  var table = null;
  var widths = {};
  var hidden = {};
  var frozenChoice = null;
  var last = null;
  var TONES = { positive: 1, negative: 1, warning: 1, neutral: 1, accent: 1 };

  function csvCell(value) {
    var text = value == null ? "" : String(value);

    if (/^[=+\-@]/.test(text) && !/^[+-]?\d/.test(text)) text = "'" + text;
    return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function keyed(list) {
    var out = {};
    for (var i = 0; i < (list || []).length; i++) {
      var at = list[i].indexOf("=");
      if (at > 0) out[list[i].slice(0, at).replace(/\s+$/, "")] = list[i].slice(at + 1).replace(/^\s+/, "");
    }
    return out;
  }
  function escape(text) {
    return String(text).replace(/[&<>]/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch];
    });
  }

  function numberMatch(text, value) {
    var n = Number(value);
    var range = /^\s*(-?[\d.]+)\s*~\s*(-?[\d.]+)\s*$/.exec(text);
    if (range) return n >= Number(range[1]) && n <= Number(range[2]);
    var op = /^\s*(>=|<=|>|<|=)?\s*(-?[\d.]+)\s*$/.exec(text);
    if (!op) return true;
    var x = Number(op[2]);
    return op[1] === ">=" ? n >= x : op[1] === "<=" ? n <= x : op[1] === ">" ? n > x : op[1] === "<" ? n < x : n === x;
  }
  function dateMatch(text, value) {
    var shown = api.timeText(value);
    var range = /^\s*(\S+)\s*~\s*(\S+)\s*$/.exec(text);
    if (range) return shown.slice(0, range[1].length) >= range[1] && shown.slice(0, range[2].length) <= range[2];
    return shown.indexOf(text.replace(/^\s+|\s+$/g, "")) === 0;
  }

  var self = {
    update: function (rows, props, info) {
      if (!window.Tabulator) throw new Error("表格库没有加载");
      last = [rows, props, info];
      var kit = api.charts(info);
      var columns = props.columns || [];
      if (!columns.length) throw new Error("没有写要显示哪些列（data-columns）");
      for (var c = 0; c < columns.length; c++)
        if (!(columns[c] in rows[0])) throw new Error("查询结果里没有 " + columns[c]);
      var measures = (info.annotation && info.annotation.measures) || {};
      var times = (info.annotation && info.annotation.timeDimensions) || {};
      var percents = props.percents || [];
      var integers = props.integers || [];
      var currencies = props.currencies || [];
      var signed = props.signed || [];
      var names = keyed(props["column-labels"]);
      var places = keyed(props["column-decimals"]);
      var decimals = props.decimals == null ? 2 : props.decimals;
      var badges = props.badges || [];
      var tones = keyed(props["badge-tones"]);
      var frozen = frozenChoice == null ? props.frozen || 0 : frozenChoice;
      var numeric = function (field) {
        return field in measures || percents.indexOf(field) >= 0 || integers.indexOf(field) >= 0 || currencies.indexOf(field) >= 0;
      };
      var isTime = function (field) {
        if (field in times) return true;
        for (var r = 0; r < rows.length && r < 5; r++) if (/^\d{4}-\d{2}-\d{2}T/.test(String(rows[r][field]))) return true;
        return false;
      };
      var show = function (field, value) {
        if (value == null || value === "") return "";
        if (!numeric(field)) return api.timeText(value);
        if (percents.indexOf(field) >= 0) return api.format.percent(String(value));
        var digits = places[field] != null ? Number(places[field]) : integers.indexOf(field) >= 0 ? 0 : decimals;
        return api.number(value, {
          format: currencies.indexOf(field) >= 0 ? "currency" : "amount",
          decimals: digits,
          currency: props.currency,
        });
      };
      var title = function (field) {
        return names[field] || kit.label(field);
      };
      var shown = props.limit > 0 ? rows.slice(0, props.limit) : rows;
      frame.sub.textContent = props.description || "";
      host.setAttribute("data-density", props.density || "normal");
      host.setAttribute("data-striped", String(props.striped === true));
      find.hidden = props.search === false;
      save.hidden = !window.shuzi.canExport;
      count.textContent =
        "已返回 " +
        rows.length +
        " 行" +
        (shown.length < rows.length ? "，显示前 " + shown.length + " 行" : "") +
        "；排序、搜索和筛选只在这些行里进行";


      var barField = null;
      var max = 0;
      if (props.rank === true)
        for (var b = 0; b < columns.length; b++)
          if (numeric(columns[b]) && percents.indexOf(columns[b]) < 0) {
            barField = columns[b];
            break;
          }
      if (barField) for (var r = 0; r < shown.length; r++) max = Math.max(max, Number(shown[r][barField]) || 0);

      var defs = [];
      if (props.rank === true)
        defs.push({
          title: "#",
          field: "__rank",
          width: 56,
          headerSort: false,
          resizable: false,
          frozen: frozen > 0,
          formatter: function (cell) {
            var n = cell.getValue();
            var tag = el("span", "sz-rank", String(n));
            if (n <= 3) tag.setAttribute("data-top", "");
            return tag;
          },
        });
      for (var i = 0; i < columns.length; i++)
        (function (field, index) {
          var isNumber = numeric(field);
          var key = "c" + index;
          var def = {
            title: title(field),
            field: key,
            hozAlign: isNumber && field !== barField ? "right" : "left",
            headerHozAlign: isNumber && field !== barField ? "right" : "left",
            sorter: isNumber ? "number" : "string",
            frozen: index < frozen,
            minWidth: field === barField ? 180 : 96,
            visible: !hidden[field],
            formatter: function (cell) {
              var text = show(field, cell.getValue());
              if (badges.indexOf(field) >= 0 && text !== "") {
                var badge = el("span", "sz-badge", text);
                var tone = tones[String(cell.getValue())];
                badge.setAttribute("data-tone", TONES[tone] ? tone : "neutral");
                return badge;
              }
              var n = Number(cell.getValue());
              if (signed.indexOf(field) >= 0 && isFinite(n) && /[1-9]/.test(text))
                return '<span style="color:var(--sz-' + (n > 0 ? "positive" : "negative") + ')">' + (n > 0 ? "+" : "") + escape(text) + "</span>";
              if (field !== barField) return escape(text);
              var wrap = el("div", "sz-cell-bar");
              var label = el("span", "", text);
              var track = el("div", "sz-bar");
              var fill = el("i");
              fill.style.width = (max > 0 ? Math.max(0, Math.min(100, (Number(cell.getValue()) / max) * 100)) : 0) + "%";
              track.appendChild(fill);
              wrap.appendChild(label);
              wrap.appendChild(track);
              return wrap;
            },
          };
          if (widths[field]) def.width = widths[field];
          if (props["column-filter"] === true) {
            var time = !isNumber && isTime(field);
            def.headerFilter = "input";
            def.headerFilterPlaceholder = isNumber ? ">100、10~20" : time ? "2026-01、起~止" : "包含…";
            def.headerFilterFunc = function (text, value) {
              if (!text) return true;
              if (isNumber) return numberMatch(text, value);
              if (time) return dateMatch(text, value);
              var needle = String(text).toLowerCase();
              return String(show(field, value)).toLowerCase().indexOf(needle) >= 0;
            };
          }
          defs.push(def);
        })(columns[i], i);

      var data = shown.map(function (row, at) {
        var item = { __rank: at + 1 };
        for (var k = 0; k < columns.length; k++) item["c" + k] = row[columns[k]];
        return item;
      });
      if (table) table.destroy();
      var size = props["page-size"] == null ? 10 : props["page-size"];
      var paged = size > 0 && shown.length > size;
      var sizes = [10, 20, 50, 100];
      if (paged && sizes.indexOf(size) < 0) sizes.push(size);
      sizes.sort(function (a, z) {
        return a - z;
      });
      var options = {
        data: data,
        columns: defs,
        layout: "fitColumns",
        pagination: paged,
        paginationSize: size > 0 ? size : undefined,
        paginationSizeSelector: paged ? sizes : undefined,
        columnDefaults: { headerSortTristate: true, resizable: true },
        locale: "zh",
        langs: {
          zh: {
            pagination: { first: "首页", last: "末页", prev: "上一页", next: "下一页", page_size: "每页" },
            headerFilters: { default: "筛选…" },
          },
        },
      };

      if (props.sticky !== false) options.maxHeight = props["max-height"] || 480;
      table = new window.Tabulator(mount, options);


      table.on("tableBuilt", function () {
        var bar = mount.querySelector(".tabulator-footer-contents");
        if (bar) {
          bar.insertBefore(count, bar.firstChild);
          bar.appendChild(jump);
        } else {
          foot.appendChild(count);
          foot.appendChild(jump);
        }
        foot.hidden = !!bar;
      });
      table.on("columnResized", function (column) {
        var index = Number(String(column.getField()).slice(1));
        if (columns[index]) widths[columns[index]] = column.getWidth();
      });


      menuPanel.textContent = "";
      var list = el("div", "sz-menu-list");
      for (var m = 0; m < columns.length; m++)
        (function (field, index) {
          var row = el("label", "sz-menu-item");
          var check = el("input");
          check.type = "checkbox";
          check.checked = !hidden[field];
          check.onchange = function () {
            hidden[field] = !check.checked;
            if (check.checked) table.showColumn("c" + index);
            else table.hideColumn("c" + index);
          };
          row.appendChild(check);
          row.appendChild(el("span", "", title(field)));
          list.appendChild(row);
        })(columns[m], m);
      menuPanel.appendChild(list);

      jump.hidden = !paged;
      jumpInput.value = "";
      jumpInput.max = String(Math.ceil(shown.length / Math.max(1, size)));
      jumpInput.onkeydown = function (event) {
        if (event.key !== "Enter") return;
        var page = Math.max(1, Math.min(Number(jumpInput.max), Math.round(Number(jumpInput.value) || 1)));
        jumpInput.value = String(page);
        table.setPage(page);
      };

      freeze.hidden = props["freeze-menu"] !== true;
      if (!freeze.hidden) {
        freeze.textContent = "";
        var most = Math.max(frozen, Math.min(6, columns.length - 1));
        for (var f = 0; f <= most; f++) {
          var option = el("option", "", f ? "冻结 " + f + " 列" : "不冻结");
          option.value = String(f);
          freeze.appendChild(option);
        }
        freeze.value = String(frozen);
        freeze.onchange = function () {
          frozenChoice = Number(freeze.value) || 0;
          if (last) self.update(last[0], last[1], last[2]);
        };
      }
      find.value = "";
      find.oninput = function () {
        var keyword = find.value.replace(/^\s+|\s+$/g, "");
        if (!keyword) return table.clearFilter();
        table.setFilter(function (item) {
          for (var k = 0; k < columns.length; k++)
            if (String(show(columns[k], item["c" + k])).indexOf(keyword) >= 0 || String(item["c" + k]).indexOf(keyword) >= 0)
              return true;
          return false;
        });
      };

      save.onclick = function () {
        var lines = [columns.map(function (field) { return csvCell(title(field)); }).join(",")];
        for (var r2 = 0; r2 < shown.length; r2++)
          lines.push(columns.map(function (field) { return csvCell(shown[r2][field]); }).join(","));
        window.shuzi
          .download({ name: (host.getAttribute("data-card-title") || "表格") + ".csv", type: "text/csv", content: "﻿" + lines.join("\n") })
          .catch(function () {});
      };
    },
  };
  return self;
});
