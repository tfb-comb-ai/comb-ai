import { describe, expect, it } from "vitest";
import {
  dashboardPath,
  explorerInitialPath,
  explorerPath,
  hostHref,
  savedChartPath,
  toHostUrl,
} from "./routing";

describe("routing", () => {
  it("宿主参数 → Lightdash 路径", () => {
    expect(explorerPath("s1")).toBe("/projects/s1/tables");
    expect(explorerPath("s1", "valuation", "asset_view")).toBe(
      "/projects/s1/tables/valuation__asset_view",
    );
    expect(savedChartPath("s1", "f1")).toBe("/projects/s1/saved/f1/view");
  });
  it("Lightdash 路径 → 宿主地址：保存后打开的图表换成报表目录地址，其余留在外壳内", () => {
    expect(toHostUrl("/projects/s1/saved/f1")).toBe("/reports?file=f1");
    expect(toHostUrl("/projects/s1/saved/f1/edit")).toBe("/reports?file=f1");
    expect(toHostUrl("/projects/s1/tables/valuation__asset_view")).toBeNull();
  });

  it("看板（1c）：报表目录打开看板 ↔ 上游看板路径，查看 / 编辑 / 页签都回同一个文件；删除后回目录", () => {
    expect(dashboardPath("s1", "d1")).toBe("/projects/s1/dashboards/d1/view");
    expect(toHostUrl("/projects/s1/dashboards/d1")).toBe("/reports?file=d1");
    expect(toHostUrl("/projects/s1/dashboards/d1/view")).toBe("/reports?file=d1");
    expect(toHostUrl("/projects/s1/dashboards/d1/edit")).toBe("/reports?file=d1");
    expect(toHostUrl("/projects/s1/dashboards/d1/edit/tabs/t1")).toBe("/reports?file=d1");
    expect(toHostUrl("/projects/s1/dashboards")).toBe("/reports");

    expect(toHostUrl("/projects/s1/dashboards/d1/history")).toBeNull();
    expect(toHostUrl("/projects/s1/saved/f1/history")).toBeNull();
  });

  it("上游跳到外壳没接的地方：删除后回首页、面包屑点文件夹，换成报表目录（1a-2 终审 I2）", () => {
    expect(toHostUrl("/")).toBe("/reports");
    expect(toHostUrl("/projects/s1/spaces/root")).toBe("/reports");
    expect(toHostUrl("/projects/s1/spaces/folder1")).toBe("/reports?folder=folder1");
    expect(toHostUrl("/projects/s1/home")).toBe("/reports");
  });

  it("真 <a href>（图块上的 View chart，新标签页打开）：内部地址换成报表目录地址，其余不动", () => {
    expect(hostHref("/projects/s1/saved/f1")).toBe("/reports?file=f1");
    expect(hostHref("/projects/s1/saved/f1/view?x=1")).toBe("/reports?file=f1");
    expect(hostHref("/projects/s1/saved/f1/")).toBe("/reports?file=f1");
    expect(hostHref("/reports?file=f1")).toBeNull();
    expect(hostHref("https://example.com/projects/s1/saved/f1")).toBeNull();
    expect(hostHref("/projects/s1/tables/valuation__asset_view")).toBeNull();
  });

  it("取数页的初始路径：?model=&view= 或 ?explore=；带交接的查询串时拼在后面（上游据此还原图表状态）", () => {
    expect(explorerInitialPath("s1", { model: "valuation", view: "asset_view" })).toBe(
      "/projects/s1/tables/valuation__asset_view",
    );
    expect(explorerInitialPath("s1", { explore: "valuation__asset_view" })).toBe(
      "/projects/s1/tables/valuation__asset_view",
    );
    expect(explorerInitialPath("s1", {})).toBe("/projects/s1/tables");
    expect(
      explorerInitialPath("s1", {
        explore: "valuation__asset_view",
        search: "create_saved_chart_version=%7B%7D&isExploreFromHere=true",
      }),
    ).toBe(
      "/projects/s1/tables/valuation__asset_view?create_saved_chart_version=%7B%7D&isExploreFromHere=true",
    );

    expect(explorerInitialPath("s1", { search: "a=b" })).toBe("/projects/s1/tables");
    expect(explorerInitialPath("s1", { explore: "a__b", search: "" })).toBe(
      "/projects/s1/tables/a__b",
    );
  });
});
