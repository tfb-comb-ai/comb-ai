





import type { NativeQueryRequest, NativeQueryResult } from "@/lib/contracts.gen";

type TimeDimension = { dimension: string; granularity?: string };
type LooseQuery = {
  measures?: string[];
  dimensions?: string[];
  timeDimensions?: TimeDimension[];
  order?: Record<string, string> | [string, string][];
  limit?: number;
};


export function unit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

const leaf = (member: string): string => (member.split(".").pop() ?? member).toLowerCase();

const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];


const POOLS: [RegExp, string[]][] = [
  [
    /transition/,
    [
      "落地页 → 注册",
      "注册 → 实名",
      "实名 → 浏览商品",
      "浏览商品 → 加购",
      "加购 → 下单",
      "下单 → 支付",
    ],
  ],
  [/step|funnel/, ["访问落地页", "完成注册", "首次下单", "支付成功"]],
  [/^(from|to)$|stage|lifecycle/, ["新客", "活跃", "忠诚", "沉睡"]],
  [/flow|route|lane/, ["广东 → 上海", "浙江 → 北京", "江苏 → 四川", "上海 → 湖北"]],
  [/move/, ["活跃 → 沉睡", "新客 → 活跃", "活跃 → 忠诚"]],
  [/channel|source|medium/, ["官网", "合作伙伴", "自然搜索", "应用商店", "直播", "私域社群"]],
  [/province|ship_|origin|dest/, ["广东", "浙江", "江苏", "上海", "北京", "四川", "山东", "湖北"]],
  [/city/, ["上海", "深圳", "杭州", "成都", "武汉"]],
  [/region|area|zone/, ["华东", "华南", "华北", "西南"]],
  [/severity/, ["严重", "警告", "一般"]],
  [/level|priority/, ["严重", "高", "中", "低"]],
  [/vendor|supplier/, ["甲供应商", "乙供应商", "丙供应商", "丁供应商"]],
  [/plan|scheme|option|strategy/, ["方案 A", "方案 B", "方案 C", "方案 D", "方案 E"]],
  [/segment|tier|group|cluster/, ["高价值", "潜力", "一般", "流失风险"]],

  [
    /user_name|customer|member_name|buyer/,
    [
      "用户 A01",
      "用户 A02",
      "用户 A03",
      "用户 A04",
      "用户 A05",
      "用户 A06",
      "用户 A07",
      "用户 A08",
      "用户 A09",
      "用户 A10",
      "用户 A11",
      "用户 A12",
      "用户 A13",
      "用户 A14",
      "用户 A15",
      "用户 A16",
      "用户 A17",
      "用户 A18",
    ],
  ],
  [/cohort/, MONTHS],
  [/period|age|week_no|month_no/, ["0", "1", "2", "3", "4"]],
  [
    /risk|event|alert|title|incident/,
    ["支付网关超时", "库存同步延迟", "退款激增", "登录失败率升高", "物流延误"],
  ],
  [/status|state/, ["已完成", "处理中", "待处理"]],
  [/brand/, ["甲牌", "乙牌", "丙牌"]],
  [/category|product|sku|item|goods/, ["家用电器", "数码配件", "运动户外", "食品饮料", "个护清洁"]],
  [/store|shop/, ["徐家汇店", "陆家嘴店", "天河城店", "国贸店"]],
  [/kind|type|tag/, ["经营", "运营", "风控"]],
  [
    /reason|cause/,
    [
      "落地页加载慢、注册入口不显眼",
      "实名要上传证件，跳出集中在上传页",
      "商品详情缺价格锚点与评价",
      "新手引导没给出品类入口",
      "运费门槛与优惠券展示滞后",
      "支付渠道失败与优惠券不可用",
    ],
  ],
  [/note|text|desc/, ["环比明显上升", "已安排专人跟进", "原因待查"]],
  [/weakest|top|worst|best/, ["H5", "落地页 → 注册"]],
];


const POINT = /^(at|time|ts|date|day|occurred_at|created_at)$|_at$|_date$/;


const DESCRIBES = /reason|cause|note|text|desc/;

export function dimensionValues(member: string): string[] {
  const name = leaf(member);
  if (POINT.test(name))
    return Array.from(
      { length: 8 },
      (_, i) => `2026-11-${String(13 - i).padStart(2, "0")}T0${i % 10}:30:00.000`,
    );
  for (const [pattern, values] of POOLS) if (pattern.test(name)) return values;
  return ["华东", "华南", "华北", "西南", "华中"];
}

const pad = (n: number) => String(n).padStart(2, "0");


export function timeValues(granularity: string | undefined): string[] {
  const at = (y: number, m: number, d: number, h = 0) =>
    `${y}-${pad(m)}-${pad(d)}T${pad(h)}:00:00.000`;
  switch (granularity) {
    case "year":
      return [2024, 2025, 2026].map((y) => at(y, 1, 1));
    case "quarter":
      return [1, 4, 7, 10].map((m) => at(2026, m, 1));
    case "week":
      return Array.from({ length: 8 }, (_, i) => {
        const d = new Date(Date.UTC(2026, 8, 21 + i * 7));
        return at(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      });
    case "day":
      return Array.from({ length: 30 }, (_, i) => {
        const d = new Date(Date.UTC(2026, 9, 16 + i));
        return at(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      });
    case "hour":
      return Array.from({ length: 24 }, (_, h) => at(2026, 11, 13, h));
    default:
      return MONTHS.map((m) => `${m}-01T00:00:00.000`);
  }
}

type MeasureKind =
  "change" | "swing" | "ratio" | "multiple" | "score" | "count" | "days" | "amount";

export function measureKind(member: string): MeasureKind {
  const name = leaf(member);
  if (/yoy|mom|growth|change_rate|delta_rate/.test(name)) return "change";
  if (
    /rate|ratio|share|pct|percent|margin|retention|prob|reach|conversion|coverage|achievement|attainment/.test(
      name,
    )
  )
    return "ratio";
  if (/roi|multiple|lift/.test(name)) return "multiple";
  if (/change|delta|diff/.test(name)) return "swing";
  if (/score|index|weight/.test(name)) return "score";
  if (/days|duration|hours|minutes|_hour$/.test(name)) return "days";
  if (
    /count|users|orders|num|qty|visits|visitors|registered|paid|lost|uv|pv|people|members|size|alerts|items|candidates|provinces|frequency|_no$/.test(
      name,
    )
  )
    return "count";
  return "amount";
}


const DECAY = [1, 0.58, 0.34, 0.21, 0.15];

function measureValue(member: string, row: Record<string, string>, index: number): string {
  const kind = measureKind(member);


  const plain = Object.keys(row).some((k) => !DESCRIBES.test(leaf(k)));
  const key = Object.entries(row)
    .filter(([k]) => !/step|funnel/.test(leaf(k)) && !(plain && DESCRIBES.test(leaf(k))))
    .map(([k, v]) => `${k}=${v}`)
    .join("|");


  const pair = Object.keys(row).filter(
    (k, i, keys) => keys.findIndex((other) => dimensionValues(other) === dimensionValues(k)) !== i,
  );
  const twin = pair.length
    ? Object.keys(row).filter((k) => dimensionValues(k) === dimensionValues(pair[0]))
    : [];
  const r =
    twin.length === 2
      ? unit(
          `${member}|${twin
            .map((k) => row[k])
            .sort()
            .join("↔")}`,
        ) *
        (0.55 + 0.45 * unit(`${member}|${key}|dir`))
      : unit(`${member}|${key}`);

  const wave =
    1 +
    0.16 * Math.sin(index / 1.7) +
    index * 0.012 +
    0.1 * (unit(`${member}|${key}|t${index}`) - 0.5);
  let step = 1;
  for (const [k, v] of Object.entries(row)) {
    if (/step|funnel/.test(leaf(k)))
      step = DECAY[Math.max(0, dimensionValues(k).indexOf(v))] ?? 0.1;
  }
  switch (kind) {
    case "change":
      return (-0.12 + r * 0.32).toFixed(4);
    case "swing":
      return ((r - 0.35) * 160000).toFixed(2);
    case "ratio":

      if (/achievement|attainment/.test(leaf(member))) return (0.85 + r * 0.3).toFixed(4);
      return Math.min(0.98, (0.08 + r * 0.5) * (step < 1 ? step + 0.3 : 1)).toFixed(4);
    case "multiple":
      return (0.8 + r * 2.6).toFixed(2);
    case "score":
      return (52 + r * 44).toFixed(1);
    case "days":
      return (1 + r * 12).toFixed(1);
    case "count":
      return String(Math.round((800 + r * 18000) * wave * step));
    default:
      return ((20000 + r * 480000) * wave * step).toFixed(2);
  }
}


const WORDS: [RegExp, string][] = [

  [/days_since|recency/, "距今天数"],
  [/avg_hours|hours/, "时效(小时)"],
  [/potential_loss|exposure|loss/, "潜在损失"],
  [/risk_name|^risk$|^item$/, "风险项"],
  [/urgency/, "紧急度"],
  [/impact/, "影响面"],
  [/severity|level/, "严重度"],
  [/status/, "状态"],
  [/probability|prob/, "发生概率"],
  [/frequency|order_count/, "购买次数"],
  [/monetary|total_amount/, "累计消费"],
  [/segment/, "分群"],
  [/plan|option/, "方案"],
  [/reach/, "覆盖"],
  [/roi/, "ROI"],
  [/cross_share/, "跨省占比"],
  [/achievement|attainment/, "达成率"],
  [/gmv|revenue|sales|amount|income/, "销售额"],
  [/profit/, "利润"],
  [/cost|spend/, "成本"],
  [/visitors|uv/, "访问用户"],
  [/users/, "用户数"],
  [/orders/, "订单数"],
  [/count/, "数量"],
  [/conversion/, "转化率"],
  [/retention/, "留存率"],
  [/margin/, "毛利率"],
  [/yoy/, "同比"],
  [/mom/, "环比"],
  [/rate/, "比率"],
  [/score/, "评分"],
  [/channel/, "渠道"],
  [/region/, "区域"],
  [/province/, "省份"],
  [/category/, "品类"],
  [/step/, "步骤"],
  [/day|date|month|week/, "日期"],
];

const word = (name: string): string | undefined =>
  WORDS.find(([pattern]) => pattern.test(name))?.[1];



export function titleOf(member: string): string {
  const name = leaf(member);
  const parts = name.split("_");
  const has = (pattern: RegExp) => parts.some((part) => pattern.test(part));
  const base = parts
    .filter((part) => !/^(prev|last|delta|diff|share|budget|target|goal)$/.test(part))
    .join("_");
  const title = base && base !== name ? word(base) : undefined;
  if (title) {
    if (has(/^(prev|last)$/)) return `上期${title}`;
    if (has(/^(delta|diff)$/)) return `${title}增量`;
    if (has(/^share$/)) return `${title}占比`;
    if (has(/^budget$/)) return `预算${title}`;
    if (has(/^(target|goal)$/)) return `目标${title}`;
  }
  return word(name) ?? name;
}



const RANKED: Record<string, string> = {
  channel: "gmv_delta",
  transition: "lost",
  province: "orders",
};


function scoresOf(view: string, name: string): { value: string; score: string }[] {
  const dim = `${view}.${name}`;
  return dimensionValues(dim)
    .map((value) => ({
      value,
      score: measureValue(`${view}.${RANKED[name]}`, { [dim]: value }, 0),
    }))
    .sort((a, b) => Number(b.score) - Number(a.score));
}

const viewOf = (member: string) => member.split(".").slice(0, -1).join(".");

function ranked(
  member: string,
): { value: string; score: string; top: boolean; share: number } | null {
  const match = /^(top|best|bottom|worst)_(.+)$/.exec(leaf(member));
  if (!match || !RANKED[match[2]]) return null;
  const scored = scoresOf(viewOf(member), match[2]);
  const top = match[1] === "top" || match[1] === "best";
  const pick = top ? scored[0] : scored[scored.length - 1];

  const same = scored
    .map((item) => Number(item.score))
    .filter((n) => Math.sign(n) === Math.sign(Number(pick.score)))
    .reduce((sum, n) => sum + n, 0);
  return { ...pick, top, share: same ? Number(pick.score) / same : 0 };
}








export const CHART_QUERIES: Record<string, (view: string) => NativeQueryRequest> = {
  weakest_channel: (view) =>
    sampleRequest({
      measures: [`${view}.users`],
      dimensions: [`${view}.channel`, `${view}.step`],
    }),
  top_flow: (view) =>
    sampleRequest({
      measures: [`${view}.orders`, `${view}.orders_mom`, `${view}.avg_hours`],
      dimensions: [`${view}.ship_from`, `${view}.ship_to`],
      order: { [`${view}.orders`]: "desc" },
      limit: 40,
    }),
};

const sampleRequest = (query: LooseQuery): NativeQueryRequest =>
  ({ model_id: "sample", view: "sample", query }) as unknown as NativeQueryRequest;

function weakestChannel(view: string): { value: string; score: string } | null {
  const rows = sampleAnswer(CHART_QUERIES.weakest_channel(view)).data as Record<string, string>[];
  const [channel, step, users] = [`${view}.channel`, `${view}.step`, `${view}.users`];
  const names: string[] = [];
  const steps: string[] = [];
  const cells: Record<string, number> = {};
  for (const row of rows) {
    if (!names.includes(row[channel])) names.push(row[channel]);
    if (!steps.includes(row[step])) steps.push(row[step]);
    cells[`${row[channel]}|${row[step]}`] = Number(row[users]) || 0;
  }
  const at = (name: string, s: string) => cells[`${name}|${s}`] ?? 0;
  const shown = [...names].sort((a, b) => at(b, steps[0]) - at(a, steps[0])).slice(0, 4);
  let weak: { value: string; score: string } | null = null;
  let low = Infinity;
  for (const name of shown) {
    const head = at(name, steps[0]);
    const tail = at(name, steps[steps.length - 1]);
    if (!head || steps.length < 2) continue;
    if (tail / head < low) {
      low = tail / head;
      weak = { value: name, score: (tail / head).toFixed(4) };
    }
  }
  return weak;
}

function topOneWayFlow(view: string): { value: string; score: string } | null {
  const rows = sampleAnswer(CHART_QUERIES.top_flow(view)).data as Record<string, string>[];
  const [from, to, orders] = [`${view}.ship_from`, `${view}.ship_to`, `${view}.orders`];
  const value = (row: Record<string, string>) => Number(row[orders]) || 0;
  const back = (row: Record<string, string>) =>
    rows.find((other) => other[from] === row[to] && other[to] === row[from]);
  const shown = rows
    .filter((row) => value(row) > 0)
    .sort((a, b) => value(b) - value(a))
    .slice(0, 10);
  const oneWay = shown.find((row) => {
    const other = back(row);
    if (!other || value(other) <= 0) return true;
    return Math.min(value(row), value(other)) < Math.max(value(row), value(other)) * 0.65;
  });
  return oneWay ? { value: `${oneWay[from]} → ${oneWay[to]}`, score: oneWay[orders] } : null;
}

const DERIVED: Record<string, (view: string) => { value: string; score: string } | null> = {
  weakest_channel: weakestChannel,
  top_flow: topOneWayFlow,
};


export function derived(member: string): { value: string; score: string } | null {
  const pick = DERIVED[leaf(member)];
  return pick ? pick(viewOf(member)) : null;
}


function totalOf(member: string): string | null {
  const name = /^total_(.+)$/.exec(leaf(member))?.[1];
  const dim = Object.keys(RANKED).find((key) => RANKED[key] === name);
  if (!dim) return null;
  return scoresOf(viewOf(member), dim)
    .reduce((sum, item) => sum + Number(item.score), 0)
    .toFixed(measureKind(member) === "count" ? 0 : 2);
}

const orderOf = (order: LooseQuery["order"]): [string, string][] =>
  Array.isArray(order) ? order : Object.entries(order ?? {});


export function sampleAnswer(request: NativeQueryRequest): NativeQueryResult {
  const query = (request.query ?? {}) as LooseQuery;
  const measures = query.measures ?? [];
  const dimensions = query.dimensions ?? [];
  const times = (query.timeDimensions ?? []).filter((t) => t.granularity);
  const limit = Math.max(1, Math.min(query.limit || 60, 500));


  const axes: { keys: string[]; values: string[] }[] = [
    ...times.map((t) => ({
      keys: [`${t.dimension}.${t.granularity}`, t.dimension],
      values: timeValues(t.granularity),
    })),
    ...dimensions
      .filter((d) => !ranked(d) && !DERIVED[leaf(d)])
      .filter((d, i) => i === 0 || !DESCRIBES.test(leaf(d)))
      .map((d, i) => ({
        keys: [d],
        values: i === 0 && times.length === 0 ? dimensionValues(d) : dimensionValues(d).slice(0, 4),
      })),
  ];
  const described = dimensions.filter((d, i) => i > 0 && DESCRIBES.test(leaf(d)) && !ranked(d));
  const picks = dimensions.flatMap((d) => {
    const pick = ranked(d);
    return pick ? [{ member: d, ...pick }] : [];
  });
  const chosen = dimensions.flatMap((d) => {
    const pick = DERIVED[leaf(d)] ? derived(d) : null;
    return pick ? [{ member: d, ...pick }] : [];
  });
  const first = dimensions[0];
  let combos: Record<string, string>[] = [{}];
  for (const axis of axes) {
    combos = combos.flatMap((row) =>
      axis.values.map((value) => ({
        ...row,
        ...Object.fromEntries(axis.keys.map((k) => [k, value])),
      })),
    );
  }

  combos = combos.filter(
    (row) =>
      !dimensions.some((a, i) =>
        dimensions.some(
          (b, j) =>
            j > i &&
            row[a] !== undefined &&
            dimensionValues(a) === dimensionValues(b) &&
            row[a] === row[b],
        ),
      ),
  );

  for (const d of described)
    combos = combos.map((row) => {
      const pool = dimensionValues(d);
      const at = first && row[first] !== undefined ? dimensionValues(first).indexOf(row[first]) : 0;
      return { ...row, [d]: pool[Math.max(0, at) % pool.length] };
    });

  const timeKey = times[0] ? `${times[0].dimension}.${times[0].granularity}` : null;
  const timeIndex = (row: Record<string, string>) =>
    timeKey ? timeValues(times[0].granularity).indexOf(row[timeKey]) : 0;
  let rows = combos.map((row) => {
    const keyed: Record<string, string> = {};
    for (const [k, v] of Object.entries(row))

      if (!(timeKey && (k === times[0].dimension || k === timeKey))) keyed[k] = v;
    const out: Record<string, string> = { ...row };
    for (const pick of picks) out[pick.member] = pick.value;
    for (const pick of chosen) out[pick.member] = pick.value;
    for (const m of measures) {
      out[m] = measureValue(m, keyed, timeIndex(row));

      const prefix = /^(top|best|bottom|worst)_/.exec(leaf(m))?.[1];

      const owned = dimensions.some((d) => !ranked(d) && leaf(m).startsWith(leaf(d)));
      const pick =
        prefix && !owned && picks.find((p) => p.top === (prefix === "top" || prefix === "best"));
      if (pick && /share$/.test(leaf(m))) out[m] = pick.share.toFixed(4);
      else if (pick && !["ratio", "change"].includes(measureKind(m))) out[m] = pick.score;
      out[m] = totalOf(m) ?? out[m];

      const mine = chosen.find((c) => leaf(m).startsWith(`${leaf(c.member)}_`));
      if (mine && !["ratio", "change"].includes(measureKind(m))) out[m] = mine.score;
    }
    return out;
  });
  for (const [member, direction] of orderOf(query.order).reverse()) {
    if (!measures.includes(member)) continue;
    const sign = direction === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => sign * (Number(a[member]) - Number(b[member])));
  }
  rows = rows.slice(0, limit);

  const annotate = (members: string[], percent: boolean) =>
    Object.fromEntries(
      members.map((m) => [
        m,
        {
          title: titleOf(m),
          shortTitle: titleOf(m),
          ...(percent && ["ratio", "change"].includes(measureKind(m)) ? { format: "percent" } : {}),
        },
      ]),
    );
  return {
    release_id: "sample",
    snapshot_set_id: "sample",
    annotation: {
      measures: annotate(measures, true),
      dimensions: annotate(dimensions, false),
      timeDimensions: annotate(
        times.flatMap((t) => [t.dimension, `${t.dimension}.${t.granularity}`]),
        false,
      ),
      segments: {},
    },
    data: rows,
  } as unknown as NativeQueryResult;
}
