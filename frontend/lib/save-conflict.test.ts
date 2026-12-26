import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import { deleteResource, saveResource } from "./code-change";
import {
  askSaveConflict,
  isEditConflict,
  settleSaveConflict,
  subscribeSaveConflict,
} from "./save-conflict";

const mocks = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn(), request: vi.fn() }));
vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    api: { ...actual.api, put: mocks.put, get: mocks.get },
    request: mocks.request,
  };
});

const conflict = () => new ApiError("EDIT_CONFLICT", "资源已被其他人修改", 409, null);
const stale = { definition: { name: "我的" }, base: { "a.yaml": "old" } };
const latestDoc = { files: { "a.yaml": "new" } };

describe("isEditConflict：只有基线对不上的 409 才算保存冲突", () => {
  it("409 + EDIT_CONFLICT 为真；别的 409、别的状态、普通错误为假", () => {
    expect(isEditConflict(conflict())).toBe(true);
    expect(isEditConflict(new ApiError("CONFLICT", "变更已合并", 409, null))).toBe(false);
    expect(isEditConflict(new ApiError("EDIT_CONFLICT", "x", 500, null))).toBe(false);
    expect(isEditConflict(new Error("boom"))).toBe(false);
  });
});

describe("askSaveConflict：没有宿主就当取消", () => {
  it("没有人在听：直接 cancel，不挂着", async () => {
    await expect(askSaveConflict({ kind: "dataset", code: "x" })).resolves.toBe("cancel");
  });
  it("有宿主：返回用户的选择；新的问题来了，旧的按取消结算", async () => {
    const unsubscribe = subscribeSaveConflict(() => undefined);
    const first = askSaveConflict({ kind: "dataset", code: "a" });
    const second = askSaveConflict({ kind: "dataset", code: "b" });
    await expect(first).resolves.toBe("cancel");
    settleSaveConflict("overwrite");
    await expect(second).resolves.toBe("overwrite");
    unsubscribe();
  });
});

describe("saveResource 遇到保存冲突", () => {
  let unsubscribe: () => void;
  beforeEach(() => {
    mocks.put.mockReset();
    mocks.get.mockReset();
    mocks.request.mockReset();
    unsubscribe = subscribeSaveConflict(() => undefined);
  });
  afterEach(() => unsubscribe());
  const save = () => saveResource("sp", "ch", "dataset", "sales", stale as never);

  it("没有冲突：存一次，不问", async () => {
    mocks.put.mockResolvedValueOnce({ ok: true });
    await expect(save()).resolves.toEqual({ ok: true });
    expect(mocks.put).toHaveBeenCalledTimes(1);
  });

  it("覆盖：取服务器此刻的基线，带同样的内容再存一次", async () => {
    mocks.put.mockRejectedValueOnce(conflict()).mockResolvedValueOnce({ saved: true });
    mocks.get.mockResolvedValueOnce(latestDoc);
    const pending = save();
    await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1));
    settleSaveConflict("overwrite");
    await expect(pending).resolves.toEqual({ saved: true });
    expect(mocks.put).toHaveBeenCalledTimes(2);
    expect(mocks.put.mock.calls[1][1]).toEqual({
      definition: { name: "我的" },
      base: { "a.yaml": "new" },
    });
  });

  it("覆盖之后又冲突：抛出去，不再问、不循环", async () => {
    mocks.put.mockRejectedValue(conflict());
    mocks.get.mockResolvedValueOnce(latestDoc);
    const pending = save();
    await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1));
    settleSaveConflict("overwrite");
    await expect(pending).rejects.toBeInstanceOf(ApiError);
    expect(mocks.put).toHaveBeenCalledTimes(2);
  });

  it("先不覆盖：抛原来的错误，编辑器自己的对话框接着处理", async () => {
    const original = conflict();
    mocks.put.mockRejectedValueOnce(original);
    const pending = save();
    await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1));
    settleSaveConflict("cancel");
    await expect(pending).rejects.toBe(original);
  });

  it("别的错误照常抛，不问", async () => {
    const other = new ApiError("CONFLICT", "变更已合并", 409, null);
    mocks.put.mockRejectedValueOnce(other);
    await expect(save()).rejects.toBe(other);
  });
});

describe("deleteResource 遇到保存冲突", () => {
  beforeEach(() => {
    mocks.request.mockReset();
    mocks.get.mockReset();
  });
  it("覆盖：用最新的基线再删一次", async () => {
    const unsubscribe = subscribeSaveConflict(() => undefined);
    mocks.request.mockRejectedValueOnce(conflict()).mockResolvedValueOnce(undefined);
    mocks.get.mockResolvedValueOnce(latestDoc);
    const pending = deleteResource("sp", "ch", "dataset", "sales", { "a.yaml": "old" });
    await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    settleSaveConflict("overwrite");
    await pending;
    expect(mocks.request.mock.calls[1][1]).toEqual({
      method: "DELETE",
      body: { base: { "a.yaml": "new" } },
    });
    unsubscribe();
  });
});
