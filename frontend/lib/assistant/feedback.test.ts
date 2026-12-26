import { describe, expect, it } from "vitest";

import type { FeedbackOut } from "@/lib/assistant.gen";

import { REASONS, feedbackClick, feedbackParams } from "./feedback";

const up: FeedbackOut = { rating: "up", reason: null, comment: "", updated_at: "x" };
const down: FeedbackOut = { rating: "down", reason: "slow", comment: "慢", updated_at: "x" };

describe("feedbackClick：点赞 / 点踩按钮按下去会怎样", () => {
  it("没评过：赞直接记下；踩要先填原因（打开面板）", () => {
    expect(feedbackClick(null, "up")).toEqual({ type: "save", body: { rating: "up" } });
    expect(feedbackClick(undefined, "down")).toEqual({ type: "open" });
  });

  it("再点同一个 = 撤回", () => {
    expect(feedbackClick(up, "up")).toEqual({ type: "withdraw" });
    expect(feedbackClick(down, "down")).toEqual({ type: "withdraw" });
  });

  it("踩改成赞：直接覆盖（原因和补充文字由服务端清掉）；赞改成踩：打开面板", () => {
    expect(feedbackClick(down, "up")).toEqual({ type: "save", body: { rating: "up" } });
    expect(feedbackClick(up, "down")).toEqual({ type: "open" });
  });
});

describe("REASONS：原因的顺序与服务端的取值一致", () => {
  it("五个，数不对排第一", () => {
    expect(REASONS).toEqual(["wrong_number", "wrong_definition", "misunderstood", "slow", "other"]);
  });
});

describe("feedbackParams：管理员反馈列表的筛选条件 → 查询串", () => {
  const empty = { rating: "", reason: "", llmModel: "", promptVersion: "" } as const;

  it("什么都没选：只有 limit", () => {
    expect(feedbackParams(empty)).toBe("limit=100");
  });

  it("选了的才带，文字筛选去掉两端空白，空白串不带", () => {
    expect(
      feedbackParams({
        rating: "down",
        reason: "wrong_number",
        llmModel: "  GPT X ",
        promptVersion: "builtin-10.t0.u0",
      }),
    ).toBe(
      "limit=100&rating=down&reason=wrong_number&llm_model=GPT+X&prompt_version=builtin-10.t0.u0",
    );
    expect(feedbackParams({ ...empty, llmModel: "   " })).toBe("limit=100");
  });
});
