import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api", () => ({
  API_BASE: "/api/v1",
  api: { post: calls.post },
  ApiError: class extends Error {},
  fetchWithAuth: vi.fn(),
}));

import { evaluate, impactNotice, impactOf } from "./apply";
import type { OfficeProposal } from "./ops";

const proposal: OfficeProposal = {
  summary: "改标题",
  artifactId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  baseVersion: 2,
  format: "docx",
  changes: [{ command: "text.replace", params: { find: "旧", replace: "新" } }],
  sources: {},
  notes: [],
  legacy: false,
};
const ref = { messageId: "m1", callId: "c1", locale: "zh-CN" };
const lost = {
  kind: "tracked_change",
  where: "正文",
  text: "2 处修订记录",
  before: 2,
  after: 0,
};

beforeEach(() => calls.post.mockReset());

describe("试执行核对出来的丢失 / 问题：批准前写明", () => {
  it("ready 的结果带上 problems / lost / warnings / fidelity", async () => {
    calls.post.mockResolvedValue({
      status: "ready",
      latest_version: 2,
      output: ["ok"],
      fidelity: "lossy",
      lost: [lost],
      warnings: ["tracked changes dropped"],
      problems: ["存出的新一版里丢了：2 处修订记录"],
    });
    const verdict = await evaluate("s1", proposal, ref);
    expect(verdict.status).toBe("ready");
    if (verdict.status !== "ready") return;
    expect(verdict.impact).toEqual({
      fidelity: "lossy",
      lost: [lost],
      warnings: ["tracked changes dropped"],
      problems: ["存出的新一版里丢了：2 处修订记录"],
    });
  });

  it("老的助手服务没有这几项：当作干净的，什么都不写", async () => {
    calls.post.mockResolvedValue({ status: "ready", latest_version: 2, output: [] });
    const verdict = await evaluate("s1", proposal, ref);
    expect(verdict.status === "ready" && impactNotice(verdict.impact)).toEqual({
      tone: null,
      lossy: false,
      items: [],
    });
  });

  it("丢内容：醒目提醒，列服务端写好的 problems（不再重复列 lost / warnings）", () => {
    const impact = impactOf({
      fidelity: "lossy",
      lost: [lost],
      warnings: ["w"],
      problems: ["存出的新一版里丢了：2 处修订记录", "命令行提示（原文）：「w」"],
    });
    expect(impactNotice(impact)).toEqual({
      tone: "warn",
      lossy: true,
      items: ["存出的新一版里丢了：2 处修订记录", "命令行提示（原文）：「w」"],
    });
  });

  it("丢内容但没有 problems：用 lost / warnings 自己拼", () => {
    expect(impactNotice(impactOf({ fidelity: "lossy", lost: [lost], warnings: ["w"] }))).toEqual({
      tone: "warn",
      lossy: true,
      items: ["正文：2 处修订记录", "w"],
    });
  });

  it("没丢内容、但有问题（新算出的公式错误值）：同样醒目提醒", () => {
    expect(
      impactNotice(impactOf({ fidelity: "clean", problems: ["Sheet1!C2 算出 #DIV/0!"] })),
    ).toEqual({ tone: "warn", lossy: false, items: ["Sheet1!C2 算出 #DIV/0!"] });
  });

  it("没核对成、也没别的问题：一行淡字", () => {
    expect(impactNotice(impactOf({ fidelity: "unchecked" })).tone).toBe("muted");
    expect(impactNotice(impactOf({ fidelity: "clean" })).tone).toBeNull();
  });
});
