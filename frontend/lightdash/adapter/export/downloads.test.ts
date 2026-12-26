import { describe, expect, it } from "vitest";

import { exportFileName } from "./downloads";

describe("上游导出进下载中心时的文件名", () => {
  it("按文件类型补扩展名：上游图片导出只给图表名，后端按扩展名定格式", () => {
    expect(exportFileName("销售趋势", "image/png")).toBe("销售趋势.png");
    expect(exportFileName("销售趋势", "application/pdf")).toBe("销售趋势.pdf");
    expect(exportFileName("看板-2026-10-09", "application/zip")).toBe("看板-2026-10-09.zip");
  });

  it("已经带了扩展名、或认不出类型的不动", () => {
    expect(exportFileName("results_2026-10-09.csv", "text/csv;charset=utf-8")).toBe(
      "results_2026-10-09.csv",
    );
    expect(exportFileName("chart", "")).toBe("chart");
  });
});
