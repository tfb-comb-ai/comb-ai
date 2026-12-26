shuzi.components.schema("date-range@1",[{"name":"param","type":"string","required":true,"label":"参数名","description":"查询里时间维度的 dateRange 引用它","maxLength":64},{"name":"label","type":"string","default":"时间范围","label":"名称","description":"控件前面的小字","maxLength":40},{"name":"default","type":"enum","enum":["none","today","yesterday","last3d","last7d","last30d","last90d","thisWeek","thisMonth","lastMonth","thisYear","thisHour","thisQuarter","lastQuarter","lastYear","last3m","last6m","last12m"],"default":"last30d","label":"默认范围","description":"none = 不限；thisHour 只在小时 / 分钟精度下有；写了 range 时以 range 为准"},{"name":"presets","type":"list","default":["last7d","last30d","last90d","thisMonth","lastMonth","thisYear"],"label":"快捷项","description":"逗号分隔，从这几种里选：today、yesterday、last3d、last7d、last30d、last90d、thisWeek、thisMonth、lastMonth、thisQuarter、lastQuarter、thisYear、lastYear、last3m、last6m、last12m、thisHour；不适合当前精度的不显示（季度精度只有本季度 / 上季度 / 今年 / 去年）；只写 none = 不要快捷项、只留“不限”（数据不随日子往后走时用，免得快捷项选到没有数据的时段）","pattern":"today|yesterday|last3d|last7d|last30d|last90d|thisWeek|thisMonth|lastMonth|thisYear|thisHour|thisQuarter|lastQuarter|lastYear|last3m|last6m|last12m|none","patternHint":"只能是 today / yesterday / last3d / last7d / last30d / last90d / thisWeek / thisMonth / lastMonth / thisQuarter / lastQuarter / thisYear / lastYear / last3m / last6m / last12m / thisHour / none（只写 none = 不要快捷项，只留“不限”）","maxLength":12},{"name":"precision","type":"enum","enum":["date","datetime","quarter","month","hour"],"default":"date","label":"精度","description":"date：按天（YYYY-MM-DD）；month：按月；quarter：按季度；hour：到小时；datetime：到分钟（小时 / 分钟精度写进参数的是 YYYY-MM-DDTHH:MM:SS）"},{"name":"precisions","type":"list","default":[],"label":"可切换的粒度","description":"看的人能在弹层里切换的粒度，逗号分隔：quarter、month、date、hour、datetime（如 quarter,month,date）；写了就有粒度页签（不止一种时）和“截止到当前”开关（勾着时日历只选起点，止点是此刻）；切到 precision 以外的粒度时快捷项用那个粒度的常用项（天：今天 / 昨天 / 近 7 天 / 近 30 天 / 本周 / 本月）。不写 = 只按 precision","pattern":"quarter|month|date|hour|datetime","patternHint":"只能是 quarter / month / date / hour / datetime","maxLength":8},{"name":"week-start","type":"enum","enum":["1","0"],"default":"1","label":"一周从哪天起","description":"「本周」从周一（1）还是周日（0）算起"},{"name":"range","type":"string","default":"","label":"固定区间","description":"写死的默认区间，两个值用 ~ 连起来，写法跟精度走（月：2026-01~2026-10；季度：2026Q1~2026Q3）；写了就优先于默认范围，写法和精度对不上时不用它","maxLength":40,"pattern":"(?:\\d{4}Q[1-4]|\\d{4}-\\d{2}(?:-\\d{2}(?:T\\d{2}(?::\\d{2})?)?)?)~(?:\\d{4}Q[1-4]|\\d{4}-\\d{2}(?:-\\d{2}(?:T\\d{2}(?::\\d{2})?)?)?)","patternHint":"两个值用 ~ 连起来；按精度写：季度 2026Q3、月 2026-10、天 2026-10-31、小时 2026-10-31T09、分钟 2026-10-31T09:30"},{"name":"min","type":"string","default":"","label":"最早可选","description":"日历上能选到的最早一期，写法同固定区间里的一个值","maxLength":16,"pattern":"\\d{4}Q[1-4]|\\d{4}-\\d{2}(?:-\\d{2}(?:T\\d{2}(?::\\d{2})?)?)?","patternHint":"按精度写：季度 2026Q3、月 2026-10、天 2026-10-31、小时 2026-10-31T09、分钟 2026-10-31T09:30"},{"name":"max","type":"string","default":"","label":"最晚可选","description":"能选到的最晚一期；选“不限”时期末参数取这一期","maxLength":16,"pattern":"\\d{4}Q[1-4]|\\d{4}-\\d{2}(?:-\\d{2}(?:T\\d{2}(?::\\d{2})?)?)?","patternHint":"按精度写：季度 2026Q3、月 2026-10、天 2026-10-31、小时 2026-10-31T09、分钟 2026-10-31T09:30"},{"name":"to-date","type":"enum","enum":["today","now","off"],"default":"today","label":"截止到当前","description":"本周 / 本月 / 本季度 / 今年 / 近 N 个月止于哪里：today 截止到今天；now 截止到此刻（小时 / 分钟精度）；off 取整个周期（到月末 / 季末 / 年末）。不是 off 时选着的快捷项跟着时间滚动：页面一直开着，跨到新的一天 / 小时 / 分钟就重算、重新取数"},{"name":"end-param","type":"string","default":"","label":"期末参数名","description":"另写一个参数：区间最后一个单位（止月整月、止季整季、止日）的起止。出租率、面积、净值这类期末存量跨期不能相加，它们的查询引用这个参数","maxLength":64}]);
















shuzi.components.register("date-range@1", function (host, api, body) {
  var NAMES = {
    today: "今天",
    yesterday: "昨天",
    last3d: "近 3 天",
    last7d: "近 7 天",
    last30d: "近 30 天",
    last90d: "近 90 天",
    thisWeek: "本周",
    thisMonth: "本月",
    lastMonth: "上月",
    thisQuarter: "本季度",
    lastQuarter: "上季度",
    thisYear: "今年",
    lastYear: "去年",
    last3m: "近 3 个月",
    last6m: "近 6 个月",
    last12m: "近 12 个月",
    thisHour: "本小时",
    none: "不限",
  };
  var GRAINS = { quarter: "季度", month: "月", date: "天", hour: "小时", datetime: "分钟" };

  var COARSE = {
    quarter: ["thisQuarter", "lastQuarter", "thisYear", "lastYear"],
    month: ["thisMonth", "lastMonth", "last3m", "last6m", "last12m", "thisQuarter", "lastQuarter", "thisYear", "lastYear"],
  };

  var GRAIN_PRESETS = {
    quarter: ["thisQuarter", "lastQuarter", "thisYear", "lastYear"],
    month: ["thisMonth", "lastMonth", "last3m", "last6m", "last12m", "thisYear"],
    date: ["today", "yesterday", "last7d", "last30d", "thisWeek", "thisMonth"],
    hour: ["thisHour", "today", "yesterday", "last7d"],
    datetime: ["thisHour", "today", "yesterday", "last7d"],
  };
  var TODAY = { date: "今天", month: "本月", quarter: "本季度" };
  host.classList.add("sz-filter");
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(className, text) {
    var node = el("button", className, text);
    node.type = "button";
    return node;
  }
  function two(n) {
    return (n < 10 ? "0" : "") + n;
  }
  var label = el("span", "sz-card-sub");
  var menu = el("details", "sz-menu sz-date-menu");
  var trigger = el("summary", "sz-input sz-date-trigger");
  var panel = el("div", "sz-menu-panel");
  var head = el("div", "sz-date-head");
  var quick = el("span", "sz-filter-options");
  var grids = el("div", "sz-date-grids");
  var times = el("div", "sz-date-times");
  var fromTime = el("input", "sz-input");
  var toTime = el("input", "sz-input");
  fromTime.type = toTime.type = "time";
  fromTime.setAttribute("aria-label", "开始时刻");
  toTime.setAttribute("aria-label", "结束时刻");
  var foot = el("div", "sz-date-foot");
  var now = button("sz-date-now");
  var pendingText = el("span", "sz-date-pending");
  var ok = button("sz-chip sz-date-ok", "确定");
  foot.appendChild(now);
  foot.appendChild(pendingText);
  foot.appendChild(ok);
  menu.appendChild(trigger);
  menu.appendChild(panel);
  body.appendChild(label);
  body.appendChild(menu);

  var props = {};
  var param = "";
  var endParam = "";
  var precision = "date";
  var home = "date";
  var allowed = [];
  var toDate = "today";
  var current = null;
  var currentPreset = "";
  var followStart = "";
  var pending = { start: "", end: "" };
  var view = 0;

  function coarse() {
    return precision === "month" || precision === "quarter";
  }
  function timed() {
    return precision === "datetime" || precision === "hour";
  }
  function grain() {
    return coarse() ? precision : "date";
  }
  function options() {
    return { precision: precision, weekStart: props["week-start"], toDate: toDate };
  }
  function endsNow() {
    return (props.precisions || []).length > 0 && toDate !== "off";
  }

  function unitText(value) {
    var text = String(value);
    if (precision === "month") return text.slice(0, 7);
    if (precision === "quarter") return text.slice(0, 4) + "Q" + (Math.floor((+text.slice(5, 7) - 1) / 3) + 1);
    return text.slice(0, 10);
  }
  function spanOf(unit) {
    return api.fixedRange(unit + "~" + unit, grain());
  }
  function viewOf(value) {
    var text = String(value);
    return grain() === "date" ? +text.slice(0, 4) * 12 + (+text.slice(5, 7) - 1) : +text.slice(0, 4);
  }

  function bound(text) {
    if (!text) return null;
    var grains = ["quarter", "month", "date", "hour", "datetime"];
    for (var i = 0; i < grains.length; i++) {
      var range = api.fixedRange(text + "~" + text, grains[i]);
      if (range) return range;
    }
    return null;
  }
  function todayUnit() {
    return unitText(api.rangeOf("today", null, {})[0]);
  }

  function nowEnd() {
    var end = api.rangeOf("today", null, options())[1];
    var high = bound(props.max);
    var cap = high ? high[1] : "";
    if (cap && timed() && cap.length === 10) cap += "T23:59:59";
    return cap && cap < end ? cap : end;
  }

  function shown(value) {
    return coarse() ? unitText(value) : String(value).slice(0, timed() ? 16 : 10).replace("T", " ");
  }

  function fit(value, last) {
    var text = String(value);
    if (!timed()) return text.slice(0, 10);
    return text.length > 10 ? text : text + (last ? "T23:59:59" : "T00:00:00");
  }
  function withTime(day, hm, last) {
    var time = (hm || (last ? "23:59" : "00:00")).slice(0, 5);
    if (precision === "hour") return day + "T" + time.slice(0, 2) + (last ? ":59:59" : ":00:00");
    return day + "T" + time + (last ? ":59" : ":00");
  }


  function blocked(unit, limits) {
    var span = spanOf(unit);
    return !!(
      !span ||
      (limits.low && span[1] < limits.low) ||
      (limits.high && span[0] > limits.high) ||
      (limits.stop && unit > limits.stop)
    );
  }
  function nav(step, text, name) {
    var node = button("sz-date-nav", text);
    node.setAttribute("data-step", String(step));
    node.setAttribute("aria-label", name);
    node.onclick = function () {
      view += step;
      renderGrid();
    };
    return node;
  }
  function renderGrid() {
    grids.textContent = "";
    var low = bound(props.min);
    var high = bound(props.max);

    var following = endsNow() && !pending.end;
    var limits = {
      low: low && low[0].slice(0, 10),
      high: high && high[1].slice(0, 10),
      stop: endsNow() ? unitText(nowEnd()) : "",
    };
    var stop = following ? (pending.start ? limits.stop : "") : pending.end;
    var today = todayUnit();
    var daily = grain() === "date";
    var first = low ? viewOf(low[0]) : null;
    var last = high ? viewOf(high[1]) : null;
    for (var side = 0; side < 2; side++) {
      var at = view - 1 + side;
      var block = el("div", "sz-date-year");
      var title = el("div", "sz-date-year-title");
      if (side === 0) {
        if (daily) title.appendChild(nav(-12, "«", "上一年"));
        title.appendChild(nav(-1, "‹", daily ? "上个月" : "上一年"));
      }
      title.appendChild(
        el("span", "sz-date-year-name", daily ? Math.floor(at / 12) + "年" + ((at % 12) + 1) + "月" : String(at)),
      );
      if (side === 1) {
        title.appendChild(nav(1, "›", daily ? "下个月" : "下一年"));
        if (daily) title.appendChild(nav(12, "»", "下一年"));
      }
      var navs = title.querySelectorAll(".sz-date-nav");
      for (var n = 0; n < navs.length; n++) {
        var step = +navs[n].getAttribute("data-step");
        navs[n].disabled = step < 0 ? first != null && view - 1 + step < first : last != null && view + step > last;
      }
      var list = el("div", "sz-date-cells");
      list.setAttribute("data-grain", grain());
      var units = [];
      if (daily) {
        var year = Math.floor(at / 12);
        var month = at % 12;
        var weekStart = props["week-start"] === "0" ? 0 : 1;
        var heads = weekStart ? "一二三四五六日" : "日一二三四五六";
        for (var h = 0; h < 7; h++) list.appendChild(el("span", "sz-date-weekday", heads.charAt(h)));
        var blanks = (new Date(year, month, 1).getDay() - weekStart + 7) % 7;
        for (var b = 0; b < blanks; b++) list.appendChild(el("span", "sz-date-blank"));
        var days = new Date(year, month + 1, 0).getDate();
        for (var d = 1; d <= days; d++) units.push([year + "-" + two(month + 1) + "-" + two(d), String(d)]);
      } else if (precision === "quarter") {
        for (var q = 1; q <= 4; q++) units.push([at + "Q" + q, "Q" + q]);
      } else {
        for (var m = 1; m <= 12; m++) units.push([at + "-" + two(m), m + "月"]);
      }
      for (var i = 0; i < units.length; i++) {
        var unit = units[i][0];
        var cell = button("sz-date-cell", units[i][1]);
        cell.setAttribute("data-unit", unit);
        cell.disabled = blocked(unit, limits);
        if (unit === today) cell.setAttribute("data-today", "");
        cell.setAttribute("aria-pressed", String(!!pending.start && (unit === pending.start || unit === stop)));
        if (pending.start && stop && unit > pending.start && unit < stop) cell.setAttribute("data-in-range", "");
        cell.onclick = (function (value) {
          return function () {
            pick(value);
          };
        })(unit);
        list.appendChild(cell);
      }
      block.appendChild(title);
      block.appendChild(list);
      grids.appendChild(block);
    }
    now.textContent = TODAY[grain()];
    now.disabled = blocked(today, limits);
    pendingText.textContent = !pending.start
      ? following
        ? "选开始，截止到当前"
        : "先点开始，再点结束"
      : pending.start + " ～ " + (following ? "至今" : pending.end || "再点结束");
    ok.disabled = !pending.start;
    if (timed()) renderTimes(following);
  }
  function pick(unit) {
    if (endsNow() || !pending.start || pending.end) pending = { start: unit, end: "" };
    else if (unit < pending.start) pending = { start: unit, end: pending.start };
    else pending = { start: pending.start, end: unit };
    renderGrid();
  }

  grids.addEventListener("mouseover", function (event) {
    var cell = event.target && event.target.closest ? event.target.closest(".sz-date-cell") : null;
    if (!cell || cell.disabled || !pending.start || pending.end || endsNow()) return;
    var a = pending.start;
    var b = cell.getAttribute("data-unit");
    if (b < a) {
      var swap = a;
      a = b;
      b = swap;
    }
    var all = grids.querySelectorAll(".sz-date-cell");
    for (var i = 0; i < all.length; i++) {
      var unit = all[i].getAttribute("data-unit");
      if (unit > a && unit < b) all[i].setAttribute("data-in-range", "");
      else all[i].removeAttribute("data-in-range");
    }
  });
  now.onclick = function () {
    var unit = todayUnit();
    view = viewOf(unit);
    pick(unit);
  };
  ok.onclick = function () {
    if (!pending.start) return;
    var following = endsNow() && !pending.end;
    var first = spanOf(pending.start)[0];
    var last = following ? nowEnd() : spanOf(pending.end || pending.start)[1];
    if (timed()) {
      first = withTime(first, fromTime.value, false);
      if (!following) last = withTime(last, toTime.value, true);
    }
    if (first > last) {
      pendingText.textContent = "开始晚于结束";
      return;
    }
    apply([first, last], "", following);
    menu.open = false;
  };
  function renderTimes(following) {
    times.textContent = "";
    fromTime.step = toTime.step = precision === "hour" ? "3600" : "60";
    times.appendChild(el("span", "sz-card-sub", "开始时刻"));
    times.appendChild(fromTime);
    times.appendChild(el("span", "sz-card-sub", "结束时刻"));
    times.appendChild(following ? el("span", "sz-date-pending", "至今") : toTime);
  }

  function resetGrid() {
    pending = current
      ? { start: unitText(current[0]), end: followStart ? "" : unitText(current[1]) }
      : { start: "", end: "" };
    if (timed()) {
      var hour = precision === "hour";
      fromTime.value = current ? String(current[0]).slice(11, hour ? 13 : 16) + (hour ? ":00" : "") : "00:00";
      toTime.value =
        current && !followStart
          ? String(current[1]).slice(11, hour ? 13 : 16) + (hour ? ":00" : "")
          : hour
            ? "23:00"
            : "23:59";
    }
    var high = bound(props.max);
    view = viewOf(current ? (followStart ? nowEnd() : current[1]) : high ? high[1] : todayUnit());
    renderGrid();
  }


  function presetList() {

    var out = [];
    var given = props.presets || [];
    if (precision !== home && !(given.length === 1 && given[0] === "none")) given = GRAIN_PRESETS[precision];
    given = given.concat(["none"]);
    for (var g = 0; g < given.length; g++) {
      var name = given[g];
      if (name === "none" && g !== given.length - 1) continue;
      if (!NAMES[name] || (name === "thisHour" && !timed())) continue;
      if (COARSE[precision] && name !== "none" && COARSE[precision].indexOf(name) < 0) continue;
      out.push(name);
    }
    return out;
  }
  function onValue() {
    var base = props["to-date"];
    return base === "today" || base === "now" ? base : timed() ? "now" : "today";
  }
  function buildHead() {
    head.textContent = "";
    if (allowed.length > 1) {
      var tabs = el("span", "sz-date-tabs");
      for (var i = 0; i < allowed.length; i++) {
        var tab = button("sz-chip", GRAINS[allowed[i]]);
        tab.setAttribute("data-grain", allowed[i]);
        tab.setAttribute("aria-pressed", String(allowed[i] === precision));
        tab.onclick = (function (next) {
          return function () {
            switchTo(next);
          };
        })(allowed[i]);
        tabs.appendChild(tab);
      }
      head.appendChild(tabs);
    }
    if ((props.precisions || []).length) {
      var toggle = el("label", "sz-date-todate");
      var box = el("input");
      box.type = "checkbox";
      box.checked = toDate !== "off";


      box.onchange = function () {
        toDate = box.checked ? onValue() : "off";
        if (currentPreset && currentPreset !== "none") roll();
        else if (box.checked) pending.end = "";
        else followStart = "";
        trigger.textContent = triggerText(current);
        renderGrid();
      };
      toggle.appendChild(box);
      toggle.appendChild(el("span", "", "截止到当前"));
      head.appendChild(toggle);
    }
  }
  function buildQuick(presets) {
    quick.textContent = "";
    for (var i = 0; i < presets.length; i++) {
      var chip = button("sz-chip", NAMES[presets[i]]);
      chip.setAttribute("data-preset", presets[i]);
      chip.onclick = (function (name) {
        return function () {
          apply(api.rangeOf(name, null, options()), name);
          menu.open = false;
        };
      })(presets[i]);
      quick.appendChild(chip);
    }
  }
  function build() {
    var presets = presetList();
    buildHead();
    buildQuick(presets);
    panel.textContent = "";
    if (head.firstChild) panel.appendChild(head);
    panel.appendChild(quick);
    panel.appendChild(grids);
    if (timed()) panel.appendChild(times);
    panel.appendChild(foot);
    return presets;
  }
  function switchTo(next) {
    precision = next;
    var presets = build();
    if (currentPreset && currentPreset !== "none" && presets.indexOf(currentPreset) >= 0)
      apply(api.rangeOf(currentPreset, null, options()), currentPreset);
    else if (followStart) apply([fit(followStart, false), nowEnd()], "", true);
    else apply(current && [fit(current[0], false), fit(current[1], true)], current ? "" : "none");
  }

  function triggerText(range) {
    return range ? shown(range[0]) + " ～ " + (followStart ? "至今" : shown(range[1])) : NAMES.none;
  }
  function show(range, preset) {
    resetGrid();
    trigger.textContent = triggerText(range);
    var chips = quick.querySelectorAll("button");
    for (var i = 0; i < chips.length; i++)
      chips[i].setAttribute("aria-pressed", String(chips[i].getAttribute("data-preset") === preset));
  }


  function snap(range) {
    var first = coarse() && range ? spanOf(unitText(range[0])) : null;
    return first ? [first[0], range[1]] : range;
  }

  function roll() {
    var next = followStart
      ? [followStart, nowEnd()]
      : currentPreset && currentPreset !== "none"
        ? api.rangeOf(currentPreset, null, options())
        : null;
    if (!next) return;
    next = snap(next);
    if (String(next) !== String(current)) apply(next, currentPreset, !!followStart);
  }
  function apply(range, preset, follow) {
    range = snap(range);
    current = range || null;
    currentPreset = preset;
    followStart = follow && range ? range[0] : "";
    show(range, preset);

    if (endParam) {
      var high = bound(props.max);
      var last = range || (high ? [high[1], high[1]] : null);
      api.setParam(endParam, (last && api.endUnit(last, precision)) || "");
    }
    api.setParam(param, range || "");
  }


  menu.addEventListener("toggle", function () {
    if (!menu.open) return;
    var open = document.querySelectorAll("details.sz-menu[open]");
    for (var i = 0; i < open.length; i++) if (open[i] !== menu) open[i].open = false;
    resetGrid();
  });

  setInterval(function () {
    if (toDate !== "off") roll();
  }, 60000);
  document.addEventListener(
    "mousedown",
    function (event) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    },
    true,
  );

  return {
    update: function (rows, next) {
      props = next;
      param = props.param;
      endParam = props["end-param"] || "";
      precision = props.precision || "date";
      allowed = [];
      var listed = props.precisions || [];
      for (var i = 0; i < listed.length; i++) if (GRAINS[listed[i]] && allowed.indexOf(listed[i]) < 0) allowed.push(listed[i]);
      if (allowed.length && allowed.indexOf(precision) < 0) precision = allowed[0];
      if (!allowed.length) allowed = [precision];
      home = precision;
      toDate = props["to-date"] || "today";
      followStart = "";
      label.textContent = props.label || "";
      trigger.setAttribute("aria-label", props.label || "日期范围");
      build();
      var fixed = props.range ? api.fixedRange(props.range, precision) : null;
      if (fixed) return apply(fixed, "");
      var start = props["default"] || "last30d";
      if (start === "thisHour" && !timed()) start = "today";
      apply(api.rangeOf(start, null, options()), start);
    },
    sync: function (value) {
      if (!value || !value.length) {
        current = null;
        currentPreset = "none";
        followStart = "";
        show(null, "none");
      }
    },
  };
});
