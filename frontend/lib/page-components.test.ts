



import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// @ts-expect-error
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import { FORMAT_JS } from "./data-app";
import cases from "./page-components.cases.json";

const KIT = resolve(__dirname, "../public/page-kit/components");

const formulaCases = JSON.parse(
  readFileSync(resolve(__dirname, "../../assistant/tests/formula.cases.json"), "utf8"),
) as {
  rows: Record<string, unknown>[];
  ok: { formula: string; want: number | null; fields: string[] }[];
  bad: { formula: string; error: string }[];
};

const INDEX = JSON.parse(
  readFileSync(resolve(__dirname, "../public/page-kit/index.json"), "utf8"),
) as {
  components: { id: string; version: number; props: Prop[] }[];
};
type Prop = {
  name: string;
  type: string;
  default?: unknown;
  enum?: string[];
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  pattern?: string;
};
const CORE = readFileSync(resolve(KIT, "core.js"), "utf8");

const real = (key: string) => readFileSync(resolve(KIT, `${key}.js`), "utf8");

type Call = {
  request: unknown;
  cards: string[];
  resolve: (r: unknown) => void;
  reject: (e: Error) => void;
};


function page(
  body: string,
  register: string[] = ["demo@1"],
  extraProps: Record<string, unknown>[] = [],
  setup = "",
) {
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, {
    runScripts: "outside-only",
  });
  const { window } = dom;
  const calls: Call[] = [];
  const updates: { card: string; rows: unknown; props: Record<string, unknown> }[] = [];
  (window as unknown as Record<string, unknown>).shuzi = {
    format: {},
    chart: () => ({}),
    query: (request: unknown, options: { cards?: string[] }) =>
      new Promise((res, rej) =>
        calls.push({ request, cards: options?.cards ?? [], resolve: res, reject: rej }),
      ),
  };
  (window as unknown as Record<string, unknown>).__updates = updates;
  if (setup) window.eval(setup);

  window.eval(`${FORMAT_JS};window.shuzi.format={amount:amount,percent:percent}`);
  window.eval(CORE);
  for (const key of register.filter((k) => k.startsWith("real:"))) window.eval(real(key.slice(5)));
  for (const key of register.filter((k) => !k.startsWith("real:")))
    window.eval(
      `shuzi.components.schema(${JSON.stringify(key)}, ${JSON.stringify(
        key.startsWith("static")
          ? extraProps
          : [
              { name: "query", type: "string", required: true },
              { name: "x", type: "field" },
              ...extraProps,
            ],
      )});
       shuzi.components.register(${JSON.stringify(key)}, function (host, api) {
         (window.__apis = window.__apis || {})[host.getAttribute("data-card")] = api;
         return { update: function (rows, props) {
           window.__updates.push({ card: host.getAttribute("data-card"), rows: rows, props: props });
           if (props.x === "boom") throw new Error("画不出来");
         } };
       });`,
    );
  window.eval("shuzi.components.start()");
  const state = (card: string) =>
    window.document.querySelector(`[data-card="${card}"]`)!.getAttribute("data-sz-state");
  const text = (card: string) =>
    window.document.querySelector(`[data-card="${card}"] [data-sz-status]`)!.textContent ?? "";
  const api = (window as unknown as { shuzi: { components: Record<string, never> } }).shuzi
    .components as unknown as {
    setParam: (name: string, value: unknown) => void;
    _test: Record<string, (...args: unknown[]) => unknown>;
  };
  return { window, calls, updates, state, text, api };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const QUERIES = (queries: unknown) =>
  `<script type="application/json" id="sz-queries">${JSON.stringify(queries)}</script>`;
const Q = { source: "model", request: { model_id: "m", view: "v", query: { measures: ["v.a"] } } };

describe("纯函数（用例文件）", () => {
  const { api } = page("");
  for (const c of cases.resolveRequest)
    it(`resolveRequest：${c.name}`, () => {
      const before = JSON.stringify(c.request);
      expect(api._test.resolveRequest(c.request, c.params)).toEqual(c.want);
      expect(JSON.stringify(c.request)).toBe(before);
    });
  it("paramsIn：请求里引用了哪些参数", () => {
    for (const c of cases.paramsIn) expect(api._test.paramsIn(c.request)).toEqual(c.want);
  });
  for (const c of cases.units)
    it(`units：${c.value} 按 ${c.units}、${c.decimals} 位小数 → ${c.want}（字符串移位，截断不进位）`, () => {
      expect(api._test.units(c.value, c.units, c.decimals)).toBe(c.want);
    });
  it("timeText：语义层回的时间戳，整点的只显示日期，别的文字不动", () => {
    for (const c of cases.timeText) expect(api._test.timeText(c.value)).toBe(c.want);
  });
  for (const c of cases.rangeOf as {
    name?: string;
    preset: string;
    today: string;
    options?: object;
    want: unknown;
  }[])
    it(`rangeOf：${c.name ?? `${c.preset} @ ${c.today}`}（含两头，跨月跨年）`, () => {
      expect(api._test.rangeOf(c.preset, c.today, c.options)).toEqual(c.want);
    });
  for (const c of cases.fixedRange as { text: string; precision: string; want: unknown }[])
    it(`fixedRange：${c.text || "（空）"} 按 ${c.precision} → ${JSON.stringify(c.want)}`, () => {
      expect(api._test.fixedRange(c.text, c.precision)).toEqual(c.want);
    });
  for (const c of cases.endUnit as {
    name?: string;
    range: [string, string] | null;
    precision: string;
    max?: string;
    want: unknown;
  }[])
    it(`endUnit：${c.name ?? `${JSON.stringify(c.range)} 按 ${c.precision}`}`, () => {
      expect(api._test.endUnit(c.range, c.precision, c.max)).toEqual(c.want);
    });
  for (const c of cases.formatNumber as {
    name?: string;
    value: string;
    opts: object;
    want: string;
  }[])
    it(`formatNumber：${c.name ?? `${c.value} ${JSON.stringify(c.opts)}`} → ${c.want}`, () => {
      expect(api._test.formatNumber(c.value, c.opts)).toBe(c.want);
    });
  for (const c of formulaCases.ok)
    it(`formula：${c.formula} = ${c.want}（和助手那边 page_kit/formula.py 同一份用例）`, () => {
      const got = api._test.formula(c.formula, formulaCases.rows) as {
        value: number | null;
        fields: string[];
      };
      expect(got.fields).toEqual(c.fields);
      if (c.want === null) expect(got.value).toBeNull();
      else expect(got.value).toBeCloseTo(c.want, 9);
    });
  for (const c of formulaCases.bad)
    it(`formula 写错了说清楚：${c.formula || "（空）"}`, () => {
      expect(() => api._test.formula(c.formula, formulaCases.rows)).toThrow(new RegExp(c.error));
    });
  for (const c of cases.propsOf)
    it(`propsOf：${c.name}`, () => {
      const { window } = new JSDOM("<section></section>");
      const el = window.document.querySelector("section")!;
      for (const [name, value] of Object.entries(c.attributes)) el.setAttribute(name, value);
      expect(api._test.propsOf(el, c.schema)).toEqual(c.want);
    });
});

describe("参数边界（按导出的参数表生成：每个数值 min-1 / min / max / max+1 / 非数字，文字超长，枚举非法值）", () => {
  const { api } = page("");
  const propsOf = (prop: Prop, raw: string) => {
    const { window } = new JSDOM("<section></section>");
    const el = window.document.querySelector("section")!;
    el.setAttribute(`data-${prop.name}`, raw);
    return (api._test.propsOf(el, [prop]) as Record<string, unknown>)[prop.name];
  };
  for (const component of INDEX.components)
    for (const prop of component.props) {
      const where = `${component.id}@${component.version} ${prop.name}`;
      if (prop.type === "number" && prop.min != null && prop.max != null) {
        const { min, max } = prop;
        const step = prop.step ?? 1;
        it(`${where}：越界的数夹到 ${min}–${max}，非数字退回默认值`, () => {
          expect(propsOf(prop, String(min))).toBe(min);
          expect(propsOf(prop, String(max))).toBe(max);
          expect(propsOf(prop, String(min - step))).toBe(min);
          expect(propsOf(prop, String(max + step))).toBe(max);
          expect(propsOf(prop, "不是数")).toBe(prop.default);
          if (prop.step === 1 && max - min >= 1) expect(propsOf(prop, String(min + 0.4))).toBe(min);
        });
      }
      if ((prop.type === "string" || prop.type === "list") && prop.maxLength && !prop.pattern)
        it(`${where}：超长的截到 ${prop.maxLength} 字`, () => {
          const got = propsOf(prop, "x".repeat(prop.maxLength! + 5));
          const text = Array.isArray(got) ? got[0] : got;
          expect(String(text)).toHaveLength(prop.maxLength!);
        });
      if (prop.pattern)
        it(`${where}：不合写法的不用（文字退回默认值，列表里去掉那一项）`, () => {
          const got = propsOf(prop, "<坏>");
          if (prop.type === "list") expect(got).toEqual([]);
          else expect(got).toBe(prop.default);
        });
      if (prop.type === "enum")
        it(`${where}：不在取值里的退回默认值`, () => {
          expect(propsOf(prop, "不在列表里")).toBe(prop.default);
          expect(propsOf(prop, prop.enum![prop.enum!.length - 1]!)).toBe(prop.enum!.at(-1));
        });
    }
});

describe("流程", () => {
  it("两张图卡绑同一个查询：只取一次数，报给两张；取到后都画出来", async () => {
    const p = page(
      QUERIES({ q1: Q }) +
        `<section data-sz="demo@1" data-card="a" data-query="q1"></section>
         <section data-sz="demo@1" data-card="b" data-query="q1" data-x="v.a"></section>`,
    );
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0]!.cards).toEqual(["a", "b"]);
    expect(p.state("a")).toBe("loading");
    p.calls[0]!.resolve({ data: [{ "v.a": "1" }] });
    await tick();
    expect([p.state("a"), p.state("b")]).toEqual(["ready", "ready"]);
    expect(p.updates.map((u) => u.card)).toEqual(["a", "b"]);
    expect(p.updates[1]!.props).toEqual({ query: "q1", x: "v.a" });
  });

  it("没有数据 / 取数失败 / 组件自己画不出来：各自的状态和原因，互不影响", async () => {
    const p = page(
      QUERIES({ q1: Q, q2: Q, q3: Q }) +
        `<section data-sz="demo@1" data-card="none" data-query="q1"></section>
         <section data-sz="demo@1" data-card="failed" data-query="q2"></section>
         <section data-sz="demo@1" data-card="boom" data-query="q3" data-x="boom"></section>`,
    );
    p.calls[0]!.resolve({ data: [] });
    p.calls[1]!.reject(new Error("没有这个模型的权限"));
    p.calls[2]!.resolve({ data: [{ "v.a": "1" }] });
    await tick();
    expect(p.state("none")).toBe("empty");
    expect(p.state("failed")).toBe("error");
    expect(p.text("failed")).toContain("没有这个模型的权限");
    expect(p.state("boom")).toBe("error");
    expect(p.text("boom")).toContain("画不出来");
  });

  it("页面写了平台没有的组件 / 版本，或查询没声明：那张图卡写明原因，别的照常", async () => {
    const p = page(
      QUERIES({ q1: Q }) +
        `<section data-sz="gauge@1" data-card="unknown" data-query="q1"></section>
         <section data-sz="demo@1" data-card="noquery" data-query="q9"></section>
         <section data-sz="demo@1" data-card="ok" data-query="q1"></section>`,
    );
    expect(p.state("unknown")).toBe("error");
    expect(p.text("unknown")).toContain("gauge@1");
    expect(p.state("noquery")).toBe("error");
    expect(p.text("noquery")).toContain("q9");
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0]!.cards).toEqual(["ok"]);
  });

  it("图表的线宽、平滑、面积、柱圆角取当前风格的变量；风格没写就是缺省值", () => {
    const p = page(
      QUERIES({ q1: Q }) +
        `<section data-sz="demo@1" data-card="styled" data-query="q1"
           style="--sz-chart-line:3.5;--sz-chart-smooth:0;--sz-chart-area:0.4;--sz-bar-radius:9"></section>
         <section data-sz="demo@1" data-card="plain" data-query="q1"></section>`,
    );
    type Kit = {
      line: { width: number; smooth: number | false };
      area: number;
      barRadius: number;
      fade: (color: string, opacity: number) => string;
    };
    const apis = (p.window as unknown as { __apis: Record<string, { charts: () => Kit }> }).__apis;
    const styled = apis.styled!.charts();
    expect(styled.line).toEqual({ width: 3.5, smooth: false });
    expect([styled.area, styled.barRadius]).toEqual([0.4, 9]);
    expect(styled.fade("#112233", 0.4)).toBe("#11223366");
    const plain = apis.plain!.charts();
    expect(plain.line).toEqual({ width: 2, smooth: 0.35 });
    expect([plain.area, plain.barRadius]).toEqual([0.3, 4]);
  });

  it("查询声明不是合法的 JSON：所有组件图卡写明原因，不取数", () => {
    const p = page(
      `<script type="application/json" id="sz-queries">{ 不是 json </script>
       <section data-sz="demo@1" data-card="a" data-query="q1"></section>`,
    );
    expect(p.state("a")).toBe("error");
    expect(p.text("a")).toContain("sz-queries");
    expect(p.calls).toHaveLength(0);
  });

  it("不认识的数据来源：写明原因，不取数（现在只有语义模型一种）", () => {
    const p = page(
      QUERIES({ q1: { source: "excel", request: {} } }) +
        `<section data-sz="demo@1" data-card="a" data-query="q1"></section>`,
    );
    expect(p.state("a")).toBe("error");
    expect(p.calls).toHaveLength(0);
  });

  it("setParam：只重取引用了这个参数的查询；晚回来的旧结果不盖掉新的", async () => {
    const withParam = {
      source: "model",
      request: {
        model_id: "m",
        view: "v",
        query: {
          measures: ["v.a"],
          filters: [{ member: "v.r", operator: "equals", values: { $param: "region" } }],
        },
      },
    };
    const p = page(
      QUERIES({ plain: Q, filtered: withParam }) +
        `<section data-sz="demo@1" data-card="p" data-query="plain"></section>
         <section data-sz="demo@1" data-card="f" data-query="filtered"></section>`,
    );
    expect(p.calls).toHaveLength(2);

    expect((p.calls[1]!.request as { query: { filters: unknown[] } }).query.filters).toEqual([]);
    p.api.setParam("region", "华东");
    expect(p.calls).toHaveLength(3);
    expect(p.calls[2]!.cards).toEqual(["f"]);
    expect(
      (p.calls[2]!.request as { query: { filters: { values: string[] }[] } }).query.filters[0]!
        .values,
    ).toEqual(["华东"]);

    p.calls[2]!.resolve({ data: [{ "v.a": "新" }] });
    p.calls[1]!.resolve({ data: [{ "v.a": "旧" }] });
    await tick();
    const drawn = p.updates.filter((u) => u.card === "f");
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.rows).toEqual([{ "v.a": "新" }]);
  });

  it("运行情况报给宿主：每张图卡的状态和原因、每个查询的行数——不带数据行", async () => {
    const got = page(
      `${QUERIES({ q1: Q, q2: Q })}
       <section data-sz="demo@1" data-card="a" data-card-title="甲" data-query="q1"></section>
       <section data-sz="demo@1" data-card="b" data-query="q2"></section>
       <section data-sz="nope@1" data-card="c"></section>`,
    );
    const seen: Record<string, unknown>[] = [];

    const settle = async () => {
      for (let i = 0; i < 5; i++) await tick();
    };
    got.window.addEventListener("message", (event: MessageEvent) => {
      if (event.data?.type === "shuzi:status") seen.push(event.data);
    });
    await settle();
    const first = seen.at(-1) as {
      cards: Record<string, unknown>[];
      queries: Record<string, unknown>[];
    };
    expect(first.cards.map((c) => [c.card, c.state])).toEqual([
      ["a", "loading"],
      ["b", "loading"],
      ["c", "error"],
    ]);
    expect(first.cards[2]!.message).toMatch(/平台没有这个组件：nope@1/);
    expect(first.queries.map((q) => [q.name, q.state])).toEqual([
      ["q1", "loading"],
      ["q2", "loading"],
    ]);
    got.calls[0]!.resolve({ data: [{ "v.a": "1" }, { "v.a": "2" }] });
    got.calls[1]!.reject(new Error("没有权限"));
    await settle();
    const last = seen.at(-1) as typeof first;
    expect(last.cards.map((c) => [c.card, c.component, c.title, c.state, c.query])).toEqual([
      ["a", "demo@1", "甲", "ready", "q1"],
      ["b", "demo@1", "", "error", "q2"],
      ["c", "nope@1", "", "error", ""],
    ]);
    expect(last.queries[0]).toMatchObject({ name: "q1", state: "ok", rows: 2, error: "" });
    expect(typeof last.queries[0]!.ms).toBe("number");
    expect(last.queries[1]).toMatchObject({
      name: "q2",
      state: "error",
      rows: null,
      error: "没有权限",
    });

    expect(JSON.stringify(last)).not.toContain("v.a");
  });

  it("没有 data-sz 的页面：什么都不做", () => {
    const p = page(`<section data-card="a">自由 HTML</section>`);
    expect(p.calls).toHaveLength(0);
  });

  it("点图联动：点一个值 = 写筛选参数，引用它的查询带着这个值重取；再点同一个值 = 取消", async () => {
    const filtered = {
      source: "model",
      request: {
        model_id: "m",
        view: "v",
        query: {
          measures: ["v.a"],
          filters: [{ member: "v.r", operator: "equals", values: { $param: "region" } }],
        },
      },
    };
    const p = page(
      QUERIES({ by_region: Q, detail: filtered }) +
        `<section data-sz="demo@1" data-card="src" data-query="by_region" data-filter-param="region"></section>
         <section data-sz="demo@1" data-card="dst" data-query="detail"></section>`,
      ["demo@1"],
      [{ name: "filter-param", type: "string", default: "" }],
    );
    expect(p.calls).toHaveLength(2);
    const apis = (p.window as unknown as { __apis: Record<string, { pick: (v: unknown) => void }> })
      .__apis;
    apis.src!.pick("华东");
    expect(p.calls).toHaveLength(3);
    expect(p.calls[2]!.cards).toEqual(["dst"]);
    const values = () =>
      (p.calls.at(-1)!.request as { query: { filters: { values: string[] }[] } }).query.filters;
    expect(values()[0]!.values).toEqual(["华东"]);

    const chip = p.window.document.querySelector('[data-card="src"] [data-sz-picked]')!;
    expect(chip.textContent).toContain("华东");
    apis.src!.pick("华东");
    expect(p.calls).toHaveLength(4);
    expect(values()).toEqual([]);
    expect(p.window.document.querySelector('[data-card="src"] [data-sz-picked]')).toBeNull();

    apis.dst!.pick("华东");
    expect(p.calls).toHaveLength(4);
  });

  it("不绑查询的组件（内容面板、说明、写死选项的筛选）：不取数，直接就绪", () => {
    const p = page(
      `<section data-sz="static@1" data-card="s"></section>`,
      ["static@1"],
      [{ name: "title", type: "string" }],
    );
    expect(p.state("s")).toBe("ready");
    expect(p.calls).toHaveLength(0);
    expect(p.updates).toEqual([{ card: "s", rows: [], props: {} }]);
  });

  describe("筛选组件（真的 filter@1 / date-range@1）", () => {
    const filtered = {
      source: "model",
      request: {
        model_id: "m",
        view: "v",
        query: {
          measures: ["v.a"],
          filters: [{ member: "v.r", operator: "equals", values: { $param: "region" } }],
        },
      },
    };
    const values = (call: Call) =>
      (call.request as { query: { filters: { values: string[] }[] } }).query.filters.map(
        (f) => f.values,
      );
    const chip = (p: ReturnType<typeof page>, text: string) =>
      [...p.window.document.querySelectorAll<HTMLButtonElement>('[data-card="f"] button')].find(
        (b) => b.textContent === text,
      )!;

    it("多选默认“确定后生效”：没点确定之前不发任何查询", () => {
      const p = page(
        QUERIES({ detail: filtered }) +
          `<section data-sz="filter@1" data-card="f" data-param="region" data-mode="chips" data-multi="true" data-options="华东,华南,华北"></section>
           <section data-sz="demo@1" data-card="d" data-query="detail"></section>`,
        ["real:filter@1", "demo@1"],
      );
      expect(p.state("f")).toBe("ready");
      expect(p.calls).toHaveLength(1);
      chip(p, "华东").click();
      chip(p, "华北").click();
      expect(p.calls).toHaveLength(1);
      expect(chip(p, "华东").getAttribute("aria-pressed")).toBe("true");
      chip(p, "确定").click();
      expect(p.calls).toHaveLength(2);
      expect(values(p.calls[1]!)).toEqual([["华东", "华北"]]);
      chip(p, "清空").click();
      expect(values(p.calls[2]!)).toEqual([]);
    });

    it("单选选了就生效；再点同一个 = 回到全部", () => {
      const p = page(
        QUERIES({ detail: filtered }) +
          `<section data-sz="filter@1" data-card="f" data-param="region" data-mode="chips" data-options="华东,华南"></section>
           <section data-sz="demo@1" data-card="d" data-query="detail"></section>`,
        ["real:filter@1", "demo@1"],
      );
      chip(p, "华南").click();
      expect(values(p.calls.at(-1)!)).toEqual([["华南"]]);
      chip(p, "华南").click();
      expect(values(p.calls.at(-1)!)).toEqual([]);
      expect(p.calls).toHaveLength(3);
    });

    it("选项来自查询：取那个维度出现过的值；别处（点图联动）改了参数，筛选的选中状态跟上", async () => {
      const p = page(
        QUERIES({ regions: Q, detail: filtered }) +
          `<section data-sz="filter@1" data-card="f" data-param="region" data-mode="chips" data-query="regions" data-field="v.r"></section>
           <section data-sz="demo@1" data-card="d" data-query="detail"></section>`,
        ["real:filter@1", "demo@1"],
      );
      p.calls[0]!.resolve({ data: [{ "v.r": "华东" }, { "v.r": "华南" }, { "v.r": "华东" }] });
      await tick();
      expect(chip(p, "华东")).toBeTruthy();
      expect(p.window.document.querySelectorAll('[data-card="f"] button')).toHaveLength(3);
      p.api.setParam("region", "华南");
      expect(chip(p, "华南").getAttribute("aria-pressed")).toBe("true");
    });

    it("日期范围：默认值在挂载时写进参数，引用它的查询开头只取一次、带着这段日期", () => {
      const byDay = {
        source: "model",
        request: {
          model_id: "m",
          view: "v",
          query: {
            measures: ["v.a"],
            timeDimensions: [{ dimension: "v.day", dateRange: { $param: "period" } }],
          },
        },
      };
      const p = page(
        QUERIES({ trend: byDay }) +
          `<section data-sz="date-range@1" data-card="f" data-param="period" data-default="last7d"></section>
           <section data-sz="demo@1" data-card="d" data-query="trend"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(p.calls).toHaveLength(1);
      const range = (
        p.calls[0]!.request as { query: { timeDimensions: { dateRange: string[] }[] } }
      ).query.timeDimensions[0]!.dateRange;
      expect(range).toHaveLength(2);
      expect(new Date(range[1]!).getTime() - new Date(range[0]!).getTime()).toBe(6 * 86400000);
      chip(p, "不限").click();
      expect(
        (p.calls[1]!.request as { query: { timeDimensions: Record<string, unknown>[] } }).query
          .timeDimensions[0],
      ).toEqual({ dimension: "v.day" });
    });


    const byParam = (param: string) => ({
      source: "model",
      request: {
        model_id: "m",
        view: "v",
        query: {
          measures: ["v.a"],
          timeDimensions: [{ dimension: "v.day", dateRange: { $param: param } }],
        },
      },
    });
    type Sent = { query: { timeDimensions: Record<string, unknown>[] } };
    const sent = (call: Call) => (call.request as Sent).query.timeDimensions[0]!;
    const lastFor = (p: ReturnType<typeof page>, card: string) =>
      sent([...p.calls].reverse().find((call) => call.cards.includes(card))!);
    const twoCards = `<section data-sz="demo@1" data-card="a" data-query="all"></section>
       <section data-sz="demo@1" data-card="b" data-query="last"></section>`;

    it("日期范围：月精度的固定区间和期末参数在挂载时一起写进参数，查询开头各取一次", () => {
      const p = page(
        QUERIES({ all: byParam("period"), last: byParam("month") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-range="2026-01~2026-10"
             data-param="period" data-end-param="month"></section>${twoCards}`,
        ["real:date-range@1", "demo@1"],
      );
      expect(p.calls).toHaveLength(2);
      expect(lastFor(p, "a").dateRange).toEqual(["2026-01-01", "2026-10-31"]);
      expect(lastFor(p, "b").dateRange).toEqual(["2026-10-01", "2026-10-31"]);
    });

    const doc = (p: ReturnType<typeof page>) => p.window.document;
    const cells = (p: ReturnType<typeof page>, card = "f") => [
      ...doc(p).querySelectorAll<HTMLButtonElement>(`[data-card="${card}"] .sz-date-cell`),
    ];
    const cell = (p: ReturnType<typeof page>, unit: string) =>
      cells(p).find((c) => c.getAttribute("data-unit") === unit)!;
    const years = (p: ReturnType<typeof page>) =>
      [...doc(p).querySelectorAll('[data-card="f"] .sz-date-year-name')].map((e) => e.textContent);
    const summary = (p: ReturnType<typeof page>) =>
      doc(p).querySelector('[data-card="f"] summary')!.textContent;

    it("日期范围：月 / 季度精度是两年并排的格子，范围外的不能点，点两格再确定写进区间和期末", () => {
      const p = page(
        QUERIES({ all: byParam("period"), last: byParam("quarter") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="quarter" data-min="2025Q1" data-max="2026Q3"
             data-range="2026Q3~2026Q3" data-param="period" data-end-param="quarter"></section>${twoCards}`,
        ["real:date-range@1", "demo@1"],
      );
      expect(years(p)).toEqual(["2025", "2026"]);
      expect(cells(p).map((c) => c.getAttribute("data-unit"))).toEqual([
        "2025Q1",
        "2025Q2",
        "2025Q3",
        "2025Q4",
        "2026Q1",
        "2026Q2",
        "2026Q3",
        "2026Q4",
      ]);
      expect(cell(p, "2026Q4").disabled).toBe(true);
      expect(cell(p, "2026Q3").getAttribute("aria-pressed")).toBe("true");
      expect(summary(p)).toBe("2026Q3 ～ 2026Q3");
      cell(p, "2026Q2").click();
      cell(p, "2026Q1").click();
      expect(cell(p, "2026Q1").getAttribute("aria-pressed")).toBe("true");
      expect(cell(p, "2026Q2").getAttribute("aria-pressed")).toBe("true");
      expect(lastFor(p, "a").dateRange).toEqual(["2026-07-01", "2026-09-30"]);
      doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-01-01", "2026-06-30"]);
      expect(lastFor(p, "b").dateRange).toEqual(["2026-04-01", "2026-06-30"]);
      expect(summary(p)).toBe("2026Q1 ～ 2026Q2");
    });

    it("日期范围：月份格子能前后翻年（到 min / max 为止），起止之间的月份高亮", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-min="2024-01" data-max="2026-12"
             data-range="2026-01~2026-03" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(years(p)).toEqual(["2025", "2026"]);
      expect(cells(p)).toHaveLength(24);
      expect(cell(p, "2026-02").hasAttribute("data-in-range")).toBe(true);
      expect(cell(p, "2026-04").hasAttribute("data-in-range")).toBe(false);
      const nav = (step: string) =>
        doc(p).querySelector<HTMLButtonElement>(
          `[data-card="f"] .sz-date-nav[data-step="${step}"]`,
        )!;
      expect(nav("1").disabled).toBe(true);
      nav("-1").click();
      expect(years(p)).toEqual(["2024", "2025"]);
      expect(nav("-1").disabled).toBe(true);
      nav("1").click();
      expect(years(p)).toEqual(["2025", "2026"]);
    });

    it("日期范围：月 / 季度精度时起点对齐到整月 / 整季（默认快捷项按天算，界面却显示整月，不能只算半个月）", () => {
      for (const [precision, starts] of [
        ["month", /-\d{2}-01$/],
        ["quarter", /-(01|04|07|10)-01$/],
      ] as const) {
        const p = page(
          QUERIES({ all: byParam("period") }) +
            `<section data-sz="date-range@1" data-card="f" data-precision="${precision}" data-default="last30d"
               data-param="period"></section>
             <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
          ["real:date-range@1", "demo@1"],
        );
        const range = lastFor(p, "a").dateRange as string[];
        expect(range[0]).toMatch(starts);
        expect(summary(p)!.split(" ～ ")[0]).toBe(
          precision === "month"
            ? range[0]!.slice(0, 7)
            : `${range[0]!.slice(0, 4)}Q${Math.floor((Number(range[0]!.slice(5, 7)) - 1) / 3) + 1}`,
        );
      }
    });

    it("日期范围：写了 precisions 就能在弹层里切粒度，切换后按新粒度对齐、期末跟着粒度走", () => {
      const p = page(
        QUERIES({ all: byParam("period"), last: byParam("end") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-precisions="quarter,month,date"
             data-max="2026-12" data-range="2026-02~2026-10" data-param="period" data-end-param="end"></section>${twoCards}`,
        ["real:date-range@1", "demo@1"],
      );
      const tabs = () => [
        ...doc(p).querySelectorAll<HTMLButtonElement>('[data-card="f"] .sz-date-tabs button'),
      ];
      expect(tabs().map((t) => t.textContent)).toEqual(["季度", "月", "天"]);
      expect(tabs()[1]!.getAttribute("aria-pressed")).toBe("true");
      tabs()[0]!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-01-01", "2026-10-31"]);
      expect(lastFor(p, "b").dateRange).toEqual(["2026-10-01", "2026-12-31"]);
      expect(cell(p, "2026Q1")).toBeTruthy();
      tabs()[2]!.click();
      expect(years(p)).toEqual(["2026年9月", "2026年10月"]);
      expect(cell(p, "2026-10-31").getAttribute("aria-pressed")).toBe("true");
      expect(doc(p).querySelector('[data-card="f"] input[type="date"]')).toBeNull();
      expect(lastFor(p, "b").dateRange).toEqual(["2026-10-31", "2026-10-31"]);
    });

    it("日期范围：写了 precisions 就有“截止到当前”开关，关掉后“本月”取整个月", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-precisions="month"
             data-presets="thisMonth" data-default="thisMonth" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(doc(p).querySelector('[data-card="f"] .sz-date-tabs')).toBeNull();
      const box = doc(p).querySelector<HTMLInputElement>('[data-card="f"] .sz-date-todate input')!;
      expect(box.checked).toBe(true);
      box.click();
      chip(p, "本月").click();
      expect(lastFor(p, "a").dateRange).toEqual(
        p.api._test.rangeOf("thisMonth", null, { precision: "month", toDate: "off" }),
      );
    });

    it("日期范围：切到别的粒度用那个粒度的常用快捷项（天：今天 / 昨天 / 近 7 天…），切回来还是页面写的；只写 none 哪个粒度都只有“不限”", () => {
      const chips = (p: ReturnType<typeof page>) =>
        [...doc(p).querySelectorAll('[data-card="f"] .sz-filter-options button')].map(
          (b) => b.textContent,
        );
      const tab = (p: ReturnType<typeof page>, name: string) =>
        [
          ...doc(p).querySelectorAll<HTMLButtonElement>('[data-card="f"] .sz-date-tabs button'),
        ].find((t) => t.textContent === name)!;
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-precisions="quarter,month,date"
             data-presets="last3m,last12m,thisYear" data-default="last3m" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(chips(p)).toEqual(["近 3 个月", "近 12 个月", "今年", "不限"]);
      tab(p, "天").click();
      expect(chips(p)).toEqual(["今天", "昨天", "近 7 天", "近 30 天", "本周", "本月", "不限"]);
      chip(p, "昨天").click();
      expect(lastFor(p, "a").dateRange).toEqual(p.api._test.rangeOf("yesterday", null, {}));
      tab(p, "季度").click();
      expect(chips(p)).toEqual(["本季度", "上季度", "今年", "去年", "不限"]);
      tab(p, "月").click();
      expect(chips(p)).toEqual(["近 3 个月", "近 12 个月", "今年", "不限"]);

      const frozen = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-precisions="month,date"
             data-presets="none" data-range="2026-01~2026-10" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      tab(frozen, "天").click();
      expect(chips(frozen)).toEqual(["不限"]);
    });

    it("日期范围：勾着“截止到当前”时快捷项和自选起点都跟着时间滚动（跨天重算、重新取数），关掉就固定", () => {

      const clock = `window.__now = "2026-11-19T10:00:00";
        window.Date = class extends Date { constructor(...a) { a.length ? super(...a) : super(window.__now); } };
        window.__ticks = []; window.setInterval = function (fn) { window.__ticks.push(fn); return 0; };`;
      const advance = (p: ReturnType<typeof page>, now: string) =>
        p.window.eval(
          `window.__now = ${JSON.stringify(now)}; window.__ticks.forEach(function (f) { f(); })`,
        );
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precisions="date,month" data-default="today"
             data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
        [],
        clock,
      );
      const count = () => p.calls.length;
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-19", "2026-11-19"]);
      const before = count();
      advance(p, "2026-11-19T10:01:00");
      expect(count()).toBe(before);
      advance(p, "2026-11-20T00:01:00");
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-20", "2026-11-20"]);

      doc(p).querySelector<HTMLInputElement>('[data-card="f"] .sz-date-todate input')!.click();
      const fixed = count();
      advance(p, "2026-11-21T00:01:00");
      expect(count()).toBe(fixed);
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-20", "2026-11-20"]);

      doc(p).querySelector<HTMLInputElement>('[data-card="f"] .sz-date-todate input')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-21", "2026-11-21"]);

      cell(p, "2026-11-01").click();
      cell(p, "2026-11-05").click();
      expect(cell(p, "2026-11-30").disabled).toBe(true);
      doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-05", "2026-11-21"]);
      expect(summary(p)).toBe("2026-11-05 ～ 至今");
      advance(p, "2026-11-22T00:01:00");
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-05", "2026-11-22"]);

      doc(p).querySelector<HTMLInputElement>('[data-card="f"] .sz-date-todate input')!.click();
      expect(summary(p)).toBe("2026-11-05 ～ 2026-11-22");
      expect(doc(p).querySelector('[data-card="f"] .sz-date-pending')!.textContent).toBe(
        "2026-11-05 ～ 再点结束",
      );
      cell(p, "2026-11-10").click();
      doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      advance(p, "2026-11-23T00:01:00");
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-05", "2026-11-10"]);

      doc(p).querySelector<HTMLInputElement>('[data-card="f"] .sz-date-todate input')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-05", "2026-11-10"]);
      expect(doc(p).querySelector('[data-card="f"] .sz-date-pending')!.textContent).toBe(
        "2026-11-05 ～ 至今",
      );
    });


    const clockAt = (now: string) => `window.__now = ${JSON.stringify(now)};
      window.Date = class extends Date { constructor(...a) { a.length ? super(...a) : super(window.__now); } };
      window.__ticks = []; window.setInterval = function (fn) { window.__ticks.push(fn); return 0; };`;

    it("日期范围：按天是两个月并排的日历，点开始不收起、再点结束（更早就对调）、确定才写参数；悬停预览区间", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-range="2026-10-01~2026-10-31" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
        [],
        clockAt("2026-11-19T10:00:00"),
      );
      const menu = doc(p).querySelector<HTMLDetailsElement>('[data-card="f"] details')!;
      menu.open = true;
      menu.dispatchEvent(new p.window.Event("toggle"));
      expect(years(p)).toEqual(["2026年9月", "2026年10月"]);
      const weekdays = [...doc(p).querySelectorAll('[data-card="f"] .sz-date-weekday')];
      expect(weekdays.slice(0, 7).map((w) => w.textContent)).toEqual([
        "一",
        "二",
        "三",
        "四",
        "五",
        "六",
        "日",
      ]);

      expect(
        doc(p).querySelectorAll('[data-card="f"] .sz-date-cells')[0]!.children[7]!.className,
      ).toBe("sz-date-blank");
      const before = p.calls.length;
      cell(p, "2026-10-20").click();
      expect(menu.open).toBe(true);
      expect(p.calls.length).toBe(before);
      expect(doc(p).querySelector('[data-card="f"] .sz-date-pending')!.textContent).toBe(
        "2026-10-20 ～ 再点结束",
      );
      cell(p, "2026-10-25").dispatchEvent(new p.window.MouseEvent("mouseover", { bubbles: true }));
      expect(cell(p, "2026-10-22").hasAttribute("data-in-range")).toBe(true);
      cell(p, "2026-10-12").click();
      expect(doc(p).querySelector('[data-card="f"] .sz-date-pending')!.textContent).toBe(
        "2026-10-12 ～ 2026-10-20",
      );
      expect(p.calls.length).toBe(before);
      doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-10-12", "2026-10-20"]);
      expect(menu.open).toBe(false);
    });

    it("日期范围：今天有标记，底部“今天”翻到今天那个月并选上；日历从周日起看 week-start", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-range="2026-01-01~2026-01-31" data-week-start="0"
             data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
        [],
        clockAt("2026-11-19T10:00:00"),
      );
      expect(doc(p).querySelector('[data-card="f"] .sz-date-weekday')!.textContent).toBe("日");
      const now = doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-now')!;
      expect(now.textContent).toBe("今天");
      now.click();
      expect(years(p)).toEqual(["2026年10月", "2026年11月"]);
      expect(cell(p, "2026-11-19").hasAttribute("data-today")).toBe(true);
      expect(cell(p, "2026-11-19").getAttribute("aria-pressed")).toBe("true");
      doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-19", "2026-11-19"]);
    });

    it("日期范围：小时 / 分钟精度在日历下面选起止时刻；勾着“截止到当前”时没有结束时刻", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="datetime" data-default="today"
             data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
        [],
        clockAt("2026-11-19T10:00:00"),
      );
      const times = () => [
        ...doc(p).querySelectorAll<HTMLInputElement>('[data-card="f"] .sz-date-times input'),
      ];
      expect(times().map((t) => t.type)).toEqual(["time", "time"]);
      cell(p, "2026-11-02").click();
      cell(p, "2026-11-03").click();
      times()[0]!.value = "09:30";
      times()[1]!.value = "18:00";
      doc(p).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      expect(lastFor(p, "a").dateRange).toEqual(["2026-11-02T09:30:00", "2026-11-03T18:00:59"]);
      expect(summary(p)).toBe("2026-11-02 09:30 ～ 2026-11-03 18:00");

      const live = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="datetime" data-precisions="datetime"
             data-to-date="now" data-default="today" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
        [],
        clockAt("2026-11-19T10:00:00"),
      );
      cell(live, "2026-11-18").click();
      expect(doc(live).querySelectorAll('[data-card="f"] .sz-date-times input')).toHaveLength(1);
      doc(live).querySelector<HTMLButtonElement>('[data-card="f"] .sz-date-ok')!.click();
      expect(lastFor(live, "a").dateRange).toEqual(["2026-11-18T00:00:00", "2026-11-19T10:00:59"]);
    });

    it("参数值没变不重取（切日期粒度时区间没变）；上次失败的再写一次同样的值会重取", async () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-precisions="month,date"
             data-range="2026-01~2026-10" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      const before = p.calls.length;
      [...doc(p).querySelectorAll<HTMLButtonElement>('[data-card="f"] .sz-date-tabs button')]
        .find((t) => t.textContent === "天")!
        .click();
      expect(p.calls.length).toBe(before);
      p.calls.at(-1)!.reject(new Error("查询太频繁，请稍后再试"));
      await tick();
      p.window.eval('shuzi.components.setParam("period", ["2026-01-01", "2026-10-31"])');
      expect(p.calls.length).toBe(before + 1);
    });

    it("日期范围：打开一个弹层会收起页面上别的弹层，点外面也会收起", () => {
      const p = page(
        QUERIES({ all: byParam("period"), last: byParam("other") }) +
          `<section data-sz="date-range@1" data-card="f" data-param="period"></section>
           <section data-sz="date-range@1" data-card="g" data-param="other"></section>${twoCards}`,
        ["real:date-range@1", "demo@1"],
      );
      const menus = [...doc(p).querySelectorAll<HTMLDetailsElement>("details.sz-date-menu")];
      const open = (m: HTMLDetailsElement) => {
        m.open = true;
        m.dispatchEvent(new p.window.Event("toggle"));
      };
      open(menus[0]!);
      open(menus[1]!);
      expect(menus[0]!.open).toBe(false);
      expect(menus[1]!.open).toBe(true);
      menus[1]!
        .querySelector("summary")!
        .dispatchEvent(new p.window.MouseEvent("mousedown", { bubbles: true }));
      expect(menus[1]!.open).toBe(true);
      doc(p).body.dispatchEvent(new p.window.MouseEvent("mousedown", { bubbles: true }));
      expect(menus[1]!.open).toBe(false);
    });

    it("日期范围：快捷项只写 none = 只留“不限”（演示数据冻结在播种日，相对今天的快捷项会选到没有数据的月份）", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-range="2026-01~2026-10"
             data-presets="none" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(
        [...p.window.document.querySelectorAll('[data-card="f"] .sz-filter-options button')].map(
          (b) => b.textContent,
        ),
      ).toEqual(["不限"]);
    });

    it("日期范围：选“不限”时期末参数取 max 那一期（不然存量卡片会把所有月份加起来）", () => {
      const p = page(
        QUERIES({ all: byParam("period"), last: byParam("month") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-max="2026-10"
             data-range="2026-01~2026-10" data-param="period" data-end-param="month"></section>${twoCards}`,
        ["real:date-range@1", "demo@1"],
      );
      chip(p, "不限").click();
      expect(lastFor(p, "a")).toEqual({ dimension: "v.day" });
      expect(lastFor(p, "b").dateRange).toEqual(["2026-10-01", "2026-10-31"]);
    });

    it("日期范围：固定区间写法和精度对不上就退回默认", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-precision="month" data-range="2026Q1~2026Q3"
             data-default="lastMonth" data-param="period"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(lastFor(p, "a").dateRange).toEqual(
        p.api._test.rangeOf("lastMonth", null, { precision: "month" }),
      );
    });

    it("日期范围：不写新参数时一个参数、开头只取一次，没有页签和开关，弹层是快捷项 + 日历 + 底栏", () => {
      const p = page(
        QUERIES({ all: byParam("period") }) +
          `<section data-sz="date-range@1" data-card="f" data-param="period" data-default="last7d"></section>
           <section data-sz="demo@1" data-card="a" data-query="all"></section>`,
        ["real:date-range@1", "demo@1"],
      );
      expect(p.calls).toHaveLength(1);
      expect(p.window.document.querySelector('[data-card="f"] summary')!.textContent).toMatch(
        /^\d{4}-\d{2}-\d{2} ～ \d{4}-\d{2}-\d{2}$/,
      );
      expect(
        p.window.document.querySelectorAll('[data-card="f"] input, [data-card="f"] select'),
      ).toHaveLength(0);

      expect(p.window.document.querySelector('[data-card="f"] .sz-date-tabs')).toBeNull();
      expect(p.window.document.querySelector('[data-card="f"] .sz-date-todate')).toBeNull();
      expect(
        [...p.window.document.querySelector('[data-card="f"] .sz-menu-panel')!.children].map(
          (e) => e.className,
        ),
      ).toEqual(["sz-filter-options", "sz-date-grids", "sz-date-foot"]);
    });
  });
});

describe("浏览器聚合：结果完整才算（总方案 §4）", () => {
  const sales = {
    source: "model",
    request: {
      model_id: "m",
      view: "v",
      query: { measures: ["v.gmv", "v.orders"], dimensions: ["v.region", "v.month"] },
    },
  };
  const rows = [
    { "v.region": "华东", "v.month": "2026-01", "v.gmv": "100", "v.orders": "2" },
    { "v.region": "华东", "v.month": "2026-01", "v.gmv": "50", "v.orders": "1" },
    { "v.region": "华东", "v.month": "2026-02", "v.gmv": "80", "v.orders": "4" },
    { "v.region": "华南", "v.month": "2026-01", "v.gmv": "70", "v.orders": "1" },
  ];
  const kpi = (attrs: string) =>
    page(
      QUERIES({ q: sales }) +
        `<section data-sz="kpi@1" data-card="k" data-card-title="客单价" data-query="q" ${attrs}></section>`,
      ["real:kpi@1"],
    );
  const value = (p: ReturnType<typeof page>) =>
    p.window.document.querySelector('[data-card="k"] .sz-kpi-value span')!.textContent;

  it("指标卡公式：结果完整时对全部行算", async () => {
    const p = kpi('data-formula="sum(v.gmv) / sum(v.orders)" data-format="amount"');
    p.calls[0]!.resolve({ data: rows, next_cursor: null });
    await tick();
    expect(p.state("k")).toBe("ready");
    expect(value(p)).toBe("37.50");
  });

  it("结果被截断（还有 next_cursor）：不出数，图卡写明原因", async () => {
    const p = kpi('data-formula="sum(v.gmv)"');
    p.calls[0]!.resolve({ data: rows, next_cursor: "c2" });
    await tick();
    expect(p.state("k")).toBe("error");
    expect(p.text("k")).toBe("数据被截断，聚合结果不可靠：请在查询里汇总或缩小范围");
  });

  it("只取第一行的指标卡不受截断影响（不是聚合）", async () => {
    const p = kpi('data-value="v.gmv"');
    p.calls[0]!.resolve({ data: rows, next_cursor: "c2" });
    await tick();
    expect(p.state("k")).toBe("ready");
    expect(value(p)).toBe("100.00");
  });

  const pivot = (attrs: string) =>
    page(
      QUERIES({ q: sales }) +
        `<section data-sz="pivot@1" data-card="p" data-card-title="透视" data-query="q" data-rows="v.region" data-column="v.month" data-value="v.gmv" data-format="number" ${attrs}></section>`,
      ["real:pivot@1"],
    );
  const grid = (p: ReturnType<typeof page>) =>
    [...p.window.document.querySelectorAll('[data-card="p"] tr')].map((tr) =>
      [...tr.children].map((cell) => cell.textContent),
    );

  it("透视表求和 + 合计：同一格的几行加起来，多一列行合计、一行列合计", async () => {
    const p = pivot('data-aggregate="sum" data-totals="true"');
    p.calls[0]!.resolve({ data: rows });
    await tick();
    expect(p.state("p")).toBe("ready");
    expect(grid(p)).toEqual([
      ["区域", "2026-01", "2026-02", "合计"].map((t, i) => (i === 0 ? "region" : t)),
      ["华东", "150", "80", "230"],
      ["华南", "70", "", "70"],
      ["合计", "220", "80", "300"],
    ]);
  });

  it("透视表计数 / 平均", async () => {
    const counted = pivot('data-aggregate="count"');
    counted.calls[0]!.resolve({ data: rows });
    const averaged = pivot('data-aggregate="average" data-decimals="1"');
    averaged.calls[0]!.resolve({ data: rows });
    await tick();
    expect(grid(counted)[1]).toEqual(["华东", "2", "1"]);
    expect(grid(averaged)[1]).toEqual(["华东", "75.0", "80.0"]);
  });

  it("透视表聚合遇到被截断的结果：不出数；不聚合（每格一行）照常画", async () => {
    const summed = pivot('data-aggregate="sum"');
    summed.calls[0]!.resolve({ data: rows, next_cursor: "c2" });
    const plain = pivot("");
    plain.calls[0]!.resolve({ data: rows.slice(2), next_cursor: "c2" });
    await tick();
    expect(summed.state("p")).toBe("error");
    expect(summed.text("p")).toContain("数据被截断");
    expect(plain.state("p")).toBe("ready");
  });

  it("两个列维度：表头分两层，第一层相邻同名的合成一格", async () => {
    const two = {
      source: "model",
      request: {
        model_id: "m",
        view: "v",
        query: { measures: ["v.gmv"], dimensions: ["v.region", "v.year", "v.q"] },
      },
    };
    const p = page(
      QUERIES({ q: two }) +
        `<section data-sz="pivot@1" data-card="p" data-query="q" data-rows="v.region" data-column="v.year,v.q" data-value="v.gmv" data-format="number"></section>`,
      ["real:pivot@1"],
    );
    p.calls[0]!.resolve({
      data: [
        { "v.region": "华东", "v.year": "2025", "v.q": "Q4", "v.gmv": "1" },
        { "v.region": "华东", "v.year": "2026", "v.q": "Q1", "v.gmv": "2" },
        { "v.region": "华东", "v.year": "2026", "v.q": "Q2", "v.gmv": "3" },
      ],
    });
    await tick();
    const head = p.window.document.querySelector('[data-card="p"] thead tr')!;
    expect(
      [...head.children].map((c) => [c.textContent, (c as HTMLTableCellElement).colSpan]),
    ).toEqual([
      ["", 1],
      ["2025", 1],
      ["2026", 2],
    ]);
    expect(grid(p)[2]).toEqual(["华东", "1", "2", "3"]);
  });
});

describe("指标卡的变化：上期值、百分点、币种", () => {
  const q = {
    source: "model",
    request: {
      model_id: "m",
      view: "v",
      query: { measures: ["v.gmv", "v.prev", "v.rate", "v.rate_prev"] },
    },
  };
  const card = async (attrs: string, row: Record<string, string>) => {
    const p = page(
      QUERIES({ q }) + `<section data-sz="kpi@1" data-card="k" data-query="q" ${attrs}></section>`,
      ["real:kpi@1"],
    );
    p.calls[0]!.resolve({ data: [row] });
    await tick();
    const get = (selector: string) =>
      p.window.document.querySelector(`[data-card="k"] ${selector}`)!;
    return {
      value: get(".sz-kpi-value span").textContent,
      delta: get(".sz-delta").textContent,
      trend: get(".sz-delta").getAttribute("data-trend"),
      foot: (get(".sz-kpi-foot") as HTMLElement).hidden,
    };
  };

  it("给了上期值：自己算较上期的变化率（同一行两个数相除）", async () => {
    const got = await card('data-value="v.gmv" data-previous="v.prev"', {
      "v.gmv": "120",
      "v.prev": "100",
    });
    expect(got).toMatchObject({ delta: "↑ 20.00%", trend: "up", foot: false });
  });

  it("上期是 0：不显示变化（不能除）", async () => {
    const got = await card('data-value="v.gmv" data-previous="v.prev"', {
      "v.gmv": "120",
      "v.prev": "0",
    });
    expect(got.foot).toBe(true);
  });

  it("百分点口径：比率指标的变化写成 pp", async () => {
    const got = await card(
      'data-value="v.rate" data-format="percent" data-previous="v.rate_prev" data-delta="points" data-good="down"',
      {
        "v.rate": "0.0560",
        "v.rate_prev": "0.0440",
      },
    );
    expect(got).toMatchObject({ value: "5.60%", delta: "↑ 1.20pp", trend: "down" });
  });

  it("币种和千 / 百万单位", async () => {
    expect(
      (
        await card(
          'data-value="v.gmv" data-format="currency" data-currency="USD" data-units="million"',
          { "v.gmv": "2500000" },
        )
      ).value,
    ).toBe("$2.50M");
    expect(
      (await card('data-value="v.gmv" data-format="currency"', { "v.gmv": "1234.5" })).value,
    ).toBe("¥1,234.50");
  });
});

describe("点图看明细", () => {
  it("被点的类目作一条筛选加进明细查询（参数照常替换），按图卡取数", () => {
    const detail = {
      source: "model",
      request: {
        model_id: "m",
        view: "v",
        query: {
          dimensions: ["v.id"],
          filters: [{ member: "v.channel", operator: "equals", values: { $param: "channel" } }],
        },
      },
    };
    const p = page(
      QUERIES({ q1: Q, detail }) +
        `<section data-sz="demo@1" data-card="c" data-query="q1" data-x="v.region" data-detail-query="detail"></section>`,
      ["demo@1"],
      [{ name: "detail-query", type: "string", default: "" }],
    );
    p.api.setParam("channel", "App");
    const card = { props: { "detail-query": "detail", x: "v.region" } };
    expect(p.api._test.detailRequest(card, "华东")).toEqual({
      model_id: "m",
      view: "v",
      query: {
        dimensions: ["v.id"],
        filters: [
          { member: "v.channel", operator: "equals", values: ["App"] },
          { member: "v.region", operator: "equals", values: ["华东"] },
        ],
      },
    });
  });
});

describe("图表公共参数（chartKit）", () => {
  type Kit = Record<string, (...args: unknown[]) => Record<string, unknown> & unknown>;
  const common = JSON.parse(
    readFileSync(resolve(__dirname, "../public/page-kit/components/trend@1.js"), "utf8").match(
      /^shuzi\.components\.schema\("trend@1",(.*)\);\n/,
    )![1]!,
  ) as Prop[];
  const kitOf = (attrs: string) => {
    const p = page(
      QUERIES({ q1: Q }) +
        `<section data-sz="demo@1" data-card="c" data-query="q1" ${attrs}></section>`,
      ["demo@1"],
      common.filter((prop) => prop.name !== "query" && prop.name !== "x"),
    );
    const apis = (
      p.window as unknown as {
        __apis: Record<
          string,
          { charts: (i: object) => Kit; chart: (el: unknown) => { setOption: (o: object) => void } }
        >;
      }
    ).__apis;
    return { p, api: apis.c!, kit: apis.c!.charts({ annotation: {} }) };
  };

  it("图例放左 / 右：竖排在那一侧，网格给它让出位置；圆形图的圆心挪到另一边", () => {
    const left = kitOf('data-legend="left"').kit;
    expect(left.legend!(2)).toMatchObject({ orient: "vertical", left: 0, top: "middle" });
    expect(left.grid!(2)).toMatchObject({ left: 112, right: 20 });
    expect(left.center!(2)).toEqual(["60%", "50%"]);
    const right = kitOf('data-legend="right"').kit;
    expect(right.legend!(2)).toMatchObject({ orient: "vertical", right: 0 });
    expect(right.grid!(2)).toMatchObject({ left: 4, right: 112 });
    expect(right.center!(2)).toEqual(["40%", "50%"]);
  });

  it("数字格式：自动 / 整数 / 货币（币种）、千 / 百万单位", () => {
    expect(kitOf('data-format="currency" data-currency="EUR"').kit.full!("1234.5")).toBe(
      "€1,234.50",
    );
    expect(kitOf('data-format="integer"').kit.full!("1234.56")).toBe("1,234");
    expect(kitOf('data-format="auto"').kit.full!("1234.50")).toBe("1,234.5");
    expect(kitOf('data-units="thousand"').kit.short!("86197")).toBe("86.19K");
    expect(
      kitOf('data-units="million" data-format="currency" data-currency="USD"').kit.short!(
        "2500000",
      ),
    ).toBe("$2.50M");
  });

  it("数值轴刻度：0–1 的比率轴不再截成“1、0、0”；百分比照小数位参数", () => {
    const ticks = (attrs: string) => {
      const axis = kitOf(attrs).kit.valueAxis!() as {
        axisLabel: { formatter: (v: number) => string };
      };
      return [0, 0.2, 0.8, 1, 0.30000000000000004].map(axis.axisLabel.formatter);
    };

    expect(ticks('data-decimals="1"')).toEqual(["0", "0.2", "0.8", "1", "0.3"]);
    expect(ticks('data-format="auto"')).toEqual(["0", "0.2", "0.8", "1", "0.3"]);
    expect(ticks('data-format="percent"')).toEqual([
      "0.00%",
      "20.00%",
      "80.00%",
      "100.00%",
      "30.00%",
    ]);
    expect(ticks('data-format="percent" data-decimals="1"')).toEqual([
      "0.0%",
      "20.0%",
      "80.0%",
      "100.0%",
      "30.0%",
    ]);

    const big = kitOf('data-units="wan"').kit.valueAxis!() as {
      axisLabel: { formatter: (v: number) => string };
    };
    expect([0, 20000, 125000].map(big.axisLabel.formatter)).toEqual(["0", "2万", "12.5万"]);
  });

  it("轴标题、轴文字字号、类目标签旋转、轴文字颜色（风格变量换成当前的值）", () => {
    const { kit } = kitOf(
      'data-x-title="月份" data-y-title="元" data-axis-font-size="14" data-label-rotate="45" data-axis-color="#112233" style="--sz-muted:#999999"',
    );
    const category = kit.categoryAxis!(["a", "b"], true) as {
      name: string;
      nameLocation: string;
      axisLabel: Record<string, unknown>;
    };
    expect(category.name).toBe("月份");
    expect(category.nameLocation).toBe("middle");
    expect(category.axisLabel).toMatchObject({ rotate: 45, fontSize: 14, color: "#112233" });
    const value = kit.valueAxis!() as { name: string; axisLabel: Record<string, unknown> };
    expect(value.name).toBe("元");
    expect(value.axisLabel).toMatchObject({ fontSize: 14, color: "#112233" });
    expect(kit.grid!(1)).toMatchObject({ top: 30, bottom: 30 });
    const styled = kitOf('data-axis-color="var(--sz-accent)" style="--sz-accent:#2563eb"').kit;
    expect(
      (styled.categoryAxis!(["a"], true) as { axisLabel: { color: string } }).axisLabel.color,
    ).toBe("#2563eb");
  });

  it("系列颜色：按顺序盖掉风格的前几个，不合写法的那项不用", () => {
    const { kit } = kitOf(
      'data-colors="#ff0000,red,var(--sz-accent)" style="--sz-series-1:#000001;--sz-series-2:#000002;--sz-series-3:#000003;--sz-accent:#00ff00"',
    );
    expect((kit.colors as unknown as string[]).slice(0, 3)).toEqual([
      "#ff0000",
      "#00ff00",
      "#000003",
    ]);
  });

  it("图表内标题：画图入口统一加在 option 里，网格往下让；图自己的标题（环形图的合计）也留着", () => {
    const { p, api } = kitOf('data-chart-title="本月"');
    const seen: Record<string, unknown>[] = [];
    (p.window as unknown as { shuzi: { chart: unknown } }).shuzi.chart = () => ({
      setOption: (option: Record<string, unknown>) => seen.push(option),
    });
    const chart = api.chart({});
    chart.setOption({ grid: { top: 12 } });
    chart.setOption({ title: { text: "合计" } });
    expect(seen[0]).toMatchObject({ title: { text: "本月", left: "center" }, grid: { top: 40 } });
    expect((seen[1]!.title as { text: string }[]).map((t) => t.text)).toEqual(["本月", "合计"]);
  });

  it("点图看明细：点了另发一次明细查询（按图卡取数），结果画成图卡里的小表", async () => {
    const detail = {
      source: "model",
      request: { model_id: "m", view: "v", query: { dimensions: ["v.id"], measures: ["v.a"] } },
    };
    const p = page(
      QUERIES({ q1: Q, detail }) +
        `<section data-sz="demo@1" data-card="c" data-query="q1" data-x="v.region" data-detail-query="detail" data-detail-fields="v.id,v.a"></section>`,
      ["demo@1"],
      common.filter((prop) => prop.name !== "query" && prop.name !== "x"),
    );
    const handlers: Record<string, (event: object) => void> = {};
    const apis = (p.window as unknown as { __apis: Record<string, { charts: (i: object) => Kit }> })
      .__apis;
    apis.c!.charts({ annotation: {} }).pickable!(
      { off: () => {}, on: (name: string, fn: (event: object) => void) => (handlers[name] = fn) },
      (index: number) => ["华东", "华南"][index],
    );
    handlers.click!({ dataIndex: 1 });
    const call = p.calls.at(-1)!;
    expect(call.request).toMatchObject({
      query: { filters: [{ member: "v.region", operator: "equals", values: ["华南"] }] },
    });
    call.resolve({
      data: [{ "v.id": "A1", "v.a": "12.5" }],
      annotation: { measures: { "v.a": { shortTitle: "金额" } } },
    });
    await tick();
    const box = p.window.document.querySelector('[data-card="c"] [data-sz-detail]')!;
    expect(box.getAttribute("data-state")).toBe("ready");
    expect(box.textContent).toContain("明细：华南");
    expect([...box.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["A1", "12.50"]);
  });
});


describe("编辑模式：只重画改了的那一张", () => {
  const refresh = (p: ReturnType<typeof page>, card: string) =>
    (
      p.window as unknown as { shuzi: { components: { refresh: (host: Element) => boolean } } }
    ).shuzi.components.refresh(p.window.document.querySelector(`[data-card="${card}"]`)!);

  it("改了参数：用上一次取到的行重画，不再取数", async () => {
    const p = page(
      QUERIES({ q1: Q }) +
        `<section data-sz="demo@1" data-card="a" data-query="q1" data-x="v.a"></section>` +
        `<section data-sz="demo@1" data-card="b" data-query="q1" data-x="v.a"></section>`,
    );
    await tick();
    p.calls[0]!.resolve({ data: [{ "v.a": "1" }] });
    await tick();
    const before = p.updates.length;
    p.window.document.querySelector('[data-card="a"]')!.setAttribute("data-x", "v.b");
    expect(refresh(p, "a")).toBe(true);
    expect(p.calls).toHaveLength(1);
    const redrawn = p.updates.slice(before);
    expect(redrawn.map((u) => [u.card, u.props.x, u.rows])).toEqual([
      ["a", "v.b", [{ "v.a": "1" }]],
    ]);
    expect(p.state("a")).toBe("ready");
  });

  it("改了绑的查询：只取那一个查询", async () => {
    const p = page(
      QUERIES({ q1: Q, q2: Q }) +
        `<section data-sz="demo@1" data-card="a" data-query="q1" data-x="v.a"></section>`,
    );
    await tick();
    p.calls[0]!.resolve({ data: [{ "v.a": "1" }] });
    await tick();
    p.window.document.querySelector('[data-card="a"]')!.setAttribute("data-query", "q2");
    refresh(p, "a");
    expect(p.calls).toHaveLength(2);
    expect(p.calls[1]!.cards).toEqual(["a"]);
  });

  it("标题字号：每张组件图卡都认，越界夹到 10–40", async () => {
    const p = page(
      QUERIES({ q1: Q }) +
        `<section data-sz="kpi@1" data-card="k" data-card-title="订单数" data-query="q1" data-value="v.a" data-title-size="99"></section>`,
      ["real:kpi@1"],
    );
    p.window.eval(
      `shuzi.components.schema("card",${JSON.stringify(
        (JSON.parse(readFileSync(resolve(KIT, "../index.json"), "utf8")) as { card: Prop[] }).card,
      )})`,
    );
    await tick();
    p.calls[0]!.resolve({ data: [{ "v.a": "12" }] });
    await tick();
    const label = () =>
      (p.window.document.querySelector('[data-card="k"] .sz-kpi-label') as HTMLElement).style
        .fontSize;

    refresh(p, "k");
    expect(label()).toBe("40px");
    p.window.document.querySelector('[data-card="k"]')!.setAttribute("data-title-size", "18");
    refresh(p, "k");
    expect(label()).toBe("18px");
  });

  it("系列类型：按顺序把折线 / 柱 / 面积换掉，没写到的不动", async () => {
    const options: Record<string, unknown>[] = [];
    const p = page("", []);
    (p.window as unknown as { shuzi: { chart: unknown } }).shuzi.chart = () => ({
      setOption: (option: Record<string, unknown>) => options.push(option),
    });
    p.window.eval(`
      shuzi.components.schema("plot@1", [{ name: "series-types", type: "list", pattern: "auto|line|bar|area" }]);
      shuzi.components.register("plot@1", function (host, api, body) {
        return { update: function () {
          api.chart(body).setOption({ series: [
            { type: "line", areaStyle: {}, smooth: true },
            { type: "bar", barMaxWidth: 20 },
            { type: "bar" },
            { type: "line" },
            { type: "pie" },
          ] });
        } };
      });`);
    const host = p.window.document.createElement("section");
    host.setAttribute("data-sz", "plot@1");
    host.setAttribute("data-card", "p");
    host.setAttribute("data-series-types", "bar,area,auto,area,bar");
    p.window.document.body.appendChild(host);
    p.window.eval("shuzi.components.start()");
    const series = options.at(-1)!.series as Record<string, unknown>[];

    expect(series.map((s) => s.type)).toEqual(["bar", "line", "bar", "line", "pie"]);
    expect(series[0]!.areaStyle).toBeUndefined();
    expect(series[1]!.areaStyle).toEqual({ opacity: 0.25 });
    expect(series[3]!.areaStyle).toEqual({ opacity: 0.25 });
  });

  it("图表细节（data-chart-style）：逐系列的线型、柱宽、数值标签，整数刻度、内圈半径；只放行这几项、夹在范围里", async () => {
    const options: Record<string, unknown>[] = [];
    const p = page("", []);
    (p.window as unknown as { shuzi: { chart: unknown } }).shuzi.chart = () => ({
      setOption: (option: Record<string, unknown>) => options.push(option),
    });
    p.window.eval(`
      shuzi.components.schema("plot2@1", [{ name: "chart-style", type: "string", maxLength: 2000 }]);
      shuzi.components.register("plot2@1", function (host, api, body) {
        return { update: function () {
          api.chart(body).setOption({
            yAxis: { type: "value" }, xAxis: { type: "category" },
            series: [{ type: "line" }, { type: "bar" }, { type: "pie", radius: "70%" }],
          });
        } };
      });`);
    const host = p.window.document.createElement("section");
    host.setAttribute("data-sz", "plot2@1");
    host.setAttribute("data-card", "p2");
    host.setAttribute(
      "data-chart-style",
      JSON.stringify({
        series: [
          {
            lineType: "dashed",
            lineWidth: 99,
            smooth: true,
            symbol: false,
            label: true,
            labelPosition: "top",
            evil: 1,
          },
          { barWidth: 2, barRadius: 6, labelColor: "red" },
        ],
        yInteger: true,
        innerRadius: 50,
      }),
    );
    p.window.document.body.appendChild(host);
    p.window.eval("shuzi.components.start()");
    const option = options.at(-1)!;
    const series = option.series as Record<string, Record<string, unknown>>[];
    expect(series[0]!.lineStyle).toEqual({ type: "dashed", width: 8 });
    expect(series[0]!.smooth).toBe(true);
    expect(series[0]!.showSymbol).toBe(false);
    expect(series[0]!.label).toEqual({ show: true, position: "top" });
    expect(series[0]!.evil).toBeUndefined();
    expect(series[1]!.barWidth).toBe(4);
    expect(series[1]!.itemStyle).toEqual({ borderRadius: 6 });
    expect(series[1]!.label).toBeUndefined();
    expect(series[2]!.radius).toEqual(["50%", "70%"]);
    expect((option.yAxis as Record<string, unknown>).minInterval).toBe(1);
    expect((option.xAxis as Record<string, unknown>).minInterval).toBeUndefined();
  });
});

describe("主题演示页里的通用区块（构成去向 / 近期动态 / 完成度仪表 / 迷你趋势指标卡 / 柱子突出 / 指标横带）", () => {
  const one = (key: string, attrs: string, query: object) => {
    const p = page(
      QUERIES({ q: { source: "model", request: { model_id: "m", view: "v", query } } }) +
        `<section data-sz="${key}@1" data-card="c" data-card-title="区块" data-query="q" ${attrs}></section>`,
      [`real:${key}@1`],
    );
    const options: Record<string, unknown>[] = [];
    (p.window as unknown as { shuzi: Record<string, unknown> }).shuzi.chart = () => ({
      setOption: (o: Record<string, unknown>) => options.push(o),
      on: () => {},
      off: () => {},
    });
    const node = () => p.window.document.querySelector('[data-card="c"]')!;
    return { ...p, options, node };
  };
  const spend = [
    { "v.cat": "人力", "v.note": "团队薪资与福利", "v.amt": "300" },
    { "v.cat": "营销", "v.note": "投放与推广", "v.amt": "100" },
  ];

  it("构成去向：占比按返回的行相加算、标题行写合计", async () => {
    const p = one(
      "breakdown",
      'data-name="v.cat" data-note="v.note" data-value="v.amt" data-total-label="本期支出" data-decimals="0"',
      {},
    );
    p.calls[0]!.resolve({ data: spend, next_cursor: null });
    await tick();
    expect(p.state("c")).toBe("ready");
    const text = p.node().textContent!;
    expect(text).toContain("本期支出 ¥400");
    expect([...p.node().querySelectorAll(".sz-bd-share")].map((n) => n.textContent)).toEqual([
      "75.00%",
      "25.00%",
    ]);
    expect(text).toContain("团队薪资与福利 · ¥300");
  });

  it("构成去向：结果被截断又没给算好的占比 → 不出数；给了占比照画、不写合计", async () => {
    const cut = one("breakdown", 'data-name="v.cat" data-value="v.amt"', {});
    cut.calls[0]!.resolve({ data: spend, next_cursor: "more" });
    await tick();
    expect(cut.state("c")).toBe("error");
    expect(cut.text("c")).toBe("数据被截断，聚合结果不可靠：请在查询里汇总或缩小范围");
    const shared = one(
      "breakdown",
      'data-name="v.cat" data-value="v.amt" data-share="v.share"',
      {},
    );
    shared.calls[0]!.resolve({
      data: spend.map((row, i) => ({ ...row, "v.share": i ? "0.1" : "0.6" })),
      next_cursor: "more",
    });
    await tick();
    expect(shared.state("c")).toBe("ready");
    expect([...shared.node().querySelectorAll(".sz-bd-share")].map((n) => n.textContent)).toEqual([
      "60.00%",
      "10.00%",
    ]);
    expect(shared.node().querySelector(".sz-scene-sum")!.textContent).toContain("结果不完整");
  });

  it("近期动态：首字头像、类别 · 时间，正数写 + 标绿、负数标红；超过条数写在底部", async () => {
    const p = one(
      "activity",
      'data-title="v.who" data-category="v.kind" data-time="v.at" data-value="v.amt" data-decimals="0" data-limit="2"',
      {},
    );
    p.calls[0]!.resolve({
      data: [
        {
          "v.who": "天猫旗舰店",
          "v.kind": "收入",
          "v.at": "2026-08-10T00:00:00.000",
          "v.amt": "12480",
        },
        {
          "v.who": "供应商结算",
          "v.kind": "支出",
          "v.at": "2026-08-15T09:30:00.000",
          "v.amt": "-7650",
        },
        { "v.who": "直播渠道", "v.kind": "收入", "v.at": "2026-08-18", "v.amt": "15750" },
      ],
    });
    await tick();
    const items = [...p.node().querySelectorAll(".sz-act-item")];
    expect(items).toHaveLength(2);
    expect(items[0]!.querySelector(".sz-act-avatar")!.textContent).toBe("天");
    expect(items[0]!.querySelector("small")!.textContent).toBe("收入 · 2026-08-10");
    expect(items[0]!.querySelector(".sz-act-value")!.textContent).toBe("+¥12,480");
    expect(items[0]!.querySelector(".sz-act-value")!.getAttribute("data-trend")).toBe("up");
    expect(items[1]!.querySelector(".sz-act-value")!.textContent).toBe("-¥7,650");
    expect(items[1]!.querySelector(".sz-act-value")!.getAttribute("data-trend")).toBe("down");
    expect(p.node().textContent).toContain("另有 1 条没列出");
  });

  it("完成度仪表：实际 / 目标（同一行相除）；没给目标时值就是比率；超过 100% 标出来", async () => {
    const goal = one("gauge", 'data-value="v.a" data-target="v.t"', {});
    goal.calls[0]!.resolve({ data: [{ "v.a": "80", "v.t": "100" }] });
    await tick();
    expect(goal.node().querySelector(".sz-gauge-rate")!.textContent).toBe("80.00%");
    expect(goal.node().getAttribute("data-over")).toBe("false");
    const ratio = one("gauge", 'data-value="v.r" data-label="满意度"', {});
    ratio.calls[0]!.resolve({ data: [{ "v.r": "0.755" }] });
    await tick();
    expect(ratio.node().querySelector(".sz-gauge-rate")!.textContent).toBe("75.50%");
    expect(ratio.node().querySelector(".sz-gauge-label")!.textContent).toBe("满意度");
    const over = one("gauge", 'data-value="v.a" data-target="v.t"', {});
    over.calls[0]!.resolve({ data: [{ "v.a": "130", "v.t": "100" }] });
    await tick();
    expect(over.node().getAttribute("data-over")).toBe("true");
    expect(over.node().textContent).toContain("已超过 100%");
  });

  const months = [
    { "v.day.month": "2026-08-01T00:00:00.000", "v.net": "100" },
    { "v.day.month": "2026-09-01T00:00:00.000", "v.net": "200" },
    { "v.day.month": "2026-10-01T00:00:00.000", "v.net": "250" },
  ];
  const timeQuery = {
    measures: ["v.net"],
    timeDimensions: [{ dimension: "v.day", granularity: "month" }],
  };

  it("迷你趋势指标卡：大数字是最后一期，变化是较前一期；趋势按月显示到月", async () => {
    const p = one(
      "kpi-trend",
      'data-x="v.day" data-y="v.net" data-decimals="0" data-compare-label="较上月"',
      timeQuery,
    );
    p.calls[0]!.resolve({ data: months });
    await tick();
    expect(p.state("c")).toBe("ready");
    expect(p.node().querySelector(".sz-kpi-value span")!.textContent).toBe("250");
    expect(p.node().querySelector(".sz-delta")!.textContent).toBe("↑ 25.00%");
    expect(p.node().querySelector(".sz-kpi-foot .sz-card-sub")!.textContent).toBe("较上月");
    expect((p.options.at(-1)!.xAxis as { data: string[] }).data).toEqual([
      "2026-08",
      "2026-09",
      "2026-10",
    ]);
  });

  it("迷你趋势指标卡：整段相加只在结果完整时出数", async () => {
    const whole = one(
      "kpi-trend",
      'data-x="v.day" data-y="v.net" data-value="sum" data-decimals="0"',
      timeQuery,
    );
    whole.calls[0]!.resolve({ data: months });
    await tick();
    expect(whole.node().querySelector(".sz-kpi-value span")!.textContent).toBe("550");
    expect((whole.node().querySelector(".sz-kpi-foot") as HTMLElement).hidden).toBe(true);
    const cut = one("kpi-trend", 'data-x="v.day" data-y="v.net" data-value="sum"', timeQuery);
    cut.calls[0]!.resolve({ data: months, next_cursor: "more" });
    await tick();
    expect(cut.state("c")).toBe("error");
  });

  it("柱状图突出一根：最大的那根是主色、其余变淡，它上方写“类目 数”", async () => {
    const p = one("bar", 'data-x="v.m" data-y="v.net" data-highlight="max" data-decimals="0"', {});
    p.calls[0]!.resolve({
      data: [
        { "v.m": "8月", "v.net": "100" },
        { "v.m": "10月", "v.net": "245" },
        { "v.m": "11月", "v.net": "90" },
      ],
    });
    await tick();
    const data = (p.options.at(-1)!.series as { data: Record<string, unknown>[] }[])[0]!.data;
    expect(data[0]).toMatchObject({ itemStyle: { opacity: 0.32 } });
    expect(data[1]!.itemStyle).toBeUndefined();
    const label = data[1]!.label as { show: boolean; formatter: () => string };
    expect(label.show).toBe(true);
    expect(label.formatter()).toBe("10月 245");
  });

  it("指标组横带：host 标上 data-layout=strip", async () => {
    const p = one(
      "kpi-group",
      'data-fields="v.a,v.b" data-layout="strip" data-format="number"',
      {},
    );
    p.calls[0]!.resolve({ data: [{ "v.a": "1225", "v.b": "900" }] });
    await tick();
    expect(p.node().getAttribute("data-layout")).toBe("strip");
    expect(p.node().textContent).toContain("1,225");
  });
});

describe("业绩快报里用到的可选参数（agent v0.1.16：混排格式、期初取数、正负着色、派生列的名字）", () => {
  const one = (key: string, attrs: string, query: object) => {
    const p = page(
      QUERIES({ q: { source: "model", request: { model_id: "m", view: "v", ...query } } }) +
        `<section data-sz="${key}" data-card="c" data-card-title="区块" data-query="q" ${attrs}></section>`,
      [`real:${key}`],
    );
    const options: Record<string, unknown>[] = [];
    const w = p.window as unknown as Record<string, unknown> & { shuzi: Record<string, unknown> };
    w.shuzi.chart = () => ({
      setOption: (o: Record<string, unknown>) => options.push(o),
      on: () => {},
      off: () => {},
    });
    const columns: {
      field: string;
      formatter: (cell: { getValue: () => unknown }) => unknown;
    }[][] = [];
    w.Tabulator = function (this: Record<string, unknown>, _el: unknown, o: { columns: never }) {
      columns.push(o.columns);
      for (const name of ["on", "setData", "destroy", "redraw", "setColumns"])
        this[name] = () => {};
      this.getColumns = () => [];
      this.replaceData = () => Promise.resolve();
    };
    const node = () => p.window.document.querySelector('[data-card="c"]')!;
    return { ...p, options, columns, node };
  };
  const values = (node: Element) =>
    [...node.querySelectorAll(".sz-kpi-value")].map((n) => [
      n.textContent,
      (n as HTMLElement).style.color,
    ]);
  const row = { "v.noi": "12345678.5", "v.rate": "0.8734", "v.diff": "-20" };

  it("指标组：整组一种格式时达成率被当成金额（老行为不变）；data-formats 单独定它是百分比、不换单位", async () => {
    const old = one("kpi-group@1", 'data-fields="v.noi,v.rate" data-units="million"', {
      query: {},
    });
    old.calls[0]!.resolve({ data: [row] });
    await tick();
    expect(values(old.node()).map((v) => v[0])).toEqual(["12.34M", "0.00M"]);
    const fixed = one(
      "kpi-group@1",
      'data-fields="v.noi,v.rate" data-units="million" data-formats="v.rate=percent"',
      { query: {} },
    );
    fixed.calls[0]!.resolve({ data: [row] });
    await tick();
    expect(values(fixed.node()).map((v) => v[0])).toEqual(["12.34M", "87.34%"]);
  });

  it("正负着色：不开时照原样；开了正数带 +、颜色用风格变量，0 不着色", async () => {
    const plain = one("kpi-group@1", 'data-fields="v.noi,v.diff"', { query: {} });
    plain.calls[0]!.resolve({ data: [row] });
    await tick();
    expect(values(plain.node())).toEqual([
      ["12,345,678.50", ""],
      ["-20.00", ""],
    ]);
    const signed = one("kpi-group@1", 'data-fields="v.noi,v.diff" data-signed="v.noi,v.diff"', {
      query: {},
    });
    signed.calls[0]!.resolve({ data: [row] });
    await tick();
    expect(values(signed.node())).toEqual([
      ["+12,345,678.50", "var(--sz-positive)"],
      ["-20.00", "var(--sz-negative)"],
    ]);
    const kpi = one("kpi@1", 'data-value="v.diff" data-signed="true"', { query: {} });
    kpi.calls[0]!.resolve({ data: [{ "v.diff": "0" }] });
    await tick();
    expect((kpi.node().querySelector(".sz-kpi-value") as HTMLElement).style.color).toBe("");

    const table = one("table@1", 'data-columns="v.noi,v.diff" data-signed="v.diff"', {
      query: { measures: ["v.noi", "v.diff"] },
    });
    table.calls[0]!.resolve({
      data: [row],
      annotation: { measures: { "v.noi": {}, "v.diff": {} } },
    });
    await tick();
    expect(table.state("c")).toBe("ready");
    const [noi, diff] = table.columns[0]!.filter((c) => c.field === "c0" || c.field === "c1");
    expect(noi!.formatter({ getValue: () => "5" })).toBe("5.00");
    expect(diff!.formatter({ getValue: () => "5" })).toBe(
      '<span style="color:var(--sz-positive)">+5.00</span>',
    );
    expect(diff!.formatter({ getValue: () => "-5" })).toBe(
      '<span style="color:var(--sz-negative)">-5.00</span>',
    );
  });

  it("瀑布图：data-start-field 起点 = 那个度量在各行上的合计；结果被截断不出数", async () => {
    const rows = [
      { "v.item": "租金", "v.delta": "30", "v.opening": "60" },
      { "v.item": "成本", "v.delta": "-10", "v.opening": "40" },
    ];
    const attrs =
      'data-name="v.item" data-value="v.delta" data-start="5" data-start-field="v.opening"';
    const p = one("waterfall@1", attrs, { query: {} });
    p.calls[0]!.resolve({ data: rows, next_cursor: null });
    await tick();
    expect(p.state("c")).toBe("ready");
    const series = (p.options.at(-1)!.series as { data: number[][] }[])[0]!.data;
    expect(series).toEqual([
      [0, 0, 100],
      [1, 100, 130],
      [2, 130, 120],
      [3, 0, 120],
    ]);
    const cut = one("waterfall@1", attrs, { query: {} });
    cut.calls[0]!.resolve({ data: rows, next_cursor: "more" });
    await tick();
    expect(cut.state("c")).toBe("error");
  });

  it("正负着色：显示出来是 0（0.001 → 0.00）的不带 + 也不着色（评审：显示成绿色 +0.00）", async () => {
    const tiny = { "v.noi": "0.001", "v.diff": "-0.004" };
    const group = one("kpi-group@1", 'data-fields="v.noi,v.diff" data-signed="v.noi,v.diff"', {
      query: {},
    });
    group.calls[0]!.resolve({ data: [tiny] });
    await tick();
    expect(values(group.node()).map((v) => v[1])).toEqual(["", ""]);
    expect(values(group.node())[0]![0]).toBe("0.00");
    const kpi = one("kpi@1", 'data-value="v.noi" data-signed="true"', { query: {} });
    kpi.calls[0]!.resolve({ data: [tiny] });
    await tick();
    const value = kpi.node().querySelector(".sz-kpi-value") as HTMLElement;
    expect([value.textContent!.startsWith("+"), value.style.color]).toEqual([false, ""]);
    const table = one("table@1", 'data-columns="v.noi" data-signed="v.noi"', {
      query: { measures: ["v.noi"] },
    });
    table.calls[0]!.resolve({ data: [tiny], annotation: { measures: { "v.noi": {} } } });
    await tick();
    const [col] = table.columns[0]!.filter((c) => c.field === "c0");
    expect(col!.formatter({ getValue: () => "0.001" })).toBe("0.00");
  });

  it("瀑布图：期初度量每行都是总数时，start-pick=first 只取一行；默认相加时图卡底部写明可能放大", async () => {
    const rows = [
      { "v.item": "租金", "v.delta": "30", "v.opening": "100" },
      { "v.item": "成本", "v.delta": "-10", "v.opening": "100" },
    ];
    const attrs = 'data-name="v.item" data-value="v.delta" data-start-field="v.opening"';
    const summed = one("waterfall@1", attrs, { query: {} });
    summed.calls[0]!.resolve({ data: rows, next_cursor: null });
    await tick();
    const first = (p: ReturnType<typeof one>) =>
      (p.options.at(-1)!.series as { data: number[][] }[])[0]!.data[0];
    expect(first(summed)).toEqual([0, 0, 200]);
    expect(summed.node().querySelector("[data-sz-foot]")!.textContent).toContain("放大了 2 倍");
    const picked = one("waterfall@1", attrs + ' data-start-pick="first"', { query: {} });
    picked.calls[0]!.resolve({ data: rows, next_cursor: null });
    await tick();
    expect(first(picked)).toEqual([0, 0, 100]);
    expect(picked.node().querySelector("[data-sz-foot]")!.textContent).not.toContain("放大");
  });

  it("派生列（后处理列、叠加计算）的名字取它在请求里的 label", () => {
    const { api } = page("");
    const got = api._test.withComputedTitles!(
      { measures: { "v.actual": { title: "实际" } } },
      {
        view: "v",
        overlay: { calculations: [{ name: "x_share", label: "占比" }] },
        post: { calculations: [{ name: "x_c0", label: "差额" }] },
      },
    ) as { measures: Record<string, { title: string }> };
    expect(got.measures["v.x_share"]!.title).toBe("占比");
    expect(got.measures["x_c0"]!.title).toBe("差额");
    expect(got.measures["v.actual"]!.title).toBe("实际");
  });
});
