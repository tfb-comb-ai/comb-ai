











export const DOC_LOCALES = ["zh-CN", "en"] as const;
export type DocLocale = (typeof DOC_LOCALES)[number];
type Text = Record<DocLocale, string>;


export type DocPage = { slug: string; title: Text; description: Text; admin?: boolean };
export type DocGroup = { key: string; title: Text; pages: DocPage[] };

export const DOC_GROUPS: DocGroup[] = [
  {
    key: "explore",
    title: { "zh-CN": "探索与分析", en: "Explore" },
    pages: [
      {
        slug: "explore/data-analysis",
        title: { "zh-CN": "取数与分析", en: "Querying and analysis" },
        description: {
          "zh-CN": "选择模型、维度与指标，筛选和查看结果，再保存为图表。",
          en: "Choose a model, dimensions and metrics, filter the results, and save a chart.",
        },
      },
      {
        slug: "explore/table-calculations",
        title: { "zh-CN": "表计算", en: "Table calculations" },
        description: {
          "zh-CN": "在查询结果上再算一列：占比、排名、累计、环比，或写一个公式 / SQL。",
          en: "Add a column computed from the query results: share, rank, running total, period-over-period, or your own formula / SQL.",
        },
      },
      {
        slug: "explore/formula-functions",
        title: { "zh-CN": "公式函数参考", en: "Formula function reference" },
        description: {
          "zh-CN": "表计算公式里能用的全部函数与运算符。",
          en: "Every function and operator available in table calculation formulas.",
        },
      },
      {
        slug: "explore/chart-configuration",
        title: { "zh-CN": "图表配置", en: "Chart configuration" },
        description: {
          "zh-CN": "设置图表类型、数值格式、图例与提示框，或编辑自定义图表。",
          en: "Configure chart types, number formats, legends and tooltips, or edit a custom chart.",
        },
      },
    ],
  },
  {
    key: "publishing",
    title: { "zh-CN": "保存与发布", en: "Save and publish" },
    pages: [
      {
        slug: "publishing/save-and-publish",
        title: { "zh-CN": "保存与发布", en: "Saving and publishing" },
        description: {
          "zh-CN": "改完点“保存”，没问题了点“发布”：草稿、发布前的检查、上线进度和失败时怎么办。",
          en: "Save as you edit, publish when you're ready: drafts, the pre-publish check, going-live progress, and what to do when it fails.",
        },
      },
      {
        slug: "publishing/review-and-history",
        title: { "zh-CN": "申请、审批与发布记录", en: "Requests, approvals and history" },
        description: {
          "zh-CN": "申请发布与批准、同步别人的更新、发布记录与撤销这次发布。",
          en: "Requesting and approving a publish, syncing other people's updates, the publish history, and undoing a publish.",
        },
      },
    ],
  },
  {
    key: "modeling",
    title: { "zh-CN": "建模与权限", en: "Modeling & access" },
    pages: [
      {
        slug: "modeling/fields",
        title: { "zh-CN": "维度与指标", en: "Dimensions and metrics" },
        description: {
          "zh-CN": "理解维度、模型指标与图表自定义指标，明确可复用口径的维护位置。",
          en: "Understand dimensions, model metrics and chart-specific metrics, and where to maintain shared definitions.",
        },
      },
      {
        slug: "modeling/naming",
        title: { "zh-CN": "命名与引用规范", en: "Naming and references" },
        description: {
          "zh-CN":
            "表达式里怎么引用列、度量和别的表（推荐写法和也支持的写法），名字怎么起，模型检查怎么提醒。",
          en: "How expressions reference columns, measures and other tables (recommended and supported forms), how to name things, and what the model check flags.",
        },
      },
      {
        slug: "modeling/performance",
        title: { "zh-CN": "建模写法与查询速度", en: "Modeling for fast queries" },
        description: {
          "zh-CN":
            "视图的根就是数据范围；多张事实表用多事实视图、共用园区和月份，不要让一张事实表经过另一张才查得到。",
          en: "A view's root is its scope; for several fact tables use a multi-fact view with shared dimensions, never reach one fact table through another.",
        },
      },
      {
        slug: "modeling/row-permissions",
        title: { "zh-CN": "行权限", en: "Row access" },
        description: {
          "zh-CN":
            "同一张报表不同的人看到不同的数据：权限表、规则、模型的选择，以及为什么不要把权限表关联进模型。",
          en: "Show different data to different people in the same report: permission tables, rules, a model's choice, and why not to relate the permission table into the model.",
        },
      },
    ],
  },
  {
    key: "assistant",
    title: { "zh-CN": "AI 助手", en: "AI assistant" },
    pages: [
      {
        slug: "assistant/overview",
        title: { "zh-CN": "使用 AI 助手", en: "Using the assistant" },
        description: {
          "zh-CN": "从哪里打开、怎么问数和出图、编辑与分支、排队、上下文压缩，以及个人设置。",
          en: "Where to open it, how to query and chart, editing and versions, queueing, context compaction, and personal settings.",
        },
      },
      {
        slug: "assistant/configure",
        admin: true,
        title: { "zh-CN": "管理员配置", en: "Admin configuration" },
        description: {
          "zh-CN": "服务商与大模型、提示词分层与版本、技能、内置工具开关、保留期与合规保留。",
          en: "Providers and AI models, prompt layers and versions, skills, built-in tool switches, retention and compliance hold.",
        },
      },
      {
        slug: "assistant/review",
        admin: true,
        title: { "zh-CN": "对话审阅与隐私", en: "Conversation review and privacy" },
        description: {
          "zh-CN": "管理员能看到什么、怎么留痕，以及用量页。",
          en: "What administrators can see, how it is recorded, and the usage page.",
        },
      },
    ],
  },
  {
    key: "access",
    title: { "zh-CN": "调用语义模型", en: "Using semantic models" },
    pages: [
      {
        slug: "access/overview",
        title: { "zh-CN": "调用方式总览", en: "Overview" },
        description: {
          "zh-CN":
            "在 AI 工具里用还是写程序调用；JSON API、MCP、PG 端口与 Excel 怎么选，个人访问令牌，共同遵守的规则。",
          en: "Using an AI tool or calling from a program; choosing between the JSON API, MCP, the PG port and Excel, personal access tokens, and the shared rules.",
        },
      },
      {
        slug: "access/ai-tools",
        title: { "zh-CN": "在 AI 工具里用梳子", en: "Using Comb AI in AI tools" },
        description: {
          "zh-CN":
            "在豆包工作、ChatGPT、Claude、Claude Code、Cursor 里接入梳子：登录授权、不用令牌，查看和撤销，连不上时怎么办。",
          en: "Connect Comb AI in Doubao Work, ChatGPT, Claude, Claude Code and Cursor: sign-in authorization with no token, viewing and revoking, and what to do if it won't connect.",
        },
      },
      {
        slug: "access/json-api",
        title: { "zh-CN": "JSON API", en: "JSON API" },
        description: {
          "zh-CN": "原生查询接口：请求体、筛选与时间维度、翻页、全量导出与错误码。",
          en: "The native query API: request body, filters and time dimensions, paging, full exports and errors.",
        },
      },
      {
        slug: "access/mcp",
        title: { "zh-CN": "MCP 技术参考", en: "MCP reference" },
        description: {
          "zh-CN":
            "MCP 端点的工具与权限组、修改并应用、认证、本地程序方式、企业统一配置与排查、直接调用。",
          en: "Tools and permission groups of the MCP endpoint, change and apply, authentication, STDIO, company-wide setup and troubleshooting, direct calls.",
        },
      },
      {
        slug: "access/sql-api",
        title: { "zh-CN": "PG 端口（SQL API）", en: "PG port (SQL API)" },
        description: {
          "zh-CN": "用 psql、DBeaver、Python 或 BI 工具以 PostgreSQL 协议查询视图，以及它的限制。",
          en: "Query views over the PostgreSQL protocol from psql, DBeaver, Python or BI tools, and its limitations.",
        },
      },
      {
        slug: "access/excel",
        title: { "zh-CN": "Excel", en: "Excel" },
        description: {
          "zh-CN": "Cube Core 没有 Excel 直连：用 Power Query 调用 JSON API，或导出 CSV。",
          en: "Cube Core has no direct Excel connection: call the JSON API from Power Query, or export a CSV.",
        },
      },
    ],
  },
];

export const DEFAULT_DOC = DOC_GROUPS[0].pages[0].slug;


export const docLocale = (locale: string): DocLocale => (locale === "zh-CN" ? "zh-CN" : "en");


export const visibleDocGroups = (admin: boolean): DocGroup[] =>
  DOC_GROUPS.map((group) => ({
    ...group,
    pages: group.pages.filter((page) => admin || !page.admin),
  })).filter((group) => group.pages.length > 0);

export const allDocPages = (admin = true): DocPage[] =>
  visibleDocGroups(admin).flatMap((group) => group.pages);



export function findDoc(slug: string | null | undefined, admin = true) {
  const pages = allDocPages(admin);
  const index = pages.findIndex((page) => page.slug === slug);
  if (index < 0) return null;
  const group = visibleDocGroups(admin).find((g) => g.pages.some((page) => page.slug === slug))!;
  return {
    group,
    page: pages[index],
    prev: pages[index - 1] ?? null,
    next: pages[index + 1] ?? null,
  };
}

export const docContentPath = (slug: string, locale: string) =>
  `/docs-content/${docLocale(locale)}/${slug}.md`;


export const docUrl = (slug: string, hash = "") => `/docs?p=${slug}${hash}`;


export function resolveDocHref(href: string): string {
  if (/^([a-z][a-z\d+.-]*:|\/\/|\/|#)/i.test(href)) return href;
  const [slug, hash] = href.split("#");
  return docUrl(slug, hash ? `#${hash}` : "");
}
