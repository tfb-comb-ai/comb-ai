




const NAMES = {
  measures: {
    "lab.gmv": { shortTitle: "销售额" },
    "lab.target": { shortTitle: "目标" },
    "lab.prev": { shortTitle: "上月销售额" },
    "lab.profit": { shortTitle: "毛利" },
    "lab.refund": { shortTitle: "退款" },
    "lab.change": { shortTitle: "利润变化" },
    "lab.margin": { shortTitle: "毛利率" },
    "lab.count": { shortTitle: "订单数" },
    "lab.users": { shortTitle: "人数" },
    "lab.repeat": { shortTitle: "复购率" },
    "lab.retention": { shortTitle: "留存率", format: "percent" },
    "lab.prob": { shortTitle: "发生概率", format: "percent" },
    "lab.impact": { shortTitle: "影响" },
    "lab.cost": { shortTitle: "投放成本" },
    "lab.reach": { shortTitle: "覆盖率", format: "percent" },
    "lab.cost_score": { shortTitle: "成本" },
    "lab.speed_score": { shortTitle: "时效" },
    "lab.quality_score": { shortTitle: "质量" },
    "lab.total_score": { shortTitle: "加权总分" },
    "lab.rate": { shortTitle: "转化率", format: "percent" },
    "lab.rate_prev": { shortTitle: "上月转化率", format: "percent" },
    "lab.amount": { shortTitle: "订单金额" },
    "lab.opening": { shortTitle: "期初利润" },
  },
  dimensions: {
    "lab.region": { shortTitle: "区域" },
    "lab.category": { shortTitle: "品类" },
    "lab.cohort": { shortTitle: "注册月份" },
    "lab.vendor": { shortTitle: "供应商" },
    "lab.store": { shortTitle: "门店" },
    "lab.opened": { shortTitle: "开业日期" },
    "lab.order": { shortTitle: "订单号" },
  },
};
const rows = (keys, list) =>
  list.map((item) => Object.fromEntries(keys.map((k, i) => [k, item[i]])));
const MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09"];
const REGIONS = ["华东", "华南", "华北"];
const DATA = {
  9001: rows(
    ["lab.region", "lab.gmv", "lab.target", "lab.prev", "lab.profit", "lab.refund"],
    [
      ["华东", "193500", "180000", "171000", "82000", "9100"],
      ["华南", "183900", "200000", "190500", "74500", "6200"],
      ["华北", "86400", "120000", "80100", "30100", "4400"],
    ],
  ),
  9002: rows(
    ["lab.driver", "lab.change"],
    [
      ["销量", "120000"],
      ["价格", "45000"],
      ["折扣", "-38000"],
      ["退款", "-22000"],
      ["其他", "8000"],
    ],
  ),
  9003: rows(
    ["lab.category", "lab.gmv"],
    [
      ["家用电器", "210000"],
      ["数码配件", "150000"],
      ["运动户外", "98000"],
      ["食品饮料", "61000"],
      ["个护清洁", "37000"],
      ["家居生活", "12000"],
    ],
  ),
  9004: rows(
    ["lab.store", "lab.region", "lab.gmv", "lab.margin", "lab.count"],
    [
      ["徐家汇店", "华东", "96000", "0.42", "6432"],
      ["陆家嘴店", "华东", "97500", "0.38", "6663"],
      ["天河城店", "华南", "99000", "0.45", "6893"],
      ["珠江新城店", "华南", "84900", "0.33", "6078"],
      ["国贸店", "华北", "86400", "0.29", "5789"],
      ["中关村店", "华北", "42000", "0.36", "2210"],
    ],
  ),
  9005: REGIONS.flatMap((region, r) =>
    MONTHS.map((month, m) => ({
      "lab.region": region,
      "lab.day.month": `${month}-01T00:00:00.000`,
      "lab.gmv": String(40000 + r * 9000 + m * 6500 + ((r * 7 + m * 3) % 5) * 1800),
    })),
  ),
  9006: rows(
    ["lab.step", "lab.users"],
    [
      ["浏览商品", "12000"],
      ["加入购物车", "5400"],
      ["提交订单", "2600"],
      ["完成支付", "2100"],
    ],
  ),
  9007: rows(
    ["lab.region", "lab.gmv", "lab.count", "lab.margin", "lab.repeat"],
    [
      ["华东", "193500", "13095", "0.40", "0.31"],
      ["华南", "183900", "12971", "0.39", "0.27"],
      ["华北", "86400", "7999", "0.32", "0.22"],
    ],
  ),
  9008: rows(
    ["lab.band", "lab.count"],
    [
      ["0–50", "420"],
      ["50–100", "980"],
      ["100–200", "1630"],
      ["200–500", "1210"],
      ["500–1000", "460"],
      ["1000 以上", "95"],
    ],
  ),
  9009: rows(
    ["lab.region", "lab.amin", "lab.p25", "lab.p50", "lab.p75", "lab.amax"],
    [
      ["华东", "12", "88", "156", "310", "2400"],
      ["华南", "9", "76", "140", "280", "1900"],
      ["华北", "15", "64", "118", "230", "1500"],
    ],
  ),
  9010: rows(
    ["lab.category", "lab.brand", "lab.gmv"],
    [
      ["家用电器", "甲牌", "120000"],
      ["家用电器", "乙牌", "90000"],
      ["数码配件", "丙牌", "80000"],
      ["数码配件", "丁牌", "70000"],
      ["运动户外", "戊牌", "98000"],
    ],
  ),
  9011: rows(
    ["lab.channel", "lab.category", "lab.gmv"],
    [
      ["门店", "家用电器", "130000"],
      ["门店", "数码配件", "60000"],
      ["电商", "家用电器", "80000"],
      ["电商", "数码配件", "90000"],
      ["电商", "运动户外", "98000"],
    ],
  ),
  9012: Array.from({ length: 70 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10);
    return {
      "lab.day.day": `${day}T00:00:00.000`,
      "lab.gmv": String(8000 + ((i * 37) % 11) * 900),
    };
  }),
  9013: rows(
    ["lab.at", "lab.title", "lab.kind", "lab.note"],
    [
      ["2026-09-28T10:30:00.000", "华东大促开始", "活动", "满 300 减 40，持续七天"],
      ["2026-09-20T00:00:00.000", "新仓启用", "运营", "华南订单改由佛山仓发货"],
      ["2026-09-12T16:05:00.000", "支付通道故障", "异常", ""],
    ],
  ),

  9101: ["2026-06", "2026-07", "2026-08"].flatMap((cohort, c) =>
    ["第 1 月", "第 2 月", "第 3 月"].slice(0, 3 - c).map((period, p) => ({
      "lab.cohort": cohort,
      "lab.period": period,
      "lab.retention": String((0.62 - p * 0.17 - c * 0.03).toFixed(4)),
      "lab.users": String(4200 + c * 600),
    })),
  ),
  9102: ["App", "H5", "小程序"].flatMap((channel, c) =>
    ["注册", "浏览商品", "加入购物车", "首单支付"].map((step, k) => ({
      "lab.channel": channel,
      "lab.step": step,
      "lab.users": String(Math.round((9000 - c * 2500) * [1, 0.62, 0.3, 0.12 - c * 0.03][k])),
    })),
  ),
  9103: rows(
    ["lab.at", "lab.title", "lab.severity", "lab.impact"],
    [
      ["2026-09-01T09:12:00.000", "支付超时上升", "警告", "320"],
      ["2026-09-01T09:20:00.000", "订单接口 5xx", "严重", "980"],
      ["2026-09-01T09:31:00.000", "库存同步延迟", "一般", "120"],
      ["2026-09-03T14:02:00.000", "短信通道抖动", "一般", "40"],
      ["2026-09-05T20:45:00.000", "风控拦截率异常", "警告", "410"],
    ],
  ),
  9104: rows(
    ["lab.risk", "lab.prob", "lab.impact", "lab.exposure"],
    [
      ["套现团伙", "0.72", "88", "420"],
      ["羊毛党", "0.81", "35", "160"],
      ["盗号支付", "0.28", "92", "380"],
      ["退款欺诈", "0.35", "40", "90"],
      ["刷单", "0.55", "61", "210"],
    ],
  ),
  9105: rows(
    ["lab.stage", "lab.users", "lab.churn"],
    [
      ["新客", "5200", "3100"],
      ["活跃", "2100", "900"],
      ["忠诚", "380", "120"],
      ["沉睡", "260", "0"],
    ],
  ),
  9106: rows(
    ["lab.province", "lab.gmv"],
    [
      ["广东省", "98000"],
      ["浙江", "76000"],
      ["上海市", "64000"],
      ["北京", "59000"],
      ["四川", "33000"],
      ["新疆维吾尔自治区", "6000"],
      ["火星", "1"],
    ],
  ),
  9107: rows(
    ["lab.plan", "lab.cost", "lab.reach"],
    [
      ["信息流", "120000", "0.42"],
      ["搜索", "90000", "0.31"],
      ["达人", "160000", "0.58"],
      ["开屏", "200000", "0.50"],
      ["私域", "30000", "0.12"],
      ["地推", "110000", "0.20"],
    ],
  ),
  9108: rows(
    ["lab.vendor", "lab.cost_score", "lab.speed_score", "lab.quality_score", "lab.total_score"],
    [
      ["甲供应商", "82", "70", "91", "81.1"],
      ["乙供应商", "90", "62", "75", "77.1"],
      ["丙供应商", "64", "88", "80", "76.0"],
    ],
  ),
  9109: rows(
    ["lab.total_lost", "lab.top_step", "lab.top_share"],
    [["438890", "落地页 → 注册", "0.5460"]],
  ),

  9110: rows(
    ["lab.transition", "lab.reason", "lab.lost", "lab.drop_rate"],
    [
      ["浏览 → 加购", "详情页缺评价", "91200", "55.7"],
      ["落地页 → 注册", "注册入口不显眼", "239700", "0.499"],
      ["加购 → 下单", "运费门槛", "22300", "0.308"],
      ["下单 → 支付", "", "0", "0"],
    ],
  ),

  9111: rows(
    ["lab.from", "lab.to", "lab.orders", "lab.mom", "lab.hours"],
    [
      ["广东", "湖南", "42800", "0.112", "18.4"],
      ["上海", "江苏", "26400", "0.042", "6.8"],
      ["江苏", "上海", "24800", "-0.038", "6.4"],
      ["浙江", "江西", "31200", "0.098", "15.6"],
      ["江西", "浙江", "9000", "0.010", "16.0"],
    ],
  ),
};

const STORES = Array.from({ length: 12 }, (_, i) => ({
  "lab.store": `${["华东", "华南", "华北"][i % 3]}${i + 1} 号店`,
  "lab.region": ["华东", "华南", "华北"][i % 3],
  "lab.opened": `2026-0${(i % 9) + 1}-1${i % 9}T00:00:00.000`,
  "lab.gmv": String(40000 + ((i * 7919) % 90000)),
  "lab.margin": String((0.18 + ((i * 13) % 20) / 100).toFixed(4)),
  "lab.count": String(300 + ((i * 37) % 500)),
}));
const SAMPLES = Array.from({ length: 60 }, (_, i) => ({
  "lab.order": `D${1000 + i}`,
  "lab.region": ["华东", "华南", "华北"][i % 3],
  "lab.amount": String(40 + ((i * 53) % 460) + (i % 3) * 60),
}));
DATA[9201] = STORES;
DATA[9202] = [{ "lab.rate": "0.0560", "lab.rate_prev": "0.0440" }];
DATA[9203] = MONTHS.map((month, m) => ({
  "lab.day.month": `${month}-01T00:00:00.000`,
  "lab.gmv": String(120000 + m * 15000),
  "lab.refund": String(12000 + m * 900),
  "lab.profit": String(36000 + m * 4200),
}));
DATA[9204] = REGIONS.flatMap((region, r) =>
  ["App", "小程序"].flatMap((channel, c) =>
    ["2026-08", "2026-09"].flatMap((month, m) =>
      [0, 1].map((k) => ({
        "lab.region": region,
        "lab.channel": channel,
        "lab.month": month,
        "lab.gmv": String(1000 * (r + 1) + 300 * c + 100 * m + 10 * k),
      })),
    ),
  ),
);
DATA[9205] = STORES;
DATA[9206] = SAMPLES;
DATA[9207] = SAMPLES;

DATA[9208] = DATA[9203];
DATA[9209] = [{ "lab.gmv": "1234567.80" }];

DATA[9210] = [{ "lab.gmv": "12345678.50", "lab.rate": "0.8734", "lab.change": "-203000" }];
DATA[9211] = rows(
  ["lab.region", "lab.gmv", "lab.target", "lab.change"],
  [
    ["华东", "193500", "180000", "13500"],
    ["华南", "183900", "200000", "-16100"],
    ["华北", "120000", "120000", "0"],
  ],
);
DATA[9212] = rows(
  ["lab.driver", "lab.change", "lab.opening"],
  [
    ["销量", "120000", "300000"],
    ["价格", "45000", "200000"],
    ["折扣", "-38000", "0"],
  ],
);
const TRUNCATED = new Set([9205]);

const view = (limit, query) => ({
  source: "model",
  request: { model_id: "m1", view: "lab", query: { ...query, limit } },
});
const region5 = ["lab.gmv", "lab.target", "lab.prev", "lab.profit", "lab.refund"];
const QUERIES = {
  g_region: view(9001, { measures: region5, dimensions: ["lab.region"] }),
  g_bridge: view(9002, { measures: ["lab.change"], dimensions: ["lab.driver"] }),
  g_category: view(9003, { measures: ["lab.gmv"], dimensions: ["lab.category"] }),
  g_store: view(9004, {
    measures: ["lab.gmv", "lab.margin", "lab.count"],
    dimensions: ["lab.store", "lab.region"],
  }),
  g_cross: view(9005, {
    measures: ["lab.gmv"],
    dimensions: ["lab.region"],
    timeDimensions: [{ dimension: "lab.day", granularity: "month" }],
  }),
  g_steps: view(9006, { measures: ["lab.users"], dimensions: ["lab.step"] }),
  g_profile: view(9007, {
    measures: ["lab.gmv", "lab.count", "lab.margin", "lab.repeat"],
    dimensions: ["lab.region"],
  }),
  g_bins: view(9008, { measures: ["lab.count"], dimensions: ["lab.band"] }),
  g_spread: view(9009, {
    measures: ["lab.amin", "lab.p25", "lab.p50", "lab.p75", "lab.amax"],
    dimensions: ["lab.region"],
  }),
  g_tree: view(9010, { measures: ["lab.gmv"], dimensions: ["lab.category", "lab.brand"] }),
  g_flow: view(9011, { measures: ["lab.gmv"], dimensions: ["lab.channel", "lab.category"] }),
  g_daily: view(9012, {
    measures: ["lab.gmv"],
    timeDimensions: [{ dimension: "lab.day", granularity: "day" }],
  }),
  g_events: view(9013, { dimensions: ["lab.at", "lab.title", "lab.kind", "lab.note"] }),
  g_cohort: view(9101, {
    measures: ["lab.retention", "lab.users"],
    dimensions: ["lab.cohort", "lab.period"],
  }),
  g_funnels: view(9102, { measures: ["lab.users"], dimensions: ["lab.channel", "lab.step"] }),
  g_alerts: view(9103, {
    measures: ["lab.impact"],
    dimensions: ["lab.at", "lab.title", "lab.severity"],
  }),
  g_risks: view(9104, {
    measures: ["lab.prob", "lab.impact", "lab.exposure"],
    dimensions: ["lab.risk"],
  }),
  g_stages: view(9105, { measures: ["lab.users", "lab.churn"], dimensions: ["lab.stage"] }),
  g_provinces: view(9106, { measures: ["lab.gmv"], dimensions: ["lab.province"] }),
  g_plans: view(9107, { measures: ["lab.cost", "lab.reach"], dimensions: ["lab.plan"] }),
  g_scores: view(9108, {
    measures: ["lab.cost_score", "lab.speed_score", "lab.quality_score", "lab.total_score"],
    dimensions: ["lab.vendor"],
  }),
  g_loss: view(9110, {
    measures: ["lab.lost", "lab.drop_rate"],
    dimensions: ["lab.transition", "lab.reason"],
  }),
  g_routes: view(9111, {
    measures: ["lab.orders", "lab.mom", "lab.hours"],
    dimensions: ["lab.from", "lab.to"],
  }),
  g_findings: view(9109, {
    measures: ["lab.total_lost", "lab.top_share"],
    dimensions: ["lab.top_step"],
  }),
  p_stores: view(9201, {
    measures: ["lab.gmv", "lab.margin", "lab.count"],
    dimensions: ["lab.store", "lab.region", "lab.opened"],
  }),
  p_flash: view(9210, { measures: ["lab.gmv", "lab.rate", "lab.change"] }),
  p_flash_rows: view(9211, {
    measures: ["lab.gmv", "lab.target", "lab.change"],
    dimensions: ["lab.region"],
  }),
  p_bridge_open: view(9212, {
    measures: ["lab.change", "lab.opening"],
    dimensions: ["lab.driver"],
  }),
  p_rate: view(9202, { measures: ["lab.rate", "lab.rate_prev"] }),
  p_month: view(9203, {
    measures: ["lab.gmv", "lab.refund", "lab.profit"],
    timeDimensions: [{ dimension: "lab.day", granularity: "month" }],
  }),
  p_cross: view(9204, {
    measures: ["lab.gmv"],
    dimensions: ["lab.region", "lab.channel", "lab.month"],
  }),
  p_months: view(9208, {
    measures: ["lab.gmv"],
    timeDimensions: [
      { dimension: "lab.day", granularity: "month", dateRange: { $param: "months" } },
    ],
  }),
  p_month_end: view(9209, {
    measures: ["lab.gmv"],
    timeDimensions: [{ dimension: "lab.day", dateRange: { $param: "month" } }],
  }),
  p_cut: view(9205, { measures: ["lab.gmv", "lab.count"], dimensions: ["lab.store"] }),
  p_samples: view(9206, { measures: ["lab.amount"], dimensions: ["lab.order", "lab.region"] }),
  p_orders: view(9207, { measures: ["lab.amount"], dimensions: ["lab.order", "lab.region"] }),

  g_filtered: view(9003, {
    measures: ["lab.gmv"],
    dimensions: ["lab.category"],
    filters: [
      { member: "lab.has_refund", operator: "equals", values: { $param: "refunded" } },
      { member: "lab.amount", operator: "gte", values: { $param: "amount_min" } },
      { member: "lab.amount", operator: "lte", values: { $param: "amount_max" } },
    ],
  }),
};


export function galleryAnswer(request) {
  if (request.view !== "lab") return null;
  let data = DATA[request.query.limit] ?? [];

  for (const filter of request.query.filters ?? [])
    if (
      filter.operator === "equals" &&
      filter.member === "lab.region" &&
      request.query.limit === 9207
    )
      data = data.filter((row) => filter.values.includes(row["lab.region"]));
  return {
    release_id: "r1",
    snapshot_set_id: "s1",
    annotation: NAMES,
    data,
    next_cursor: TRUNCATED.has(request.query.limit) ? "more" : null,
  };
}

const card = (span, key, id, title, attrs, inner = "") =>
  `<section class="sz-col-${span}" data-sz="${key}@1" data-card="${id}" data-card-title="${title}" ${attrs}>${inner}</section>`;


export const GALLERY_CARDS = [
  "f_amount",
  "f_refund",
  "filtered",
  "stack100",
  "waterfall",
  "pareto",
  "bullet",
  "progress",
  "scatter",
  "heatmap",
  "pivot",
  "funnel",
  "radar",
  "histogram",
  "boxplot",
  "multiples",
  "treemap",
  "sunburst",
  "sankey",
  "calendar",
  "dumbbell",
  "timeline",
  "tabs",
  "tab_bar",
  "tab_table",
  "collapse",
  "cohort",
  "funnels",
  "alerts",
  "risks",
  "stages",
  "provinces",
  "plans",
  "scores",
  "findings",
  "contrib",
  "dropoff",
  "routes",
];

export const GALLERY_CHARTS = [
  "stack100",
  "waterfall",
  "pareto",
  "bullet",
  "scatter",
  "heatmap",
  "funnel",
  "radar",
  "histogram",
  "boxplot",
  "multiples",
  "treemap",
  "sunburst",
  "sankey",
  "calendar",
  "dumbbell",
  "risks",
  "plans",
];



export const BATCH_CARDS = [
  "f_city",
  "f_when",
  "f_months",
  "p_months",
  "p_month_end",
  "p_table",
  "p_rank",
  "p_kpi_prev",
  "p_kpi_pp",
  "p_kpi_formula",
  "p_trend",
  "p_waterfall",
  "p_pivot",
  "p_bins",
  "p_box",
  "p_detail",
  "p_flash",
  "p_flash_diff",
  "p_flash_table",
  "p_bridge_open",
];
export const BATCH_CHARTS = [
  "p_trend",
  "p_waterfall",
  "p_bins",
  "p_box",
  "p_detail",
  "p_bridge_open",
];

export const galleryPage = (
  head,
) => `<!doctype html><html data-style="light"><head><meta charset="utf-8">${head}
<script type="application/json" id="sz-queries">${JSON.stringify(QUERIES)}</script></head>
<body><main class="sz-page">
<div class="sz-filters">
<section data-sz="number-range@1" data-card="f_amount" data-card-title="订单金额" data-param-min="amount_min" data-param-max="amount_max" data-unit="元"></section>
<section data-sz="toggle@1" data-card="f_refund" data-card-title="只看有退款的" data-param="refunded" data-on="是"></section>
</div>
<div class="sz-grid">
${card(12, "bar", "filtered", "被筛选的品类销售额", 'data-query="g_filtered" data-x="lab.category" data-y="lab.gmv" data-height="200"')}
${card(6, "stack100", "stack100", "各区域：毛利与退款的构成", 'data-query="g_region" data-x="lab.region" data-y="lab.profit,lab.refund" data-labels="true"')}
${card(6, "waterfall", "waterfall", "利润变化拆解", 'data-query="g_bridge" data-name="lab.driver" data-value="lab.change" data-labels="true" data-units="wan"')}
${card(6, "pareto", "pareto", "各品类销售贡献", 'data-query="g_category" data-x="lab.category" data-y="lab.gmv"')}
${card(6, "bullet", "bullet", "各区域销售额与目标", 'data-query="g_region" data-name="lab.region" data-value="lab.gmv" data-target="lab.target"')}
${card(6, "progress", "progress", "各区域目标达成", 'data-query="g_region" data-name="lab.region" data-value="lab.gmv" data-target="lab.target" data-units="wan"')}
${card(6, "scatter", "scatter", "门店：销售额与毛利率", 'data-query="g_store" data-x="lab.gmv" data-y="lab.margin" data-name="lab.store" data-size="lab.count" data-group="lab.region" data-x-format="amount" data-format="percent"')}
${card(6, "heatmap", "heatmap", "区域 × 月份销售额", 'data-query="g_cross" data-x="lab.day" data-y="lab.region" data-value="lab.gmv" data-labels="true" data-units="wan"')}
${card(6, "pivot", "pivot", "各区域每月销售额", 'data-query="g_cross" data-rows="lab.region" data-column="lab.day" data-value="lab.gmv" data-heat="true"')}
${card(6, "funnel", "funnel", "下单转化", 'data-query="g_steps" data-name="lab.step" data-value="lab.users" data-format="number"')}
${card(6, "radar", "radar", "各区域经营画像", 'data-query="g_profile" data-name="lab.region" data-y="lab.gmv,lab.count,lab.margin,lab.repeat"')}
${card(6, "histogram", "histogram", "订单金额分布", 'data-query="g_bins" data-x="lab.band" data-y="lab.count" data-format="number"')}
${card(6, "boxplot", "boxplot", "各区域订单金额分布", 'data-query="g_spread" data-name="lab.region" data-min="lab.amin" data-q1="lab.p25" data-median="lab.p50" data-q3="lab.p75" data-max="lab.amax"')}
${card(12, "small-multiples", "multiples", "各区域月度销售额", 'data-query="g_cross" data-facet="lab.region" data-x="lab.day" data-y="lab.gmv" data-units="wan"')}
${card(6, "treemap", "treemap", "品类与品牌的销售额", 'data-query="g_tree" data-path="lab.category,lab.brand" data-value="lab.gmv" data-units="wan"')}
${card(6, "sunburst", "sunburst", "品类与品牌占比", 'data-query="g_tree" data-path="lab.category,lab.brand" data-value="lab.gmv"')}
${card(8, "sankey", "sankey", "渠道到品类的销售额", 'data-query="g_flow" data-source="lab.channel" data-target="lab.category" data-value="lab.gmv"')}
${card(4, "timeline", "timeline", "最近的经营事件", 'data-query="g_events" data-time="lab.at" data-title="lab.title" data-tag="lab.kind" data-text="lab.note"')}
${card(12, "calendar", "calendar", "每天的销售额", 'data-query="g_daily" data-date="lab.day" data-value="lab.gmv"')}
${card(6, "dumbbell", "dumbbell", "各区域销售额：上月与本月", 'data-query="g_region" data-name="lab.region" data-before="lab.prev" data-after="lab.gmv" data-before-label="上月" data-after-label="本月"')}
${card(
  6,
  "tabs",
  "tabs",
  "区域销售",
  "",
  `<div data-tab="图">${card(12, "bar", "tab_bar", "各区域销售额", 'data-query="g_region" data-x="lab.region" data-y="lab.gmv" data-height="220"')}</div>
<div data-tab="表">${card(12, "table", "tab_table", "各区域销售额", 'data-query="g_region" data-columns="lab.region,lab.gmv,lab.target"')}</div>`,
)}
${card(12, "collapse", "collapse", "口径说明", 'data-open="false"', '<p id="folded">销售额不含退款；区域按收货地划分。</p>')}
${card(12, "cohort", "cohort", "新用户留存", 'data-query="g_cohort" data-cohort="lab.cohort" data-period="lab.period" data-value="lab.retention" data-size="lab.users"')}
${card(6, "funnel-compare", "funnels", "渠道转化对比", 'data-query="g_funnels" data-series="lab.channel" data-step="lab.step" data-value="lab.users"')}
${card(6, "event-axis", "alerts", "异常时间线", 'data-query="g_alerts" data-time="lab.at" data-title="lab.title" data-severity="lab.severity" data-value="lab.impact"')}
${card(6, "quadrant", "risks", "处置优先级", 'data-query="g_risks" data-name="lab.risk" data-x="lab.prob" data-y="lab.impact" data-size="lab.exposure" data-x-split="0.5" data-y-split="50" data-x-format="percent" data-labels="立即处置,限期修复,持续观察,排期优化"')}
${card(6, "stage-flow", "stages", "生命周期流转", 'data-query="g_stages" data-stage="lab.stage" data-value="lab.users" data-churn="lab.churn"')}
${card(6, "tile-map", "provinces", "区域订单分布", 'data-query="g_provinces" data-region="lab.province" data-value="lab.gmv"')}
${card(6, "frontier", "plans", "ROI 与覆盖的取舍", 'data-query="g_plans" data-name="lab.plan" data-x="lab.cost" data-y="lab.reach" data-x-format="amount" data-format="percent"')}
${card(6, "score-matrix", "scores", "供应商加权评分", 'data-query="g_scores" data-name="lab.vendor" data-scores="lab.cost_score,lab.speed_score,lab.quality_score" data-total="lab.total_score" data-weights="40%,30%,30%" data-decimals="1"')}
${card(6, "findings", "findings", "诊断结论", 'data-query="g_findings" data-fields="lab.total_lost,lab.top_step,lab.top_share" data-labels="全链路累计流失,首要失血点,失血占比" data-highlight="lab.top_step" data-percents="lab.top_share" data-integers="lab.total_lost"', "注册入口的流失量最大，应先优化落地页加载。")}
${card(12, "contribution", "contrib", "利润变化的贡献", 'data-query="g_bridge" data-name="lab.driver" data-value="lab.change" data-format="currency" data-decimals="0"')}
${card(6, "dropoff", "dropoff", "各环节失血量", 'data-query="g_loss" data-step="lab.transition" data-drop="lab.lost" data-rate="lab.drop_rate" data-reason="lab.reason"')}
${card(6, "flow-rank", "routes", "区域订单流向", 'data-query="g_routes" data-from="lab.from" data-to="lab.to" data-value="lab.orders" data-growth="lab.mom" data-metric="lab.hours" data-metric-unit="h" data-top="4"')}
</div></main></body></html>`;


export const batchPage = (
  head,
) => `<!doctype html><html data-style="light"><head><meta charset="utf-8">${head}
<script type="application/json" id="sz-queries">${JSON.stringify(QUERIES)}</script></head>
<body><main class="sz-page">
<div class="sz-filters">
<section data-sz="filter@1" data-card="f_city" data-card-title="城市" data-param="city" data-multi="true" data-options="上海,杭州,南京,苏州,宁波,无锡,合肥,厦门,福州"></section>
<section data-sz="date-range@1" data-card="f_when" data-card-title="时间" data-param="when" data-precision="datetime" data-week-start="0" data-default="today" data-presets="today,yesterday,last3d,thisWeek,thisHour"></section>
<section data-sz="date-range@1" data-card="f_months" data-card-title="月份" data-param="months" data-precision="month" data-precisions="quarter,month,date" data-range="2026-01~2026-10" data-min="2025-11" data-max="2026-10" data-end-param="month" data-presets="last3m,last12m,thisYear"></section>
</div>
<div class="sz-grid">
${card(12, "table", "p_table", "门店明细（第 ① 批：列名 / 格式 / 筛选 / 密度 / 分页）", 'data-query="p_stores" data-columns="lab.store,lab.region,lab.opened,lab.gmv,lab.margin,lab.count" data-column-labels="lab.gmv=销售额（元）,lab.count=订单" data-column-decimals="lab.gmv=0" data-currencies="lab.gmv" data-percents="lab.margin" data-integers="lab.count" data-column-filter="true" data-striped="true" data-density="comfortable" data-page-size="5" data-max-height="420"')}
${card(4, "table", "p_rank", "门店排行（前 3）", 'data-query="p_stores" data-columns="lab.store,lab.gmv" data-rank="true" data-limit="3" data-density="compact" data-max-height="200" data-search="false"')}
${card(4, "kpi", "p_kpi_prev", "华东销售额", 'data-query="g_region" data-value="lab.gmv" data-previous="lab.prev" data-format="currency" data-units="wan" data-compare-label="较上月" data-description="不含退款"')}
${card(4, "kpi", "p_kpi_pp", "转化率", 'data-query="p_rate" data-value="lab.rate" data-format="percent" data-previous="lab.rate_prev" data-delta="points" data-compare-label="较上月"')}
${card(4, "kpi", "p_kpi_formula", "店均订单（公式）", 'data-query="p_stores" data-formula="sum(lab.count) / count(lab.store)" data-format="number" data-decimals="1"')}
${card(4, "kpi", "p_kpi_cut", "被截断的公式", 'data-query="p_cut" data-formula="sum(lab.gmv)"')}
${card(4, "pivot", "p_pivot", "区域 × 渠道 × 月份（求和 + 合计）", 'data-query="p_cross" data-rows="lab.region" data-column="lab.channel,lab.month" data-value="lab.gmv" data-aggregate="sum" data-totals="true" data-format="number"')}
${card(8, "trend", "p_trend", "月度构成（堆叠面积）", 'data-query="p_month" data-x="lab.day" data-y="lab.gmv,lab.refund,lab.profit" data-stacked="true" data-legend="right" data-units="wan" data-y-title="元" data-x-title="月份" data-axis-font-size="11" data-colors="#2563eb,var(--sz-negative)" data-chart-title="按月叠加"')}
${card(8, "trend", "p_months", "各月销售额（按月份区间）", 'data-query="p_months" data-x="lab.day" data-y="lab.gmv" data-units="wan"')}
${card(4, "kpi", "p_month_end", "止月销售额（期末参数）", 'data-query="p_month_end" data-value="lab.gmv" data-units="wan"')}
${card(4, "waterfall", "p_waterfall", "利润桥（起点值）", 'data-query="g_bridge" data-name="lab.driver" data-value="lab.change" data-start="500000" data-start-label="上月利润" data-total-label="本月利润" data-units="wan"')}
${card(6, "histogram", "p_bins", "订单金额分布（浏览器分箱）", 'data-query="p_samples" data-value="lab.amount" data-bins="8" data-format="integer" data-label-rotate="30"')}
${card(6, "boxplot", "p_box", "各区域订单金额（浏览器算分位数）", 'data-query="p_samples" data-name="lab.region" data-value="lab.amount" data-format="currency"')}
${card(6, "kpi-group", "p_flash", "业绩快报（混排格式 + 着色）", 'data-query="p_flash" data-fields="lab.gmv,lab.rate,lab.change" data-units="million" data-formats="lab.rate=percent" data-signed="lab.change"')}
${card(3, "kpi", "p_flash_diff", "差额（着色）", 'data-query="p_flash" data-value="lab.change" data-units="wan" data-signed="true"')}
${card(3, "waterfall", "p_bridge_open", "利润桥（期初取数）", 'data-query="p_bridge_open" data-name="lab.driver" data-value="lab.change" data-start-field="lab.opening" data-start-label="期初" data-total-label="期末" data-units="wan"')}
${card(6, "table", "p_flash_table", "各区域差额（着色）", 'data-query="p_flash_rows" data-columns="lab.region,lab.gmv,lab.target,lab.change" data-signed="lab.change" data-search="false"')}
${card(6, "bar", "p_detail", "各区域销售额：点一根看明细", 'data-query="g_region" data-x="lab.region" data-y="lab.gmv" data-legend="left" data-format="currency" data-currency="USD" data-units="thousand" data-detail-query="p_orders" data-detail-fields="lab.order,lab.amount"')}
</div></main></body></html>`;



const THEME_NAMES = {
  measures: {
    "lab.net": { shortTitle: "净现金流" },
    "lab.orders": { shortTitle: "订单数" },
    "lab.spend": { shortTitle: "支出" },
    "lab.share": { shortTitle: "占比", format: "percent" },
    "lab.amount": { shortTitle: "金额" },
    "lab.change": { shortTitle: "变化" },
    "lab.income": { shortTitle: "收入" },
    "lab.total": { shortTitle: "总订单" },
    "lab.done": { shortTitle: "已完成" },
    "lab.pending": { shortTitle: "待发货" },
    "lab.refunds": { shortTitle: "退款" },
    "lab.fresh": { shortTitle: "新增" },
    "lab.csat": { shortTitle: "满意度", format: "percent" },
    "lab.gmv": { shortTitle: "销售额" },
    "lab.target": { shortTitle: "目标" },
    "lab.price": { shortTitle: "客单价" },
  },
  dimensions: {
    "lab.category": { shortTitle: "去向" },
    "lab.category_note": { shortTitle: "说明" },
    "lab.who": { shortTitle: "对方" },
    "lab.kind": { shortTitle: "类别" },
    "lab.at": { shortTitle: "时间" },
    "lab.month": { shortTitle: "月份" },
    "lab.order_day": { shortTitle: "日期" },
    "lab.customer": { shortTitle: "客户" },
    "lab.member": { shortTitle: "类型" },
    "lab.status": { shortTitle: "状态" },
    "lab.channel": { shortTitle: "渠道" },
    "lab.region": { shortTitle: "区域" },
  },
};
const THEME_MONTHS = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"];
const THEME_DATA = {
  9301: THEME_MONTHS.map((month, m) => ({
    "lab.day.month": `${month}-01T00:00:00.000`,
    "lab.net": String([182000, 176500, 205300, 228900, 241100, 284650][m]),
  })),
  9302: ["10-28", "10-29", "10-30", "10-31", "11-01", "11-02", "11-03"].map((day, d) => ({
    "lab.day.day": `2026-${day}T00:00:00.000`,
    "lab.orders": String([3, 5, 2, 6, 4, 7, 6][d]),
  })),
  9303: rows(
    ["lab.category", "lab.category_note", "lab.spend"],
    [
      ["人力", "团队薪资与福利", "38570"],
      ["研发", "创新项目与原型", "25450"],
      ["营销", "投放与推广", "18320"],
      ["运营", "物流与日常管理", "15900"],
    ],
  ),
  9304: rows(
    ["lab.who", "lab.kind", "lab.at", "lab.amount"],
    [
      ["天猫旗舰店", "收入", "2026-08-18T00:00:00.000", "12480"],
      ["供应商结算", "支出", "2026-08-15T00:00:00.000", "-7650"],
      ["小程序商城", "收入", "2026-08-12T00:00:00.000", "9300"],
      ["直播渠道", "收入", "2026-08-10T00:00:00.000", "15750"],
    ],
  ),
  9305: THEME_MONTHS.map((month, m) => ({
    "lab.month": `${Number(month.slice(5))}月`,
    "lab.income": String([120000, 182000, 151000, 245000, 156000, 74000][m]),
  })),
  9306: [
    {
      "lab.total": "1225",
      "lab.done": "900",
      "lab.pending": "200",
      "lab.refunds": "50",
      "lab.fresh": "20",
    },
  ],
  9307: [{ "lab.csat": "0.7550" }],
  9308: [{ "lab.gmv": "6078.76", "lab.target": "7600" }],
  9309: rows(
    ["lab.who", "lab.at", "lab.change"],
    [
      ["来自 安娜", "2026-11-15T14:34:00.000", "0.0245"],
      ["来自 卡洛斯", "2026-11-15T15:23:00.000", "-0.0475"],
      ["来自 乔尔", "2026-11-15T17:54:00.000", "0.0245"],
    ],
  ),
  9310: Array.from({ length: 12 }, (_, i) => ({
    "lab.order_day": `2026-11-${String(13 - (i % 6)).padStart(2, "0")}`,
    "lab.customer": ["罗伯特", "艾伦", "金诺", "卡琳娜"][i % 4],
    "lab.channel": ["官网", "合作伙伴", "自然搜索"][i % 3],
    "lab.region": ["华东", "华南"][i % 2],
    "lab.member": ["会员", "零售"][i % 2],
    "lab.status": ["已完成", "待发货", "已完成", "退款"][i % 4],
    "lab.gmv": String(9540 + ((i * 3917) % 11000)),
    "lab.orders": String(90 + ((i * 37) % 120)),
    "lab.price": String((88 + ((i * 13) % 40)).toFixed(2)),
  })),
};
const THEME_QUERIES = {
  t_cash: view(9301, {
    measures: ["lab.net"],
    timeDimensions: [{ dimension: "lab.day", granularity: "month" }],
  }),
  t_week: view(9302, {
    measures: ["lab.orders"],
    timeDimensions: [{ dimension: "lab.day", granularity: "day" }],
  }),
  t_spend: view(9303, {
    measures: ["lab.spend"],
    dimensions: ["lab.category", "lab.category_note"],
  }),
  t_recent: view(9304, { measures: ["lab.amount"], dimensions: ["lab.who", "lab.kind", "lab.at"] }),
  t_months: view(9305, { measures: ["lab.income"], dimensions: ["lab.month"] }),
  t_status: view(9306, {
    measures: ["lab.total", "lab.done", "lab.pending", "lab.refunds", "lab.fresh"],
  }),
  t_csat: view(9307, { measures: ["lab.csat"] }),
  t_goal: view(9308, { measures: ["lab.gmv", "lab.target"] }),
  t_transfers: view(9309, { measures: ["lab.change"], dimensions: ["lab.who", "lab.at"] }),
  t_orders: view(9310, {
    measures: ["lab.gmv", "lab.orders", "lab.price"],
    dimensions: [
      "lab.order_day",
      "lab.customer",
      "lab.channel",
      "lab.region",
      "lab.member",
      "lab.status",
    ],
  }),
};


export function themeAnswer(request) {
  if (request.view !== "lab" || !(request.query.limit in THEME_DATA)) return null;
  return {
    release_id: "r1",
    snapshot_set_id: "s1",
    annotation: THEME_NAMES,
    data: THEME_DATA[request.query.limit],
    next_cursor: null,
  };
}

export const THEME_CARDS = [
  "t_cash",
  "t_week",
  "t_note",
  "t_spend",
  "t_recent",
  "t_months",
  "t_status",
  "t_csat",
  "t_goal",
  "t_transfers",
  "t_orders",
];
export const THEME_CHARTS = ["t_cash", "t_week", "t_months"];

export const themePage = (
  head,
  style = "light",
) => `<!doctype html><html data-style="${style}"><head><meta charset="utf-8">${head}
<script type="application/json" id="sz-queries">${JSON.stringify(THEME_QUERIES)}</script></head>
<body><main class="sz-page"><div class="sz-grid">
${card(4, "kpi-trend", "t_cash", "净现金流", 'data-query="t_cash" data-x="lab.day" data-y="lab.net" data-format="currency" data-decimals="0" data-compare-label="较上月"')}
${card(4, "kpi-trend", "t_week", "订单趋势 · 近 7 日", 'data-query="t_week" data-x="lab.day" data-y="lab.orders" data-value="sum" data-kind="bar" data-format="number" data-unit="笔"')}
${card(4, "note", "t_note", "收入正在提速", 'data-tone="accent"', "收入增速连续三个月高于支出，经营利润率在提升。")}
${card(4, "breakdown", "t_spend", "资金去向", 'data-query="t_spend" data-name="lab.category" data-note="lab.category_note" data-value="lab.spend" data-total-label="本期支出" data-decimals="0"')}
${card(4, "activity", "t_recent", "近期动态", 'data-query="t_recent" data-title="lab.who" data-category="lab.kind" data-time="lab.at" data-value="lab.amount" data-decimals="0"')}
${card(4, "bar", "t_months", "财务表现", 'data-query="t_months" data-x="lab.month" data-y="lab.income" data-highlight="max" data-units="wan" data-height="220" data-description="跟踪每月收入"')}
${card(12, "kpi-group", "t_status", "订单", 'data-query="t_status" data-fields="lab.total,lab.done,lab.pending,lab.refunds,lab.fresh" data-format="number" data-layout="strip"')}
${card(4, "gauge", "t_csat", "满意度", 'data-query="t_csat" data-value="lab.csat"')}
${card(4, "gauge", "t_goal", "收益", 'data-query="t_goal" data-value="lab.gmv" data-target="lab.target" data-headline="lab.gmv" data-format="currency"')}
${card(4, "activity", "t_transfers", "近期转账", 'data-query="t_transfers" data-title="lab.who" data-time="lab.at" data-value="lab.change" data-value-format="percent" data-avatar="none"')}
${card(12, "table", "t_orders", "最近订单", 'data-query="t_orders" data-columns="lab.order_day,lab.customer,lab.channel,lab.region,lab.member,lab.status,lab.gmv,lab.orders,lab.price" data-badges="lab.member,lab.status" data-badge-tones="已完成=positive,待发货=warning,退款=negative,会员=accent" data-frozen="2" data-freeze-menu="true" data-currencies="lab.gmv,lab.price" data-integers="lab.orders" data-column-decimals="lab.gmv=0" data-page-size="5"')}
</div></main></body></html>`;
