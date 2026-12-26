import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import {
  sameDefinition,
  StashWriter,
  stashPreviewKey,
  stashSynced,
  syncStashForPreview,
} from "./code-stash";
import type { CodeStash } from "./contracts.gen";

const stash = (revision: number, definition: unknown = {}): CodeStash => ({
  kind: "model",
  code: "fin",
  definition: definition as CodeStash["definition"],
  base: {},
  revision,
  updated_at: `2026-11-04T10:3${revision}:00Z`,
});

describe("编辑暂存：去抖、版本号、冲突、未同步", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("停 1.5 秒才写，连着改只写最后一份；带上次写成的版本号", async () => {
    const put = vi.fn(async (body: { expected_revision: number | null }) =>
      stash((body.expected_revision ?? 0) + 1),
    );
    const writer = new StashWriter(put, null);
    writer.schedule({ v: 1 }, {});
    writer.schedule({ v: 2 }, {});
    expect(writer.status.kind).toBe("pending");
    await vi.advanceTimersByTimeAsync(1400);
    expect(put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toMatchObject({ definition: { v: 2 }, expected_revision: null });
    expect(writer.status).toEqual({ kind: "saved", at: "2026-11-04T10:31:00Z" });
    writer.schedule({ v: 3 }, {});
    await vi.advanceTimersByTimeAsync(1500);
    expect(put.mock.calls[1][0]).toMatchObject({ expected_revision: 1 });
  });

  it("已有暂存：从它的版本号接着写，一打开就显示“已暂存”", async () => {
    const put = vi.fn(async (_body: unknown) => stash(4));
    const writer = new StashWriter(put, stash(3));
    expect(writer.status.kind).toBe("saved");
    writer.schedule({ v: 1 }, {});
    await writer.flush();
    expect(put.mock.calls[0][0]).toMatchObject({ expected_revision: 3 });
  });

  it("另一个标签页先写过：不覆盖、停下自动写，选“用这里的”才带着服务端的版本号写上去", async () => {
    const theirs = stash(5, { v: "别处" });
    const put = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError("STASH_CONFLICT", "这份修改在另一个标签页里变了", 409, null, null, {
          stash: theirs,
        }),
      )
      .mockResolvedValueOnce(stash(6));
    const writer = new StashWriter(put, stash(3));
    writer.schedule({ v: "这里" }, {});
    await writer.flush();
    expect(writer.status).toEqual({ kind: "conflict", theirs });
    writer.schedule({ v: "再改" }, {});
    await vi.advanceTimersByTimeAsync(3000);
    expect(put).toHaveBeenCalledTimes(1);
    await writer.overwrite({ v: "这里" }, {});
    expect(put.mock.calls[1][0]).toMatchObject({ definition: { v: "这里" }, expected_revision: 5 });
    expect(writer.status.kind).toBe("saved");
  });

  it("写失败显示“未同步”，不显示“已暂存”；下一次改动再试", async () => {
    const put = vi
      .fn()
      .mockRejectedValueOnce(new Error("网络断了"))
      .mockResolvedValueOnce(stash(1));
    const writer = new StashWriter(put, null);
    writer.schedule({ v: 1 }, {});
    await writer.flush();
    expect(writer.status).toEqual({ kind: "offline", message: "网络断了" });
    writer.schedule({ v: 2 }, {});
    await writer.flush();
    expect(put.mock.calls[1][0]).toMatchObject({ definition: { v: 2 }, expected_revision: null });
    expect(writer.status.kind).toBe("saved");
  });

  it("用那边的：接上服务端的版本号；上线后重置成新建", async () => {
    const put = vi.fn(async (_body: unknown) => stash(8));
    const writer = new StashWriter(put, null);
    writer.adopt(stash(7));
    writer.schedule({}, {});
    await writer.flush();
    expect(put.mock.calls[0][0]).toMatchObject({ expected_revision: 7 });
    writer.reset();
    writer.schedule({}, {});
    await writer.flush();
    expect(put.mock.calls[1][0]).toMatchObject({ expected_revision: null });
  });

  it("从刚读到的暂存建起来：重新挂载的页面交同一份不再写，交别的照写", async () => {
    const put = vi.fn(async (_body: unknown) => stash(4, { v: 2 }));
    const writer = new StashWriter(put, stash(3, { v: 1 }));
    writer.schedule({ v: 1 }, {});
    await vi.advanceTimersByTimeAsync(2000);
    expect(put).not.toHaveBeenCalled();
    writer.schedule({ v: 2 }, {});
    await writer.flush();
    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({ definition: { v: 2 }, expected_revision: 3 }),
    );
  });

  it("读到的那一行键序和页面不同（库里是 JSONB）也认得是同一份；交同一份也算交过（touched）", async () => {
    const put = vi.fn(async (_body: unknown) => stash(4));
    const writer = new StashWriter(put, stash(3, { id: "x", name: "订单", spec: { b: 1, a: 2 } }));
    writer.schedule({ spec: { a: 2, b: 1 }, name: "订单", id: "x" }, {});
    await vi.advanceTimersByTimeAsync(2000);
    expect(put).not.toHaveBeenCalled();
    expect(writer.touched).toBe(true);
  });
});

describe("预览暂存", () => {
  it("写成了或没东西要写才算一致；指纹随写入时间变", () => {
    expect(stashSynced({ kind: "saved", at: "t1" })).toBe(true);
    expect(stashSynced({ kind: "idle" })).toBe(true);
    for (const kind of ["pending", "saving"] as const) expect(stashSynced({ kind })).toBe(false);
    expect(stashSynced({ kind: "offline", message: "x" })).toBe(false);
    expect(stashSynced({ kind: "conflict", theirs: null })).toBe(false);
    expect(stashPreviewKey({ kind: "saved", at: "t1" })).not.toBe(
      stashPreviewKey({ kind: "saved", at: "t2" }),
    );
  });
});

describe("预览前写暂存（数据集页 persist 走这里）", () => {
  const conflict = (theirs: CodeStash) =>
    new ApiError("STASH_CONFLICT", "这份修改在另一个标签页里变了", 409, null, null, {
      stash: theirs,
    });

  it("没改动、服务端也没有暂存：不发 PUT，直接预览线上", async () => {
    const put = vi.fn(async (_body: unknown) => stash(1));
    const writer = new StashWriter(put, null);
    const read = vi.fn(async () => null);
    expect(await syncStashForPreview(writer, { v: 1 }, {}, true, read)).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
    expect(writer.status.kind).toBe("idle");
  });

  it("打开页面后别处写了暂存：再预览照常写，撞上 409 进入冲突、不预览", async () => {
    const theirs = stash(2, { v: "别处" });
    const put = vi.fn().mockRejectedValueOnce(conflict(theirs));
    const writer = new StashWriter(put, null);
    const ok = await syncStashForPreview(writer, { v: 1 }, {}, true, async () => theirs);
    expect(ok).toBe(false);
    expect(put.mock.calls[0][0]).toMatchObject({ definition: { v: 1 }, expected_revision: null });
    expect(writer.status).toEqual({ kind: "conflict", theirs });
  });

  it("写过同一份之后别处改了那一行：预览前照样写一次，撞冲突就不预览（不拿别人那份当这页的结果）", async () => {
    const theirs = stash(3, { v: "别处" });
    const put = vi.fn().mockResolvedValueOnce(stash(1)).mockRejectedValueOnce(conflict(theirs));
    const writer = new StashWriter(put, null);
    writer.schedule({ v: 1 }, {});
    await writer.flush();
    const ok = await syncStashForPreview(writer, { v: 1 }, {}, false, async () => theirs);
    expect(put).toHaveBeenCalledTimes(2);
    expect(ok).toBe(false);
  });

  it("读暂存失败也照常写；有改动或已有暂存不必再问服务端", async () => {
    const put = vi.fn(async (_body: unknown) => stash(1));
    const failing = vi.fn(async () => {
      throw new Error("网络断了");
    });
    expect(await syncStashForPreview(new StashWriter(put, null), {}, {}, true, failing)).toBe(true);
    expect(put).toHaveBeenCalledTimes(1);
    const read = vi.fn(async () => null);
    await syncStashForPreview(new StashWriter(put, null), { v: 2 }, {}, false, read);
    await syncStashForPreview(new StashWriter(put, stash(3)), {}, {}, true, read);
    expect(read).not.toHaveBeenCalled();
    expect(put).toHaveBeenCalledTimes(3);
  });
});

describe("sameDefinition", () => {
  it("不看键的先后，看值", () => {
    const a = {
      name: "x",
      spec: { nodes: [{ id: "s", kind: "start" }], edges: [] },
      schedule: null,
    };
    const b = {
      schedule: null,
      spec: { edges: [], nodes: [{ kind: "start", id: "s" }] },
      name: "x",
    };
    expect(sameDefinition(a, b)).toBe(true);
    expect(sameDefinition(a, { ...b, name: "y" })).toBe(false);
    expect(sameDefinition({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });
});

describe("flush 等到没有在途的写", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("计时器那一轮在写、期间又改了：等到第二轮写完才返回", async () => {
    const pending: ((s: CodeStash) => void)[] = [];
    const put = vi.fn(() => new Promise<CodeStash>((resolve) => pending.push(resolve)));
    const writer = new StashWriter(put, null, 10);
    writer.schedule({ v: 1 }, {});
    vi.advanceTimersByTime(10);
    writer.schedule({ v: 2 }, {});
    let finished = false;
    const done = writer.flush().then(() => {
      finished = true;
    });
    pending.shift()!(stash(1));
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2));

    expect(finished).toBe(false);
    pending.shift()!(stash(2));
    await done;
    expect(writer.status.kind).toBe("saved");
  });

  it("和上一次写成的一模一样就不再写（否则暂存时间推到“应用”之后，上线后服务端不清它）", async () => {
    const put = vi.fn(async () => stash(1));
    const writer = new StashWriter(put, null, 10);
    writer.schedule({ v: 1 }, {});
    await writer.flush();
    writer.schedule({ v: 1 }, {});
    await writer.flush();
    expect(put).toHaveBeenCalledTimes(1);
    writer.schedule({ v: 1 }, { "a.yml": "x" });
    await writer.flush();
    writer.reset();
    writer.schedule({ v: 1 }, { "a.yml": "x" });
    await writer.flush();
    expect(put).toHaveBeenCalledTimes(3);
  });

  it("交过内容才算 touched，reset 清掉（撤销回打开时的样子要接着写）", () => {
    const writer = new StashWriter(
      vi.fn(async () => stash(1)),
      stash(0),
    );
    expect(writer.touched).toBe(false);
    writer.schedule({ v: 1 }, {});
    expect(writer.touched).toBe(true);
    writer.reset();
    expect(writer.touched).toBe(false);
  });
});
