import { describe, expect, it } from "vitest";
import {
  HANDOFF_LIMIT,
  HANDOFF_PREFIX,
  SHARED_HANDOFF_MAX_AGE_MS,
  cleanSearch,
  exploreFromHereUrl,
  exploreNameOf,
  readHandoff,
  readSharedHandoff,
  storeHandoff,
  storeSharedHandoff,
} from "./explore-handoff";


function memoryStorage(failWrites = false): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (failWrites) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

describe("「从这里继续探索」的状态交接（代替上游的分享短链）", () => {
  it("取数地址只认 /projects/<空间>/tables/<Explore 名>；别的路径（已保存图表的编辑页等）不认", () => {
    expect(exploreNameOf("/projects/s1/tables/demo_trading__trading_overview")).toBe(
      "demo_trading__trading_overview",
    );
    expect(exploreNameOf("/projects/s1/tables/a__b/")).toBe("a__b");
    for (const bad of ["/projects/s1/saved/c1/edit", "/projects/s1/tables", "/tables/a", "/"])
      expect(exploreNameOf(bad)).toBeNull();
  });

  it("去掉宿主自己的参数（file / folder…是宿主页签的，不属于取数页），保留图表状态", () => {
    const search = new URLSearchParams({
      file: "dash1",
      folder: "f",
      published: "1",
      sharedFile: "s",
      inbox: "1",
      trash: "1",
      create_saved_chart_version: '{"tableName":"a__b"}',
      isExploreFromHere: "true",
      fromDashboard: "d1",
    }).toString();
    const cleaned = new URLSearchParams(cleanSearch(`?${search}`));
    expect([...cleaned.keys()].sort()).toEqual([
      "create_saved_chart_version",
      "fromDashboard",
      "isExploreFromHere",
    ]);
    expect(cleaned.get("create_saved_chart_version")).toBe('{"tableName":"a__b"}');
    expect(cleanSearch("")).toBe("");
    expect(cleanSearch("?")).toBe("");
  });

  it("存了能取回；取不到（没有 / 过期 / 没传）返回 null，不抛错", () => {
    const storage = memoryStorage();
    const id = storeHandoff("create_saved_chart_version=%7B%7D&isExploreFromHere=true", storage)!;
    expect(id).toMatch(/^[0-9a-f-]{8,}$/);
    expect(readHandoff(id, storage)).toBe(
      "create_saved_chart_version=%7B%7D&isExploreFromHere=true",
    );
    expect(readHandoff("nope", storage)).toBeNull();
    expect(readHandoff(null, storage)).toBeNull();
    storage.setItem("shuzi.explore-handoff.broken", "{not json");
    expect(readHandoff("broken", storage)).toBeNull();
  });

  it("只留最近的若干条，免得把 sessionStorage 越攒越满；刚存的那条一定在", () => {
    const storage = memoryStorage();
    let now = 1000;
    const ids: string[] = [];
    for (let i = 0; i < HANDOFF_LIMIT + 5; i++)
      ids.push(storeHandoff(`n=${i}`, storage, () => now++)!);
    const alive = ids.filter((id) => readHandoff(id, storage) !== null);
    expect(alive).toHaveLength(HANDOFF_LIMIT);
    expect(alive).toEqual(ids.slice(-HANDOFF_LIMIT));
    expect(readHandoff(ids.at(-1)!, storage)).toBe(`n=${HANDOFF_LIMIT + 4}`);
  });

  it("写不进去（配额满 / 隐私模式）返回 null，调用方照样能打开取数页，只是不带状态", () => {
    expect(storeHandoff("x=1", memoryStorage(true))).toBeNull();
  });

  it("宿主地址：新页签打开取数页，带上 Explore 名和交接 id；状态不进地址（图表配置可能很大）", () => {
    const storage = memoryStorage();
    const url = exploreFromHereUrl(
      "/projects/s1/tables/demo_trading__trading_overview",
      "?create_saved_chart_version=%7B%7D&file=dash1&fromDashboard=d1",
      storage,
    )!;
    const parsed = new URL(url, "http://x");
    expect(parsed.pathname).toBe("/explore");
    expect(parsed.searchParams.get("explore")).toBe("demo_trading__trading_overview");
    const id = parsed.searchParams.get("handoff")!;
    const stored = new URLSearchParams(readHandoff(id, storage)!);
    expect(stored.get("create_saved_chart_version")).toBe("{}");
    expect(stored.get("fromDashboard")).toBe("d1");
    expect(stored.has("file")).toBe(false);
    expect(url.length).toBeLessThan(200);
  });

  it("不是取数地址就没有目标（返回 null）；存储失败时仍给出不带交接的取数地址", () => {
    expect(exploreFromHereUrl("/projects/s1/saved/c1/edit", "?a=b", memoryStorage())).toBeNull();
    expect(exploreFromHereUrl("/projects/s1/tables/a__b", "?a=b", memoryStorage(true))).toBe(
      "/explore?explore=a__b",
    );
  });

  it("两次「继续探索」是两个不同的页签地址（页签按完整地址区分，不会互相顶掉）", () => {
    const storage = memoryStorage();
    const a = exploreFromHereUrl("/projects/s1/tables/a__b", "?x=1", storage);
    const b = exploreFromHereUrl("/projects/s1/tables/a__b", "?x=1", storage);
    expect(a).not.toBe(b);
  });
});

describe("新浏览器标签页的账户隔离状态交接", () => {
  const alice = JSON.stringify(["tenant-a", "alice"]);
  const bob = JSON.stringify(["tenant-a", "bob"]);
  const now = 100_000;

  it("新标签页没有 opener 会话时仍收到查询；接收一次后本页刷新可恢复", () => {
    const shared = memoryStorage();
    const destination = memoryStorage();
    const id = storeSharedHandoff("create_saved_chart_version=%7B%7D", alice, shared, () => now)!;
    expect(readHandoff(id, destination, alice)).toBeNull();
    expect(readSharedHandoff(id, alice, shared, destination, () => now + 10)).toBe(
      "create_saved_chart_version=%7B%7D",
    );
    expect(shared.length).toBe(0);
    expect(readHandoff(id, destination, alice)).toBe("create_saved_chart_version=%7B%7D");
    expect(readSharedHandoff(id, alice, shared, memoryStorage(), () => now + 10)).toBeNull();
  });

  it("不同用户及同用户名不同租户都不能消费来源账户的交接或会话副本", () => {
    const shared = memoryStorage();
    const destination = memoryStorage();
    const id = storeSharedHandoff("query=alice", alice, shared, () => now)!;
    for (const other of [bob, JSON.stringify(["tenant-b", "alice"])])
      expect(readSharedHandoff(id, other, shared, destination, () => now + 1)).toBeNull();
    expect(shared.length).toBe(1);
    expect(readSharedHandoff(id, alice, shared, destination, () => now + 1)).toBe("query=alice");
    expect(readHandoff(id, destination, bob)).toBeNull();
    const sessionId = storeHandoff("query=session", destination, () => now, alice)!;
    expect(readHandoff(sessionId, destination, bob)).toBeNull();
  });

  it("超时、未来时间与损坏数据均拒绝并清理，其他账户的项不受影响", () => {
    const shared = memoryStorage();
    const expired = storeSharedHandoff("expired", alice, shared, () => now)!;
    const other = storeSharedHandoff("bob", bob, shared, () => now)!;
    expect(
      readSharedHandoff(expired, alice, shared, null, () => now + SHARED_HANDOFF_MAX_AGE_MS + 1),
    ).toBeNull();
    expect(shared.length).toBe(1);
    const future = storeSharedHandoff("future", alice, shared, () => now + 100)!;
    expect(readSharedHandoff(future, alice, shared, null, () => now)).toBeNull();
    const broken = storeSharedHandoff("broken", alice, shared, () => now)!;
    const brokenKey = Array.from({ length: shared.length }, (_, i) => shared.key(i)!).find((key) =>
      key.endsWith(broken),
    )!;
    shared.setItem(brokenKey, "{bad json");
    expect(readSharedHandoff(broken, alice, shared, null, () => now)).toBeNull();
    expect(readSharedHandoff(other, bob, shared, null, () => now)).toBe("bob");
  });

  it("每个账户最多保留 20 项，新写入时清理旧项和过期项", () => {
    const shared = memoryStorage();
    const bobId = storeSharedHandoff("bob", bob, shared, () => now)!;
    const expired = storeSharedHandoff("expired", alice, shared, () => 0)!;
    const ids: string[] = [];
    for (let i = 0; i < HANDOFF_LIMIT + 3; i++)
      ids.push(
        storeSharedHandoff(`n=${i}`, alice, shared, () => SHARED_HANDOFF_MAX_AGE_MS + now + i)!,
      );
    expect(shared.length).toBe(HANDOFF_LIMIT + 1);
    expect(
      readSharedHandoff(expired, alice, shared, null, () => SHARED_HANDOFF_MAX_AGE_MS + now),
    ).toBeNull();
    expect(
      readSharedHandoff(ids[0], alice, shared, null, () => SHARED_HANDOFF_MAX_AGE_MS + now + 30),
    ).toBeNull();
    expect(
      readSharedHandoff(
        ids.at(-1)!,
        alice,
        shared,
        null,
        () => SHARED_HANDOFF_MAX_AGE_MS + now + 30,
      ),
    ).toBe(`n=${HANDOFF_LIMIT + 2}`);

    expect(readSharedHandoff(bobId, bob, shared, null, () => now)).toBe("bob");
  });

  it("存储被禁用或没有账户时安全降级；session 配额满仍能首次打开", () => {
    expect(storeSharedHandoff("x", alice, null)).toBeNull();
    expect(storeSharedHandoff("x", alice, memoryStorage(true))).toBeNull();
    expect(storeSharedHandoff("x", null, memoryStorage())).toBeNull();
    expect(readSharedHandoff("id", alice, null)).toBeNull();
    expect(readSharedHandoff(null, alice, memoryStorage())).toBeNull();
    const shared = memoryStorage();
    const id = storeSharedHandoff("query=x", alice, shared, () => now)!;
    const blockedSession = memoryStorage(true);

    expect(readSharedHandoff(id, alice, shared, blockedSession, () => now, false)).toBe("query=x");
    expect(readSharedHandoff(id, alice, shared, blockedSession, () => now, false)).toBe("query=x");
    expect(shared.length).toBe(1);
    expect(readSharedHandoff(id, alice, shared, blockedSession, () => now)).toBe("query=x");
    expect(shared.length).toBe(0);
  });

  it("浏览器模式的短地址不包含查询配置，默认页签仍只用自己的 session", () => {
    const session = memoryStorage();
    const shared = memoryStorage();
    const url = exploreFromHereUrl("/projects/s1/tables/a__b", "?query=x&file=chart", session, {
      shared: true,
      account: alice,
      sharedStorage: shared,
      clock: () => now,
    })!;
    const handoff = new URL(url, "http://example.test").searchParams.get("handoff");
    expect(session.length).toBe(0);
    expect(url).not.toContain("query=");
    expect(readSharedHandoff(handoff, alice, shared, session, () => now)).toBe("query=x");
    expect(session.getItem(HANDOFF_PREFIX + handoff)).not.toBeNull();
    const workspace = exploreFromHereUrl("/projects/s1/tables/a__b", "?query=y", session, {
      account: alice,
      clock: () => now,
    })!;
    expect(shared.length).toBe(0);
    expect(
      readHandoff(new URL(workspace, "http://x").searchParams.get("handoff"), session, alice),
    ).toBe("query=y");
  });
});
