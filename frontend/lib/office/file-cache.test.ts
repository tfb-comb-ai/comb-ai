import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ access: null as string | null, fetchWithAuth: vi.fn() }));
vi.mock("@/lib/api", () => ({
  API_BASE: "/api/v1",
  fetchWithAuth: auth.fetchWithAuth,
  tokens: {
    get access() {
      return auth.access;
    },
  },
}));

import { loadOfficeFile, sha256Hex } from "./file-cache";


const store = new Map<string, Response>();
vi.stubGlobal("location", { origin: "https://x" });
vi.stubGlobal("caches", {
  open: async () => ({
    put: async (key: string, res: Response) => void store.set(key, res),
    match: async (key: string) => store.get(key)?.clone(),
    keys: async () => [...store.keys()],
    delete: async (key: string) => store.delete(key),
  }),
});
const jwt = (claims: object) => `h.${btoa(JSON.stringify(claims))}.s`;
const BYTES = new Uint8Array([80, 75, 3, 4, 9]);


const digest = vi.spyOn(crypto.subtle, "digest");
const flush = async () => {
  await Promise.allSettled(digest.mock.results.map((r) => r.value));
  await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  store.clear();
  auth.access = jwt({ sub: "u1", tenant_id: "t1" });
  auth.fetchWithAuth.mockReset().mockImplementation(async () => new Response(BYTES.slice()));
});

describe("Office 文件字节的本地缓存", () => {
  it("下过一次（摘要对得上）就存下，再打开不再下载；进度报到总数", async () => {
    const sha = await sha256Hex(BYTES);
    const seen: number[] = [];
    await loadOfficeFile("F", 1, { sha, onProgress: (loaded) => seen.push(loaded) });
    await flush();
    expect(seen.at(-1)).toBe(5);
    expect(Array.from(await loadOfficeFile("F", 1, { sha }))).toEqual(Array.from(BYTES));
    expect(auth.fetchWithAuth).toHaveBeenCalledTimes(1);
  });

  it("下到的内容和摘要对不上（途中被改写）不存", async () => {
    await loadOfficeFile("F", 1, { sha: "0".repeat(64) });
    await flush();
    expect(store.size).toBe(0);
  });

  it("换人登录读不到上一个人的缓存", async () => {
    const sha = await sha256Hex(BYTES);
    await loadOfficeFile("F", 1, { sha });
    await flush();
    auth.access = jwt({ sub: "u2", tenant_id: "t1" });
    await loadOfficeFile("F", 1, { sha });
    expect(auth.fetchWithAuth).toHaveBeenCalledTimes(2);
  });

  it("同一份正在下：预取和打开只下一次", async () => {
    const sha = await sha256Hex(BYTES);
    const [a, b] = await Promise.all([
      loadOfficeFile("G", 1, { sha }),
      loadOfficeFile("G", 1, { sha }),
    ]);
    expect(a).toBe(b);
    expect(auth.fetchWithAuth).toHaveBeenCalledTimes(1);
  });
});
