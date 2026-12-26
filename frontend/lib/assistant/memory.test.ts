import { describe, expect, it } from "vitest";

import {
  accessActionLabel,
  bindingState,
  serverBindingState,
  sourceLabel,
  staleSince,
  validateWork,
} from "./memory";
import { t } from "./text";

describe("bindingState", () => {
  const binding = { space_id: "s", kind: "model" as const, code: "m" };

  it("is ok when the space still has the object", () => {
    expect(bindingState(binding, [{ kind: "model", code: "m" }])).toBe("ok");
  });

  it("is missing when the list was read and the object is not in it", () => {
    expect(bindingState(binding, [{ kind: "dataset", code: "m" }])).toBe("missing");
    expect(bindingState(binding, [])).toBe("missing");
  });

  it("is unknown when the list could not be read (do not flag it as broken)", () => {
    expect(bindingState(binding, undefined)).toBe("unknown");
  });
});

describe("sourceLabel", () => {
  it("names where each version came from", () => {
    expect(sourceLabel({ via: "settings", actor_id: "u1" })).toBe("设置页");
    expect(sourceLabel({ via: "chat", actor_id: "u1", session_id: "a" })).toBe("对话里批准");
    expect(sourceLabel({ via: "admin", actor_id: "admin7" })).toBe("管理员 admin7 修改");
    expect(sourceLabel({ via: "rollback", actor_id: "u1", from_version: 2 })).toBe("恢复自第 2 版");
    expect(sourceLabel({ via: "migration", actor_id: "u1" })).toBe("从个人偏好迁移");
  });
});

describe("validateWork", () => {
  it("lists what is wrong before saving", () => {
    expect(validateWork({ title: "", description: "", body: "x" })).toEqual(["标题不能为空"]);
    expect(validateWork({ title: "t", description: "", body: " " })).toEqual(["正文不能为空"]);
    expect(
      validateWork({ title: "t".repeat(61), description: "d".repeat(301), body: "x" }),
    ).toEqual(["标题最多 60 个字符", "描述最多 300 个字符"]);
    expect(validateWork({ title: "t", description: "", body: "x".repeat(8001) })).toEqual([
      "正文最多 8000 个字符",
    ]);
    expect(validateWork({ title: "t", description: "d", body: "b" })).toEqual([]);
  });
});

describe("accessActionLabel：审阅记录里写清打开的是什么", () => {
  it("打开会话、导出会话、查看成员记忆各是各的", () => {
    expect(accessActionLabel("view")).toBe(t.actionOpened());
    expect(accessActionLabel("export")).toBe(t.actionExported());
    expect(accessActionLabel("memory_view")).toBe("查看了成员记忆");
  });
});

describe("staleSince：三个月没用到的可以清理", () => {
  const now = new Date("2026-10-31T00:00:00Z");
  const note = (last: string | null, created = "2026-01-01T00:00:00Z") => ({
    last_used_at: last,
    updated_at: created,
  });

  it("最近用到超过 90 天、或从没用过且建了超过 90 天的，提示可以清理", () => {
    expect(staleSince(note("2026-07-01T00:00:00Z"), now)).toBe(true);
    expect(staleSince(note(null), now)).toBe(true);
  });

  it("90 天内用到过、或刚建的，不打扰", () => {
    expect(staleSince(note("2026-10-01T00:00:00Z"), now)).toBe(false);
    expect(staleSince(note(null, "2026-10-20T00:00:00Z"), now)).toBe(false);
  });
});

describe("serverBindingState", () => {
  it("按空间 + 种类 + 编码找服务端给的失效状态，没有就是 undefined（回落到资源清单判断）", () => {
    const stale = [
      { space_id: "s1", kind: "model" as const, code: "m", status: "retired" as const },
      { space_id: "s2", kind: "dataset" as const, code: "d", status: "missing" as const },
    ];
    expect(serverBindingState({ space_id: "s1", kind: "model", code: "m" }, stale)).toBe("retired");
    expect(serverBindingState({ space_id: "s2", kind: "dataset", code: "d" }, stale)).toBe(
      "missing",
    );
    expect(serverBindingState({ space_id: "s2", kind: "model", code: "m" }, stale)).toBeUndefined();
    expect(
      serverBindingState({ space_id: "s1", kind: "model", code: "m" }, undefined),
    ).toBeUndefined();
  });
});
