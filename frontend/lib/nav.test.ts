import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { NAV, activeHref, findNav, isActive, isFullBleed, navFor } from "./nav";

const ALL_ITEMS = NAV.flatMap((section) => section.items);

describe("isActive", () => {
  it("根路径必须精确匹配，否则它会匹配所有页面", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/", "/metrics")).toBe(false);
  });

  it("其余路径按前缀匹配，子路由也算命中", () => {
    expect(isActive("/admin/sources", "/admin/sources")).toBe(true);
    expect(isActive("/admin/sources", "/admin/sources/edit")).toBe(true);
    expect(isActive("/admin/sources", "/admin/runs")).toBe(false);
  });

  it("planned 项没有 href，永远不算命中", () => {
    expect(isActive(undefined, "/")).toBe(false);
  });
});

describe("navFor：角色裁剪", () => {
  it("管理员看到全部分区", () => {
    expect(navFor("admin").map((s) => s.key)).toEqual([

      "portal",
      "studio",
      "analysis",
      "data",
      "operations",
      "settings",
    ]);
  });

  it("查看者只看到不需要管理员的分区", () => {

    expect(navFor("viewer").map((s) => s.key)).toEqual([
      "portal",
      "studio",
      "analysis",
      "settings",
    ]);
  });

  it("未登录/角色未知按查看者处理，不泄露管理入口", () => {
    expect(navFor(undefined).map((s) => s.key)).toEqual([
      "portal",
      "studio",
      "analysis",
      "settings",
    ]);
  });

  it("普通用户也可以进入统一设置中心", () => {
    expect(
      navFor("viewer")
        .flatMap((s) => s.items)
        .find((i) => i.key === "settings"),
    ).toMatchObject({ href: "/settings", status: "ready" });
  });

  it("查看者拿不到任何 admin 项", () => {
    const leaked = navFor("viewer")
      .flatMap((section) => section.items)
      .filter((item) => item.admin);
    expect(leaked).toEqual([]);
  });

  it("planned 项对查看者仍然保留——它是路线图信号，不是权限", () => {
    const analysis = navFor("viewer").find((section) => section.label === "分析取数");
    expect(analysis?.items.map((item) => item.key)).toEqual([
      "home",
      "explore",
      "report-library",
      "metrics",
      "ai",

      "connect-ai",
      "docs",

      "downloads",
    ]);
  });
});

describe("navFor：上传页按空间权限（上传下放到空间权限）", () => {
  const keys = (role: string | undefined, caps: string[]) =>
    navFor(role, caps)
      .flatMap((s) => s.items)
      .map((i) => i.key);
  it("有「新建表资产」的普通成员看得到上传", () => {
    expect(keys("viewer", ["tables.create"])).toContain("upload");
  });
  it("只能查看表资产的看不到上传", () => {
    expect(keys("viewer", ["tables.view"])).not.toContain("upload");
  });
  it("管理员照旧看得到", () => {
    expect(keys("admin", [])).toContain("upload");
  });
});

describe("findNav", () => {
  it("能定位到分区与叶子", () => {
    expect(findNav("/admin/storage")?.item.key).toBe("settings");
    expect(findNav("/admin/storage")?.section.key).toBe("settings");
  });

  it("认不出的路径返回 null，由外壳兜底", () => {
    expect(findNav("/nowhere")).toBeNull();
  });
});

describe("导航数据自身的约束", () => {
  it("业务导航只保留一个统一设置入口，配置分类在独立设置中心内", () => {
    const settings = ALL_ITEMS.filter((item) => item.key === "settings");
    expect(settings).toHaveLength(1);
    expect(settings[0].href).toBe("/settings");
    expect(
      ALL_ITEMS.some((item) =>
        ["connections", "scripts", "capabilities", "profile", "spaces", "variables"].includes(
          item.key,
        ),
      ),
    ).toBe(false);
  });
  it("旧配置深链接在统一设置入口下高亮", () => {
    expect(findNav("/settings/cube-inspector")?.item.key).toBe("settings");
    expect(findNav("/settings/outbound")?.item.key).toBe("settings");
  });

  it("取数页是 Lightdash Explorer，自带头部占满一屏", () => {
    expect(isFullBleed("/explore")).toBe(true);
  });

  it("AI 工作台自带头部占满一屏", () => {
    expect(isFullBleed("/")).toBe(true);
    expect(findNav("/")?.item.key).toBe("studio");
    expect(findNav("/workbench")?.item.key).toBe("home");
  });

  it("key 不重复", () => {
    const keys = ALL_ITEMS.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("ready 项必须有 href，planned 项必须没有", () => {
    for (const item of ALL_ITEMS) {
      if (item.status === "ready") expect(item.href, `${item.key} 缺少 href`).toBeTruthy();
      else expect(item.href, `${item.key} 是 planned 却给了 href`).toBeUndefined();
    }
  });

  it("planned 项必须写清楚将来做什么——置灰而不解释最让人困惑", () => {
    for (const item of ALL_ITEMS.filter((i) => i.status === "planned")) {
      expect(item.note, `${item.key} 缺少 note`).toBeTruthy();
    }
  });





  it("每个 ready 项的 href 都对应真实存在的路由文件", () => {
    const appDir = resolve(__dirname, "../app/(app)");
    for (const item of ALL_ITEMS.filter((i) => i.status === "ready")) {

      const path = item.href!.split("?")[0];
      const segment = path === "/" ? "" : path;
      const page = resolve(appDir, `.${segment}/page.tsx`);
      expect(existsSync(page), `${item.href} 没有对应的 ${page}`).toBe(true);
    }
  });
});

describe("activeHref：只高亮最具体的一条", () => {
  it("子路由不会把父叶子一起点亮", () => {
    expect(activeHref("/workflows/runs")).toBe("/workflows/runs");
    expect(activeHref("/workflows")).toBe("/workflows");
  });

  it("没有自己入口的子页面归到父叶子", () => {
    expect(activeHref("/workflows/edit")).toBe("/workflows");
    expect(activeHref("/admin/connections")).toBe("/settings");
  });

  it("按路径段匹配，不会被同前缀的路径误伤", () => {
    expect(isActive("/sql", "/sqlite")).toBe(false);
  });

  it("面包屑跟着最具体的那条走", () => {
    expect(findNav("/workflows/runs")?.item.label).toBe("运行记录");
  });
});

describe("isFullBleed", () => {
  it("工作流编辑器和它的子路径算通屏", () => {
    expect(isFullBleed("/workflows/edit")).toBe(true);
    expect(isFullBleed("/workflows/edit/anything")).toBe(true);
  });

  it("同前缀的兄弟路径不算", () => {


    expect(isFullBleed("/workflows/edits")).toBe(false);
  });

  it("工作流目录与数据工厂同一版式（自带顶栏），运行记录仍是常规页", () => {
    expect(isFullBleed("/workflows")).toBe(true);
    expect(isFullBleed("/workflows/runs")).toBe(false);
  });

  it("常规页面不算——它们要挂 .app-content-area，「居中」才限得住宽度", () => {


    expect(isFullBleed("/admin/connections")).toBe(false);
    expect(isFullBleed("/workbench")).toBe(false);
  });
});

it("数据工厂统一三个入口，详情仍选中数据工厂", () => {
  const items = navFor("admin").flatMap((s) => s.items);
  expect(items.filter((i) => ["datasets", "collections", "models"].includes(i.key))).toEqual([]);
  expect(items.find((i) => i.key === "data-factory")?.label).toBe("数据工厂");
  for (const path of [
    "/admin/datasets/edit",
    "/admin/collections/edit",
    "/admin/upload",
    "/models/edit",
  ])
    expect(activeHref(path)).toBe("/data-factory");
  expect(isFullBleed("/data-factory")).toBe(true);
  expect(isFullBleed("/admin/collections/edit")).toBe(true);


  expect(items.some((i) => i.key === "upload")).toBe(true);
  expect(ALL_ITEMS.some((i) => i.key === "upload")).toBe(true);
});

describe("看板示例已下线", () => {
  it("导航里不再有 /dashboards——Lightdash 看板接管后它只剩一个空壳入口", () => {
    expect(ALL_ITEMS.map((item) => item.href)).not.toContain("/dashboards");
  });

  it("SQL 控制台给当前空间里有「预览数据集」/「运行数据集」的人（数据分析师、数仓开发，2026-11-11）", () => {
    const keys = (caps: string[]) =>
      navFor("viewer", caps).flatMap((section) => section.items.map((item) => item.key));
    expect(keys([])).not.toContain("sql");
    expect(keys(["reports.view"])).not.toContain("sql");
    expect(keys(["datasets.preview"])).toContain("sql");
    expect(keys(["datasets.run"])).toContain("sql");
  });
});
