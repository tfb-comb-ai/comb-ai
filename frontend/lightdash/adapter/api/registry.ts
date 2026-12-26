










export type EndpointRule = { path: string; templateOnly?: boolean } & (
  { status: "planned"; milestone: "1a-2" | "1b" | "1c" } | { status: "unsupported"; reason: string }
);

const planned = (milestone: "1a-2" | "1b" | "1c", ...paths: string[]): EndpointRule[] =>
  paths.map((path) => ({ path, status: "planned", milestone }));
const unsupported = (reason: string, ...paths: string[]): EndpointRule[] =>
  paths.map((path) => ({ path, status: "unsupported", reason }));

export const ENDPOINT_RULES: EndpointRule[] = [

  ...unsupported(
    "合并查询",
    "/projects/*/query/merge-query",
    "/projects/*/query/compose-merge-query",
  ),

  ...unsupported("其他项目设置", "/projects/preview-data-timezone"),
  ...unsupported(
    "SQL Runner",
    "/projects/*/query/sql",
    "/projects/*/query/sql-chart",
    "/projects/*/query/dashboard-sql-chart",
    "/projects/*/sqlRunner/**",
  ),
  ...unsupported(
    "预聚合",
    "/projects/*/explores/*/preAggregateCheck",
    "/projects/*/pre-aggregates/**",
  ),
  ...unsupported(
    "空间共享与影响分析（沿用本系统的空间授权）",
    "/projects/*/spaces/*/delete-impact",
    "/projects/*/spaces/*/share",
    "/projects/*/spaces/*/share/*",
    "/projects/*/spaces/*/group/share",
    "/projects/*/spaces/*/group/share/*",
  ),
  ...unsupported("置顶、认证与浏览统计", "/saved/*/pinning", "/saved/*/verification"),
  ...unsupported(
    "看板的置顶、认证、统计与看板级自定义指标",
    "/dashboards/*/custom-metrics",
    "/dashboards/*/custom-metrics/**",
    "/dashboards/*/pinning",
    "/dashboards/*/verification",
    "/dashboards/*/view-stats",
  ),
  ...unsupported(
    "组织外观与色板管理",
    "/org/designs",
    "/org/designs/**",
    "/org/color-palettes/*",
    "/org/color-palettes/*/active",
  ),


  ...planned(
    "1a-2",
    "/projects/*/explores",
    "/projects/*/explores/*",
    "/projects/*/explores/*/compileQuery",
    "/projects/*/query/metric-query",
    "/projects/*/query/chart",
    "/projects/*/query/field-values",
    "/projects/*/query/*/cancel",
    "/projects/*/query/*/calculate-total",
    "/projects/*/field/*/search",
    "/saved/*",
    "/saved/*/history",
    "/saved/*/version",
    "/saved/*/version/*",
    "/saved/*/rollback/*",
    "/projects/*/saved",
    "/projects/*/saved/*",
    "/projects/*/hasSavedCharts",
    "/projects/*/spaces",
    "/projects/*/spaces/*",
    "/projects/*/hasDefaultUserSpaces",
    "/org",
    "/org/color-palettes",
    "/user",
    "/user/account",
    "/health",
    "/feature-flag/*",
    "/projects/*/colorPalette",
    "/projects/*/queryTimezoneSettings",
    "/projects/*/parameters",
    "/projects/*/table-groups",

    "/projects/*/favorites",
    "/saved/*/views",
  ),

  ...planned(
    "1b",
    "/projects/*/explores/*/validateFormula",
    "/projects/*/query/underlying-data",
    "/projects/*/query/*/schedule-download",
    "/csv/*",

    "/schedulers/job/*/status",
    "/saved/*/export",
    "/jobs/*",
  ),


  ...unsupported("AI 批量建看板（子项目 4）", "/projects/*/dashboards/with-charts"),

  ...planned(
    "1c",
    "/dashboards/availableFilters",
    "/dashboards/*",
    "/dashboards/*/history",
    "/dashboards/*/version/*",
    "/dashboards/*/rollback/*",

    "/dashboards/*/exports",
    "/projects/*/dashboards",
    "/projects/*/dashboards/*",
    "/projects/*/query/dashboard-chart",

    "/content",
  ),

  ...planned("1a-2", "/projects/*/query/*", "/projects/*"),

  ...unsupported("AI（子项目 4）", "/ai/**", "/projects/*/agentSqlScope"),
  ...unsupported("未开放的报表扩展功能", "/ee/**"),
  ...unsupported("嵌入", "/embed/**"),
  ...unsupported(
    "内容中心与最近访问",
    "/content/**",
    "/projects/*/most-popular-and-recently-updated",
  ),
  ...unsupported(
    "数仓凭据与单点登录",
    "/databricks/**",
    "/snowflake/**",
    "/user/warehouseCredentials",
    "/user/warehouseCredentials/**",
    "/projects/*/user-warehouse-credentials",
    "/projects/*/warehouse-credentials",
    "/projects/*/warehouse/test",
  ),
  ...unsupported("Google Drive", "/gdrive/**"),
  ...unsupported("Git 集成与写回 dbt", "/github/**", "/projects/*/git-integration/**"),
  ...unsupported("代登录", "/impersonation/**", "/org/impersonation"),
  ...unsupported("组织与用户管理（沿用本系统）", "/org/**"),
  ...unsupported("合并查询", "/projects/*/mergeQuery/**"),
  ...unsupported(
    "dbt 刷新与内容批量改名",
    "/projects/*/refresh",
    "/projects/*/rename/**",
    "/projects/*/slugs/**",
  ),
  ...unsupported("定时推送", "/projects/*/schedulerSettings"),
  ...unsupported("内容校验", "/projects/*/validate", "/projects/*/validate/**"),
  ...unsupported("其他项目设置", "/projects/*/training-previews", "/projects/*/direct-access/**"),
  ...unsupported("分享短链与支持", "/share", "/share/*", "/support/share"),

  ...unsupported("Data Apps 预览", "*/render-metadata", "*/versions/*/preview-token").map((r) => ({
    ...r,
    templateOnly: true,
  })),

  ...unsupported("数仓直连授权", "*/*/*").map((r) => ({
    ...r,
    templateOnly: true,
  })),
];

const toRegExp = (pattern: string) =>
  new RegExp(
    "^" +
      pattern
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, "\u0000")
        .replace(/\*/g, "[^/]*")
        .replace(/\u0000/g, ".*") +
      "$",
  );
const COMPILED = ENDPOINT_RULES.map((rule) => ({ rule, re: toRegExp(rule.path) }));

export function classifyEndpoint(
  path: string,
  opts: { includeTemplateOnly?: boolean } = {},
): EndpointRule | undefined {
  const clean = path.split("?")[0].replace(/\/+$/, "") || "/";
  const template = !clean.startsWith("/");
  return COMPILED.find(({ rule, re }) =>
    rule.templateOnly
      ? opts.includeTemplateOnly && template && rule.path === clean
      : re.test(clean),
  )?.rule;
}



export const NON_LITERAL_URL_SITES: Record<string, string> = {
  "lightdash/frontend/features/directAccess/api.ts":
    "assignmentsPath(...) 展开为 /projects/*/direct-access/**：数仓直连授权，不支持",
  "lightdash/frontend/components/SimpleMap/MapTileLayer.tsx":
    "地图瓦片的可配置模板地址：瓦片来源 1b 决定，登记前运行时按未登记接口报错",
};



export const DIRECT_FETCH_SITES: Record<string, string> = {
  "lightdash/common/utils/oauth.ts":
    "后端 OAuth 授权页 HTML 模板字符串里的脚本（登出后跳登录页），前端不执行",
  "lightdash/frontend/api.ts":
    "上游 lightdashApi 本体；SHUZI-PATCH 在 fetch 之前转交适配层，fetch 不可达",
  "lightdash/frontend/utils/request.ts":
    "getResultsFromStream：只有 SQL Runner 与 SQL 图表透视用（不支持）。要启用必须先改走适配层——" +
    "它对结果 JSON.parse，金额会变成 float",
  "lightdash/frontend/utils/networkDiagnostics.ts":
    "出错提示里对本系统自己的 /api/v1/health 探测一次，判断是不是网络问题；无害",
  "lightdash/frontend/hooks/useGeoJsonProperties.ts":
    "地图自定义 GeoJSON（带 cookie 请求任意地址）：地图 1b 决定",
  "lightdash/frontend/components/SimpleMap/index.tsx": "地图边界 GeoJSON：地图 1b 决定",
};
