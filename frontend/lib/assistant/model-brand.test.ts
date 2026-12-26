import { describe, expect, it } from "vitest";

import { modelBrand, shortModelName } from "./model-brand";

describe("modelBrand", () => {
  it("先按大模型的名字认，聚合服务商下的大模型用它自己的图标", () => {
    expect(modelBrand({ label: "deepseek-ai/DeepSeek-V3", provider: "硅基流动" })?.src).toBe(
      "/model-icons/deepseek-color.svg",
    );
    expect(modelBrand({ label: "GLM-5.3 Flash", provider: "x" })?.src).toContain("zhipu");
    expect(modelBrand({ label: "混元 4" })?.src).toContain("hunyuan");
  });
  it("名字认不出时按服务商；单色图标标出来（深色主题要反色）", () => {
    expect(modelBrand({ label: "内部一号", provider: "OpenAI" })).toEqual({
      src: "/model-icons/openai.svg",
      mono: true,
    });
    expect(modelBrand({ label: "o3-mini" })?.mono).toBe(true);
  });
  it("都认不出就没有图标，不乱配", () => {
    expect(modelBrand({ label: "内部一号", provider: "自建" })).toBeNull();
    expect(modelBrand({ label: "polo3" })).toBeNull();
  });
});

describe("shortModelName", () => {
  it("去掉组织前缀、末尾日期和 :latest", () => {
    expect(shortModelName("deepseek-ai/DeepSeek-V3")).toBe("DeepSeek-V3");
    expect(shortModelName("claude-sonnet-4-5-20250929")).toBe("claude-sonnet-4-5");
    expect(shortModelName("qwen3:latest")).toBe("qwen3");
    expect(shortModelName("混元 4 Preview")).toBe("混元 4 Preview");
  });
});
