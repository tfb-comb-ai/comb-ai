import { describe, expect, it, vi } from "vitest";

import { createQueue, drainsAfter } from "./queue";

describe("排队消息", () => {
  it("忙锁拒绝的提问放回队首，先于生成期间新增的提问发送", () => {
    const q = createQueue();
    q.push("后续提问");
    q.prepend("第一次提问");
    expect(q.take()?.text).toBe("第一次提问");
    expect(q.take()?.text).toBe("后续提问");
  });
  it("先进先出；空白不入队", () => {
    const q = createQueue();
    q.push("甲");
    q.push("   ");
    q.push("乙");
    expect(q.items().map((i) => i.text)).toEqual(["甲", "乙"]);
    expect(q.take()?.text).toBe("甲");
    expect(q.take()?.text).toBe("乙");
    expect(q.take()).toBeUndefined();
  });

  it("每一条有自己的 id，按 id 移除", () => {
    const q = createQueue();
    const a = q.push("甲")!;
    const b = q.push("甲")!;
    expect(a.id).not.toBe(b.id);
    q.remove(a.id);
    expect(q.items().map((i) => i.id)).toEqual([b.id]);
  });

  it("popLast 取回最后一条的文字（↑ 取回编辑），空队列没有", () => {
    const q = createQueue();
    expect(q.popLast()).toBeUndefined();
    q.push("甲");
    q.push("乙");
    expect(q.popLast()).toEqual({ text: "乙", attachments: [] });
    expect(q.items().map((i) => i.text)).toEqual(["甲"]);
  });

  it("快照只在变化时换引用，变化时通知订阅者", () => {
    const q = createQueue();
    const seen = vi.fn();
    const off = q.subscribe(seen);
    const empty = q.items();
    q.take();
    expect(q.items()).toBe(empty);
    expect(seen).not.toHaveBeenCalled();
    q.push("甲");
    expect(q.items()).not.toBe(empty);
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    q.push("乙");
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe("这一轮结束后要不要自动发队首", () => {
  it("正常结束才发；出错、被停止、断线都保留队列不自动发", () => {
    expect(drainsAfter({})).toBe(true);
    expect(drainsAfter({ isError: true })).toBe(false);
    expect(drainsAfter({ isAbort: true })).toBe(false);
    expect(drainsAfter({ isDisconnect: true })).toBe(false);
  });
  it("额度用完被拒（没有 error 事件、finishReason 是 error）：不把排队的消息一条条送去被拒", () => {
    expect(drainsAfter({ finishReason: "error" })).toBe(false);
    expect(drainsAfter({ finishReason: "stop" })).toBe(true);
  });
});

describe("带附件的排队消息", () => {
  const ref = {
    id: "a1",
    name: "表.xlsx",
    mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 10,
    kind: "document" as const,
    source: "upload" as const,
  };
  it("只有附件、没有文字也能排队；附件跟着这一条走（发出、放回队首、↑ 取回）", () => {
    const q = createQueue();
    q.push("   ");
    q.push("", [ref]);
    expect(q.items().map((i) => i.attachments)).toEqual([[ref]]);
    q.prepend("先发", [ref]);
    expect(q.take()).toMatchObject({ text: "先发", attachments: [ref] });
    expect(q.popLast()).toEqual({ text: "", attachments: [ref] });
  });
});
