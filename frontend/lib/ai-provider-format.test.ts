import { describe, expect, it } from "vitest";

import { presetUrl } from "./ai-provider-format";

describe("presetUrl", () => {
  const deepseek = {
    base_url: "https://api.deepseek.com/v1",
    api_format: "openai_chat" as const,
    anthropic_base_url: "https://api.deepseek.com/anthropic",
  };

  it("切到 Claude 协议带出这家的 Claude 协议地址，切回来带回 OpenAI 地址", () => {
    expect(presetUrl(deepseek, "anthropic")).toBe("https://api.deepseek.com/anthropic");
    expect(presetUrl(deepseek, "openai_chat")).toBe("https://api.deepseek.com/v1");
  });

  it("没有对应协议地址的预设给空串（不乱填）", () => {
    expect(presetUrl({ base_url: "https://api.openai.com/v1" }, "anthropic")).toBe("");
    const official = { base_url: "https://api.anthropic.com", api_format: "anthropic" as const };
    expect(presetUrl(official, "anthropic")).toBe("https://api.anthropic.com");
    expect(presetUrl(official, "openai_chat")).toBe("");
    expect(presetUrl(undefined, "anthropic")).toBe("");
  });
});
