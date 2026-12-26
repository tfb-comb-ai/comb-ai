import { afterEach, describe, expect, it, vi } from "vitest";

import {
  colorOf,
  followFileEvents,
  initialOf,
  isNewer,
  positionLabel,
  positionOf,
  showTarget,
} from "./presence";

describe("在场的位置", () => {
  it("选区 → 粗粒度位置：不带选中的文字，区域里的怪字符去掉", () => {
    expect(positionOf({ format: "xlsx", sheet: "Sheet1", range: "A1:C9", text: "机密" })).toEqual({
      sheet: "Sheet1",
      range: "A1:C9",
    });
    expect(positionOf({ format: "docx", paragraph: 3, paragraphEnd: 5, text: "x" })).toEqual({
      paragraph: 3,
    });
    expect(positionOf({ format: "pptx", slide: "7", page: 3, elements: ["1"], text: "" })).toEqual({
      page: 3,
    });
    expect(positionOf(null)).toBeNull();
  });

  it("位置 → 头像提示文字、跳转命令（表名带引号，Markdown 没有可跳的）", () => {
    expect(positionLabel({ sheet: "Sheet1", range: "A1:C9" })).toBe("Sheet1!A1:C9");
    expect(showTarget({ sheet: "销售 '25", range: "B2" })).toEqual({
      action: "select",
      target: { range: "'销售 ''25'!B2" },
    });
    expect(showTarget({ paragraph: 3 })).toEqual({ action: "scroll_to", target: { paragraph: 3 } });
    expect(showTarget({ page: 2 })).toEqual({ action: "scroll_to", target: { page: 2 } });
    expect(showTarget({ line: 4 })).toBeNull();
    expect(positionLabel(null)).toBeNull();
  });

  it("同一个人同一个颜色；AI 用主色；头像字", () => {
    expect(colorOf("u1", "user")).toBe(colorOf("u1", "user"));
    expect(colorOf("u1", "assistant")).toBe("var(--primary)");
    expect(initialOf("张三")).toBe("三");
    expect(initialOf("alice")).toBe("A");
    expect(initialOf(" ")).toBe("?");
  });

  it("推送的版本比缓存新：版本号大了，或同一版被改写（updated_at 晚了）", () => {
    const cached = { latest_version: 2, updated_at: "2026-11-21T01:00:00Z" };
    expect(isNewer({ version: 3, updated_at: "2026-11-21T00:00:00Z" }, cached)).toBe(true);
    expect(isNewer({ version: 2, updated_at: "2026-11-21T01:00:01Z" }, cached)).toBe(true);
    expect(isNewer({ version: 2, updated_at: "2026-11-21T01:00:00.000Z" }, cached)).toBe(false);
    expect(isNewer({ version: 1, updated_at: "2026-11-21T02:00:00Z" }, cached)).toBe(false);
  });
});

describe("followFileEvents：读 SSE、断了重连", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("一次连接里的事件逐条交出；服务端断开后重连，404 就不再连", async () => {
    const chunks = [
      'data: {"type":"hello","version":1,"people":[]}\n\n: ping\n\ndata: {"type":"ver',
      'sion","version":2}\n\n',
    ];
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls > 1)
          return new Response(JSON.stringify({ error: { code: "NOT_FOUND" } }), { status: 404 });
        const body = new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
            controller.close();
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    const events: unknown[] = [];
    const states: boolean[] = [];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const stop = followFileEvents("f1", "tab-12345678", {
      event: (e) => events.push(e),
      state: (s) => states.push(s),
    });
    await vi.waitFor(() => expect(calls).toBe(1));
    await vi.waitFor(() => expect(events).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(1500);
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(events).toEqual([
      { type: "hello", version: 1, people: [] },
      { type: "version", version: 2 },
    ]);
    expect(states[0]).toBe(true);
    expect(states.at(-1)).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toBe(2);
    stop();
    vi.useRealTimers();
  });
});
