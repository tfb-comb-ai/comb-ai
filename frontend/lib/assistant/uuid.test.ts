import { afterEach, describe, expect, it, vi } from "vitest";

import { uuid } from "./uuid";

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => vi.unstubAllGlobals());

describe("uuid：非安全上下文（普通 http 访问）里 crypto.randomUUID 不存在也要能用", () => {
  it("有 randomUUID 时直接用它", () => {
    expect(uuid()).toMatch(V4);
  });

  it("没有 randomUUID 时用 getRandomValues 拼出合法的 v4，且不重复", () => {
    const real = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => real(bytes) });
    const ids = new Set(Array.from({ length: 200 }, () => uuid()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(V4);
  });
});
