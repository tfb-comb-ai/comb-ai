












export const MEASURES_GUIDE = "https://docs.cube.dev/docs/data-modeling/measures";
export const MEASURES_REFERENCE = "https://docs.cube.dev/reference/data-modeling/measures";

type Text = { zh: string; en: string };
export type HelpLanguage = keyof Text;
export const helpLanguage = (locale: string): HelpLanguage =>
  locale.startsWith("zh") ? "zh" : "en";


export type SqlSnippet = {
  label: string;
  template: string;
  detail: string;
  info: string;
};

const SNIPPETS: { label: string; template: string; detail: Text; info: Text }[] = [
  {
    label: "SUM",
    template: "SUM(${expression})",
    detail: { zh: "求和", en: "sum" },
    info: {
      zh: '对表达式求和。只在「自定义」度量里这样写；算法选了「求和」时，SQL 只写列（{CUBE}."amount"），不要再套 SUM()。',
      en: 'Sum of an expression. Write it like this only in a custom (number) measure; when the type is already "sum", the SQL is just the column ({CUBE}."amount"), without SUM().',
    },
  },
  {
    label: "COUNT",
    template: "COUNT(${expression})",
    detail: { zh: "计数（非空）", en: "count of non-null values" },
    info: {
      zh: "数表达式不为空的行数。只想数行数时，算法选「计数」、SQL 留空就行。",
      en: 'Counts rows where the expression is not null. To count all rows, choose the "count" type and leave the SQL empty.',
    },
  },
  {
    label: "COUNT DISTINCT",
    template: "COUNT(DISTINCT ${expression})",
    detail: { zh: "去重计数", en: "distinct count" },
    info: {
      zh: "去重后的个数。算法选「去重计数」时 SQL 只写列，不用自己写 COUNT(DISTINCT …)。",
      en: 'Number of distinct values. With the "count_distinct" type the SQL is just the column; no need to write COUNT(DISTINCT …).',
    },
  },
  {
    label: "AVG",
    template: "AVG(${expression})",
    detail: { zh: "平均", en: "average" },
    info: {
      zh: "平均值。算法选「平均」时 SQL 只写列。注意：平均值不能再相加（不可加），汇总到更粗的粒度要重新算。",
      en: 'Average. With the "avg" type the SQL is just the column. Averages are not additive: rolling them up needs recomputation.',
    },
  },
  {
    label: "MIN",
    template: "MIN(${expression})",
    detail: { zh: "最小值", en: "minimum" },
    info: {
      zh: "最小值，数值或日期都可以。算法选「最小」时 SQL 只写列。",
      en: 'Minimum of numbers or dates. With the "min" type the SQL is just the column.',
    },
  },
  {
    label: "MAX",
    template: "MAX(${expression})",
    detail: { zh: "最大值", en: "maximum" },
    info: {
      zh: "最大值，数值或日期都可以。算法选「最大」时 SQL 只写列。",
      en: 'Maximum of numbers or dates. With the "max" type the SQL is just the column.',
    },
  },
  {
    label: "NULLIF",
    template: "NULLIF(${value}, 0)",
    detail: { zh: "避免除以 0", en: "avoid division by zero" },
    info: {
      zh: "值等于 0 时返回空。做比率时包住分母：{a} / NULLIF({b}, 0)，分母为 0 时结果是空而不是报错。",
      en: "Returns NULL when the value is 0. Wrap the denominator of a ratio: {a} / NULLIF({b}, 0) gives NULL instead of an error.",
    },
  },
  {
    label: "COALESCE",
    template: "COALESCE(${value}, 0)",
    detail: { zh: "空值换成默认值", en: "replace NULL with a default" },
    info: {
      zh: '返回第一个不为空的值。常用来把空当 0：COALESCE({CUBE}."discount", 0)。',
      en: 'Returns the first non-null value, e.g. COALESCE({CUBE}."discount", 0) treats NULL as 0.',
    },
  },
  {
    label: "CASE WHEN",
    template: "CASE WHEN ${condition} THEN ${value} END",
    detail: { zh: "条件取值", en: "conditional value" },
    info: {
      zh: '满足条件时取一个值，否则为空。和求和、计数配合就是「只算满足条件的行」：算法「求和」，SQL 写 CASE WHEN {CUBE}."status" = \'paid\' THEN {CUBE}."amount" END。',
      en: 'Takes a value only when the condition holds, NULL otherwise. Combined with sum/count it aggregates matching rows only: type "sum", SQL CASE WHEN {CUBE}."status" = \'paid\' THEN {CUBE}."amount" END.',
    },
  },
  {
    label: "ROUND",
    template: "ROUND(${value}, 2)",
    detail: { zh: "四舍五入", en: "round" },
    info: {
      zh: "保留小数位。只影响计算结果；显示几位小数用「格式」更好。",
      en: "Rounds to the given decimals. It changes the value; to only change how it is displayed, use the format instead.",
    },
  },
];

const AGGREGATES = new Set(["SUM", "COUNT", "COUNT DISTINCT", "AVG", "MIN", "MAX"]);


export function sqlSnippets(language: HelpLanguage, aggregates = true): SqlSnippet[] {
  return SNIPPETS.filter((item) => aggregates || !AGGREGATES.has(item.label)).map((item) => ({
    label: item.label,
    template: item.template,
    detail: item.detail[language],
    info: item.info[language],
  }));
}





export type ExampleGroup = "types" | "combine" | "parameters";
export type MeasureExample = {
  group: ExampleGroup;
  title: string;
  note: string;
  patch: Record<string, unknown>;

  admin: boolean;
};



const SAFE_KEYS = new Set([
  "name",
  "title",
  "description",
  "public",
  "shown",
  "meta",
  "sql",
  "type",
  "primary_key",
  "format",
  "drill_members",
  "filters",
  "case",
  "when",
  "then",
  "else",
  "label",
]);

function needsAdmin(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(needsAdmin);
  if (value && typeof value === "object")
    return Object.entries(value).some(([key, item]) => !SAFE_KEYS.has(key) || needsAdmin(item));
  return false;
}

const EXAMPLES: { group: ExampleGroup; title: Text; note: Text; patch: Record<string, unknown> }[] =
  [

    {
      group: "types",
      title: { zh: "对一列求和", en: "Sum a column" },
      note: {
        zh: "算法「求和」，SQL 只写列，不要套 SUM()；关联放大的重复行 Cube 会按主键去重。",
        en: 'Type "sum"; the SQL is just the column, without SUM(). Cube de-duplicates rows multiplied by joins.',
      },
      patch: { type: "sum", sql: '{CUBE}."amount"' },
    },
    {
      group: "types",
      title: { zh: "平均值", en: "Average" },
      note: {
        zh: "算法「平均」，SQL 写列。平均值不能再相加，汇总到更粗的粒度要重新算。",
        en: 'Type "avg" with the column. Averages are not additive; coarser grains are recomputed.',
      },
      patch: { type: "avg", sql: '{CUBE}."amount"' },
    },
    {
      group: "types",
      title: { zh: "最大值 / 最小值", en: "Maximum / minimum" },
      note: {
        zh: "算法「最大」或「最小」，SQL 写列，数值、日期都可以。",
        en: 'Type "max" or "min" with the column; numbers or dates.',
      },
      patch: { type: "max", sql: '{CUBE}."amount"' },
    },
    {
      group: "types",
      title: { zh: "数行数", en: "Count rows" },
      note: {
        zh: "算法「计数」，SQL 留空。写了列就是数这一列不为空的行；关联放大的重复行会去重。",
        en: 'Type "count" with an empty SQL. With a column it counts non-null values; join duplicates are handled.',
      },
      patch: { type: "count" },
    },
    {
      group: "types",
      title: { zh: "去重计数", en: "Distinct count" },
      note: {
        zh: "算法「去重计数」，SQL 写要去重的列，比如有多少个不同的客户。",
        en: 'Type "count_distinct" with the column to deduplicate, e.g. how many different customers.',
      },
      patch: { type: "count_distinct", sql: '{CUBE}."customer_id"' },
    },
    {
      group: "types",
      title: { zh: "近似去重计数", en: "Approximate distinct count" },
      note: {
        zh: "count_distinct_approx：用 HyperLogLog 估算，大数据量下快得多，可以相加、能进预聚合；结果有少量误差。",
        en: "count_distinct_approx estimates with HyperLogLog: much faster on large data, additive and usable in pre-aggregations, with a small error.",
      },
      patch: { type: "count_distinct_approx", sql: '{CUBE}."customer_id"' },
    },
    {
      group: "types",
      title: { zh: "返回文本（拼接名单）", en: "Text result (a list of names)" },
      note: {
        zh: "算法 string，SQL 必须自带聚合，比如把客户名拼成一串。",
        en: "Type string; the SQL must aggregate, e.g. join customer names into one string.",
      },
      patch: { type: "string", sql: "STRING_AGG({CUBE}.\"customer_name\", ',')" },
    },
    {
      group: "types",
      title: { zh: "返回时间（最近一次）", en: "Time result (latest)" },
      note: {
        zh: "算法 time，SQL 必须自带聚合，比如最近一次下单时间。",
        en: "Type time; the SQL must aggregate, e.g. the latest order time.",
      },
      patch: { type: "time", sql: 'MAX({CUBE}."created_at")' },
    },
    {
      group: "types",
      title: { zh: "返回真假（是否存在）", en: "Boolean result (any match)" },
      note: {
        zh: "算法 boolean，SQL 必须自带聚合，比如是否有过退款。",
        en: "Type boolean; the SQL must aggregate, e.g. whether any order was refunded.",
      },
      patch: { type: "boolean", sql: 'BOOL_OR({CUBE}."refunded")' },
    },
    {
      group: "types",
      title: { zh: "自定义聚合（中位数）", en: "Custom aggregate (median)" },
      note: {
        zh: "number_agg：其他算法覆盖不到的聚合函数，比如分位数，要配 multi_stage: true。",
        en: "number_agg: aggregates the other types don't cover, such as percentiles; needs multi_stage: true.",
      },
      patch: {
        type: "number_agg",
        multi_stage: true,
        sql: 'PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY {CUBE}."amount")',
      },
    },

    {
      group: "combine",
      title: { zh: "只算满足条件的行", en: "Only rows matching a condition" },
      note: {
        zh: "算法「求和」，用 CASE WHEN 圈定行：不满足的取空，求和时被跳过。和 filters 参数效果一样。",
        en: 'Type "sum"; CASE WHEN keeps matching rows, the rest become NULL and are skipped. Same effect as the filters parameter.',
      },
      patch: {
        type: "sum",
        sql: 'CASE WHEN {CUBE}."status" = \'paid\' THEN {CUBE}."amount" END',
      },
    },
    {
      group: "combine",
      title: { zh: "两个度量相除（比率）", en: "Ratio of two measures" },
      note: {
        zh: "算法「自定义」，引用别的度量 {名字}；乘 1.0 避免整数相除，NULLIF 防止除以 0；格式选「百分比」。",
        en: 'Type "number" referencing other measures {name}; 1.0 * avoids integer division, NULLIF avoids division by zero; use the percent format.',
      },
      patch: { type: "number", sql: "1.0 * {paid_count} / NULLIF({count}, 0)", format: "percent" },
    },
    {
      group: "combine",
      title: { zh: "先算再聚合", en: "Compute, then aggregate" },
      note: {
        zh: "算法「自定义」时 SQL 必须自带聚合函数，比如单价乘数量再求和。",
        en: 'With type "number" the SQL must contain the aggregate, e.g. price times quantity, summed.',
      },
      patch: { type: "number", sql: 'SUM({CUBE}."price" * {CUBE}."quantity")' },
    },
    {
      group: "combine",
      title: { zh: "引用别的表的度量", en: "Use a measure of another table" },
      note: {
        zh: "写 {表名.度量名}。两张表之间要有关联，Cube 自动按关联去连。",
        en: "Write {table.measure}. The two tables must be joined; Cube joins them for you.",
      },
      patch: { type: "number", sql: "{orders.amount_sum} / NULLIF({customers.count}, 0)" },
    },
    {
      group: "combine",
      title: { zh: "占总量的比例", en: "Share of total" },
      note: {
        zh: "分母不受某个维度的筛选和分组影响：多阶段度量里用 filter.exclude 去掉 status 的筛选，再拿 {amount_sum} 去除它。",
        en: "The denominator ignores filtering on a dimension: a multi-stage measure drops the status filter with filter.exclude; divide {amount_sum} by it.",
      },
      patch: {
        type: "number",
        multi_stage: true,
        sql: "{amount_sum}",
        filter: { exclude: ["status"] },
      },
    },
    {
      group: "combine",
      title: { zh: "按固定粒度先算", en: "Compute at a fixed grain" },
      note: {
        zh: "多阶段度量的内层按 grain 分组：keep_only 只按列出的维度，exclude 去掉某些维度，include 额外加上。旧写法 group_by / reduce_by / add_group_by 也认。",
        en: "The inner stage groups by grain: keep_only only the listed dimensions, exclude drops some, include adds some. Legacy group_by / reduce_by / add_group_by still work.",
      },
      patch: {
        type: "sum",
        multi_stage: true,
        sql: "{amount_sum}",
        grain: { keep_only: ["country"] },
      },
    },
    {
      group: "combine",
      title: { zh: "排名", en: "Rank" },
      note: {
        zh: "rank 是多阶段度量，按 order_by 排序（dir: asc / desc），配合 grain 就是组内排名。",
        en: "rank is a multi-stage measure ordered by order_by (dir: asc / desc); with grain it ranks within groups.",
      },
      patch: { type: "rank", multi_stage: true, order_by: [{ sql: "{amount_sum}", dir: "desc" }] },
    },

    {
      group: "parameters",
      title: { zh: "筛选条件", en: "Filters" },
      note: {
        zh: "度量自带的筛选：只算满足条件的行，列表里每一项写一个 sql，多项是「并且」。",
        en: "Filters built into the measure: only matching rows are aggregated; each item has an sql, items are ANDed.",
      },
      patch: { filters: [{ sql: "{CUBE}.\"status\" = 'completed'" }] },
    },
    {
      group: "parameters",
      title: { zh: "显示格式和小数位", en: "Format and decimals" },
      note: {
        zh: "number / percent / currency / abbr / accounting，后面加 _0 到 _6 定小数位（不加最多两位）；也可以写 d3 格式串，如 ',.2f'。",
        en: "number / percent / currency / abbr / accounting, with _0 to _6 for decimals (default up to 2); any d3 format string such as ',.2f' also works.",
      },
      patch: { format: "currency_2" },
    },
    {
      group: "parameters",
      title: { zh: "货币单位", en: "Currency" },
      note: {
        zh: "配合 format: currency，写三位货币代码（CNY、USD），只能用在数值类的度量上。",
        en: "With format: currency, a 3-letter currency code (CNY, USD); numeric measures only.",
      },
      patch: { format: "currency", currency: "CNY" },
    },
    {
      group: "parameters",
      title: { zh: "下钻字段", en: "Drill members" },
      note: {
        zh: "点开这个度量下钻时列出哪些维度；别的表的写 表名.维度。",
        en: "Dimensions listed when drilling into this measure; use table.dimension for other tables.",
      },
      patch: { drill_members: ["order_id", "status", "customers.region"] },
    },
    {
      group: "parameters",
      title: { zh: "累计 / 滚动窗口", en: "Running totals / rolling windows" },
      note: {
        zh: "trailing: 1 month 是近一个月，unbounded 是从头累计；年初至今写 type: to_date + granularity: year；offset 取 start / end。查询里要有一个时间维度。",
        en: "trailing: 1 month is the last month, unbounded accumulates from the start; year to date is type: to_date + granularity: year; offset is start / end. The query needs a time dimension.",
      },
      patch: { rolling_window: { type: "to_date", granularity: "year" } },
    },
    {
      group: "parameters",
      title: { zh: "同比 / 环比", en: "Period over period" },
      note: {
        zh: "取上一期（prior）或下一期（next）的值，要配 multi_stage: true；time_dimension 指定按哪个时间维度平移。",
        en: "Value of the prior or next period; needs multi_stage: true; time_dimension picks the time dimension to shift.",
      },
      patch: {
        type: "number",
        multi_stage: true,
        sql: "{amount_sum}",
        time_shift: [{ time_dimension: "order_date", interval: "1 year", type: "prior" }],
      },
    },
    {
      group: "parameters",
      title: { zh: "按维度取值换算法", en: "Pick a calculation by dimension value" },
      note: {
        zh: "case 按 switch 维度的取值选不同的表达式，else 必须写；要配 multi_stage: true。",
        en: "case picks an expression by the value of the switch dimension; else is required; needs multi_stage: true.",
      },
      patch: {
        type: "number",
        multi_stage: true,
        case: {
          switch: "{CUBE.currency}",
          when: [{ value: "EUR", sql: "{CUBE.amount_eur}" }],
          else: { sql: "{CUBE.amount_usd}" },
        },
      },
    },
    {
      group: "parameters",
      title: { zh: "不对外的中间量", en: "Hidden intermediate" },
      note: {
        zh: "public: false：只给别的度量引用，下游看不到；按命名规范用 rows_ / base_ 开头。",
        en: "public: false: only referenced by other measures, hidden downstream; name it with rows_ / base_.",
      },
      patch: { public: false },
    },
  ];

export const EXAMPLE_GROUPS: Record<ExampleGroup, Text> = {
  types: { zh: "基础算法", en: "Basic types" },
  combine: { zh: "计算与组合", en: "Calculations" },
  parameters: { zh: "参数（代码写法）", en: "Parameters (code)" },
};

export function measureExamples(language: HelpLanguage): MeasureExample[] {
  return EXAMPLES.map((item) => ({
    group: item.group,
    title: item.title[language],
    note: item.note[language],
    patch: item.patch,
    admin: needsAdmin(item.patch),
  }));
}


export type ReferenceForm = { what: string; recommended: string; alternative?: string };

const REFERENCE_FORMS: { what: Text; recommended: string; alternative?: string }[] = [
  {
    what: { zh: "本表的一列", en: "A column of this table" },
    recommended: '{CUBE}."amount"',
    alternative: "{CUBE}.amount",
  },
  {
    what: { zh: "本表的维度、度量", en: "A dimension / measure of this table" },
    recommended: "{amount_sum}",
    alternative: "{CUBE.amount_sum}",
  },
  {
    what: { zh: "别的表的维度、度量", en: "A dimension / measure of another table" },
    recommended: "{customers.count}",
  },
  {
    what: { zh: "别的表的一列", en: "A column of another table" },
    recommended: '{customers}."level"',
    alternative: "{customers}.level",
  },
];

export function referenceForms(language: HelpLanguage): ReferenceForm[] {
  return REFERENCE_FORMS.map((form) => ({ ...form, what: form.what[language] }));
}


export const NAMING_DOC = "/docs?p=modeling/naming";


export const HELP_TEXT: Record<
  | "title"
  | "intro"
  | "apply"
  | "guide"
  | "reference"
  | "referencesTitle"
  | "recommended"
  | "alsoSupported"
  | "namingTitle"
  | "naming"
  | "namingDoc"
  | "admin"
  | "search",
  Text
> = {
  title: { zh: "写法速查", en: "Quick reference" },
  intro: {
    zh: "敲 { 或列名、度量名的开头会提示；函数名（SUM、CASE…）给出写法和说明。例子里的列名、度量名换成自己的。",
    en: "Type { or the start of a column / measure name for suggestions; function names (SUM, CASE…) come with templates and notes. Replace the names in the examples with your own.",
  },
  apply: { zh: "套用", en: "Apply" },
  guide: { zh: "更多写法：Cube 文档 · 度量", en: "More patterns: Cube docs · Measures" },
  reference: { zh: "参数参考", en: "Parameter reference" },
  referencesTitle: { zh: "引用写法", en: "References" },
  recommended: { zh: "推荐", en: "Recommended" },
  alsoSupported: { zh: "也支持", en: "Also supported" },
  namingTitle: { zh: "命名规范", en: "Naming" },
  naming: {
    zh: "名字只用小写英文、数字和下划线，中文写在显示名里。度量按「对象_算法」：amount_sum、order_count、customer_id_distinct；比率用 _rate / _ratio；只给别的度量引用的中间量用 rows_ / base_ 开头，并设为不公开。",
    en: "Use lowercase English letters, digits and underscores; put display text in the display name. Measures are subject_algorithm: amount_sum, order_count, customer_id_distinct; ratios end with _rate / _ratio; intermediates used only by other measures start with rows_ / base_ and are not public.",
  },
  namingDoc: { zh: "命名与引用规范（帮助文档）", en: "Naming and references (help)" },
  admin: { zh: "发布需平台管理员", en: "Publishing needs a platform admin" },
  search: { zh: "搜索写法", en: "Search patterns" },
};


type Parameter = { key: string; info: Text };

const COMMON_HEAD: Parameter[] = [
  {
    key: "name",
    info: {
      zh: "名字：只能用英文、数字、下划线。改名时视图里的引用会跟着改。",
      en: "Name: English letters, digits and underscores only. Renaming updates references in views.",
    },
  },
  {
    key: "title",
    info: { zh: "显示名：报表上看到的名字，可以写中文。", en: "Display name shown in reports." },
  },
  { key: "description", info: { zh: "说明。", en: "Description." } },
];
const COMMON_TAIL: Parameter[] = [
  {
    key: "public",
    info: {
      zh: "false = 不对外，只给别的成员引用（中间量）。",
      en: "false = hidden from downstream; only referenced by other members (intermediate).",
    },
  },
  {
    key: "meta",
    info: {
      zh: "自定义元数据，平台不解读。",
      en: "Custom metadata, not interpreted by the platform.",
    },
  },
];

const PARAMETERS: Record<"measures" | "dimensions", Parameter[]> = {
  measures: [
    ...COMMON_HEAD,
    {
      key: "type",
      info: {
        zh: "算法：count / count_distinct / sum / avg / min / max，或 number（自定义，SQL 要自带聚合）。",
        en: "Algorithm: count / count_distinct / sum / avg / min / max, or number (custom; the SQL must aggregate).",
      },
    },
    {
      key: "sql",
      info: {
        zh: "表达式：sum / avg / min / max / count_distinct 写列，不要套聚合；number 写带聚合的表达式；count 可以不写。",
        en: "Expression: a column for sum / avg / min / max / count_distinct (no aggregate); an aggregate expression for number; optional for count.",
      },
    },
    {
      key: "format",
      info: {
        zh: "显示格式：number / percent / currency / abbr / accounting。",
        en: "Display format: number / percent / currency / abbr / accounting.",
      },
    },
    {
      key: "filters",
      info: {
        zh: "筛选条件：只算满足条件的行。列表里每一项写一个 sql，如 - sql: \"{CUBE}.status = 'paid'\"。",
        en: "Filters: aggregate only matching rows. Each list item has an sql, e.g. - sql: \"{CUBE}.status = 'paid'\".",
      },
    },
    {
      key: "rolling_window",
      info: {
        zh: "累计 / 滚动窗口：trailing: 1 month（近一个月）、trailing: unbounded（从头累计），或 type: to_date + granularity: year（年初至今）。",
        en: "Running totals / rolling windows: trailing: 1 month, trailing: unbounded, or type: to_date + granularity: year (year to date).",
      },
    },
    {
      key: "time_shift",
      info: {
        zh: "取另一个时间点的值（同比 / 环比），如 - interval: 1 year / type: prior；要配 multi_stage: true。",
        en: "Value at another point in time (period over period), e.g. - interval: 1 year / type: prior; needs multi_stage: true.",
      },
    },
    {
      key: "multi_stage",
      info: {
        zh: "多阶段计算：time_shift、grain 这类参数需要 true。",
        en: "Multi-stage calculation; required by time_shift, grain and similar parameters.",
      },
    },
    {
      key: "drill_members",
      info: { zh: "下钻时列出的维度。", en: "Dimensions listed when drilling down." },
    },
    {
      key: "grain",
      info: {
        zh: "多阶段度量内层的分组：keep_only（只按这些维度）/ exclude（去掉这些）/ include（再加上这些）。",
        en: "Inner-stage grouping of a multi-stage measure: keep_only / exclude / include dimensions.",
      },
    },
    {
      key: "filter",
      info: {
        zh: "多阶段度量里改写继承来的查询筛选，如 exclude: [status]（占总量的比例常用）。",
        en: "Overrides inherited query filters in a multi-stage measure, e.g. exclude: [status] (common for share of total).",
      },
    },
    {
      key: "order_by",
      info: {
        zh: 'rank 的排序：- sql: "{amount_sum}" / dir: desc。',
        en: 'Ordering for rank: - sql: "{amount_sum}" / dir: desc.',
      },
    },
    {
      key: "currency",
      info: {
        zh: "三位货币代码（CNY、USD），配合 format: currency，只用于数值类度量。",
        en: "3-letter currency code (CNY, USD) used with format: currency; numeric measures only.",
      },
    },
    {
      key: "case",
      info: {
        zh: "按某个维度的取值换不同的算法：switch / when / else。",
        en: "Pick a different calculation by the value of a dimension: switch / when / else.",
      },
    },
    ...COMMON_TAIL,
  ],
  dimensions: [
    ...COMMON_HEAD,
    {
      key: "type",
      info: {
        zh: "类型：string / number / time / boolean。",
        en: "Type: string / number / time / boolean.",
      },
    },
    {
      key: "sql",
      info: {
        zh: '表达式：不带聚合，通常就是一列 {CUBE}."列"，也可以是 CASE WHEN 这类计算。',
        en: 'Expression without aggregates: usually a column {CUBE}."column", or a calculation such as CASE WHEN.',
      },
    },
    {
      key: "format",
      info: {
        zh: "显示格式：id / link / imageUrl / currency / percent。",
        en: "Display format: id / link / imageUrl / currency / percent.",
      },
    },
    {
      key: "primary_key",
      info: {
        zh: "主键：由数据粒度决定，不能删，SQL 和类型不能改。",
        en: "Primary key: follows the data grain; cannot be deleted, SQL and type cannot change.",
      },
    },
    {
      key: "case",
      info: {
        zh: "按条件取值：when 列表（每项 sql + label），else。",
        en: "Conditional values: a when list (sql + label each) and else.",
      },
    },
    {
      key: "sub_query",
      info: {
        zh: "子查询维度：把别的表的度量当这张表的维度用，要有关联。",
        en: "Subquery dimension: use a measure of another table as a dimension of this one; needs a join.",
      },
    },
    ...COMMON_TAIL,
  ],
};

export function memberParameters(
  kind: "measures" | "dimensions",
  language: HelpLanguage,
): { key: string; info: string }[] {
  return PARAMETERS[kind].map((item) => ({ key: item.key, info: item.info[language] }));
}

export const MEMBER_TYPES: Record<"measures" | "dimensions", string[]> = {
  measures: [
    "count",
    "count_distinct",
    "count_distinct_approx",
    "sum",
    "avg",
    "min",
    "max",
    "number",
    "string",
    "time",
    "boolean",

    "number_agg",
    "rank",
  ],
  dimensions: ["string", "number", "time", "boolean"],
};
export const MEMBER_FORMATS: Record<"measures" | "dimensions", string[]> = {
  measures: ["number", "percent", "currency", "abbr", "accounting"],
  dimensions: ["id", "link", "imageUrl", "currency", "percent"],
};
