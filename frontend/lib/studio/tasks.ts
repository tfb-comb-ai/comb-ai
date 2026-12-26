




import { gt } from "@/lib/page-gallery/text";

export type ExploreTask = {
  id: string;

  model: string;
  title: () => string;
  prompt: () => string;
  tag?: { kind: "style" | "analysis"; id: string };
};

const SALES = "演示 · 商品销售与退款";
const VALUATION = "演示 · 估值分析";
const TRADE = "演示 · 交易分析";
const NAV = "演示 · 组合净值";

export const EXPLORE_TASKS: ExploreTask[] = [
  {
    id: "sales-monthly",
    model: SALES,
    title: gt.taskSalesTitle,
    prompt: () => gt.taskSalesPrompt(SALES),
    tag: { kind: "style", id: "business-blue" },
  },
  {
    id: "refund",
    model: SALES,
    title: gt.taskRefundTitle,
    prompt: () => gt.taskRefundPrompt(SALES),
  },
  {
    id: "supplier-pareto",
    model: SALES,
    title: gt.taskSupplierTitle,
    prompt: () => gt.taskSupplierPrompt(SALES),
  },
  {
    id: "sales-growth",
    model: SALES,
    title: gt.taskGrowthTitle,
    prompt: () => gt.taskGrowthPrompt(SALES),
  },
  {
    id: "valuation-pnl",
    model: VALUATION,
    title: gt.taskPnlTitle,
    prompt: () => gt.taskPnlPrompt(VALUATION),
    tag: { kind: "style", id: "ink-copper" },
  },
  {
    id: "issuer-geo",
    model: VALUATION,
    title: gt.taskGeoTitle,
    prompt: () => gt.taskGeoPrompt(VALUATION),
  },
  {
    id: "counterparty-fee",
    model: TRADE,
    title: gt.taskFeeTitle,
    prompt: () => gt.taskFeePrompt(TRADE),
  },
  {
    id: "nav-trend",
    model: NAV,
    title: gt.taskNavTitle,
    prompt: () => gt.taskNavPrompt(NAV),
    tag: { kind: "style", id: "dark-board" },
  },
];
