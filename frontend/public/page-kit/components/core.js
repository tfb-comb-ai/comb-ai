














(function () {
  var TEXT = {
    loading: "加载中…",
    empty: "这个范围内没有数据",
    badQueries: "页面里的查询声明（#sz-queries）不是合法的 JSON：",
    noComponent: "平台没有这个组件：",
    noQuery: "页面里没有声明这个查询：",
    noQueryName: "这张图卡没有写要用哪个查询（data-query）",
    badSource: "不认识的数据来源：",
    failed: "这张图卡画不出来：",
    picked: "已筛选：",
    clear: "清除筛选",
    truncated: "数据被截断，聚合结果不可靠：请在查询里汇总或缩小范围",
    detail: "明细：",
    detailClose: "关闭明细",
    detailLoading: "正在取明细…",
    detailEmpty: "这一项没有明细",
    detailMore: "只显示前 50 行",
  };
  var defs = {};
  var schemas = {};
  var params = {};
  var queries = {};
  var cards = [];
  var seqs = {};
  var runs = {};
  var results = {};
  var reporting = null;
  var started = false;
  var booting = false;
  var declared = { ok: true, queries: {} };

  function isParam(value) {
    return !!value && typeof value === "object" && !Array.isArray(value) && typeof value.$param === "string";
  }
  function isEmpty(value) {
    return value == null || value === "" || (Array.isArray(value) && value.length === 0);
  }
  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }
  function message(error) {
    return error && error.message ? error.message : String(error);
  }



  function resolveFilter(filter, values) {
    var group = Array.isArray(filter.and) ? "and" : Array.isArray(filter.or) ? "or" : null;
    if (group) {
      var kept = [];
      for (var i = 0; i < filter[group].length; i++) {
        var child = resolveFilter(filter[group][i], values);
        if (child) kept.push(child);
      }
      if (!kept.length) return null;
      filter[group] = kept;
      return filter;
    }
    if (!isParam(filter.values)) return filter;
    var value = values[filter.values.$param];
    if (isEmpty(value)) return null;
    filter.values = Array.isArray(value) ? value.map(String) : [String(value)];
    return filter;
  }


  function resolveRequest(request, values) {
    var out = clone(request);
    var query = out.query;
    if (!query || typeof query !== "object") return out;
    if (Array.isArray(query.filters)) {
      var filters = [];
      for (var i = 0; i < query.filters.length; i++) {
        var filter = resolveFilter(query.filters[i], values);
        if (filter) filters.push(filter);
      }
      query.filters = filters;
    }
    if (Array.isArray(query.timeDimensions)) {
      for (var j = 0; j < query.timeDimensions.length; j++) {
        var time = query.timeDimensions[j];
        if (!isParam(time.dateRange)) continue;
        var range = values[time.dateRange.$param];
        if (isEmpty(range)) delete time.dateRange;
        else time.dateRange = range;
      }
    }
    return out;
  }


  function paramsIn(request) {
    var found = [];
    (function walk(node) {
      if (!node || typeof node !== "object") return;
      if (isParam(node)) {
        if (found.indexOf(node.$param) < 0) found.push(node.$param);
        return;
      }
      for (var key in node) if (Object.prototype.hasOwnProperty.call(node, key)) walk(node[key]);
    })(request);
    return found;
  }


  function fits(prop, text) {
    if (prop.maxLength && text.length > prop.maxLength) text = text.slice(0, prop.maxLength);
    if (prop.pattern && !new RegExp("^(?:" + prop.pattern + ")$").test(text)) return null;
    return text;
  }

  function clampNumber(prop, number) {
    if (prop.min != null && number < prop.min) number = prop.min;
    if (prop.max != null && number > prop.max) number = prop.max;
    if (prop.step) {
      var base = prop.min != null ? prop.min : 0;
      number = base + Math.round((number - base) / prop.step) * prop.step;
      number = Number(number.toFixed(10));
      if (prop.max != null && number > prop.max) number -= prop.step;
    }
    return number;
  }



  function propsOf(host, schema) {
    var props = {};
    for (var i = 0; i < schema.length; i++) {
      var prop = schema[i];
      var raw = host.getAttribute("data-" + prop.name);
      var value = prop["default"];
      if (raw != null && raw !== "") {
        if (prop.type === "number") {
          var number = Number(raw);
          if (isFinite(number)) value = clampNumber(prop, number);
        } else if (prop.type === "boolean") value = raw === "true";
        else if (prop.type === "fields" || prop.type === "list") {
          var parts = raw.split(",");
          value = [];
          for (var j = 0; j < parts.length; j++) {
            var item = parts[j].replace(/^\s+|\s+$/g, "");
            if (item && prop.type === "list") item = fits(prop, item);
            if (item) value.push(item);
          }
        } else if (prop.type === "enum") {
          if ((prop["enum"] || []).indexOf(raw) >= 0) value = raw;
        } else if (prop.type === "string") {
          var text = fits(prop, raw);
          if (text != null) value = text;
        } else value = raw;
      }
      if (value !== undefined) props[prop.name] = value;
    }
    return props;
  }





  function timeText(value) {
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(String(value));
    if (!m) return String(value);
    return m[2] === "00:00:00" ? m[1] : m[1] + " " + m[2];
  }


  function timeLabels(values) {
    var out = [];
    var months = values.length > 1;
    for (var i = 0; i < values.length; i++) {
      out.push(timeText(values[i]));
      if (!/^\d{4}-\d{2}-01$/.test(out[i])) months = false;
    }
    if (months) for (var j = 0; j < out.length; j++) out[j] = out[j].slice(0, 7);
    return out;
  }

  function units(value, unit, decimals) {
    var text = String(value == null ? "" : value).replace(/^\s+|\s+$/g, "");
    var match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
    if (!match || (!match[2] && !match[3])) return window.shuzi.format.amount(value, decimals);
    var whole = (match[2] || "0").replace(/^0+(?=\d)/, "");
    var shift = { yi: 8, wan: 4, million: 6, thousand: 3 }[unit] || 0;
    if (unit === "auto") shift = whole.length >= 9 ? 8 : whole.length >= 5 ? 4 : 0;

    if (!shift || /^0*$/.test(whole + (match[3] || ""))) return window.shuzi.format.amount(text, decimals);
    while (whole.length <= shift) whole = "0" + whole;
    var moved = match[1] + whole.slice(0, -shift) + "." + whole.slice(-shift) + (match[3] || "");
    var suffix = { 8: "亿", 4: "万", 6: "M", 3: "K" }[shift];


    if (!decimals) return window.shuzi.format.amount(moved, 2).replace(/\.?0+$/, "") + suffix;
    return window.shuzi.format.amount(moved, decimals) + suffix;
  }

  var SYMBOLS = { CNY: "¥", USD: "$", EUR: "€", GBP: "£", JPY: "JP¥", HKD: "HK$", TWD: "NT$", KRW: "₩", SGD: "S$" };

  function currencySymbol(code) {
    code = String(code || "CNY").toUpperCase();
    return SYMBOLS[code] || code + " ";
  }

  function shiftLeft(text, places) {
    var match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(String(text).replace(/^\s+|\s+$/g, ""));
    if (!match || (!match[2] && !match[3])) return String(text);
    var whole = match[2] || "0";
    while (whole.length <= places) whole = "0" + whole;
    return match[1] + whole.slice(0, whole.length - places) + "." + whole.slice(whole.length - places) + (match[3] || "");
  }

  function trimZeros(text) {
    var match = /^(.*?\d)(?:\.(\d+))?(\D*)$/.exec(text);
    if (!match) return text;
    var fraction = (match[2] || "").replace(/0+$/, "");
    return match[1] + (fraction ? "." + fraction : "") + match[3];
  }



  function formatNumber(value, opts) {
    var how = opts.format || "amount";
    var text = String(value == null ? "" : value);
    var digits = opts.decimals;
    if (how === "percent") {
      var ratio = opts.percentInput === "points" ? shiftLeft(text, 2) : text;

      if (digits == null) return window.shuzi.format.percent(ratio);
      var parts = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(String(ratio).replace(/^\s+|\s+$/g, ""));
      if (!parts || (!parts[2] && !parts[3])) return window.shuzi.format.percent(ratio);
      var fraction = (parts[3] || "") + "00";
      var points = ((parts[2] || "0") + fraction.slice(0, 2)).replace(/^0+(?=\d)/, "");
      return window.shuzi.format.amount(parts[1] + points + "." + fraction.slice(2), Math.max(0, Math.min(6, digits))) + "%";
    }
    if (digits == null) digits = how === "number" || how === "integer" ? 0 : 2;
    if (how === "integer") digits = 0;
    digits = Math.max(0, Math.min(6, digits));
    var out = opts.short ? units(text, opts.units || "none", digits) : window.shuzi.format.amount(text, digits);
    if (how === "auto") out = trimZeros(out);
    if (how === "currency") {
      var negative = out.charAt(0) === "-";
      out = (negative ? "-" : "") + currencySymbol(opts.currency) + (negative ? out.slice(1) : out);
    }
    return out;
  }








  function rangeOf(preset, now, options) {
    options = options || {};
    var clock = now ? new Date((now.length <= 10 ? now + "T00:00:00" : now) + "Z") : new Date();
    var get = function (name) {
      return now ? clock["getUTC" + name]() : clock["get" + name]();
    };
    var y = get("FullYear");
    var m = get("Month");
    var d = get("Date");
    var timed = options.precision === "datetime" || options.precision === "hour";
    var toDate = options.toDate === "now" || options.toDate === "off" ? options.toDate : "today";
    function two(n) {
      return ("0" + n).slice(-2);
    }
    function day(year, month, date, last) {
      var text = new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);
      return timed ? text + (last ? "T23:59:59" : "T00:00:00") : text;
    }

    function current() {
      if (toDate !== "now" || !timed) return day(y, m, d, true);
      var minute = options.precision === "hour" ? "59" : two(get("Minutes"));
      return day(y, m, d).slice(0, 10) + "T" + two(get("Hours")) + ":" + minute + ":59";
    }

    function running(first, last) {
      return [day(first[0], first[1], first[2]), toDate === "off" ? day(last[0], last[1], last[2], true) : current()];
    }
    function span(first, last) {
      return [day(first[0], first[1], first[2]), day(last[0], last[1], last[2], true)];
    }
    var today = [y, m, d];
    var quarter = m - (m % 3);
    var back = { last3d: 2, last7d: 6, last30d: 29, last90d: 89 }[preset];
    if (back != null) return [day(y, m, d - back), current()];
    var months = { last3m: 3, last6m: 6, last12m: 12 }[preset];
    if (months != null) return running([y, m - (months - 1), 1], [y, m + 1, 0]);
    if (preset === "today") return running(today, today);
    if (preset === "yesterday") return span([y, m, d - 1], [y, m, d - 1]);
    if (preset === "thisWeek") {
      var weekday = new Date(Date.UTC(y, m, d)).getUTCDay();
      var since = options.weekStart === "0" ? weekday : (weekday + 6) % 7;
      return running([y, m, d - since], [y, m, d - since + 6]);
    }
    if (preset === "thisMonth") return running([y, m, 1], [y, m + 1, 0]);
    if (preset === "lastMonth") return span([y, m - 1, 1], [y, m, 0]);
    if (preset === "thisQuarter") return running([y, quarter, 1], [y, quarter + 3, 0]);
    if (preset === "lastQuarter") return span([y, quarter - 3, 1], [y, quarter, 0]);
    if (preset === "thisYear") return running([y, 0, 1], [y, 11, 31]);
    if (preset === "lastYear") return span([y - 1, 0, 1], [y - 1, 11, 31]);
    if (preset === "thisHour" && timed) {
      var hour = two(get("Hours"));
      var date = day(y, m, d).slice(0, 10);
      return [date + "T" + hour + ":00:00", date + "T" + hour + ":59:59"];
    }
    return null;
  }



  function unitOf(value, precision) {
    var text = String(value == null ? "" : value);
    var match;
    function iso(year, month, date) {
      return new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);
    }
    function realDay(t) {
      var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
      return !!p && iso(+p[1], +p[2] - 1, +p[3]) === t;
    }
    if (precision === "quarter") {
      match = /^(\d{4})Q([1-4])$/.exec(text);
      if (!match) return null;
      var q = (+match[2] - 1) * 3;
      return [iso(+match[1], q, 1), iso(+match[1], q + 3, 0)];
    }
    if (precision === "month") {
      match = /^(\d{4})-(\d{2})$/.exec(text);
      if (!match || +match[2] < 1 || +match[2] > 12) return null;
      return [iso(+match[1], +match[2] - 1, 1), iso(+match[1], +match[2], 0)];
    }
    if (precision === "hour") {
      match = /^(\d{4}-\d{2}-\d{2})T(\d{2})$/.exec(text);
      if (!match || !realDay(match[1]) || +match[2] > 23) return null;
      return [text + ":00:00", text + ":59:59"];
    }
    if (precision === "datetime") {
      match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(text);
      if (!match || !realDay(match[1]) || +match[2] > 23 || +match[3] > 59) return null;
      return [text + ":00", text + ":59"];
    }
    return realDay(text) ? [text, text] : null;
  }


  function fixedRange(text, precision) {
    var parts = String(text == null ? "" : text).split("~");
    if (parts.length !== 2) return null;
    var first = unitOf(parts[0], precision);
    var last = unitOf(parts[1], precision);
    return first && last && first[0] <= last[0] ? [first[0], last[1]] : null;
  }



  function endUnit(range, precision, max) {
    if (!range || !range[1]) return max ? unitOf(max, precision) : null;
    var end = String(range[1]);
    if (precision === "quarter") {
      var month = +end.slice(5, 7);
      return unitOf(end.slice(0, 4) + "Q" + (Math.floor((month - 1) / 3) + 1), precision);
    }
    var width = { month: 7, hour: 13, datetime: 16 }[precision] || 10;
    return unitOf(end.slice(0, width), precision);
  }





  var FUNCS = ["sum", "avg", "count", "min", "max"];
  function parseFormula(text) {
    var tokens = [];
    var rest = String(text || "").replace(/\s+$/, "");
    var re = /^\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)|([-+*/()]))/;
    while (rest.length) {
      var hit = re.exec(rest);
      if (!hit) throw new Error("公式里有不认识的字符：" + rest.replace(/^\s+/, "").slice(0, 10));
      tokens.push(hit[1] != null ? ["number", hit[1]] : hit[2] != null ? ["name", hit[2]] : ["op", hit[3]]);
      rest = rest.slice(hit[0].length);
    }
    if (!tokens.length) throw new Error("公式是空的");
    var at = 0;
    function peek() {
      return tokens[at];
    }
    function take() {
      if (at >= tokens.length) throw new Error("公式没写完");
      return tokens[at++];
    }
    function expect(op, text) {
      var token = peek();
      if (!token || token[0] !== "op" || token[1] !== op) throw new Error(text);
      at++;
    }
    function expr() {
      var node = term();
      while (peek() && peek()[0] === "op" && (peek()[1] === "+" || peek()[1] === "-")) node = { op: take()[1], left: node, right: term() };
      return node;
    }
    function term() {
      var node = factor();
      while (peek() && peek()[0] === "op" && (peek()[1] === "*" || peek()[1] === "/")) node = { op: take()[1], left: node, right: factor() };
      return node;
    }
    function factor() {
      var token = take();
      if (token[0] === "number") return { number: Number(token[1]) };
      if (token[0] === "op" && token[1] === "-") return { op: "neg", left: factor() };
      if (token[0] === "op" && token[1] === "(") {
        var inner = expr();
        expect(")", "括号没有配对");
        return inner;
      }
      if (token[0] === "name") {
        if (FUNCS.indexOf(token[1]) < 0)
          throw new Error(token[1] + " 不能单独写：字段要放进 " + FUNCS.join(" / ") + " 里，如 sum(" + token[1] + ")；函数也只有这五个");
        expect("(", token[1] + " 后面要跟括号，如 " + token[1] + "(视图.字段)");
        var field = peek();
        if (!field || field[0] !== "name" || FUNCS.indexOf(field[1]) >= 0) throw new Error(token[1] + "(…) 里要写一个字段名");
        at++;
        expect(")", token[1] + "(" + field[1] + " 少了右括号");
        return { agg: token[1], field: field[1] };
      }
      throw new Error("公式在 " + token[1] + " 这里写错了");
    }
    var tree = expr();
    if (at !== tokens.length) throw new Error("公式在 " + tokens[at][1] + " 这里多了东西");
    var fields = [];
    (function walk(node) {
      if (!node) return;
      if (node.agg) fields.push(node.field);
      walk(node.left);
      walk(node.right);
    })(tree);
    return { tree: tree, fields: fields };
  }
  function evalFormula(node, rows) {
    if (node.number != null) return node.number;
    if (node.agg) {
      var values = [];
      var present = 0;
      for (var i = 0; i < rows.length; i++) {
        var raw = rows[i][node.field];
        if (raw == null || raw === "") continue;
        present++;
        var n = Number(raw);
        if (isFinite(n)) values.push(n);
      }
      if (node.agg === "count") return present;
      if (!values.length) return node.agg === "sum" ? 0 : null;
      var total = 0;
      for (var j = 0; j < values.length; j++) total += values[j];
      if (node.agg === "sum") return total;
      if (node.agg === "avg") return total / values.length;
      return node.agg === "min" ? Math.min.apply(null, values) : Math.max.apply(null, values);
    }
    if (node.op === "neg") {
      var inner = evalFormula(node.left, rows);
      return inner == null ? null : -inner;
    }
    var left = evalFormula(node.left, rows);
    var right = evalFormula(node.right, rows);
    if (left == null || right == null) return null;
    if (node.op === "+") return left + right;
    if (node.op === "-") return left - right;
    if (node.op === "*") return left * right;
    return right === 0 ? null : left / right;
  }
  function formula(text, rows) {
    var parsed = parseFormula(text);
    return { value: evalFormula(parsed.tree, rows), fields: parsed.fields };
  }





  function withComputedTitles(annotation, request) {
    var out = { measures: {}, dimensions: annotation.dimensions || {} };
    for (var key in annotation) if (key !== "measures" && key !== "dimensions") out[key] = annotation[key];
    var measures = annotation.measures || {};
    for (var m in measures) out.measures[m] = measures[m];
    var add = function (section, member, item) {
      if (!item || typeof item.name !== "string" || out.measures[member] || out.dimensions[member]) return;
      if (section === "dimensions" && out.dimensions === annotation.dimensions) {
        var copy = {};
        for (var d in out.dimensions) copy[d] = out.dimensions[d];
        out.dimensions = copy;
      }
      out[section][member] = { title: item.label || item.name, shortTitle: item.label || item.name };
    };
    var overlay = (request && request.overlay) || {};
    var view = request && request.view;
    var list = function (x) {
      return Object.prototype.toString.call(x) === "[object Array]" ? x : [];
    };
    if (view) {
      list(overlay.measures).forEach(function (item) { add("measures", view + "." + (item && item.name), item); });
      list(overlay.calculations).forEach(function (item) { add("measures", view + "." + (item && item.name), item); });
      list(overlay.bins).forEach(function (item) { add("dimensions", view + "." + (item && item.name), item); });
    }
    list(((request && request.post) || {}).calculations).forEach(function (item) { add("measures", item && item.name, item); });
    return out;
  }

  function withTimeKeys(rows) {
    if (!rows.length) return rows;
    var extra = [];
    for (var key in rows[0]) {
      var parts = key.split(".");
      if (parts.length === 3 && !(parts[0] + "." + parts[1] in rows[0])) extra.push([parts[0] + "." + parts[1], key]);
    }
    for (var e = 0; e < extra.length; e++) for (var r = 0; r < rows.length; r++) rows[r][extra[e][0]] = rows[r][extra[e][1]];
    return rows;
  }



  function report() {
    if (reporting) return;
    reporting = setTimeout(function () {
      reporting = null;
      var cardList = [];
      for (var i = 0; i < cards.length; i++) {
        var state = cards[i].host.getAttribute("data-sz-state") || "loading";
        cardList.push({
          card: cards[i].id,
          component: cards[i].host.getAttribute("data-sz") || "",
          title: cards[i].host.getAttribute("data-card-title") || "",
          state: state,
          message: state === "error" ? cards[i].status.textContent || "" : "",
          query: cards[i].query || "",
        });
      }
      var queryList = [];
      for (var name in runs)
        if (Object.prototype.hasOwnProperty.call(runs, name))
          queryList.push({ name: name, state: runs[name].state, rows: runs[name].rows, ms: runs[name].ms, error: runs[name].error });
      try {
        window.parent.postMessage({ type: "shuzi:status", cards: cardList, queries: queryList }, "*");
      } catch (error) {

      }
    }, 0);
  }

  function setState(card, state, text) {
    card.host.setAttribute("data-sz-state", state);
    card.status.textContent = state === "loading" ? TEXT.loading : state === "empty" ? TEXT.empty : text || "";
    card.status.className = state === "error" ? "sz-error" : state === "ready" ? "" : "sz-empty";
    card.status.hidden = state === "ready";
    card.body.hidden = state !== "ready";
    report();
  }

  function cardLook(card) {
    var size = card.props && card.props["title-size"];
    var title = card.body.querySelector(".sz-card-title, .sz-kpi-label");
    if (title) title.style.fontSize = size ? size + "px" : "";
  }
  function fail(card, text) {
    card.failed = true;

    card.host.classList.add("sz-card");
    setState(card, "error", text);
  }
  function draw(card, rows, info) {
    try {

      card.body.hidden = false;
      card.instance.update(rows, card.props, info);
      cardLook(card);
      setState(card, "ready");
    } catch (error) {

      fail(card, error && error.plain ? error.message : TEXT.failed + message(error));
    }
  }


  function show(card, result) {
    if (result.error != null) return fail(card, result.error);

    if (!result.rows.length && !card.keepEmpty) return setState(card, "empty");
    draw(card, result.rows, result.info);
  }


  function run(name) {
    var bound = [];
    for (var i = 0; i < cards.length; i++) if (cards[i].query === name && !cards[i].broken) bound.push(cards[i]);
    if (!bound.length) return;
    var ids = [];
    for (var j = 0; j < bound.length; j++) {
      bound[j].failed = false;
      setState(bound[j], "loading");
      if (bound[j].id) ids.push(bound[j].id);
    }
    var seq = (seqs[name] = (seqs[name] || 0) + 1);
    var began = Date.now();
    runs[name] = { state: "loading", rows: null, ms: null, error: "" };
    report();
    var each = function (action) {
      if (seq !== seqs[name]) return;
      for (var k = 0; k < bound.length; k++) action(bound[k]);
    };
    window.shuzi.query(resolveRequest(queries[name].request, params), { cards: ids }).then(
      function (result) {
        var rows = withTimeKeys((result && result.data) || []);

        var info = {
          annotation: withComputedTitles((result && result.annotation) || {}, queries[name].request),
          complete: !(result && result.next_cursor),
        };
        if (seq === seqs[name]) {
          runs[name] = { state: "ok", rows: rows.length, ms: Date.now() - began, error: "" };
          results[name] = { rows: rows, info: info };
        }
        each(function (card) {
          show(card, results[name] || { rows: rows, info: info });
        });
      },
      function (error) {
        if (seq === seqs[name]) {
          runs[name] = { state: "error", rows: null, ms: Date.now() - began, error: message(error) };
          results[name] = { error: message(error) };
        }
        each(function (card) {
          fail(card, message(error));
        });
        report();
      },
    );
  }

  function readQueries() {
    var node = document.getElementById("sz-queries");
    if (!node) return { ok: true, queries: {} };
    try {
      var parsed = JSON.parse(node.textContent || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("要写成 { 查询名: 声明 }");
      return { ok: true, queries: parsed };
    } catch (error) {
      return { ok: false, message: TEXT.badQueries + error.message };
    }
  }


  function showPicked(card) {
    var name = card.props && card.props["filter-param"];
    if (!name) return;
    var value = params[name];
    var chip = card.host.querySelector("[data-sz-picked]");
    if (isEmpty(value)) {
      if (chip) chip.parentNode.removeChild(chip);
      return;
    }
    if (!chip) {
      chip = document.createElement("button");
      chip.type = "button";
      chip.className = "sz-chip sz-picked";
      chip.setAttribute("data-sz-picked", "");
      chip.title = TEXT.clear;
      chip.onclick = function () {
        setParam(name, "");
      };
      card.host.insertBefore(chip, card.host.firstChild);
    }
    chip.textContent = TEXT.picked + (Array.isArray(value) ? value.join("、") : value) + " ×";
  }



  function detailRequest(card, value) {
    var declaration = queries[card.props["detail-query"]];
    if (!declaration || !declaration.request) return null;
    var member = card.props["filter-field"] || card.props.x || card.props.name || card.props.source;
    var request = resolveRequest(declaration.request, params);
    if (!request.query || typeof request.query !== "object") request.query = {};
    if (!Array.isArray(request.query.filters)) request.query.filters = [];
    if (member) request.query.filters.push({ member: member, operator: "equals", values: [String(value)] });
    return request;
  }
  function showDetail(card, value) {
    var box = card.body.querySelector("[data-sz-detail]");
    if (!box) {
      box = document.createElement("div");
      box.className = "sz-detail";
      box.setAttribute("data-sz-detail", "");
      card.body.appendChild(box);
    }
    var request = detailRequest(card, value);
    if (!request) {
      box.textContent = TEXT.noQuery + card.props["detail-query"];
      return;
    }
    var seq = (card.detailSeq = (card.detailSeq || 0) + 1);
    box.textContent = "";
    var head = document.createElement("div");
    head.className = "sz-detail-head";
    var title = document.createElement("b");
    title.textContent = TEXT.detail + timeText(value);
    var close = document.createElement("button");
    close.type = "button";
    close.className = "sz-chip";
    close.textContent = "×";
    close.title = TEXT.detailClose;
    close.setAttribute("aria-label", TEXT.detailClose);
    close.onclick = function () {
      card.detailSeq++;
      if (box.parentNode) box.parentNode.removeChild(box);
    };
    head.appendChild(title);
    head.appendChild(close);
    var content = document.createElement("div");
    content.className = "sz-card-sub";
    content.textContent = TEXT.detailLoading;
    box.appendChild(head);
    box.appendChild(content);
    box.setAttribute("data-state", "loading");
    window.shuzi.query(request, { card: card.id }).then(
      function (result) {
        if (seq !== card.detailSeq) return;
        var rows = withTimeKeys((result && result.data) || []);
        var annotation = (result && result.annotation) || {};
        var fields = card.props["detail-fields"] || [];
        if (!fields.length && rows.length) for (var key in rows[0]) if (key.split(".").length === 2) fields.push(key);
        box.setAttribute("data-state", rows.length ? "ready" : "empty");
        if (!rows.length) {
          content.textContent = TEXT.detailEmpty;
          return;
        }
        var measures = annotation.measures || {};
        var label = chartKit(card, { annotation: annotation }).label;
        var table = document.createElement("table");
        table.className = "sz-table sz-detail-table";
        var headRow = table.createTHead().insertRow();
        for (var f = 0; f < fields.length; f++) {
          var th = document.createElement("th");
          th.textContent = label(fields[f]);
          if (fields[f] in measures) th.className = "sz-num";
          headRow.appendChild(th);
        }
        var body = table.createTBody();
        for (var r = 0; r < rows.length && r < 50; r++) {
          var line = body.insertRow();
          for (var c = 0; c < fields.length; c++) {
            var cell = line.insertCell();
            var raw = rows[r][fields[c]];
            if (fields[c] in measures) {
              cell.className = "sz-num";
              cell.textContent =
                raw == null || raw === ""
                  ? ""
                  : measures[fields[c]].format === "percent"
                    ? window.shuzi.format.percent(String(raw))
                    : window.shuzi.format.amount(String(raw), 2);
            } else cell.textContent = raw == null ? "" : timeText(raw);
          }
        }
        content.textContent = rows.length > 50 ? TEXT.detailMore + "（共返回 " + rows.length + " 行）" : "共 " + rows.length + " 行";
        box.appendChild(table);
      },
      function (error) {
        if (seq !== card.detailSeq) return;
        box.setAttribute("data-state", "error");
        content.className = "sz-error";
        content.textContent = message(error);
      },
    );
  }



  function setParam(name, value) {
    var same =
      Object.prototype.hasOwnProperty.call(params, name) && JSON.stringify(params[name]) === JSON.stringify(value);
    params[name] = value;
    if (!same)
      for (var i = 0; i < cards.length; i++) {
        showPicked(cards[i]);

        if (cards[i].instance && cards[i].instance.sync && cards[i].param === name) cards[i].instance.sync(value);
      }
    if (booting) return;
    for (var query in queries)
      if (
        Object.prototype.hasOwnProperty.call(queries, query) &&
        paramsIn(queries[query].request).indexOf(name) >= 0 &&
        (!same || (runs[query] && runs[query].state === "error"))
      )
        run(query);
  }


  function chartKit(card, info) {
    var props = card.props;
    function css(name) {
      return getComputedStyle(card.host).getPropertyValue(name).replace(/^\s+|\s+$/g, "");
    }
    function escape(value) {
      return String(value).replace(/[&<>"]/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
      });
    }
    var format = window.shuzi.format;


    function axisNumber(value, how) {
      if ((how || props.format) === "percent") return kit.short(value, how);
      var fraction = /\.(\d+)/.exec(String(value));
      if (!fraction) return kit.short(value, how, 0);
      return trimZeros(kit.short(value, how, Math.min(6, fraction[1].length)));
    }
    var decimals = props.decimals == null ? (props.format === "number" || props.format === "integer" ? 0 : 2) : Math.max(0, Math.min(6, props.decimals));

    function color(value) {
      var match = /^var\((--sz-[a-z0-9-]+)\)$/.exec(value || "");
      return match ? css(match[1]) : value;
    }
    var muted = css("--sz-muted");
    var axisText = props["axis-color"] ? color(props["axis-color"]) : muted;
    var fontSize = props["axis-font-size"] || 12;
    var border = css("--sz-border");
    var colors = [];
    for (var c = 1; c <= 8; c++) colors.push(css("--sz-series-" + c));

    var custom = props.colors || [];
    for (var cc = 0; cc < custom.length && cc < 8; cc++) colors[cc] = color(custom[cc]) || colors[cc];

    function number(name, fallback) {
      var value = parseFloat(css(name));
      return isFinite(value) ? value : fallback;
    }
    var smooth = number("--sz-chart-smooth", 0.35);
    var kit = {
      line: { width: number("--sz-chart-line", 2), smooth: smooth > 0 ? smooth : false },
      area: number("--sz-chart-area", 0.3),
      barRadius: number("--sz-bar-radius", 4),

      fade: function (color, opacity) {
        var alpha = Math.round(Math.max(0, Math.min(1, opacity)) * 255).toString(16);
        return /^#[0-9a-f]{6}$/i.test(color) ? color + (alpha.length < 2 ? "0" : "") + alpha : color;
      },
      colors: colors,
      muted: muted,
      border: border,
      surface: css("--sz-surface"),
      text: css("--sz-text"),
      accent: css("--sz-accent"),
      positive: css("--sz-positive"),
      negative: css("--sz-negative"),
      escape: escape,

      ratio: function (number) {
        return format.percent((isFinite(number) ? number : 0).toFixed(6));
      },

      need: function (rows, fields) {
        for (var n = 0; n < fields.length; n++)
          if (fields[n] && !(fields[n] in rows[0])) throw new Error("查询结果里没有 " + fields[n]);
      },

      tip: function (head, lines) {
        var html = '<div class="sz-tip">' + (head ? "<b>" + escape(head) + "</b>" : "");
        for (var t = 0; t < lines.length; t++)
          html +=
            "<div>" +
            (lines[t][0] ? '<i style="background:' + lines[t][0] + '"></i>' : "") +
            "<span>" +
            escape(lines[t][1]) +
            "</span><em>" +
            escape(lines[t][2]) +
            "</em></div>";
        return html + "</div>";
      },

      tipBox: function (trigger, formatter) {
        var box = kit.tooltip(trigger);
        box.formatter = formatter;
        return box;
      },

      full: function (value, how) {
        return formatNumber(value, { format: how || props.format, decimals: props.decimals, currency: props.currency });
      },

      short: function (value, how, digits) {
        return formatNumber(value, {
          format: how || props.format,
          decimals: digits == null ? props.decimals : digits,
          currency: props.currency,
          units: props.units || "none",
          short: true,
        });
      },
      color: color,

      label: function (member) {
        var a = info.annotation || {};
        var section = (a.measures && a.measures[member] && a.measures) || (a.dimensions && a.dimensions[member] && a.dimensions) || {};
        var name = function (m) {
          var meta = section[m] || {};
          return meta.shortTitle || meta.title || String(m).split(".").pop();
        };
        var mine = name(member);

        for (var other in section) if (other !== member && name(other) === mine) return mine + "（" + member + "）";
        return mine;
      },
      height: function (element) {
        element.style.height = Math.max(160, Math.min(1200, props.height || 300)) + "px";
      },
      legendShown: function (count) {
        var where = props.legend || "auto";
        return where === "none" ? false : where === "auto" ? count > 1 : true;
      },

      legend: function (count) {
        var base = {
          show: kit.legendShown(count),
          type: "scroll",
          icon: "roundRect",
          itemWidth: 8,
          itemHeight: 8,
          itemGap: 16,
          pageIconColor: muted,
          pageTextStyle: { color: muted },
          textStyle: { color: muted, fontSize: 12 },
        };
        var where = props.legend;
        if (where === "left" || where === "right") {
          base.orient = "vertical";
          base[where] = 0;
          base.top = "middle";
          base.itemGap = 10;
        } else if (where === "top") base.top = 0;
        else base.bottom = 0;
        return base;
      },

      center: function (count) {
        if (!kit.legendShown(count)) return ["50%", "50%"];
        var where = props.legend;
        if (where === "left") return ["60%", "50%"];
        if (where === "right") return ["40%", "50%"];
        return ["50%", where === "top" ? "56%" : "46%"];
      },
      grid: function (count) {
        var shown = kit.legendShown(count);
        var where = props.legend;
        var top = shown && where === "top" ? 36 : 12;
        if (props["y-title"]) top += 18;
        var bottom = shown && (where === "auto" || where === "bottom" || !where) ? 36 : 8;
        if (props["x-title"]) bottom += 22;
        return {
          left: shown && where === "left" ? 112 : 4,
          right: shown && where === "right" ? 112 : 20,
          top: top,
          bottom: bottom,
          containLabel: true,
        };
      },

      tooltip: function (trigger, formatOf) {
        return {
          trigger: trigger,
          backgroundColor: kit.surface,
          borderColor: border,
          borderWidth: 1,
          padding: [10, 12],
          textStyle: { color: kit.text },
          extraCssText: "border-radius:10px;box-shadow:0 8px 24px rgba(16,24,40,.12);",
          axisPointer: { type: trigger === "axis" ? "line" : "none", lineStyle: { color: border, width: 1 } },
          formatter: function (input) {
            var items = Array.isArray(input) ? input : [input];
            var head = Array.isArray(input) ? items[0].axisValueLabel : "";
            var html = '<div class="sz-tip">' + (head ? "<b>" + escape(head) + "</b>" : "");
            for (var i = 0; i < items.length; i++) {
              var value = Array.isArray(items[i].value) ? items[i].value[items[i].value.length - 1] : items[i].value;
              html +=
                '<div><i style="background:' +
                items[i].color +
                '"></i><span>' +
                escape(Array.isArray(input) ? items[i].seriesName : items[i].name) +
                "</span><em>" +
                escape(kit.full(value, formatOf ? formatOf(items[i].seriesIndex) : null)) +
                (items[i].percent != null && !Array.isArray(input) ? " · " + items[i].percent.toFixed(1) + "%" : "") +
                "</em></div>";
            }
            return html + "</div>";
          },
        };
      },
      categoryAxis: function (data, boundaryGap) {

        data = timeLabels(data);

        var label = { color: axisText, fontSize: fontSize, margin: 12, hideOverlap: true };
        var rotate = props["label-rotate"] || 0;
        if (rotate) label.rotate = rotate;

        else if (!boundaryGap) {
          label.alignMinLabel = "left";
          label.alignMaxLabel = "right";


          var longest = 0;
          for (var li = 0; li < data.length; li++) longest = Math.max(longest, String(data[li]).length);
          var room = (card.host.clientWidth || 600) - 80;
          if (data.length * (longest * fontSize * 0.62 + 12) > room) {
            label.showMinLabel = false;
            label.showMaxLabel = false;
          }
        }
        var axis = {
          type: "category",
          boundaryGap: boundaryGap,
          data: data,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: label,
        };
        if (props["x-title"]) {
          axis.name = props["x-title"];
          axis.nameLocation = "middle";
          axis.nameGap = fontSize + 20 + (rotate ? Math.round(Math.abs(Math.sin((rotate * Math.PI) / 180)) * 40) : 0);
          axis.nameTextStyle = { color: axisText, fontSize: fontSize };
        }
        return axis;
      },
      valueAxis: function (how) {
        var axis = {
          type: "value",
          splitNumber: 4,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: axisText,
            fontSize: fontSize,
            formatter: function (value) {
              return axisNumber(value, how);
            },
          },
          splitLine: { lineStyle: { color: border, type: [4, 4] } },
        };
        if (props["axis-min"] != null) axis.min = props["axis-min"];
        if (props["axis-max"] != null) axis.max = props["axis-max"];
        if (props["y-title"]) {
          axis.name = props["y-title"];
          axis.nameLocation = "end";
          axis.nameGap = 12;
          axis.nameTextStyle = { color: axisText, fontSize: fontSize, align: "left" };
        }
        return axis;
      },

      shareAxis: function () {
        var axis = kit.valueAxis("percent");
        axis.min = 0;
        axis.max = 1;
        axis.axisLabel.formatter = function (value) {
          return Math.round(value * 100) + "%";
        };
        return axis;
      },

      labels: function (position, how) {
        return {
          show: props.labels === true,
          position: position,
          color: muted,
          fontSize: 11,
          formatter: function (item) {
            var value = Array.isArray(item.value) ? item.value[item.value.length - 1] : item.value;
            return kit.short(value, how);
          },
        };
      },


      pickable: function (chart, valueAt) {
        if (!props["filter-param"] && !props["detail-query"]) return;
        chart.off("click");
        chart.on("click", function (event) {
          var value = valueAt(event.dataIndex, event);
          if (value == null) return;
          if (props["filter-param"]) card.api.pick(value);
          if (props["detail-query"]) showDetail(card, value);
        });
      },
    };
    return kit;
  }


  function seriesTypes(option, types) {
    var list = Array.isArray(option.series) ? option.series : [];
    for (var i = 0; i < list.length && i < types.length; i++) {
      var item = list[i];
      var want = types[i];
      if (!item || (item.type !== "line" && item.type !== "bar")) continue;
      if (want !== "line" && want !== "bar" && want !== "area") continue;
      if (want === "bar") {
        item.type = "bar";
        delete item.areaStyle;
      } else {
        item.type = "line";
        if (want === "area") item.areaStyle = item.areaStyle || { opacity: 0.25 };
        else delete item.areaStyle;
      }
    }
  }


  var STYLE_BOUNDS = { lineWidth: [1, 8], symbolSize: [2, 20], barWidth: [4, 120], barRadius: [0, 24], labelSize: [10, 32], innerRadius: [0, 90] };
  function styleNumber(value, key) {
    var number = typeof value === "number" ? value : parseFloat(value);
    if (!isFinite(number)) return null;
    var range = STYLE_BOUNDS[key];
    return Math.round(Math.min(range[1], Math.max(range[0], number)));
  }
  function chartStyle(option, raw, color) {
    var style;
    try {
      style = typeof raw === "string" && raw ? JSON.parse(raw) : null;
    } catch (error) {
      style = null;
    }
    if (!style || typeof style !== "object") return;
    var list = Array.isArray(option.series) ? option.series : option.series ? [option.series] : [];
    var styles = Array.isArray(style.series) ? style.series : [];
    for (var i = 0; i < list.length && i < styles.length && i < 8; i++) {
      var item = list[i];
      var s = styles[i];
      if (!item || !s || typeof s !== "object") continue;
      if (item.type === "line") {
        var line = item.lineStyle || (item.lineStyle = {});
        if (s.lineType === "solid" || s.lineType === "dashed" || s.lineType === "dotted") line.type = s.lineType;
        var width = styleNumber(s.lineWidth, "lineWidth");
        if (width !== null) line.width = width;
        if (typeof s.smooth === "boolean") item.smooth = s.smooth;
        if (typeof s.symbol === "boolean") item.showSymbol = s.symbol;
        var size = styleNumber(s.symbolSize, "symbolSize");
        if (size !== null) item.symbolSize = size;
      }
      if (item.type === "bar") {
        var barWidth = styleNumber(s.barWidth, "barWidth");
        if (barWidth !== null) item.barMaxWidth = item.barWidth = barWidth;
        var radius = styleNumber(s.barRadius, "barRadius");
        if (radius !== null) (item.itemStyle || (item.itemStyle = {})).borderRadius = radius;
      }
      var labelPatch = {};
      if (typeof s.label === "boolean") labelPatch.show = s.label;
      if (/^(top|inside|bottom|left|right|outside)$/.test(s.labelPosition || "")) labelPatch.position = s.labelPosition;
      var labelSize = styleNumber(s.labelSize, "labelSize");
      if (labelSize !== null) labelPatch.fontSize = labelSize;
      if (/^(#[0-9a-fA-F]{6}|var\(--sz-[a-z0-9-]+\))$/.test(s.labelColor || "")) labelPatch.color = color(s.labelColor);
      for (var key in labelPatch) {
        if (!Object.prototype.hasOwnProperty.call(labelPatch, key)) continue;
        (item.label || (item.label = {}))[key] = labelPatch[key];
      }
    }
    var inner = styleNumber(style.innerRadius, "innerRadius");
    if (inner !== null)
      for (var p = 0; p < list.length; p++)
        if (list[p] && list[p].type === "pie") {
          var outer = Array.isArray(list[p].radius) ? list[p].radius[1] : list[p].radius || "70%";
          list[p].radius = [inner + "%", outer];
        }
    if (style.yInteger === true) {
      var axes = [].concat(option.yAxis || [], option.xAxis || []);
      for (var a = 0; a < axes.length; a++) if (axes[a] && axes[a].type === "value") axes[a].minInterval = 1;
    }
  }



  function tidyAxes(option, props) {
    var axes = [].concat(option.xAxis || [], option.yAxis || []);
    var hidden = axes.length > 0;
    for (var i = 0; i < axes.length; i++) if (!axes[i] || axes[i].show !== false) hidden = false;
    if (hidden) {
      if (!option.grid) option.grid = {};
      var grids = Array.isArray(option.grid) ? option.grid : [option.grid];
      for (var g = 0; g < grids.length; g++) grids[g].containLabel = false;
    }
    var title = props && props["y-title"];
    if (title && Array.isArray(option.yAxis) && option.yAxis[0]) {

      var grid = option.yAxis[0].gridIndex || 0;
      for (var y = 1; y < option.yAxis.length; y++)
        if (option.yAxis[y] && (option.yAxis[y].gridIndex || 0) === grid && option.yAxis[y].name === title) {
          delete option.yAxis[y].name;
          delete option.yAxis[y].nameTextStyle;
        }
    }
  }

  function chartTitle(option, title, host) {
    var style = getComputedStyle(host);
    var own = {
      text: title,
      left: "center",
      top: 0,
      textStyle: { color: style.getPropertyValue("--sz-text").replace(/^\s+|\s+$/g, ""), fontSize: 14, fontWeight: 600 },
    };
    option.title = option.title ? [own].concat(option.title) : own;
    var grids = Array.isArray(option.grid) ? option.grid : option.grid ? [option.grid] : [];
    for (var g = 0; g < grids.length; g++) if (typeof grids[g].top === "number") grids[g].top += 28;
    if (option.legend && option.legend.top === 0) option.legend.top = 28;
  }


  function cardApi(card) {
    return {
      format: window.shuzi.format,
      units: units,

      number: formatNumber,

      formula: formula,


      complete: function (info) {
        if (info && info.complete === false) {
          var error = new Error(TEXT.truncated);
          error.plain = true;
          throw error;
        }
      },

      chart: function (element, options) {
        var chart = window.shuzi.chart(element, options);
        if (!chart || typeof chart.setOption !== "function") return chart;
        var raw = chart.setOption;
        chart.setOption = function (option) {
          if (option && typeof option === "object") {
            tidyAxes(option, card.props);
            seriesTypes(option, (card.props && card.props["series-types"]) || []);
            if (card.props && card.props["chart-style"])
              chartStyle(option, card.props["chart-style"], function (value) {
                var match = /^var\((--sz-[a-z0-9-]+)\)$/.exec(value || "");
                return match ? getComputedStyle(card.host).getPropertyValue(match[1]).replace(/^\s+|\s+$/g, "") : value;
              });
            var title = card.props && card.props["chart-title"];
            if (title) chartTitle(option, title, card.host);
          }
          return raw.apply(chart, arguments);
        };
        return chart;
      },

      charts: function (info) {
        return chartKit(card, info || { annotation: {} });
      },

      frame: function (className) {
        card.host.classList.add("sz-card");
        var head = document.createElement("div");
        head.className = "sz-card-head";
        var title = document.createElement("h3");
        title.className = "sz-card-title";
        title.textContent = card.host.getAttribute("data-card-title") || "";
        var subtitle = document.createElement("span");
        subtitle.className = "sz-card-sub";
        head.appendChild(title);
        head.appendChild(subtitle);
        var content = document.createElement("div");
        if (className) content.className = className;
        card.body.appendChild(head);
        card.body.appendChild(content);
        return { sub: subtitle, content: content };
      },

      slot: card.slot,
      param: function (name) {
        return params[name];
      },
      setParam: setParam,
      rangeOf: rangeOf,
      fixedRange: fixedRange,
      endUnit: endUnit,
      timeText: timeText,
      timeLabels: timeLabels,

      note: function (text) {
        var foot = card.body.querySelector("[data-sz-foot]");
        if (!foot) {
          foot = document.createElement("div");
          foot.className = "sz-card-foot";
          foot.setAttribute("data-sz-foot", "");
          card.body.appendChild(foot);
        }
        foot.textContent = text || "";
        foot.hidden = !text;
      },

      pick: function (value) {
        var name = card.props["filter-param"];
        if (!name) return;
        setParam(name, String(params[name]) === String(value) ? "" : value);
      },
    };
  }



  function mount(card) {
    var host = card.host;
    var key = host.getAttribute("data-sz") || "";

    var body = document.createElement("div");
    body.setAttribute("data-sz-body", "");
    var status = document.createElement("div");
    status.setAttribute("data-sz-status", "");
    status.setAttribute("role", "status");
    host.appendChild(body);
    host.appendChild(status);
    card.id = host.getAttribute("data-card") || "";
    card.body = body;
    card.status = status;
    card.broken = true;
    card.query = "";
    if (!declared.ok) return fail(card, declared.message), false;
    if (!defs[key]) return fail(card, TEXT.noComponent + key), false;
    var schema = schemas[key] || [];
    card.props = propsOf(host, schema.concat(schemas.card || []));
    card.query = card.props.query;
    card.param = card.props.param;
    var needsQuery = false;
    for (var s = 0; s < schema.length; s++) if (schema[s].name === "query" && schema[s].required) needsQuery = true;
    if (needsQuery && !card.query) return fail(card, TEXT.noQueryName), false;
    if (card.query) {
      var declaration = queries[card.query];
      if (!declaration || typeof declaration !== "object" || !declaration.request) return fail(card, TEXT.noQuery + card.query), false;
      if (declaration.source && declaration.source !== "model") return fail(card, TEXT.badSource + declaration.source), false;
    }
    card.api = cardApi(card);
    try {
      card.instance = defs[key](host, card.api, body) || {};
    } catch (error) {
      return fail(card, TEXT.failed + message(error)), false;
    }
    card.broken = false;
    card.keepEmpty = card.instance.keepEmpty === true;
    return true;
  }



  function refresh(host) {
    var card = null;
    for (var i = 0; i < cards.length; i++) if (cards[i].host === host) card = cards[i];
    if (!card) return false;
    var before = card.query;
    if (window.echarts && card.body) {
      var drawn = card.body.querySelectorAll("[_echarts_instance_]");
      for (var d = 0; d < drawn.length; d++) {
        var chart = window.echarts.getInstanceByDom(drawn[d]);
        if (chart) chart.dispose();
      }
    }

    for (var j = host.children.length - 1; j >= 0; j--) {
      var child = host.children[j];
      if (child.hasAttribute("data-sz-body") || child.hasAttribute("data-sz-status") || child.hasAttribute("data-sz-picked"))
        host.removeChild(child);
    }
    card.failed = false;
    if (!mount(card)) return true;
    showPicked(card);
    if (!card.query) draw(card, [], { annotation: {}, complete: true });
    else if (card.query === before && results[card.query]) show(card, results[card.query]);
    else run(card.query);
    return true;
  }

  function start() {
    if (started) return;
    var hosts = document.querySelectorAll("[data-sz]");
    if (!hosts.length) return;
    started = true;
    declared = readQueries();
    queries = declared.ok ? declared.queries : {};
    var wanted = [];
    var statics = [];
    for (var i = 0; i < hosts.length; i++) {
      var host = hosts[i];

      var slot = [];
      while (host.firstChild) slot.push(host.removeChild(host.firstChild));
      var card = { host: host, slot: slot };
      cards.push(card);
      if (!mount(card)) continue;
      if (card.query) {
        if (wanted.indexOf(card.query) < 0) wanted.push(card.query);
      } else statics.push(card);
    }


    booting = true;
    for (var k = 0; k < statics.length; k++) draw(statics[k], [], { annotation: {}, complete: true });
    booting = false;
    for (var j = 0; j < wanted.length; j++) run(wanted[j]);
  }

  window.shuzi.components = {
    register: function (key, factory) {
      defs[key] = factory;
    },

    schema: function (key, props) {
      schemas[key] = props;
    },
    setParam: setParam,
    start: start,
    refresh: refresh,
    _test: {
      resolveRequest: resolveRequest,
      paramsIn: paramsIn,
      propsOf: propsOf,
      units: units,
      rangeOf: rangeOf,
      fixedRange: fixedRange,
      endUnit: endUnit,
      unitOf: unitOf,
      timeText: timeText,
      timeLabels: timeLabels,
      withTimeKeys: withTimeKeys,
      withComputedTitles: withComputedTitles,
      formatNumber: formatNumber,
      formula: formula,
      detailRequest: detailRequest,
      chartKit: chartKit,
      tidyAxes: tidyAxes,
    },
  };


  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else if (document.querySelector("[data-sz]")) setTimeout(start, 0);
})();
shuzi.components.schema("card",[{"name":"title-size","type":"number","min":10,"max":40,"step":1,"label":"标题字号","description":"图卡标题的字号（像素），10–40；不写跟风格走"}]);
