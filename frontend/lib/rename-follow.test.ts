import { describe, expect, it } from "vitest";

import { needsFollowers, prepareFollowers, renamesOf, type Rewrite } from "./rename-follow";


const check = {
  renames: [{ explore: "m__v", type: "field" as const, old: "v_a", new: "v_b" }],
  follow: [
    { kind: "chart", code: "c1", name: "", included: false, auto: false, changes: [] },
    { kind: "chart", code: "c2", name: "", included: false, auto: false, changes: [] },
    { kind: "dashboard", code: "d1", name: "", included: false, auto: false, changes: [] },
  ],
};
const docs: Record<string, { definition: Record<string, unknown>; files: Record<string, string> }> =
  {
    "chart/c1": { definition: { uses: "v_a" }, files: { "c1/chart.yaml": "1" } },
    "chart/c2": { definition: { uses: "v_x" }, files: { "c2/chart.yaml": "2" } },
  };
const read = async (kind: string, code: string) => (docs[`${kind}/${code}`] as never) ?? null;
const rewrite: Rewrite = async (_kind, definition, renames) => {
  const changed = definition.uses === renames[0].from;
  return { definition: changed ? { uses: renames[0].to } : definition, changed };
};

describe("prepareFollowers", () => {
  it("改了的带上（基线是线上的文件），没改的不带，读不到的记成失败", async () => {
    const result = await prepareFollowers(check, read, rewrite);
    expect(result.followers).toEqual([
      {
        kind: "chart",
        code: "c1",
        op: "save",
        definition: { uses: "v_b" },
        base: { "c1/chart.yaml": "1" },
      },
    ]);
    expect(result.failed).toEqual([{ kind: "dashboard", code: "d1", error: "读不到线上的定义" }]);
  });

  it("上游改写报错：记成失败，不带上", async () => {
    const broken: Rewrite = async (_k, definition) => ({
      definition,
      changed: false,
      error: "坏了",
    });
    const result = await prepareFollowers({ ...check, follow: [check.follow[0]] }, read, broken);
    expect(result).toEqual({
      followers: [],
      failed: [{ kind: "chart", code: "c1", error: "坏了" }],
    });
  });

  it("改名换成上游的写法；没有改名或只有服务端改写的就不用带", () => {
    expect(renamesOf(check)).toEqual([{ explore: "m__v", type: "field", from: "v_a", to: "v_b" }]);
    expect(needsFollowers(check)).toBe(true);
    expect(needsFollowers({ ...check, renames: [] })).toBe(false);
    expect(
      needsFollowers({ ...check, follow: [{ ...check.follow[0], kind: "model", auto: true }] }),
    ).toBe(false);
  });
});
