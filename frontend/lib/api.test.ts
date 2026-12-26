import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/runtime", () => ({ translate: (key: string) => key }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const expired = () => json({ error: { code: "TOKEN_EXPIRED", message: "expired" } }, 401);
const saved = () => json({ locale: null, page_open_mode: "browser_tabs" });
const refreshed = () => json({ access_token: "alice-new", refresh_token: "alice-refresh-new" });

describe("API 自动刷新不会把旧身份请求重发给另一账户", () => {
  let client: typeof import("./api");
  let storage: Map<string, string>;

  beforeEach(async () => {
    vi.resetModules();
    storage = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    client = await import("./api");
    client.tokens.save("alice-old", "alice-refresh");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("退出登录先让服务端作废刷新令牌，失败也照样清掉本地令牌", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetcher);

    client.logout();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("/api/v1/auth/logout");
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      method: "POST",
      body: "refresh_token=alice-refresh",
      keepalive: true,
    });
    expect(client.tokens.access).toBeNull();
    expect(client.tokens.refresh).toBeNull();
    await Promise.resolve();
  });

  it("同账户过期后以新凭据保存偏好，保留原请求内容", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(saved());
    vi.stubGlobal("fetch", fetcher);

    await expect(
      client.api.put("/users/me/preferences", { page_open_mode: "browser_tabs" }),
    ).resolves.toEqual({ locale: null, page_open_mode: "browser_tabs" });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/users/me/preferences",
      "/api/v1/auth/refresh",
      "/api/v1/users/me/preferences",
    ]);
    expect(fetcher.mock.calls[1][1]?.body).toBe("refresh_token=alice-refresh");
    expect(fetcher.mock.calls[2][1]).toMatchObject({
      method: "PUT",
      headers: { Authorization: "Bearer alice-new" },
      body: '{"page_open_mode":"browser_tabs"}',
    });
    expect(client.tokens.access).toBe("alice-new");
    expect(client.tokens.refresh).toBe("alice-refresh-new");
  });

  it.each(["login", "logout"])("旧 PUT 在 %s 后返回 401 时，不刷新或重试", async (change) => {
    const initial = deferred<Response>();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(json({ access_token: "bob-new", refresh_token: "bob-refresh" }))
      .mockResolvedValueOnce(saved());
    vi.stubGlobal("fetch", fetcher);
    const result = client.api.put("/users/me/preferences", { page_open_mode: "browser_tabs" }).then(
      () => null,
      (error: unknown) => error,
    );

    if (change === "login") client.tokens.save("bob-new", "bob-refresh");
    else client.tokens.clear();
    initial.resolve(expired());

    expect(await result).toBeInstanceOf(client.ApiError);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(client.tokens.access).toBe(change === "login" ? "bob-new" : null);
    expect(client.tokens.refresh).toBe(change === "login" ? "bob-refresh" : null);
  });

  it("A 刷新在飞时登录 B，旧刷新结果不能覆盖 B 或重发 A 的 PUT", async () => {
    const refresh = deferred<Response>();
    const started = deferred<void>();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockImplementationOnce(() => {
        started.resolve();
        return refresh.promise;
      })
      .mockResolvedValueOnce(saved());
    vi.stubGlobal("fetch", fetcher);
    const result = client.api.put("/users/me/preferences", { page_open_mode: "browser_tabs" }).then(
      () => null,
      (error: unknown) => error,
    );
    await started.promise;

    client.tokens.save("bob-new", "bob-refresh");
    refresh.resolve(refreshed());

    expect(await result).toBeInstanceOf(client.ApiError);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(client.tokens.access).toBe("bob-new");
    expect(client.tokens.refresh).toBe("bob-refresh");
  });

  it("并发 401 共用一次刷新，两个保存均以同账户新凭据重试", async () => {
    const refresh = deferred<Response>();
    let refreshCount = 0;
    const fetcher = vi.fn<typeof fetch>(async (url, options) => {
      if (url === "/api/v1/auth/refresh") {
        refreshCount++;
        return refresh.promise;
      }
      const token = new Headers(options?.headers).get("Authorization");
      return token === "Bearer alice-old" ? expired() : saved();
    });
    vi.stubGlobal("fetch", fetcher);

    const requests = [
      client.api.put("/users/me/preferences", { page_open_mode: "browser_tabs" }),
      client.api.put("/users/me/preferences", { locale: "en" }),
    ];
    await vi.waitFor(() => expect(refreshCount).toBe(1));
    refresh.resolve(refreshed());

    await expect(Promise.all(requests)).resolves.toHaveLength(2);
    expect(refreshCount).toBe(1);
    const retries = fetcher.mock.calls.filter(
      ([url, options]) =>
        url !== "/api/v1/auth/refresh" &&
        new Headers(options?.headers).get("Authorization") === "Bearer alice-new",
    );
    expect(retries.map(([, options]) => options?.body)).toEqual([
      '{"page_open_mode":"browser_tabs"}',
      '{"locale":"en"}',
    ]);
  });

  it("同一刷新周期的迟到 401 复用已确认的新凭据，不重复刷新", async () => {
    const late = deferred<Response>();
    let originalRequests = 0;
    let refreshCount = 0;
    const fetcher = vi.fn<typeof fetch>(async (url, options) => {
      if (url === "/api/v1/auth/refresh") {
        refreshCount++;
        return refreshed();
      }
      if (new Headers(options?.headers).get("Authorization") === "Bearer alice-old") {
        originalRequests++;
        return originalRequests === 1 ? expired() : late.promise;
      }
      return saved();
    });
    vi.stubGlobal("fetch", fetcher);
    const first = client.api.put("/users/me/preferences", { page_open_mode: "browser_tabs" });
    const second = client.api.put("/users/me/preferences", { locale: "en" });
    await first;
    late.resolve(expired());

    await expect(second).resolves.toEqual({ locale: null, page_open_mode: "browser_tabs" });
    expect(refreshCount).toBe(1);
    expect(client.tokens.access).toBe("alice-new");
  });

  it("收到过期响应前已取消请求，不启动刷新或重试", async () => {
    const initial = deferred<Response>();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(saved());
    vi.stubGlobal("fetch", fetcher);
    const controller = new AbortController();
    const result = client.api
      .put("/users/me/preferences", { page_open_mode: "browser_tabs" }, controller.signal)
      .then(
        () => null,
        (error: unknown) => error,
      );
    controller.abort();
    initial.resolve(expired());

    expect(await result).toMatchObject({ name: "AbortError" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(client.tokens.access).toBe("alice-old");
  });

  it("刷新时取消一个请求不重试它，也不影响仍活跃的并发请求", async () => {
    const refresh = deferred<Response>();
    let refreshCount = 0;
    const retries: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (url, options) => {
      if (url === "/api/v1/auth/refresh") {
        refreshCount++;
        return refresh.promise;
      }
      if (new Headers(options?.headers).get("Authorization") === "Bearer alice-old")
        return expired();
      retries.push(String(options?.body));
      return saved();
    });
    vi.stubGlobal("fetch", fetcher);
    const controller = new AbortController();
    const cancelled = client.api
      .put("/users/me/preferences", { page_open_mode: "browser_tabs" }, controller.signal)
      .then(
        () => null,
        (error: unknown) => error,
      );
    const active = client.api.put("/users/me/preferences", { locale: "en" });
    await vi.waitFor(() => expect(refreshCount).toBe(1));
    controller.abort();
    refresh.resolve(refreshed());

    expect(await cancelled).toMatchObject({ name: "AbortError" });
    await expect(active).resolves.toEqual({ locale: null, page_open_mode: "browser_tabs" });
    expect(retries).toEqual(['{"locale":"en"}']);
    expect(refreshCount).toBe(1);
  });
});


const jwtOf = (sub: string, tag: string) =>
  `h.${btoa(JSON.stringify({ sub, tenant_id: "default", tag })).replace(/=+$/, "")}.${tag}`;

describe("续期失败不等于会话结束；别的页签续过期就用它的", () => {
  let client: typeof import("./api");
  let storage: Map<string, string>;

  beforeEach(async () => {
    vi.resetModules();
    storage = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    client = await import("./api");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("刷新时断网：原请求以非鉴权错误失败，令牌不动", async () => {
    client.tokens.save("alice-old", "alice-refresh");
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetcher);
    const error = await client.api.get("/auth/me").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(client.ApiError);
    expect((error as InstanceType<typeof client.ApiError>).isAuthError).toBe(false);
    expect(client.tokens.access).toBe("alice-old");
    expect(client.tokens.refresh).toBe("alice-refresh");
  });

  it("刷新接口 502：同样不是会话结束", async () => {
    client.tokens.save("alice-old", "alice-refresh");
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }));
    vi.stubGlobal("fetch", fetcher);
    const error = await client.api.get("/auth/me").catch((e: unknown) => e);
    expect((error as InstanceType<typeof client.ApiError>).isAuthError).toBe(false);
    expect((error as InstanceType<typeof client.ApiError>).status).toBe(502);
    expect(client.tokens.refresh).toBe("alice-refresh");
  });

  it("刷新令牌被拒（401）：才是会话结束", async () => {
    client.tokens.save("alice-old", "alice-refresh");
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(expired());
    vi.stubGlobal("fetch", fetcher);
    const error = await client.api.get("/auth/me").catch((e: unknown) => e);
    expect((error as InstanceType<typeof client.ApiError>).isAuthError).toBe(true);
  });

  it("请求在飞时别的页签已续期（同一个人）：用现在的新凭据重试一次，成功", async () => {
    const old = { access: jwtOf("alice", "a1"), refresh: jwtOf("alice", "r1") };
    const renewed = { access: jwtOf("alice", "a2"), refresh: jwtOf("alice", "r2") };
    client.tokens.save(old.access, old.refresh);
    const initial = deferred<Response>();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(json({ actor_id: "alice" }));
    vi.stubGlobal("fetch", fetcher);
    const result = client.api.get("/auth/me");

    client.tokens.save(renewed.access, renewed.refresh);
    initial.resolve(expired());

    await expect(result).resolves.toEqual({ actor_id: "alice" });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/v1/auth/me", "/api/v1/auth/me"]);
    expect(new Headers(fetcher.mock.calls[1][1]?.headers).get("Authorization")).toBe(
      `Bearer ${renewed.access}`,
    );
  });

  it("刷新在飞时别的页签也续了期（同一个人）：用那边的，不覆盖", async () => {
    const old = { access: jwtOf("alice", "a1"), refresh: jwtOf("alice", "r1") };
    const renewed = { access: jwtOf("alice", "a2"), refresh: jwtOf("alice", "r2") };
    client.tokens.save(old.access, old.refresh);
    const refresh = deferred<Response>();
    const started = deferred<void>();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockImplementationOnce(() => {
        started.resolve();
        return refresh.promise;
      })
      .mockResolvedValueOnce(json({ actor_id: "alice" }));
    vi.stubGlobal("fetch", fetcher);
    const result = client.api.get("/auth/me");
    await started.promise;
    client.tokens.save(renewed.access, renewed.refresh);
    refresh.resolve(
      json({ access_token: jwtOf("alice", "a3"), refresh_token: jwtOf("alice", "r3") }),
    );

    await expect(result).resolves.toEqual({ actor_id: "alice" });
    expect(client.tokens.access).toBe(renewed.access);
    expect(new Headers(fetcher.mock.calls[2][1]?.headers).get("Authorization")).toBe(
      `Bearer ${renewed.access}`,
    );
  });

  it("别的页签换成了另一个人：照旧不借用，原请求失败", async () => {
    client.tokens.save(jwtOf("alice", "a1"), jwtOf("alice", "r1"));
    const initial = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(initial.promise);
    vi.stubGlobal("fetch", fetcher);
    const result = client.api.get("/auth/me").catch((e: unknown) => e);
    client.tokens.save(jwtOf("bob", "a1"), jwtOf("bob", "r1"));
    initial.resolve(expired());
    expect(await result).toBeInstanceOf(client.ApiError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("查看环境", () => {
  let client: typeof import("./api");
  let session: Map<string, string>;

  beforeEach(async () => {
    vi.resetModules();
    session = new Map();
    const storage = (map: Map<string, string>) => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => map.set(key, value),
      removeItem: (key: string) => map.delete(key),
    });
    vi.stubGlobal("window", { localStorage: storage(new Map()) });
    vi.stubGlobal("sessionStorage", storage(session));
    client = await import("./api");
    client.tokens.save("alice", "alice-refresh");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("选了测试环境之后每个请求带环境头，回到生产就不带", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json([]));
    vi.stubGlobal("fetch", fetcher);
    await client.api.get("/dataset-collections");
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).has("X-Shuzi-Environment")).toBe(false);

    client.setViewingEnvironment({ id: "env-1", name: "test", spaceId: "s1", spaceName: "销售" });
    expect(client.viewingEnvironment()?.name).toBe("test");
    await client.api.get("/dataset-collections");
    const headers = new Headers(fetcher.mock.calls[1][1]?.headers);
    expect(headers.get("X-Shuzi-Environment")).toBe("env-1");
    expect(headers.get("Authorization")).toBe("Bearer alice");

    client.setViewingEnvironment(null);
    await client.api.get("/dataset-collections");
    expect(new Headers(fetcher.mock.calls[2][1]?.headers).has("X-Shuzi-Environment")).toBe(false);
  });
});

describe("fetchWithAuth：流式等需要原始 Response 的调用", () => {
  let client: typeof import("./api");
  let storage: Map<string, string>;
  const URL_ = "/api/v1/assistant/chat";
  const auth = (init: RequestInit | undefined) => new Headers(init?.headers).get("Authorization");

  beforeEach(async () => {
    vi.resetModules();
    storage = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    client = await import("./api");
    client.tokens.save("alice-old", "alice-refresh");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("附带 Bearer 令牌，原样返回 Response（不读它的正文）", async () => {
    const ok = new Response("data: {}\n\n", { status: 200 });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(ok);
    vi.stubGlobal("fetch", fetcher);
    const response = await client.fetchWithAuth(URL_, { method: "POST", body: "{}" });
    expect(response).toBe(ok);
    expect(fetcher.mock.calls[0][0]).toBe(URL_);
    expect(auth(fetcher.mock.calls[0][1])).toBe("Bearer alice-old");
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", body: "{}" });
  });

  it("401 后刷新一次并用新令牌重试", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(refreshed())
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    const response = await client.fetchWithAuth(URL_, { method: "POST" });
    expect(await response.text()).toBe("ok");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([URL_, "/api/v1/auth/refresh", URL_]);
    expect(auth(fetcher.mock.calls[2][1])).toBe("Bearer alice-new");
  });

  it("刷新失败时抛 ApiError，且不再重试第二次", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(json({}, 401));
    vi.stubGlobal("fetch", fetcher);
    await expect(client.fetchWithAuth(URL_, { method: "POST" })).rejects.toMatchObject({
      name: "ApiError",
      code: "TOKEN_EXPIRED",
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("非 2xx 的响应转成平台统一的 ApiError（助手用同样的错误信封）", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          json({ error: { code: "SESSION_BUSY", message: "上一条回答还在生成" } }, 409),
        ),
    );
    await expect(client.fetchWithAuth(URL_, { method: "POST" })).rejects.toMatchObject({
      code: "SESSION_BUSY",
      status: 409,
    });
  });
});

describe("防重复触发：同一个写请求还没回来时不再发第二次", () => {
  let client: typeof import("./api");

  beforeEach(async () => {
    vi.resetModules();
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
    });
    client = await import("./api");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("连点：一模一样的 POST 只发一次，两边拿到一样的结果（各一份，互不影响）", async () => {
    const reply = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>(() => reply.promise);
    vi.stubGlobal("fetch", fetcher);
    const first = client.api.post<{ id: string; tags: string[] }>("/jobs", { table: "t" });
    const second = client.api.post<{ id: string; tags: string[] }>("/jobs", { table: "t" });
    reply.resolve(json({ id: "j1", tags: [] }));
    const [a, b] = await Promise.all([first, second]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ id: "j1", tags: [] });
    a.tags.push("改了");
    expect(b.tags).toEqual([]);
  });

  it("正文不同、带 signal（可取消的查询）、GET，都照常各发各的", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => json({ ok: true }));
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await Promise.all([
      client.api.post("/jobs", { table: "a" }),
      client.api.post("/jobs", { table: "b" }),
      client.api.post("/query", { q: 1 }, signal),
      client.api.post("/query", { q: 1 }, signal),
      client.api.get("/jobs"),
      client.api.get("/jobs"),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it("上一次回来之后再点是新的一次；失败两边都拿到错误", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ error: { code: "CONFLICT", message: "不行" } }, 409))
      .mockResolvedValueOnce(json({ id: "j2" }));
    vi.stubGlobal("fetch", fetcher);
    const both = [client.api.post("/jobs", {}), client.api.post("/jobs", {})];
    for (const attempt of both) await expect(attempt).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(client.api.post("/jobs", {})).resolves.toEqual({ id: "j2" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("上传同一个文件（FormData）也只发一次", async () => {
    const reply = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>(() => reply.promise);
    vi.stubGlobal("fetch", fetcher);
    const form = () => {
      const data = new FormData();
      data.append("file", new File(["a,b\n1,2\n"], "x.csv", { lastModified: 1 }));
      data.append("payload", "{}");
      return data;
    };
    const both = [client.api.post("/uploads", form()), client.api.post("/uploads", form())];
    reply.resolve(json({ id: "u1" }));
    await Promise.all(both);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("onMeta：成功响应的耗时与编号", () => {
  let client: typeof import("./api");

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });
    client = await import("./api");
  });

  afterEach(() => vi.unstubAllGlobals());

  const timed = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "X-Request-Id": "req-1",
        "Server-Timing": "resolve;dur=2, cube_load;dur=40.5, total;dur=45",
        ...headers,
      },
    });

  it("带上请求编号、Server-Timing、大小和起止时间", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(timed({ name: "测试" })));
    const metas: import("./api").ResponseMeta[] = [];
    await expect(
      client.request("/query", { method: "POST", body: {}, onMeta: (m) => metas.push(m) }),
    ).resolves.toEqual({ name: "测试" });
    expect(metas).toHaveLength(1);
    expect(metas[0]).toMatchObject({
      requestId: "req-1",
      serverTiming: { resolve: 2, cube_load: 40.5, total: 45 },

      bytes: '{"name":"测试"}'.length,
    });
    expect(metas[0].finishedAt).toBeGreaterThanOrEqual(metas[0].startedAt);
  });

  it("有 Content-Length 就用它（压缩时是线上传输的大小）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValueOnce(timed({ a: 1 }, { "Content-Length": "4321" })),
    );
    const metas: import("./api").ResponseMeta[] = [];
    await client.request("/query", { method: "POST", body: {}, onMeta: (m) => metas.push(m) });
    expect(metas[0].bytes).toBe(4321);
  });

  it("onMeta 抛错不连累成功的请求", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValueOnce(timed({ ok: 1 })));
    await expect(
      client.request("/query", {
        method: "POST",
        body: {},
        onMeta: () => {
          throw new Error("记录出错");
        },
      }),
    ).resolves.toEqual({ ok: 1 });
  });

  it("X-Shuzi-Perf-Record: 1 才算被性能监控记下；没有这个头（或不是 1）都不算", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(timed({}, { "X-Shuzi-Perf-Record": "1" }))
        .mockResolvedValueOnce(timed({}))
        .mockResolvedValueOnce(timed({}, { "X-Shuzi-Perf-Record": "0" })),
    );
    const metas: import("./api").ResponseMeta[] = [];
    for (let i = 0; i < 3; i += 1)
      await client.request("/query", { method: "POST", body: { i }, onMeta: (m) => metas.push(m) });
    expect(metas.map((m) => m.perfRecorded)).toEqual([true, false, false]);
  });

  it("没有这两个头：requestId 为 null、serverTiming 为空", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
        ),
    );
    const metas: import("./api").ResponseMeta[] = [];
    await client.request("/x", { onMeta: (m) => metas.push(m) });
    expect(metas[0]).toMatchObject({ requestId: null, serverTiming: {}, bytes: 2 });
  });

  it("失败的请求不触发（失败响应没有 Server-Timing）", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ error: { code: "INTERNAL", message: "x" } }, 500));
    vi.stubGlobal("fetch", fetcher);
    const onMeta = vi.fn();
    await expect(client.request("/x", { onMeta })).rejects.toBeInstanceOf(client.ApiError);
    expect(onMeta).not.toHaveBeenCalled();
  });

  it("相同的写请求在飞时共用结果：只有真正发出请求的那个调用者收到 onMeta", async () => {
    const gate = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockReturnValueOnce(gate.promise));
    const first = vi.fn();
    const second = vi.fn();
    const a = client.request("/query", { method: "POST", body: { q: 1 }, onMeta: first });
    const b = client.request("/query", { method: "POST", body: { q: 1 }, onMeta: second });
    gate.resolve(timed({ ok: true }));
    await Promise.all([a, b]);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});
