import { describe, expect, it } from "vitest";

import type { LogLine, LogStream } from "./contracts.gen";
import {
  DEFAULT_FORM,
  defaultStream,
  formatBytes,
  formatDuration,
  formatLogTime,
  groupStreams,
  isAbnormal,
  lineDetail,
  resolveForm,
  sameForm,
  searchPath,
  toLocalInput,
  type LogForm,
} from "./system-logs";

const NOW = Date.parse("2026-11-22T10:00:00.000Z");
const form = (patch: Partial<LogForm> = {}): LogForm => ({
  ...DEFAULT_FORM,
  stream: "api.log",
  ...patch,
});

describe("时间范围", () => {
  it("快捷范围按现在往前推，结束留 1 秒余量（结束不含，刚写下的那行也要算进来）", () => {
    const q = resolveForm(form({ preset: "15m" }), NOW);
    expect(q).toMatchObject({
      start: "2026-11-22T09:45:00.000Z",
      end: "2026-11-22T10:00:01.000Z",
    });
    expect(resolveForm(form({ preset: "1h" }), NOW)).toMatchObject({
      start: "2026-11-22T09:00:00.000Z",
    });
    expect(resolveForm(form({ preset: "24h" }), NOW)).toMatchObject({
      start: "2026-11-21T10:00:00.000Z",
    });
    expect(resolveForm(form({ preset: "7d" }), NOW)).toMatchObject({
      start: "2026-11-15T10:00:00.000Z",
    });
  });
  it("默认是最近 1 小时", () => {
    expect(DEFAULT_FORM.preset).toBe("1h");
  });
  it("自选起止按浏览器本地时间读，起不早于止、超过 31 天都给出原因而不发请求", () => {
    const start = toLocalInput(Date.parse("2026-11-01T00:00:00Z"));
    const end = toLocalInput(Date.parse("2026-11-02T00:00:00Z"));
    expect(
      resolveForm(form({ preset: "custom", customStart: start, customEnd: end }), NOW),
    ).toMatchObject({
      start: "2026-11-01T00:00:00.000Z",
      end: "2026-11-02T00:00:00.000Z",
    });
    expect(
      resolveForm(form({ preset: "custom", customStart: end, customEnd: start }), NOW),
    ).toEqual({
      error: "order",
    });
    const far = toLocalInput(Date.parse("2026-12-03T00:00:00Z"));
    expect(
      resolveForm(form({ preset: "custom", customStart: start, customEnd: far }), NOW),
    ).toEqual({
      error: "too_long",
    });
    expect(resolveForm(form({ preset: "custom", customStart: "", customEnd: end }), NOW)).toEqual({
      error: "missing",
    });
  });
  it("没选日志流不查", () => {
    expect(resolveForm({ ...DEFAULT_FORM, stream: "" }, NOW)).toEqual({ error: "stream" });
  });
});

describe("查询串", () => {
  it("空值不带，字符串去掉首尾空白", () => {
    const q = resolveForm(form({ event: "  ", q: " boom ", requestId: "" }), NOW);
    if ("error" in q) throw new Error("应能解析");
    const params = new URLSearchParams(searchPath(q).split("?")[1]);
    expect([...params.keys()].sort()).toEqual(["end", "limit", "q", "start", "stream"]);
    expect(params.get("q")).toBe("boom");
    expect(params.get("stream")).toBe("api.log");
  });
  it("级别、事件、只看异常、用户、请求编号、游标都按接口的名字带上", () => {
    const q = resolveForm(
      form({
        level: "warning",
        event: "http_request",
        problems: true,
        user: "u-1",
        requestId: "abc-123",
      }),
      NOW,
    );
    if ("error" in q) throw new Error("应能解析");
    const params = new URLSearchParams(searchPath(q, "CUR").split("?")[1]);
    expect(params.get("level")).toBe("warning");
    expect(params.get("event")).toBe("http_request");
    expect(params.get("problems")).toBe("true");
    expect(params.get("user")).toBe("u-1");
    expect(params.get("request_id")).toBe("abc-123");
    expect(params.get("cursor")).toBe("CUR");
    expect(searchPath(q).startsWith("/admin/system-logs?")).toBe(true);
  });
  it("没开只看异常时不带 problems（不带 false，免得接口那边多一种写法）", () => {
    const q = resolveForm(form(), NOW);
    if ("error" in q) throw new Error("应能解析");
    expect(searchPath(q)).not.toContain("problems");
    expect(searchPath(q)).not.toContain("level");
  });
});

describe("条件是否变了（变了就丢游标）", () => {
  it("只看会进查询的字段，首尾空白不算变化", () => {
    expect(sameForm(form({ q: "a" }), form({ q: " a " }))).toBe(true);
    expect(sameForm(form({ q: "a" }), form({ q: "b" }))).toBe(false);
    expect(sameForm(form(), form({ problems: true }))).toBe(false);
    expect(sameForm(form(), form({ user: "u" }))).toBe(false);
    expect(sameForm(form(), form({ preset: "24h" }))).toBe(false);
  });
  it("没选自选起止时，自选框里的值不算条件", () => {
    expect(sameForm(form({ customStart: "x" }), form({ customStart: "y" }))).toBe(true);
    expect(
      sameForm(
        form({ preset: "custom", customStart: "x" }),
        form({ preset: "custom", customStart: "y" }),
      ),
    ).toBe(false);
  });
});

const line = (patch: Partial<LogLine>): LogLine => ({
  id: "api.log:1",
  file: "api.log",
  kind: "json",
  text: "",
  ...patch,
});

describe("展开一行", () => {
  it("json 行分键显示，堆栈单独拿出来", () => {
    const detail = lineDetail(
      line({
        text: JSON.stringify({
          event: "boom",
          level: "error",
          status: 500,
          extra: { a: 1 },
          exception: "Traceback\n  File x",
        }),
      }),
    );
    expect(detail.exception).toBe("Traceback\n  File x");
    expect(detail.fields).toEqual([
      ["event", "boom"],
      ["level", "error"],
      ["status", "500"],
      ["extra", '{\n  "a": 1\n}'],
    ]);
    expect(detail.raw).toBeNull();
  });
  it("解析失败、不是对象、纯文本行都显示原文", () => {
    expect(lineDetail(line({ text: "{半行" }))).toEqual({
      fields: [],
      exception: null,
      raw: "{半行",
    });
    expect(lineDetail(line({ text: "[1,2]" })).raw).toBe("[1,2]");
    expect(lineDetail(line({ kind: "text", text: '{"a":1}' })).raw).toBe('{"a":1}');
  });
});

describe("显示", () => {
  it("字节数", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(256 * 1024 * 1024)).toBe("256 MB");
    expect(formatBytes(3.25 * 1024 ** 3)).toBe("3.3 GB");
  });
  it("耗时", () => {
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(999)).toBe("999 ms");
    expect(formatDuration(1234)).toBe("1.2 s");
    expect(formatDuration(65_000)).toBe("65 s");
  });
  it("时间到毫秒，按系统展示时区（默认上海）", () => {
    expect(formatLogTime("2026-11-22T02:03:04.567Z")).toBe("2026-11-22 10:03:04.567");
    expect(formatLogTime(null)).toBe("—");
  });
  it("异常 = warning 以上或状态码 ≥ 400", () => {
    expect(isAbnormal(line({ level: "info", status: 200 }))).toBe(false);
    expect(isAbnormal(line({ level: "warning" }))).toBe(true);
    expect(isAbnormal(line({ level: "critical" }))).toBe(true);
    expect(isAbnormal(line({ level: "info", status: 404 }))).toBe(true);
  });
});

const stream = (id: string, service: string): LogStream => ({
  id,
  service,
  name: id.split("/").pop()!,
  size_bytes: 1,
  files: 1,
  updated_at: "2026-11-22T00:00:00Z",
  oldest_at: "2026-11-22T00:00:00Z",
});

describe("日志流", () => {
  it("按服务分组，api 排最前，默认选 api 的当前文件", () => {
    const list = [
      stream("web/access.log", "web"),
      stream("api/error.log", "api"),
      stream("api/api.log", "api"),
      stream("cube/cube.log", "cube"),
    ];
    expect(groupStreams(list).map((g) => [g.service, g.streams.map((s) => s.id)])).toEqual([
      ["api", ["api/api.log", "api/error.log"]],
      ["cube", ["cube/cube.log"]],
      ["web", ["web/access.log"]],
    ]);
    expect(defaultStream(list)).toBe("api/api.log");
    expect(defaultStream([stream("api.log", "api"), stream("web.log", "web")])).toBe("api.log");
    expect(defaultStream([stream("web.log", "web")])).toBe("web.log");
    expect(defaultStream([])).toBe("");
  });
});
