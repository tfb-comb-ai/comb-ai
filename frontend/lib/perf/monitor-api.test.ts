import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ResponseMeta } from "@/lib/api";
import type { PerfClientTimingReport, PerfRecordDetail, PerfWatchOut } from "@/lib/contracts.gen";
import type { ClientTiming } from "@/lightdash/adapter";

import {
  clientTimingReports,
  createClientTimingReporter,
  perfHeaders,
  recordedPages,
} from "./monitor-api";

const meta = (patch: Partial<ResponseMeta>): ResponseMeta => ({
  requestId: null,
  perfRecorded: false,
  serverTiming: {},
  bytes: 0,
  startedAt: 0,
  finishedAt: 0,
  ...patch,
});

const timing = (patch: Partial<ClientTiming> = {}): ClientTiming => ({
  prepareMs: 3.4,
  networkMs: 0,
  renderMs: 70.6,
  serverMs: {},
  requestIds: [],
  recordedPages: [],
  bytes: 0,
  rows: 0,
  at: 0,
  ...patch,
});

describe("perfHeaders：来源与归属头", () => {
  it("来源必带，报表和图块有就带", () => {
    expect(perfHeaders("dashboard", "dash-1", "chart-1")).toEqual({
      "X-Shuzi-Query-Source": "dashboard",
      "X-Shuzi-Report": "dash-1",
      "X-Shuzi-Tile": "chart-1",
    });
    expect(perfHeaders("explore")).toEqual({ "X-Shuzi-Query-Source": "explore" });
  });

  it("看板内嵌图的编号 `<uuid>~<键>` 照发（最长 128，同后端）", () => {
    const tile = "0b7c4b1e-0000-4000-8000-000000000000~" + "k".repeat(91);
    expect(perfHeaders("dashboard", "d".repeat(128), tile)).toEqual({
      "X-Shuzi-Query-Source": "dashboard",
      "X-Shuzi-Report": "d".repeat(128),
      "X-Shuzi-Tile": tile,
    });
  });

  it("不合后端形状的编号（超过 128 字、有空白等怪字符、空串）不发：后端本来也当没带", () => {
    expect(perfHeaders("chart", "a b", "x".repeat(129))).toEqual({
      "X-Shuzi-Query-Source": "chart",
    });
    expect(perfHeaders("chart", "", undefined)).toEqual({ "X-Shuzi-Query-Source": "chart" });
    expect(perfHeaders("chart", "a:b.c_d-1")["X-Shuzi-Report"]).toBe("a:b.c_d-1");
  });
});

describe("recordedPages：只有响应头说被记了的页才回报", () => {
  it("没有 X-Shuzi-Perf-Record: 1 的页不回报（监控没开、取数失败、共用别人的请求）", () => {
    expect(
      recordedPages([meta({ requestId: "r1" }), meta({ requestId: "r2", perfRecorded: false })]),
    ).toEqual([]);
  });

  it("被记了但没有请求编号 / 编号不合形状：没法对回那一条，不回报", () => {
    expect(
      recordedPages([
        meta({ perfRecorded: true, requestId: null }),
        meta({ perfRecorded: true, requestId: "bad id!" }),
      ]),
    ).toEqual([]);
  });

  it("每页各回各的：网络 = 这一页的往返 - 这一页服务端的 total，不会为负", () => {
    expect(
      recordedPages([
        meta({
          requestId: "r1",
          perfRecorded: true,
          startedAt: 100,
          finishedAt: 1100,
          serverTiming: { total: 862 },
        }),
        meta({ requestId: "r2", startedAt: 1100, finishedAt: 1600 }),
        meta({
          requestId: "r3",
          perfRecorded: true,
          startedAt: 0,
          finishedAt: 100,
          serverTiming: { total: 150 },
        }),
      ]),
    ).toEqual([
      { requestId: "r1", networkMs: 138 },
      { requestId: "r3", networkMs: 0 },
    ]);
  });
});

describe("clientTimingReports：报给后端的正文", () => {
  it("每个被记下的页一条：共用的准备和渲染 + 这一页自己的网络，取整", () => {
    expect(
      clientTimingReports(
        timing({
          recordedPages: [
            { requestId: "r1", networkMs: 12.4 },
            { requestId: "r2", networkMs: 99.5 },
          ],
        }),
      ),
    ).toEqual<PerfClientTimingReport[]>([
      { request_id: "r1", timing: { prepare_ms: 3, network_ms: 12, render_ms: 71 } },
      { request_id: "r2", timing: { prepare_ms: 3, network_ms: 100, render_ms: 71 } },
    ]);
  });

  it("渲染没量到就不带这个键，不报成 0", () => {
    const [report] = clientTimingReports(
      timing({ renderMs: null, recordedPages: [{ requestId: "r1", networkMs: 1 }] }),
    );
    expect(report.timing).toEqual({ prepare_ms: 3, network_ms: 1 });
  });

  it("没有被记下的页：什么都不报", () => {
    expect(clientTimingReports(timing())).toEqual([]);
  });
});

describe("回报：发一次、不抛错", () => {
  const body = (id: string): PerfClientTimingReport => ({
    request_id: id,
    timing: { prepare_ms: 1 },
  });
  let post: ReturnType<typeof vi.fn<(body: PerfClientTimingReport) => Promise<unknown>>>;
  beforeEach(() => {
    post = vi.fn<(body: PerfClientTimingReport) => Promise<unknown>>().mockResolvedValue(undefined);
  });
  const withPages = (...ids: string[]) =>
    timing({ recordedPages: ids.map((requestId) => ({ requestId, networkMs: 1 })) });

  it("同一个请求编号只报一次（重复调用、同一份分段交付两次都一样）", async () => {
    const report = createClientTimingReporter(post);
    report(withPages("r1", "r2"));
    report(withPages("r1"));
    expect(post.mock.calls.map(([sent]) => sent.request_id)).toEqual(["r1", "r2"]);
    expect(post.mock.calls[0][0]).toEqual({ ...body("r1"), timing: expect.any(Object) });
  });

  it("接口拒绝（404：不是你的、没记下；网络错误）静默吞掉，不产生未处理的拒绝", async () => {
    post.mockRejectedValue(new Error("404"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    createClientTimingReporter(post)(withPages("r1"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off("unhandledRejection", unhandled);
    expect(post).toHaveBeenCalledTimes(1);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("整理补报正文时出错（记下的计时不完整）也不往外冒", () => {
    const broken = { prepareMs: 1, renderMs: 1, recordedPages: null } as unknown as ClientTiming;
    expect(() => createClientTimingReporter(post)(broken)).not.toThrow();
    expect(post).not.toHaveBeenCalled();
  });

  it("post 同步抛错也不往外冒（不能连累图表渲染）", () => {
    post.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => createClientTimingReporter(post)(withPages("r1"))).not.toThrow();
  });

  it("记住的编号有上限，最早的先忘（长时间开着页面不涨内存）", () => {
    const report = createClientTimingReporter(post, 2);
    report(withPages("a", "b", "c"));
    report(withPages("a"));
    expect(post.mock.calls.map(([sent]) => sent.request_id)).toEqual(["a", "b", "c", "a"]);
    report(withPages("c"));
    expect(post).toHaveBeenCalledTimes(4);
  });
});

const watch = (patch: Partial<PerfWatchOut> = {}): PerfWatchOut => ({
  model_id: "m1",
  name: "估值模型",
  enabled: true,
  expires_at: "2026-11-05T06:30:00Z",
  ...patch,
});

const NOW = Date.parse("2026-11-05T02:00:00Z");
