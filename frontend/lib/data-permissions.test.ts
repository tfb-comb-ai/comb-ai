import { describe, expect, it } from "vitest";
import { tabFromSearch, tabHref } from "./data-permissions";

describe("数据权限页签", () => {
  it("地址里的 tab 认得出就用，认不出回到行权限", () => {
    expect(tabFromSearch(new URLSearchParams("tab=people"))).toBe("people");
    expect(tabFromSearch(new URLSearchParams("tab=groups"))).toBe("groups");
    expect(tabFromSearch(new URLSearchParams("tab=x"))).toBe("rules");
    expect(tabFromSearch(new URLSearchParams(""))).toBe("rules");
  });
  it("切页签保留设置页的分区和目标空间，人只在查人员权限时带", () => {
    const base = new URLSearchParams(
      "scope=spaces&section=row-policy&targetSpace=s1&tab=rules&user=old&space=x",
    );
    const people = new URL(tabHref(base, "people", "u1"), "http://h");
    expect(people.pathname).toBe("/settings");
    expect(people.searchParams.get("scope")).toBe("spaces");
    expect(people.searchParams.get("section")).toBe("row-policy");
    expect(people.searchParams.get("targetSpace")).toBe("s1");
    expect(people.search).toContain("tab=people&user=u1");
    expect(people.searchParams.has("space")).toBe(false);
    const rules = new URL(tabHref(base, "rules", "u1"), "http://h");
    expect(rules.searchParams.get("tab")).toBe("rules");
    expect(rules.searchParams.has("user")).toBe(false);
  });
});
