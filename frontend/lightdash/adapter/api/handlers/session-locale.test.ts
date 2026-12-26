import { afterEach, describe, expect, it } from "vitest";
import { setRuntimeLocale } from "@/i18n/runtime";
import type { Backend } from "../backend";
import type { SpaceSummary } from "@/lib/contracts.gen";
import { MODEL } from "../../cube/model.test.fixture";
import { createSession } from "./session";

afterEach(async () => {
  await setRuntimeLocale("zh-CN");
});
describe("报表会话语言缓存", () => {
  it("重新标注授权缓存而不再次读取 schema、清空查询或丢失报表的保存基线", async () => {
    const model = structuredClone(MODEL);
    Object.assign(model.members[0], { localizations: { en: { title: "Asset valuation" } } });
    const calls: string[] = [];
    const backend: Backend = {
      async get<T>(path: string): Promise<T> {
        calls.push(path);
        return (path === "/semantic-models/published" ? [model] : model) as T;
      },
      async send<T>(): Promise<T> {
        throw new Error("语言切换不能写后端");
      },
    };
    const session = createSession(backend, () => ({
      space: { id: "s1" } as SpaceSummary,
      userId: "u1",
    }));
    const query = { preserved: true };
    session.queries.set("query", query as never);
    const baseline = {
      kind: "dashboard",
      code: "board",
      files: { "dashboard.yaml": "b1" },
    } as const;
    session.bases.set("dashboard", baseline);
    await setRuntimeLocale("zh-CN");
    const zh = await session.explore("valuation__asset_view");
    await setRuntimeLocale("en");
    const en = await session.explore("valuation__asset_view");
    expect(en.explore.label).toBe("Asset valuation");
    expect(zh.explore.label).toBe("资产估值");
    expect(en.fields).toEqual(zh.fields);
    expect(calls).toHaveLength(2);
    expect(session.queries.get("query")).toBe(query);
    expect(session.bases.get("dashboard")).toBe(baseline);
    await setRuntimeLocale("zh-CN");
    expect(await session.explore("valuation__asset_view")).toBe(zh);
  });
});
