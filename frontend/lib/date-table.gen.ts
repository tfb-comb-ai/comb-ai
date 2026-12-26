/* 由后端契约自动生成，请勿手改。重新生成：make sync-types */

/** 自然日历表（date_table）各粒度输出的列；新建日期表时预填成列声明。 */
export type DateTableGrain = "day" | "month" | "quarter" | "year";
export type DateTableColumnSpec = {
  column: string;
  type: "string" | "integer" | "boolean" | "date";
  label: string;
  description: string;
};
export const DATE_TABLE_COLUMNS: Record<DateTableGrain, DateTableColumnSpec[]> = {
  "day": [
    {
      "column": "date_key",
      "type": "date",
      "label": "日期",
      "description": "这一行对应的日期（按粒度取当天、当月 / 季 / 年的第一天）"
    },
    {
      "column": "year",
      "type": "integer",
      "label": "年",
      "description": "年份，如 2026"
    },
    {
      "column": "quarter",
      "type": "integer",
      "label": "季度",
      "description": "季度序号 1–4（要“2026Q3”这样的值用年季度）"
    },
    {
      "column": "month",
      "type": "integer",
      "label": "月",
      "description": "月份 1–12"
    },
    {
      "column": "day",
      "type": "integer",
      "label": "日",
      "description": "当月的第几天"
    },
    {
      "column": "year_quarter",
      "type": "string",
      "label": "年季度",
      "description": "年份加季度，如 2026Q3，可直接排序、分组"
    },
    {
      "column": "year_month",
      "type": "string",
      "label": "年月",
      "description": "年份加月份，如 2026-07，可直接排序、分组"
    },
    {
      "column": "week_of_year",
      "type": "integer",
      "label": "周序号",
      "description": "ISO 周序号 1–53（周一为一周的第一天）"
    },
    {
      "column": "year_week",
      "type": "string",
      "label": "年周",
      "description": "ISO 年份加周序号，如 2026-W29，可直接排序、分组"
    },
    {
      "column": "weekday",
      "type": "integer",
      "label": "星期",
      "description": "星期几：1 = 周一 … 7 = 周日"
    },
    {
      "column": "is_weekend",
      "type": "boolean",
      "label": "是否周末",
      "description": "周六、周日为 true"
    },
    {
      "column": "week_start",
      "type": "date",
      "label": "周开始日",
      "description": "这一周的周一"
    },
    {
      "column": "week_end",
      "type": "date",
      "label": "周结束日",
      "description": "这一周的周日"
    },
    {
      "column": "month_start",
      "type": "date",
      "label": "月开始日",
      "description": "当月第一天"
    },
    {
      "column": "month_end",
      "type": "date",
      "label": "月结束日",
      "description": "当月最后一天"
    },
    {
      "column": "quarter_start",
      "type": "date",
      "label": "季开始日",
      "description": "当季第一天"
    },
    {
      "column": "quarter_end",
      "type": "date",
      "label": "季结束日",
      "description": "当季最后一天"
    },
    {
      "column": "year_start",
      "type": "date",
      "label": "年开始日",
      "description": "当年第一天（1 月 1 日）"
    },
    {
      "column": "year_end",
      "type": "date",
      "label": "年结束日",
      "description": "当年最后一天（12 月 31 日）"
    }
  ],
  "month": [
    {
      "column": "date_key",
      "type": "date",
      "label": "日期",
      "description": "这一行对应的日期（按粒度取当天、当月 / 季 / 年的第一天）"
    },
    {
      "column": "year",
      "type": "integer",
      "label": "年",
      "description": "年份，如 2026"
    },
    {
      "column": "quarter",
      "type": "integer",
      "label": "季度",
      "description": "季度序号 1–4（要“2026Q3”这样的值用年季度）"
    },
    {
      "column": "month",
      "type": "integer",
      "label": "月",
      "description": "月份 1–12"
    },
    {
      "column": "day",
      "type": "integer",
      "label": "日",
      "description": "当月的第几天"
    },
    {
      "column": "year_quarter",
      "type": "string",
      "label": "年季度",
      "description": "年份加季度，如 2026Q3，可直接排序、分组"
    },
    {
      "column": "year_month",
      "type": "string",
      "label": "年月",
      "description": "年份加月份，如 2026-07，可直接排序、分组"
    },
    {
      "column": "month_start",
      "type": "date",
      "label": "月开始日",
      "description": "当月第一天"
    },
    {
      "column": "month_end",
      "type": "date",
      "label": "月结束日",
      "description": "当月最后一天"
    },
    {
      "column": "quarter_start",
      "type": "date",
      "label": "季开始日",
      "description": "当季第一天"
    },
    {
      "column": "quarter_end",
      "type": "date",
      "label": "季结束日",
      "description": "当季最后一天"
    },
    {
      "column": "year_start",
      "type": "date",
      "label": "年开始日",
      "description": "当年第一天（1 月 1 日）"
    },
    {
      "column": "year_end",
      "type": "date",
      "label": "年结束日",
      "description": "当年最后一天（12 月 31 日）"
    }
  ],
  "quarter": [
    {
      "column": "date_key",
      "type": "date",
      "label": "日期",
      "description": "这一行对应的日期（按粒度取当天、当月 / 季 / 年的第一天）"
    },
    {
      "column": "year",
      "type": "integer",
      "label": "年",
      "description": "年份，如 2026"
    },
    {
      "column": "quarter",
      "type": "integer",
      "label": "季度",
      "description": "季度序号 1–4（要“2026Q3”这样的值用年季度）"
    },
    {
      "column": "month",
      "type": "integer",
      "label": "月",
      "description": "月份 1–12"
    },
    {
      "column": "day",
      "type": "integer",
      "label": "日",
      "description": "当月的第几天"
    },
    {
      "column": "year_quarter",
      "type": "string",
      "label": "年季度",
      "description": "年份加季度，如 2026Q3，可直接排序、分组"
    },
    {
      "column": "quarter_start",
      "type": "date",
      "label": "季开始日",
      "description": "当季第一天"
    },
    {
      "column": "quarter_end",
      "type": "date",
      "label": "季结束日",
      "description": "当季最后一天"
    },
    {
      "column": "year_start",
      "type": "date",
      "label": "年开始日",
      "description": "当年第一天（1 月 1 日）"
    },
    {
      "column": "year_end",
      "type": "date",
      "label": "年结束日",
      "description": "当年最后一天（12 月 31 日）"
    }
  ],
  "year": [
    {
      "column": "date_key",
      "type": "date",
      "label": "日期",
      "description": "这一行对应的日期（按粒度取当天、当月 / 季 / 年的第一天）"
    },
    {
      "column": "year",
      "type": "integer",
      "label": "年",
      "description": "年份，如 2026"
    },
    {
      "column": "quarter",
      "type": "integer",
      "label": "季度",
      "description": "季度序号 1–4（要“2026Q3”这样的值用年季度）"
    },
    {
      "column": "month",
      "type": "integer",
      "label": "月",
      "description": "月份 1–12"
    },
    {
      "column": "day",
      "type": "integer",
      "label": "日",
      "description": "当月的第几天"
    },
    {
      "column": "year_start",
      "type": "date",
      "label": "年开始日",
      "description": "当年第一天（1 月 1 日）"
    },
    {
      "column": "year_end",
      "type": "date",
      "label": "年结束日",
      "description": "当年最后一天（12 月 31 日）"
    }
  ]
};
