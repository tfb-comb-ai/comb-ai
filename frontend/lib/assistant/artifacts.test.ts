import { describe, expect, it } from "vitest";
import { artifactFromPart, fileExtension, latestOf } from "./artifacts";

describe("artifactFromPart：write_artifact / edit_artifact 的工具输出", () => {
  const part = (output: unknown, state = "output-available", type = "tool-write_artifact") => ({
    type,
    toolCallId: "t",
    state,
    output,
  });

  it("认出已完成的产物工具部件", () => {
    expect(
      artifactFromPart(part({ artifact_id: "a1", version: 2, kind: "report", title: "区域营收" })),
    ).toEqual({ id: "a1", version: 2, step: 0, kind: "report", title: "区域营收" });
    expect(
      artifactFromPart(
        part(
          { artifact_id: "a1", version: 3, kind: "report", title: "x" },
          "output-available",
          "tool-edit_artifact",
        ),
      )?.version,
    ).toBe(3);

    expect(
      artifactFromPart(part({ artifact_id: "a1", version: 3, step: 2, kind: "html", title: "x" }))
        ?.step,
    ).toBe(2);
  });

  it("还没跑完、输出残缺、别的工具：null", () => {
    expect(artifactFromPart(part(undefined, "input-available"))).toBeNull();
    expect(artifactFromPart(part({ artifact_id: "a1" }))).toBeNull();
    expect(
      artifactFromPart({
        type: "tool-make_chart",
        toolCallId: "t",
        state: "output-available",
        output: {},
      }),
    ).toBeNull();
  });
});

describe("fileExtension / latestOf", () => {
  it("各类产物下载的扩展名", () => {
    expect(fileExtension("report")).toBe("md");
    expect(fileExtension("html")).toBe("html");
    expect(fileExtension("svg")).toBe("svg");
    expect(fileExtension("mermaid")).toBe("mmd");
  });

  it("latestOf 取版本号最大的（不假定数组有序）", () => {
    const versions = [
      { version: 2, content: "b", created_at: "" },
      { version: 3, content: "c", created_at: "" },
      { version: 1, content: "a", created_at: "" },
    ];
    expect(latestOf(versions)?.content).toBe("c");
    expect(latestOf([])).toBeUndefined();
  });
});
