import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../api";
import { compileContext } from "./compile-context";
import { EMPTY_INDEX } from "./charts";

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, api: { ...actual.api, get: mocks.get } };
});

const ctx = () =>
  compileContext({ spaceId: "sp", sessionId: "s1", owner: "u1", index: EMPTY_INDEX });

beforeEach(() => mocks.get.mockReset());

describe("compileContext", () => {
  it("fetchArtifact：取产物的最新版本的正文和种类；各版内容和来源一并给（副本发布回去时判断线上有没有被别人改过）", async () => {
    const origin = { space_id: "sp", kind: "dataapp", code: "收入页", name: "收入页" };
    mocks.get.mockResolvedValue({
      kind: "html",
      latest_version: 2,
      origin,
      versions: [
        { version: 1, content: "旧" },
        { version: 2, content: "<p>新</p>" },
      ],
    });
    await expect(ctx().fetchArtifact("a1")).resolves.toEqual({
      kind: "html",
      content: "<p>新</p>",
      versions: ["旧", "<p>新</p>"],
      origin,
    });
    expect(mocks.get).toHaveBeenCalledWith("/assistant/sessions/s1/artifacts/a1");
  });

  it("fetchArtifact：读不到最新版本就抛错", async () => {
    mocks.get.mockResolvedValue({ kind: "html", latest_version: 3, versions: [] });
    await expect(ctx().fetchArtifact("a1")).rejects.toThrow(/最新版本/);
  });

  it("existing：先看我的草稿，读草稿里的；没有草稿读线上；不存在是 null", async () => {
    const seen: string[] = [];
    mocks.get.mockImplementation(async (path: string) => {
      seen.push(path);
      if (path === "/spaces/sp/code/draft") return { id: "d1" };
      if (path.endsWith("/resources/chart/a")) return { code: "a", files: {}, definition: {} };
      throw new ApiError("NOT_FOUND", "没有", 404, null);
    });
    expect(await ctx().existing("chart", "a")).toMatchObject({ code: "a" });
    expect(seen).toContain("/spaces/sp/code/changes/d1/resources/chart/a");
    expect(await ctx().existing("chart", "b")).toBeNull();
    mocks.get.mockImplementation(async (path: string) => {
      if (path === "/spaces/sp/code/draft") return null;
      return { code: "a", files: {}, definition: {} };
    });
    await ctx().existing("chart", "a");
    expect(mocks.get).toHaveBeenLastCalledWith("/spaces/sp/code/resources/chart/a", undefined);
  });
});
