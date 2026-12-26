import { describe, expect, it } from "vitest";

import { isUnread, withSeen } from "./session-status";

const at = (n: number) => new Date(Date.UTC(2026, 9, 18, 10, n)).toISOString();
const session = (id: string, minute: number) => ({ id, last_message_at: at(minute) });

describe("isUnread：有新回答而这台设备没看过", () => {
  it("看过之后又有新消息才算未读", () => {
    expect(isUnread(session("a", 5), { a: at(3) }, null)).toBe(true);
    expect(isUnread(session("a", 5), { a: at(5) }, null)).toBe(false);
  });
  it("这台设备从没见过的会话不算未读（否则第一次打开列表满屏蓝点）", () => {
    expect(isUnread(session("a", 5), {}, null)).toBe(false);
  });
  it("正在看的那个会话不算未读", () => {
    expect(isUnread(session("a", 5), { a: at(3) }, "a")).toBe(false);
  });
});

describe("withSeen：打开列表时记账", () => {
  it("没见过的会话记下当前时间当基线；正在看的记到最新", () => {
    const next = withSeen({ b: at(1) }, [session("a", 5), session("b", 4)], "b");
    expect(next).toEqual({ a: at(5), b: at(4) });
  });
  it("没有变化就返回原对象（调用方据此决定要不要写存储）", () => {
    const seen = { a: at(5) };
    expect(withSeen(seen, [session("a", 5)], null)).toBe(seen);
  });
  it("已有的记录不会往回退，也不会被不是正在看的会话的新消息推进", () => {
    const seen = { a: at(5), c: at(2) };
    const next = withSeen(seen, [session("a", 3), session("c", 9)], null);
    expect(next).toBe(seen);
  });
});
