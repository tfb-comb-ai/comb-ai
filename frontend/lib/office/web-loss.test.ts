import { describe, expect, it } from "vitest";

import { UNCHECKED, webLoss } from "./web-loss";

const none = { dropped: [], warnings: [] };

describe("webLoss：Web 版留不住的内容要不要拦自动保存", () => {
  it("docx 扫到 SmartArt：拦，列出它", () => {
    const out = webLoss(
      "docx",
      [{ feature: "smartart", parts: ["word/diagrams/data1.xml"] }],
      none,
    );
    expect(out.gate).toBe(true);
    expect(out.features).toContain("smartart");
  });

  it("xlsx 扫到同样的东西：只提示不拦（xlsx 在原包上打补丁，认不出的部分原样留着）", () => {
    const out = webLoss("xlsx", [{ feature: "smartart", parts: ["x"] }], none);
    expect(out.gate).toBe(false);
    expect(out.features).toEqual(["smartart"]);
  });

  it("xlsx 转换器报了 dropped 也不拦（东西还在原包里），也不算 Web 版留不住的", () => {
    const out = webLoss("xlsx", [], { dropped: [{ feature: "Pivot tables" }], warnings: [] });
    expect(out).toEqual({ gate: false, features: [] });
  });

  it("pptx 转换器报了 dropped：拦", () => {
    const out = webLoss("pptx", [], { dropped: [{ feature: "f" }], warnings: [] });
    expect(out.gate).toBe(true);
    expect(out.features).toEqual(["f"]);
  });

  it("扫描和转换器报的同一种只列一次，扫描的在前", () => {
    const out = webLoss("docx", [{ feature: "revisions", parts: ["a"] }], {
      dropped: [{ feature: "revisions" }, { feature: "Footnotes" }],
      warnings: [{ feature: "only a warning" }],
    });
    expect(out.features).toEqual(["revisions", "Footnotes"]);
  });

  it("都没有：不拦、没有可说的", () => {
    expect(webLoss("docx", [], none)).toEqual({ gate: false, features: [] });
    expect(webLoss("md", [], none)).toEqual({ gate: false, features: [] });
  });

  it("扫描本身失败（hits = null）：docx / pptx 按“有”处理——拦，写明没能检查；转换器报的照样列", () => {
    expect(webLoss("docx", null, none)).toEqual({ gate: true, features: [UNCHECKED] });
    expect(webLoss("pptx", null, { dropped: [{ feature: "f" }], warnings: [] })).toEqual({
      gate: true,
      features: [UNCHECKED, "f"],
    });
  });

  it("扫描失败的 xlsx 不拦，也没有可说的（认不出的部分原样留在包里）", () => {
    expect(webLoss("xlsx", null, none)).toEqual({ gate: false, features: [] });
  });
});
