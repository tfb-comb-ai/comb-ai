import { describe, expect, it } from "vitest";

import { groupSessionsByTime } from "./session-groups";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();
const s = (id: string, when: string) => ({ id, last_message_at: when });
const NOW = new Date(2026, 9, 18, 15);

describe("groupSessionsByTime：今天 / 本周 / 更早", () => {
  it("按本地日历日分组，保持传入顺序，空组不返回", () => {
    const groups = groupSessionsByTime(
      [s("a", at(2026, 10, 18, 9)), s("b", at(2026, 10, 15)), s("c", at(2026, 9, 1))],
      NOW,
    );
    expect(groups.map((g) => [g.key, g.sessions.map((x) => x.id)])).toEqual([
      ["today", ["a"]],
      ["week", ["b"]],
      ["earlier", ["c"]],
    ]);
  });

  it("只有更早的会话时只返回一组", () => {
    expect(groupSessionsByTime([s("c", at(2026, 1, 1))], NOW).map((g) => g.key)).toEqual([
      "earlier",
    ]);
  });

  it("跨零点：昨天 23:59 不算今天；今天 00:00 算今天", () => {
    const groups = groupSessionsByTime(
      [
        s("late", new Date(2026, 9, 18, 0, 0, 0).toISOString()),
        s("prev", new Date(2026, 9, 17, 23, 59, 59).toISOString()),
      ],
      NOW,
    );
    expect(groups.find((g) => g.key === "today")?.sessions.map((x) => x.id)).toEqual(["late"]);
    expect(groups.find((g) => g.key === "week")?.sessions.map((x) => x.id)).toEqual(["prev"]);
  });

  it("本周的边界：6 天前算本周，7 天前算更早", () => {
    const groups = groupSessionsByTime(
      [s("six", at(2026, 10, 12)), s("seven", at(2026, 10, 11))],
      NOW,
    );
    expect(groups.find((g) => g.key === "week")?.sessions.map((x) => x.id)).toEqual(["six"]);
    expect(groups.find((g) => g.key === "earlier")?.sessions.map((x) => x.id)).toEqual(["seven"]);
  });
});

describe("groupSessionsByTime：Office MCP 的提议", () => {
  it("origin = office_mcp / mcp 的单独一组、放在最前面，不按时间分", () => {
    const groups = groupSessionsByTime(
      [
        { ...s("a", at(2026, 10, 18, 9)), origin: null },
        { ...s("p", at(2026, 9, 1)), origin: "office_mcp" },
        { ...s("q", at(2026, 9, 2)), origin: "mcp" },
      ],
      NOW,
    );
    expect(groups.map((g) => [g.key, g.sessions.map((x) => x.id)])).toEqual([
      ["proposals", ["p", "q"]],
      ["today", ["a"]],
    ]);
  });
});
