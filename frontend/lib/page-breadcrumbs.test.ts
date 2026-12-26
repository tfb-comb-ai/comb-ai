import { describe, expect, it } from "vitest";
import type { ResourceSummary } from "./contracts.gen";
import { buildPageBreadcrumbs } from "./page-breadcrumbs";

const resource = (
  id: string,
  name: string,
  kind: ResourceSummary["kind"],
  parent?: string,
): ResourceSummary => ({
  id,
  name,
  kind,
  space_id: "sales",
  permissions: ["view"],
  platform_required_actions: [],
  parent_kind: parent ? "folder" : null,
  parent_id: parent ?? null,
});
const input = {
  path: "/reports?file=refunds",
  home: "工作台",
  space: "商品销售",
  section: "报表&图表开发",
  sectionHref: "/reports",
  title: "报表 · 售后退款分析",
  resources: [
    resource("sales", "销售经营", "folder"),
    resource("after-sales", "售后分析", "folder", "sales"),
    resource("refunds", "售后退款分析", "report", "after-sales"),
  ],
};

describe("页面面包屑", () => {
  it("显示当前文件的完整父级目录，链接返回当前模块的目录", () => {
    expect(buildPageBreadcrumbs(input)).toEqual([
      { label: "工作台", href: "/" },
      { label: "商品销售" },
      { label: "报表&图表开发", href: "/reports" },
      { label: "销售经营", href: "/reports?folder=sales" },
      { label: "售后分析", href: "/reports?folder=after-sales" },
      { label: "售后退款分析" },
    ]);
  });

  it("目录页以当前文件夹结束，而不是重复显示模块名称", () => {
    expect(buildPageBreadcrumbs({ ...input, path: "/reports?folder=after-sales" }).at(-1)).toEqual({
      label: "售后分析",
      href: "/reports?folder=after-sales",
    });
  });

  it("不可读取的父级以及异常循环不会导致崩溃或无限路径", () => {
    const cyclic = [resource("a", "目录A", "folder", "b"), resource("b", "目录B", "folder", "a")];
    expect(
      buildPageBreadcrumbs({ ...input, path: "/reports?folder=a", resources: cyclic }),
    ).toHaveLength(5);
    expect(buildPageBreadcrumbs({ ...input, resources: [] }).at(-1)).toEqual({
      label: "售后退款分析",
    });
  });

  it("从数据资源版本建立模型沿用数据资源的目录，并显示新模型标题", () => {
    const items = buildPageBreadcrumbs({
      ...input,
      path: "/models/edit?collection=monthly&definition_revision=2",
      section: "数据工程",
      sectionHref: "/data-factory",
      title: "语义模型 · 新建模型",
      resources: [...input.resources, resource("monthly", "月度销售", "collection", "sales")],
    });
    expect(items.slice(-2)).toEqual([
      { label: "销售经营", href: "/data-factory?folder=sales" },
      { label: "新建模型" },
    ]);
  });

  it("无类型前缀的详情标题保留名称中的分隔符", () => {
    for (const path of [
      "/explore?explore=sales",
      "/workflows/runs?run=monthly",
      "/graphic-walker?file=sales",
      "/perspective?file=sales",
    ]) {
      expect(
        buildPageBreadcrumbs({ ...input, path, title: "销售 · 交易明细", resources: [] }).at(-1),
      ).toEqual({ label: "销售 · 交易明细" });
    }
  });

  it("应用内已选取的视图切换为浏览器模式时保留当前视图名称", () => {
    expect(
      buildPageBreadcrumbs({
        ...input,
        path: "/explore",
        section: "取数",
        sectionHref: "/explore",
        title: "商品销售明细",
        resources: [],
      }).at(-1),
    ).toEqual({ label: "商品销售明细" });
  });
});
