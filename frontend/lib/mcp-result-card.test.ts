import { readFileSync } from "node:fs";
// @ts-expect-error
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

import { formatAmount, formatPercent } from "./format";

const HTML = readFileSync(`${process.cwd()}/../backend/apps/api/mcp_result_card.html`, "utf8");

type Message = {
  id?: number;
  method?: string;
  params?: any;
  result?: any;
  error?: any;
};


async function open(result: any, { args = {}, host = {}, caps = {} as any } = {}) {
  const sent: Message[] = [];
  const dom = new JSDOM(HTML, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window: any) {
      window.postMessage = (m: Message) => sent.push(m);
    },
  });
  const window = dom.window as any;
  const tell = async (message: Message) => {
    window.dispatchEvent(
      new window.MessageEvent("message", {
        data: { jsonrpc: "2.0", ...message },
        source: window,
      }),
    );
    await new Promise((r) => setTimeout(r, 0));
  };
  const init = sent.find((m) => m.method === "ui/initialize")!;
  await tell({
    id: init.id,
    result: {
      hostCapabilities: caps,
      hostContext: { locale: "zh-CN", timeZone: "Asia/Shanghai", ...host },
    },
  });
  await tell({
    method: "ui/notifications/tool-input",
    params: { arguments: args },
  });
  if (result) await tell({ method: "ui/notifications/tool-result", params: result });
  const card = window.document.getElementById("card") as HTMLElement;
  const button = (text: string) =>
    [...card.querySelectorAll("button")].find((b) => b.textContent === text)!;
  return {
    sent,
    tell,
    card,
    button,
    window,
    text: () => card.textContent ?? "",
  };
}

const measure = (title: string, format?: string) => ({
  shortTitle: title,
  type: "number",
  format,
});
const annotation = {
  measures: {
    "v.rent": measure("租金", "currency"),
    "v.rate": measure("出租率", "percent"),
    "v.x_cur": measure("X Cur"),
    "v.x_prev": measure("X Prev"),
  },
  dimensions: {
    "v.region": { shortTitle: "区域", type: "string" },
    "v.city": { shortTitle: "城市", type: "string" },
  },
  timeDimensions: {
    "v.day.month": {
      shortTitle: "月份",
      type: "time",
      granularity: { name: "month" },
    },
  },
};
const ok = (data: any, extra: any = {}) => ({
  content: [],
  structuredContent: {
    status: {
      outcome: "ok",
      rows: 1,
      complete: true,
      data_as_of: "2026-11-19T05:51:04+00:00",
    },
    data,
    annotation,
    ...extra,
  },
});
const failed = (message: string, details: any = {}) => ({
  isError: true,
  content: [
    { type: "text", text: message },
    {
      type: "text",
      text: JSON.stringify({
        error: { code: "X", message, retryable: false, details },
      }),
    },
  ],
});

describe("取数结果图卡", () => {
  it("单值是指标卡，数字和平台同一套规则：不经浮点、截断不进位", async () => {
    const rent = "90071992547409931.239000";
    const { card, text } = await open(ok([{ "v.rent": rent, "v.rate": "0.05169" }]));
    expect([...card.querySelectorAll(".kpi b")].map((b) => b.textContent)).toEqual([
      formatAmount(rent, { scale: 2 }),
      formatPercent("0.05169"),
    ]);
    expect(text()).toContain("数据截至 2026年11月19日 13:51");
    expect(text()).toContain("已全部返回");
  });

  it("时间是折线、一个类别是柱图、其余是表，图和表能切换", async () => {
    const line = await open(
      ok([
        {
          "v.day.month": "2026-02-01T00:00:00.000",
          "v.rent": "5",
          "v.day": "2026-02-01T00:00:00.000",
        },
        {
          "v.day.month": "2026-01-01T00:00:00.000",
          "v.rent": "9",
          "v.day": "2026-01-01T00:00:00.000",
        },
      ]),
    );
    expect(line.card.querySelectorAll("svg path")).toHaveLength(1);
    expect(line.text()).toContain("2026-02 的租金比前一个点下降最多");
    line.button("表").click();
    expect([...line.card.querySelectorAll("th")].map((t) => t.textContent)).toEqual([
      "月份",
      "租金",
    ]);

    const bar = await open(
      ok([
        { "v.region": "东", "v.rent": "-4" },
        { "v.region": "西", "v.rent": null },
      ]),
    );
    expect(bar.card.querySelectorAll(".row")).toHaveLength(2);
    expect(bar.card.querySelectorAll(".track i.neg")).toHaveLength(1);

    const table = await open(ok([{ "v.region": "东", "v.city": "甲", "v.rent": "4" }]));
    expect(table.card.querySelectorAll("tbody td")).toHaveLength(3);
    expect(table.button("图")).toBeUndefined();
  });

  it("compact、columnar 和只有文字块的结果都读得懂", async () => {
    const compact = await open(
      ok({
        members: ["v.region", "v.rent"],
        dataset: [
          ["东", "1"],
          ["西", "2"],
        ],
      }),
    );
    const columnar = await open(
      ok({
        members: ["v.region", "v.rent"],
        columns: [
          ["东", "西"],
          ["1", "2"],
        ],
      }),
    );
    const { structuredContent } = ok([
      { "v.region": "东", "v.rent": "1" },
      { "v.region": "西", "v.rent": "2" },
    ]);
    const plain = await open({
      content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    });
    for (const { card } of [compact, columnar, plain])
      expect([...card.querySelectorAll(".row .num")].map((n) => n.textContent)).toEqual([
        "1.00",
        "2.00",
      ]);
  });

  it("对比显示本期、上期、差值、变化率，追问指到真正降得最多的那一组", async () => {
    const row = (region: string, d: string, r: string) => ({
      "v.region": region,
      "v.x_cur": "8",
      "v.x_prev": "9",
      x_c0: d,
      x_c1: r,
      x_c2: "0.5",
      x_c3: "1",
    });
    const { card, text } = await open(
      ok([row("东", "-1", "-0.1"), row("西", "-3", "-0.3"), row("南", "2", "0.2")]),
      {
        args: {
          measure: "v.rent",
          current: { start: "2026-06-01", end: "2026-06-30" },
          previous: { start: "2026-05-01", end: "2026-05-31" },
        },
      },
    );
    expect([...card.querySelectorAll("th")].map((t) => t.textContent)).toEqual([
      "区域",
      "本期",
      "上期",
      "差值",
      "变化率",
      "贡献占比",
    ]);
    expect([...card.querySelectorAll("tbody tr")].at(-1)!.textContent).toContain("+2+20.00%");
    expect(text()).toContain("上期 2026-05-01 ~ 2026-05-31");
    expect(text()).toContain("「西」（区域）比上期减少得最多");
  });

  const spans = {
    current: { start: "2026-06-01", end: "2026-06-30" },
    previous: { start: "2026-05-01", end: "2026-05-31" },
  };
  const heads = (card: HTMLElement) => [...card.querySelectorAll("th")].map((t) => t.textContent);
  const cells = (card: HTMLElement) =>
    [...card.querySelectorAll("tbody td")].map((t) => t.textContent);

  it("对比用指标自己的显示名和格式：百分比指标的差值是百分点，变化率仍是 %", async () => {
    const row = {
      "v.region": "东",
      "v.x_cur": "0.9",
      "v.x_prev": "0.8",
      x_c0: "0.1",
      x_c1: "0.125",
    };
    const args = { measure: "v.rate", ...spans };
    const rate = await open(
      ok([row], { measures: { "v.rate": { title: "出租率", format: "percent" } } }),
      { args },
    );
    expect(rate.card.querySelector(".about b")!.textContent).toBe("出租率");
    expect(cells(rate.card)).toEqual(["东", "90.00%", "80.00%", "+10.00 个百分点", "+12.50%"]);
    const rent = await open(
      ok([row], { measures: { "v.rate": { title: "租金", format: "currency" } } }),
      { args },
    );
    expect(cells(rent.card).slice(1, 4)).toEqual(["0.90", "0.80", "+0.10"]);

    const old = await open(ok([row]), { args });
    expect(old.card.querySelector(".about b")!.textContent).toBe("rate");
    expect(cells(old.card).slice(1, 4)).toEqual(["0.9", "0.8", "+0.1"]);
  });

  it("比率对比：认得出是百分比才写 % 和百分点，认不出照旧是小数", async () => {
    const row = {
      "v.region": "东",
      "v.x_n1": "9",
      "v.x_n0": "8",
      "v.x_d1": "10",
      "v.x_d0": "10",
      x_c10: "0.9",
      x_c11: "0.8",
      x_c12: "0.1",
      x_c15: "-0.02",
      x_c16: "0.12",
    };
    const args = { ratio: { numerator: "v.leased", denominator: "v.area" }, ...spans };
    const measures = { "v.leased": { title: "已租面积" }, "v.area": { title: "可租面积" } };
    const named = await open(
      ok([row], { measures, ratio: { title: "出租率", format: "percent" } }),
      {
        args,
      },
    );
    expect(named.card.querySelector(".about b")!.textContent).toBe("出租率");
    expect(heads(named.card)).toEqual(["区域", "本期", "上期", "差值", "结构效应", "比率效应"]);
    expect(cells(named.card)).toEqual([
      "东",
      "90.00%",
      "80.00%",
      "+10.00 个百分点",
      "-2.00 个百分点",
      "+12.00 个百分点",
    ]);
    const plain = await open(ok([row], { measures }), { args });
    expect(plain.card.querySelector(".about b")!.textContent).toBe("已租面积 / 可租面积");
    expect(cells(plain.card).slice(1, 4)).toEqual(["0.9", "0.8", "+0.1"]);
  });

  it("因子贡献和分段对比也用显示名", async () => {
    const measures = {
      "v.rent": { title: "租金收入", format: "currency" },
      "v.area": { title: "面积" },
    };
    const factors = await open(
      ok(
        [
          {
            "v.region": "东",
            "v.x_cur": "9",
            "v.x_prev": "8",
            x_c0: "1",
            x_c5: "0.4",
            x_c6: "0.6",
          },
        ],
        { measures },
      ),
      { args: { measure: "v.rent", factors: ["v.area"], ...spans } },
    );
    expect(heads(factors.card).slice(-2)).toEqual(["面积贡献", "租金收入/面积贡献"]);

    const ranges = await open(
      ok([{ "v.region": "东", "v.x_p1_rent": "9", "v.x_p2_rent": "8" }], {
        measures,
        annotation: {
          ...annotation,
          measures: { "v.x_p1_rent": measure("X P1 Rent"), "v.x_p2_rent": measure("X P2 Rent") },
        },
        periods: [
          { dateRange: ["2026-10-01", "2026-10-31"], columns: { "v.rent": "v.x_p1_rent" } },
          { dateRange: ["2025-10-01", "2025-10-31"], columns: { "v.rent": "v.x_p2_rent" } },
        ],
      }),
    );
    expect(ranges.text()).toContain("租金收入");
    expect(ranges.text()).toContain("9.00");
    expect(ranges.text()).not.toMatch(/X P1|x_p1/);
    ranges.button("表").click();
    expect(heads(ranges.card)[1]).toBe("租金收入 · 2026-10-01 ~ 2026-10-31");
  });

  it("结果里的文字只当文字：HTML 不生效", async () => {
    const evil = '<img src=x onerror="window.hacked=1">';
    const { card, window, tell } = await open(
      ok([{ "v.region": evil, "v.city": evil, "v.rent": evil }], {
        notes: [evil],
      }),
    );
    expect(card.querySelector("img")).toBeNull();
    expect(card.querySelector("td")!.textContent).toBe(evil);
    await tell({
      method: "ui/notifications/tool-result",
      params: failed(evil),
    });
    expect(card.querySelector("img")).toBeNull();
    expect(window.hacked).toBeUndefined();
  });

  it("0 行、没有行权限、截断、出错、还在算、被取消各有各的说法", async () => {
    const empty = (extra: any) => ({
      status: { outcome: "empty", rows: 0, complete: true, ...extra.status },
      ...extra,
    });
    const hint = {
      filters: [{ member: "v.region", values: ["华冬"], candidates: ["华东"] }],
    };
    const none = await open(
      ok([], { status: { outcome: "empty", rows: 0, complete: true }, hint }),
    );
    expect(none.text()).toContain("没有符合条件的数据");
    expect(none.button("把筛选值「华冬」换成「华东」再查一次")).toBeDefined();
    const denied = await open(
      ok([], empty({ status: { access: { reason: "row_policy_no_values" } } })),
    );
    expect(denied.text()).toContain("行权限没有分配到任何值");
    const cut = await open(
      ok(
        [
          { "v.region": "东", "v.rent": "1" },
          { "v.region": "西", "v.rent": "2" },
        ],
        { status: { outcome: "ok", rows: 2, complete: false } },
      ),
    );
    expect(cut.text()).toContain("结果不完整：只返回了前 2 行");

    expect(cut.card.querySelectorAll(".asks button")).toHaveLength(1);
    expect((await open(failed("成员不存在"))).text()).toContain("成员不存在");
    expect((await open(failed("x", { state: "running" }))).text()).toContain("还在计算");
    expect((await open(failed("x", { reason: "engine_timeout" }))).text()).toContain("查询太慢");
    const waiting = await open(null);
    expect(waiting.text()).toContain("正在取数");
    await waiting.tell({
      method: "ui/notifications/tool-cancelled",
      params: {},
    });
    expect(waiting.text()).toContain("被取消");
  });

  it("追问经 ui/message 发出；被拒、没声明又没回音就换成可复制的文字", async () => {
    const data = ok([{ "v.region": "东", "v.rent": "1" }], {
      status: { outcome: "ok", rows: 1, complete: false },
    });
    const q = "只返回了前 1 行，把其余的也查出来";
    const fine = await open(data, { caps: { message: { text: {} } } });
    fine.button(q).click();
    const ask = fine.sent.find((m) => m.method === "ui/message")!;
    expect(ask.params).toEqual({
      role: "user",
      content: [{ type: "text", text: q }],
    });
    await fine.tell({ id: ask.id, result: {} });
    expect(fine.button(`已发送：${q}`).disabled).toBe(true);

    const refused = await open(data, { caps: { message: {} } });
    refused.button(q).click();
    await refused.tell({
      id: refused.sent.find((m) => m.method === "ui/message")!.id,
      result: { isError: true },
    });
    expect(refused.card.querySelector(".asks code")!.textContent).toBe(q);

    const silent = await open(data);
    silent.button(q).click();
    await vi.waitFor(() => expect(silent.card.querySelector(".asks code")).not.toBeNull(), 4000);
  });

  it("全屏只在宿主支持时给；跟随主题和语言；关闭请求有回应；别的窗口的消息不理", async () => {
    const data = ok([{ "v.region": "东", "v.rent": "1" }]);
    const plain = await open(data);
    expect(plain.button("全屏")).toBeUndefined();
    const { card, sent, tell, button, window } = await open(data, {
      host: {
        availableDisplayModes: ["inline", "fullscreen"],
        locale: "en-US",
        theme: "dark",
      },
    });
    expect(window.document.documentElement.dataset.theme).toBe("dark");
    button("Full screen").click();
    const ask = sent.find((m) => m.method === "ui/request-display-mode")!;
    expect(ask.params).toEqual({ mode: "fullscreen" });
    await tell({ id: ask.id, result: { mode: "fullscreen" } });
    expect(button("Exit full screen")).toBeDefined();
    await tell({
      method: "ui/notifications/host-context-changed",
      params: { locale: "zh-CN" },
    });
    expect(button("退出全屏")).toBeDefined();
    await tell({ id: 77, method: "ui/resource-teardown", params: {} });
    expect(sent.at(-1)).toEqual({ jsonrpc: "2.0", id: 77, result: {} });
    const before = card.textContent;
    window.dispatchEvent(
      new window.MessageEvent("message", {
        data: {
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: failed("伪造"),
        },
        source: null,
      }),
    );
    expect(card.textContent).toBe(before);
  });

  it("卡片不联网、不存数据、不从外面加载东西", () => {
    expect(HTML).not.toMatch(
      /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|innerHTML|eval)\b/,
    );
    expect(HTML.replaceAll("http://www.w3.org/2000/svg", "")).not.toMatch(
      /https?:\/\/|\bsrc=|\bhref=/,
    );
  });
});



describe("图上的位置和返回的数据对得上", () => {
  type Values = (string | null)[];
  const big = "9007199254740993.25";
  const days = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 23),
    );
  const wide = (at: (i: number) => string | null) => Array.from({ length: 30 }, (_, i) => at(i));
  const CASES: Record<string, Values[]> = {
    有负数: [["120.5", "-80", "-3.25", "40"]],
    全是负数: [["-5", "-20", "-12.5"]],
    有零: [["0", "8", "0.000000", "-4"]],
    有空值: [["6", null, "9", null, null, "3"]],
    全部是空值: [[null, null, null]],
    全部相等: [["7.5", "7.5", "7.5"]],
    全部相等且为负: [["-7.5", "-7.5"]],
    全部是零: [["0", "0", "0"]],
    极大极小混在一起: [["1000000000000", "0.01", "-250000000000", "12"]],
    都很大但差得很少: [["100000001", "100000002", "100000004"]],
    都很小: [["0.00012", "0.00045", "-0.0003"]],
    超过双精度: [[big, "1", "-" + big]],
    两个系列: [
      ["10", "-5", null, "0"],
      ["3", "8", "-20", null],
    ],
    点很多且夹着空值: [
      wide((i) => (i === 10 || i === 12 || i === 29 ? null : String(i * i - 100))),
    ],
    点很多但只有一个有值: [wide((i) => (i === 15 ? "42" : null))],
  };
  const near = (got: number, want: number, slack: number) =>
    expect(Math.abs(got - want), `图上是 ${got}，数据是 ${want}`).toBeLessThanOrEqual(slack);


  const result = (series: Values[], kind: "bar" | "line") => {
    const two = series.length > 1;
    const keys = two ? ["v.x_p1_rent", "v.x_p2_rent"] : ["v.rent"];
    const times = days(series[0].length);
    const rows = series[0].map((_, i) => ({
      ...(kind === "bar" ? { "v.region": `区${i}` } : { "v.day.day": times[i] }),
      ...Object.fromEntries(keys.map((k, s) => [k, series[s][i]])),
    }));

    if (kind === "line") rows.reverse();
    const span = (year: number) => [`${year}-01-01`, `${year}-01-31`];
    return ok(rows, {
      annotation: {
        measures: Object.fromEntries(keys.map((k) => [k, measure("数值")])),
        dimensions: { "v.region": annotation.dimensions["v.region"] },
        timeDimensions: {
          "v.day.day": { shortTitle: "日期", type: "time", granularity: { name: "day" } },
        },
      },
      ...(two && {
        periods: [
          { dateRange: span(2026), columns: { "v.rent": keys[0] } },
          { dateRange: span(2025), columns: { "v.rent": keys[1] } },
        ],
      }),
    });
  };

  const readBars = (card: HTMLElement) =>
    [...card.querySelectorAll(".row")].map((row) => ({
      name: row.querySelector(".name")!.textContent,
      texts: [...row.querySelectorAll(".num > div")].map((n) => n.textContent),
      bars: [...row.querySelectorAll(".track")].map((track) => {
        const bar = track.querySelector("i");
        if (!bar) return null;
        const left = parseFloat(bar.style.left);
        const size = parseFloat(bar.style.width);
        return { left, right: left + size, size, neg: bar.classList.contains("neg") };
      }),
    }));

  const checkBars = (card: HTMLElement, series: Values[]) => {
    const rows = readBars(card);
    expect(rows.map((r) => r.name)).toEqual(series[0].map((_, i) => `区${i}`));
    const drawn = rows.flatMap((r, i) => r.bars.map((bar, s) => ({ bar, raw: series[s][i] })));
    const values = drawn.flatMap((d) => (d.raw === null ? [] : [Number(d.raw)]));
    const reach = Math.max(0, ...values) - Math.min(0, ...values);
    const zero = values.length ? (-Math.min(0, ...values) / (reach || 1)) * 100 : 0;
    for (const { bar, raw } of drawn) {
      if (raw === null) {
        expect(bar).toBeNull();
        continue;
      }
      near(bar!.size, reach ? (Math.abs(Number(raw)) / reach) * 100 : 0, 1e-9);
      near(Number(raw) < 0 ? bar!.right : bar!.left, zero, 1e-9);
      expect(bar!.neg).toBe(Number(raw) < 0);
      expect(bar!.left).toBeGreaterThanOrEqual(0);
      expect(bar!.right).toBeLessThanOrEqual(100 + 1e-9);
    }
    rows.forEach((r, i) =>
      r.texts.forEach((text, s) => {
        const raw = series[s][i];
        if (raw === null) expect(text).toBe("—");

        else if (raw.replace("-", "") === big)
          expect(text).toBe(raw.replace(/\B(?=(\d{3})+\.)/g, ","));
        else near(Number(text!.replaceAll(",", "")), Number(raw), 1e-4);
      }),
    );
  };

  const UNIT: Record<string, number> = { 亿: 1e8, 万: 1e4 };
  const tick = (text: string) => parseFloat(text) * (UNIT[text.slice(-1)] ?? 1);

  const checkLine = (card: HTMLElement, series: Values[]) => {
    const all = series.flat().filter((v) => v !== null);
    const svg = card.querySelector("svg")!;
    if (!all.length) return expect(svg).toBeNull();
    const num = (el: Element, name: string) => Number(el.getAttribute(name));
    const grid = [...svg.querySelectorAll("line")].filter(
      (l) => l.getAttribute("y1") === l.getAttribute("y2"),
    );
    const marks = [...svg.querySelectorAll('text[text-anchor="end"]')].map((t) => t.textContent!);
    expect(marks).toHaveLength(grid.length);
    expect(new Set(marks).size, `刻度文字重复：${marks}`).toBe(marks.length);
    const [y0, y1] = [num(grid[0], "y1"), num(grid.at(-1)!, "y1")];
    const [v0, v1] = [tick(marks[0]), tick(marks.at(-1)!)];
    const perPixel = (v1 - v0) / (y1 - y0);
    const value = (y: number) => v0 + (y - y0) * perPixel;

    grid.forEach((l, i) => near(tick(marks[i]), value(num(l, "y1")), Math.abs(v1 - v0) * 1e-6));
    const [x0, x1] = [num(grid[0], "x1"), num(grid[0], "x2")];
    const paths = [...svg.querySelectorAll("path")];
    expect(paths).toHaveLength(series.length);
    series.forEach((vs, s) => {

      const runs = (paths[s].getAttribute("d")!.match(/M[^M]*/g) ?? []).map((run) =>
        run
          .slice(1)
          .split("L")
          .map((p) => p.split(" ").map(Number)),
      );
      const want: number[][] = [];
      vs.forEach((v, i) => {
        if (v === null) return;
        if (i === 0 || vs[i - 1] === null) want.push([]);
        want.at(-1)!.push(i);
      });
      expect(runs.map((r) => r.length)).toEqual(want.map((w) => w.length));
      const dots = [...svg.querySelectorAll("circle")].filter(
        (c) => c.getAttribute("fill") === paths[s].getAttribute("stroke"),
      );
      want.forEach((w, k) =>
        w.forEach((i, j) => {
          const [x, y] = runs[k][j];
          near(value(y), Number(vs[i]), Math.abs(perPixel) * 0.06);
          near(x, x0 + (i / (vs.length - 1)) * (x1 - x0), 0.06);

          if (w.length === 1 || vs.length <= 24)
            expect(
              dots.some(
                (c) => Math.abs(num(c, "cx") - x) < 0.06 && Math.abs(num(c, "cy") - y) < 0.06,
              ),
              `第 ${i} 个点没有画出来`,
            ).toBe(true);
        }),
      );
    });
  };

  for (const [name, series] of Object.entries(CASES)) {
    if (series[0].length <= 24)
      it(`柱图：${name}`, async () => checkBars((await open(result(series, "bar"))).card, series));
    it(`折线：${name}`, async () => checkLine((await open(result(series, "line"))).card, series));
  }

  it("时间为空或认不出来的行不画，但图下写明少了几行，表里照旧全列", async () => {
    const body = result([["1", "2", "4"]], "line");
    body.structuredContent.data.push(
      { "v.day.day": null, "v.rent": "900" },
      { "v.day.day": "未知", "v.rent": "800" },
    );
    const { card, text, button } = await open(body);
    checkLine(card, [["1", "2", "4"]]);
    expect(text()).toContain("有 2 行的时间为空或认不出来");
    button("表").click();
    expect(card.querySelectorAll("tbody tr")).toHaveLength(5);
    expect((await open(result([["1", "2", "4"]], "line"))).text()).not.toContain("认不出来");
  });

  it("时间只有日期时也画得出来：不把“日期 + Z”这种非标准写法交给浏览器解析", async () => {
    const body = result([["1", "2", "4"]], "line");
    body.structuredContent.data.forEach((r: any) => (r["v.day.day"] = r["v.day.day"].slice(0, 10)));
    const { card, tell, window } = await open(null);
    const parse = window.Date.parse;
    window.Date.parse = (s: string) => (/^\d{4}-\d\d-\d\dZ$/.test(s) ? NaN : parse(s));
    await tell({ method: "ui/notifications/tool-result", params: body });
    checkLine(card, [["1", "2", "4"]]);
  });

  it("只有一行：柱图占满，时间和合计不画成图", async () => {
    const one = await open(result([["-3"]], "bar"));
    checkBars(one.card, [["-3"]]);
    const day = await open(result([["5"]], "line"));
    expect(day.card.querySelector("svg")).toBeNull();
    expect([...day.card.querySelectorAll("td")].map((t) => t.textContent)).toEqual([
      "2026-01-01",
      "5",
    ]);
    const total = await open(ok([{ "v.rent": "-3" }]));
    expect(total.card.querySelector(".kpi b")!.textContent).toBe("-3.00");
  });
});
