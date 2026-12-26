










export function withStyle(html: string, style: string): string {
  const root = /<html\b[^>]*>/i.exec(html);
  if (!root) return html;
  const tag = root[0];
  const next = /\bdata-style\s*=\s*("[^"]*"|'[^']*')/i.test(tag)
    ? tag.replace(/\bdata-style\s*=\s*("[^"]*"|'[^']*')/i, `data-style="${style}"`)
    : tag.replace(/>$/, ` data-style="${style}">`);
  return html.slice(0, root.index) + next + html.slice(root.index + tag.length);
}

const QUERIES = {
  q_total: {
    source: "model",
    request: {
      model_id: "demo",
      view: "demo",
      query: {
        measures: [
          "demo.revenue",
          "demo.orders",
          "demo.visitors",
          "demo.conversion",
          "demo.revenue_yoy",
          "demo.orders_yoy",
          "demo.visitors_yoy",
        ],
      },
    },
  },
  q_trend: {
    source: "model",
    request: {
      model_id: "demo",
      view: "demo",
      query: {
        measures: ["demo.revenue"],
        timeDimensions: [
          { dimension: "demo.day", granularity: "day", dateRange: { $param: "period" } },
        ],
      },
    },
  },
  q_channel: {
    source: "model",
    request: {
      model_id: "demo",
      view: "demo",
      query: {
        measures: ["demo.revenue", "demo.orders", "demo.conversion"],
        dimensions: ["demo.channel"],
        order: { "demo.revenue": "desc" },
      },
    },
  },
  q_region: {
    source: "model",
    request: {
      model_id: "demo",
      view: "demo",
      query: {
        measures: ["demo.revenue", "demo.margin"],
        dimensions: ["demo.region"],
        order: { "demo.revenue": "desc" },
      },
    },
  },
  q_detail: {
    source: "model",
    request: {
      model_id: "demo",
      view: "demo",
      query: {
        measures: ["demo.revenue", "demo.orders", "demo.conversion"],
        dimensions: ["demo.channel", "demo.region"],
        order: { "demo.revenue": "desc" },
        limit: 12,
      },
    },
  },
};


export function demoPage(style: string, title = "经营分析", subtitle = "从整体表现到渠道明细") {
  const card = (span: number, attrs: string) =>
    `<section class="sz-col-${span}" ${attrs}></section>`;
  return `<!doctype html>
<html lang="zh-CN" data-style="${style}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<script type="application/json" id="sz-queries">${JSON.stringify(QUERIES)}</script>
</head>
<body>
<main class="sz-page">
  <header class="sz-header">
    <div><h1 class="sz-title">${title}</h1><div class="sz-subtitle">${subtitle}</div></div>
  </header>
  <div class="sz-filters">
    <section data-sz="date-range@1" data-card="f_period" data-card-title="时间范围" data-param="period" data-default="last30d"></section>
    <section data-sz="filter@1" data-card="f_channel" data-card-title="渠道" data-param="channel" data-options="官网,合作伙伴,自然搜索,应用商店"></section>
  </div>
  <div class="sz-grid">
    ${card(3, 'data-sz="kpi@1" data-card="k_revenue" data-card-title="总收入（元）" data-query="q_total" data-value="demo.revenue" data-units="wan" data-compare="demo.revenue_yoy" data-compare-label="较上期"')}
    ${card(3, 'data-sz="kpi@1" data-card="k_orders" data-card-title="成交订单" data-query="q_total" data-value="demo.orders" data-format="number" data-compare="demo.orders_yoy" data-compare-label="较上期"')}
    ${card(3, 'data-sz="kpi@1" data-card="k_visitors" data-card-title="访问用户" data-query="q_total" data-value="demo.visitors" data-format="number" data-compare="demo.visitors_yoy" data-compare-label="较上期"')}
    ${card(3, 'data-sz="kpi@1" data-card="k_conversion" data-card-title="订单转化率" data-query="q_total" data-value="demo.conversion" data-format="percent"')}
    ${card(8, 'data-sz="trend@1" data-card="trend" data-card-title="收入趋势" data-query="q_trend" data-x="demo.day" data-y="demo.revenue" data-description="按日汇总 · 单位：元"')}
    ${card(4, 'data-sz="donut@1" data-card="share" data-card-title="渠道贡献" data-query="q_channel" data-name="demo.channel" data-value="demo.revenue"')}
    ${card(6, 'data-sz="bar@1" data-card="region" data-card-title="区域收入排行" data-query="q_region" data-x="demo.region" data-y="demo.revenue" data-horizontal="true"')}
    ${card(6, 'data-sz="combo@1" data-card="combo" data-card-title="渠道订单与转化" data-query="q_channel" data-x="demo.channel" data-bars="demo.orders" data-lines="demo.conversion"')}
    ${card(12, 'data-sz="table@1" data-card="detail" data-card-title="渠道明细" data-query="q_detail" data-columns="demo.channel,demo.region,demo.revenue,demo.orders,demo.conversion" data-percents="demo.conversion" data-integers="demo.orders"')}
  </div>
</main>
</body>
</html>`;
}


export function examplePage(example: string, style: string): string {
  const queries =
    /<script\b[^>]*id=["']sz-queries["'][^>]*>[\s\S]*?<\/script>/i.exec(example)?.[0] ?? "";

  const body = example
    .replace(queries, "")
    .replace(/\bclass="sz-col-\d+"\s*/g, "")
    .trim();


  const filterTag =
    /<section\b[^>]*\bdata-sz=["'](?:filter|date-range|number-range|toggle)@[^>]*>\s*<\/section>/g;
  const filters = (body.match(filterTag) ?? []).join("\n");
  const rest = body.replace(filterTag, "").trim();
  const bar = filters ? `<div class="sz-filters">${filters}</div>` : "";
  const grid = rest || !filters ? `<div class="sz-grid">${rest}</div>` : "";
  return `<!doctype html>
<html lang="zh-CN" data-style="${style}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${queries}
</head>
<body>
<main class="sz-page">
  ${bar}${grid}
</main>
</body>
</html>`;
}


export const templatePage = (html: string, style: string): string => withStyle(html, style);
