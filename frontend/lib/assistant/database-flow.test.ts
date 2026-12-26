import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";

import { canMigrate, conversationsIn, needsOverwrite } from "./database-flow";

describe("needsOverwrite：只有「目标库非空」才进入覆盖确认", () => {
  it("TARGET_NOT_EMPTY 的 ApiError 才算；别的错误和非 ApiError 都不算", () => {
    expect(needsOverwrite(new ApiError("TARGET_NOT_EMPTY", "x", 409, null))).toBe(true);
    expect(needsOverwrite(new ApiError("MIGRATION_FAILED", "x", 500, null))).toBe(false);
    expect(needsOverwrite(new ApiError("MIGRATION_BUSY", "x", 409, null))).toBe(false);
    expect(needsOverwrite(new Error("TARGET_NOT_EMPTY"))).toBe(false);
    expect(needsOverwrite(null)).toBe(false);
  });
});

describe("canMigrate", () => {
  const ok = { url: "postgresql://u:p@h/db", secretConfigured: true, busy: false };
  it("有地址、有密钥、没在迁移才能点", () => {
    expect(canMigrate(ok)).toBe(true);
    expect(canMigrate({ ...ok, url: "   " })).toBe(false);
    expect(canMigrate({ ...ok, secretConfigured: false })).toBe(false);
    expect(canMigrate({ ...ok, busy: true })).toBe(false);
  });
});

describe("conversationsIn", () => {
  it("从各表行数里取会话数，没有就是 0", () => {
    expect(
      conversationsIn([
        { name: "session", rows: 4 },
        { name: "message", rows: 9 },
      ]),
    ).toBe(4);
    expect(conversationsIn([])).toBe(0);
  });
});
