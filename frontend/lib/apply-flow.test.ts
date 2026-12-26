import { beforeEach, describe, expect, it, vi } from "vitest";

const confirmDialog = vi.fn();
vi.mock("./confirm", () => ({ confirmDialog: (...args: unknown[]) => confirmDialog(...args) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { ApplyCancelled, requestedDefinition, runApply, runRequest } from "./apply-flow";
import type { CodeApplyRecord } from "./contracts.gen";

const record = { id: "a1", state: "applied", environment_commit: "e" } as CodeApplyRecord;

describe("空间要求报表每次应用都确认", () => {
  beforeEach(() => confirmDialog.mockReset());

  it("没要求：不问，直接应用", async () => {
    const send = vi.fn(async () => record);
    await runApply("s", [], { send });
    expect(confirmDialog).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("要求了：先问；取消就什么都不发", async () => {
    const send = vi.fn(async () => record);
    confirmDialog.mockResolvedValueOnce(false);
    await expect(runApply("s", [], { send, alwaysConfirm: true })).rejects.toBeInstanceOf(
      ApplyCancelled,
    );
    expect(send).not.toHaveBeenCalled();
    confirmDialog.mockResolvedValueOnce(true);
    await runApply("s", [], { send, alwaysConfirm: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("这次保存里已经问过（用在看板上）：不再问一遍", async () => {
    const send = vi.fn(async () => record);
    await runApply("s", [], { send, alwaysConfirm: true, confirmed: true });
    expect(confirmDialog).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("报表提交审批（P2c-6）", () => {
  const pending = (id: string, by: string, code: string, extra = {}) =>
    ({
      id,
      state: "pending_review",
      created_by: by,
      resources: [{ kind: "chart", code, op: "save" }],
      request: { items: [{ kind: "chart", code, op: "save", definition: { v: id } }] },
      ...extra,
    }) as unknown as CodeApplyRecord;

  it("先撤回同一份报表在等的申请，再提交；别的报表的不动", async () => {
    const calls: string[] = [];
    const http = {
      get: async <T>() =>
        [pending("old", "me", "monthly"), pending("other", "me", "weekly")] as unknown as T,
      post: async <T>(path: string) => {
        calls.push(path);
        return { id: "new", state: "pending_review" } as unknown as T;
      },
    };
    const record = await runRequest("s1", [{ kind: "chart", code: "monthly", op: "save" }], {
      http,
    });
    expect(record.id).toBe("new");
    expect(calls).toEqual([
      "/spaces/s1/code/applies/old/withdraw",
      "/spaces/s1/code/apply/request",
    ]);
  });

  it("打开时用我等审批 / 被退回的那份；别人的、没有的是 null", async () => {
    const http = {
      get: async <T>() =>
        [
          pending("theirs", "u2", "monthly"),
          pending("mine", "me", "monthly", {
            state: "returned",
            finished_at: "2026-11-08T00:00:00Z",
          }),
        ] as unknown as T,
      post: async <T>() => ({}) as T,
    };
    const asked = await requestedDefinition("s1", "me", "chart", "monthly", http);
    expect(asked).toMatchObject({ definition: { v: "mine" }, state: "returned" });
    expect(await requestedDefinition("s1", "me", "chart", "weekly", http)).toBeNull();
  });
});
