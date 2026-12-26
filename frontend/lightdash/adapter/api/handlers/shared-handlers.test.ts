import { afterEach, describe, expect, it } from "vitest";
import { Ability, subject } from "@casl/ability";
import type { SpaceSummary } from "@/lib/contracts.gen";
import type { Backend } from "../backend";
import { dispatchLightdashApi } from "../router";
import { acquireHandlers, acquirePassiveHandlers, updateHandlerContext } from "./index";






const backend: Backend = {
  get: () => Promise.reject(new Error("没有用到后端")) as never,
  send: () => Promise.reject(new Error("没有用到后端")) as never,
};
const space = (id: string, permissions: string[] = ["reports.edit", "code.edit"]) =>
  ({
    id,
    tenant_id: "t",
    name: id,
    kind: "team",
    owner_id: "u1",
    archived: false,
    revision: 1,
    permissions,
  }) as SpaceSummary;
const ping = () =>
  dispatchLightdashApi<{ isAuthenticated: boolean }>({ method: "GET", url: "/health" });
const canManage = async () => {
  const { abilityRules } = await dispatchLightdashApi<{ abilityRules: never }>({
    method: "GET",
    url: "/user",
  });
  return new Ability(abilityRules).can("manage", subject("SavedChart", { projectUuid: "s1" }));
};

const releases: Array<() => void> = [];
afterEach(() => {
  while (releases.length) releases.pop()!();
});

describe("接口处理器按存活外壳计数安装", () => {
  it("第一个装、最后一个销毁才撤：中途释放一个，另一个的请求照常", async () => {
    releases.push(acquireHandlers(backend, { space: space("s1"), userId: "u1" }));
    const second = acquireHandlers(backend, { space: space("s1"), userId: "u1" });
    releases.push(second);
    await expect(ping()).resolves.toMatchObject({ isAuthenticated: true });
    releases.shift()!();
    await expect(ping()).resolves.toMatchObject({ isAuthenticated: true });
    releases.pop()!();
    await expect(ping()).rejects.toBeDefined();
  });

  it("共用一份会话：第二个外壳来了不是新开一份（已读到的发布模型、已执行的查询都在里面）", async () => {
    let reads = 0;
    const counting: Backend = {
      get: (path) => {
        if (path === "/semantic-models/published") reads++;
        return Promise.resolve([]) as never;
      },
      send: () => Promise.reject(new Error("没有用到")) as never,
    };
    const list = () => dispatchLightdashApi({ method: "GET", url: "/projects/s1/explores" });
    releases.push(acquireHandlers(counting, { space: space("s1"), userId: "u1" }));
    await list();
    expect(reads).toBe(1);
    releases.push(acquireHandlers(counting, { space: space("s1"), userId: "u1" }));
    await list();
    expect(reads).toBe(1);
  });

  it("重复释放同一个只算一次（销毁回调可能被调两次）", async () => {
    const a = acquireHandlers(backend, { space: space("s1"), userId: "u1" });
    releases.push(acquireHandlers(backend, { space: space("s1"), userId: "u1" }));
    a();
    a();
    await expect(ping()).resolves.toMatchObject({ isAuthenticated: true });
  });

  it("上下文以最近一次为准（空间权限刷新后要立刻生效），不因为多装了一个外壳而固定在第一个的", async () => {
    releases.push(acquireHandlers(backend, { space: space("s1"), userId: "u1" }));
    releases.push(acquireHandlers(backend, { space: space("s1", []), userId: "u1" }));
    expect(await canManage()).toBe(false);
    updateHandlerContext({ space: space("s1"), userId: "u1" });
    expect(await canManage()).toBe(true);
  });

  it("全部销毁后再来是全新的一份（之后的更新不会复活旧上下文）", async () => {
    acquireHandlers(backend, { space: space("s1"), userId: "u1" })();
    updateHandlerContext({ space: space("s1"), userId: "u1" });
    await expect(ping()).rejects.toBeDefined();
    releases.push(acquireHandlers(backend, { space: space("s2"), userId: "u2" }));
    await expect(ping()).resolves.toMatchObject({ isAuthenticated: true });
  });
});

describe("被动获取：对话里的内嵌图不改别人的上下文", () => {
  const inline = () => ({ space: space("inline", []), userId: "u1" });

  it("先有报表外壳、再被动获取：报表的空间权限不被改写", async () => {
    releases.push(acquireHandlers(backend, { space: space("s1"), userId: "u1" }));
    releases.push(acquirePassiveHandlers(backend, inline()));
    expect(await canManage()).toBe(true);
  });

  it("先被动获取、报表外壳后来：以报表外壳的为准", async () => {
    releases.push(acquirePassiveHandlers(backend, inline()));
    expect(await canManage()).toBe(false);
    releases.push(acquireHandlers(backend, { space: space("s1"), userId: "u1" }));
    expect(await canManage()).toBe(true);
  });

  it("只有被动持有者时用它给的兜底上下文，全部释放后撤掉处理器", async () => {
    releases.push(acquirePassiveHandlers(backend, inline()));
    await expect(ping()).resolves.toMatchObject({ isAuthenticated: true });
    releases.pop()!();
    await expect(ping()).rejects.toBeDefined();
  });
});
