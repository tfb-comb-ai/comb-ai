import { describe, expect, it } from "vitest";
import { isBusinessDetailHref, pageOpeningSignalKey, withPageSpace } from "./page-opening";

describe("页面打开偏好导航边界", () => {
  it("只有业务详情进入新窗口，主导航和目录继续在当前页面", () => {
    for (const href of [
      "/reports?file=chart-1",
      "/reports?sharedFile=shared-1",
      "/models/edit?id=sales",
      "/models/edit?collection=monthly&definition_revision=2",
      "/workflows/edit?id=orders",
      "/workflows/runs?run=run-1",
      "/admin/datasets/edit?id=orders",
      "/admin/collections/edit?id=monthly",
      "/explore?model=sales&view=orders",
      "/explore?explore=sales_orders&handoff=state-1",
    ])
      expect(isBusinessDetailHref(href), href).toBe(true);
    for (const href of [
      "/",
      "/reports",
      "/reports?folder=refunds",
      "/data-factory?kind=model",
      "/workflows?folder=orders",
      "/workflows/runs",
      "/explore",
      "/settings?scope=account",
      "https://example.com/reports?file=chart-1",
      "//example.com/reports?file=chart-1",
      "javascript:alert(1)",
    ])
      expect(isBusinessDetailHref(href), href).toBe(false);
  });

  it("新窗口保留显式目标空间，否则携带当前空间，并保留查询参数和锚点", () => {
    expect(withPageSpace("/reports?file=a&published=1#chart", "sales")).toBe(
      "/reports?file=a&published=1&space=sales#chart",
    );
    expect(withPageSpace("/reports?file=a&space=finance", "sales")).toBe(
      "/reports?file=a&space=finance",
    );
    expect(withPageSpace("/models/edit?id=model-1", null)).toBe("/models/edit?id=model-1");
  });

  it("跨窗口通知按租户和用户区分", () => {
    expect(pageOpeningSignalKey(JSON.stringify(["tenant-a", "alice"]))).not.toBe(
      pageOpeningSignalKey(JSON.stringify(["tenant-a", "bob"])),
    );
    expect(pageOpeningSignalKey(JSON.stringify(["tenant-a", "alice"]))).not.toBe(
      pageOpeningSignalKey(JSON.stringify(["tenant-b", "alice"])),
    );
  });
});
