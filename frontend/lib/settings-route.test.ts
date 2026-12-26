import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LEGACY_ROUTES,
  SETTINGS_SECTIONS,
  isSettingsPath,
  legacySettingsRedirect,
  resolveSettingsRoute,
  settingsHref,
  workspacePathFor,
} from "./settings-route";
import {
  settingsNavigationFor,
  settingsScopesFor,
  TENANT_PLATFORM_SECTIONS,
} from "./settings-navigation";

describe("设置中心的范围与深链接", () => {
  it("每个分区在每个语种都有名字，否则菜单上显示的是键名", () => {
    const locales = new URL("../i18n/locales/", import.meta.url);
    for (const locale of readdirSync(locales)) {
      const words = JSON.parse(readFileSync(new URL(`${locale}/common.json`, locales), "utf8"));
      const missing = Object.values(SETTINGS_SECTIONS)
        .flat()
        .filter((section) => !words[`settings.section.${section}`]);
      expect(missing, locale).toEqual([]);
    }
  });

  it("MCP 调用记录在个人设置里，人人可见（能看到什么由后端按身份收口）", () => {
    for (const role of ["viewer", "admin"]) {
      const item = settingsNavigationFor("account", role).find((x) => x.section === "mcp-calls");
      expect(item?.labelKey).toBe("common:settings.section.mcp-calls");
    }
  });

  it("按明确配置路由分类，admin业务路径继续留在工作区", () => {
    expect(resolveSettingsRoute("/admin/capabilities")).toMatchObject({
      scope: "platform",
      section: "capabilities",
    });
    expect(resolveSettingsRoute("/admin/connections")).toMatchObject({
      scope: "spaces",
      section: "connections",
    });
    for (const path of [
      "/admin/datasets/edit",
      "/admin/collections",
      "/admin/upload",
      "/admin/runs",
      "/admin/jobs",
    ]) {
      expect(isSettingsPath(path)).toBe(false);
      expect(resolveSettingsRoute(path)).toBeNull();
    }
  });
  it("空间管理目标由targetSpace传递，不混用分享链接的space参数", () => {
    const route = { scope: "spaces" as const, section: "members", targetSpace: "team-b" };
    const href = settingsHref(route, new URLSearchParams("space=team-a&id=script-1"));
    expect(href).not.toContain("space=");
    expect(href).toContain("id=script-1");
    expect(resolveSettingsRoute("/settings", href.split("?")[1])).toEqual(route);
  });
  it("切范围丢弃无关targetSpace，非法分类回到该范围首项", () => {
    expect(
      resolveSettingsRoute("/settings", "scope=platform&section=tokens&targetSpace=secret"),
    ).toEqual({ scope: "platform", section: "users", targetSpace: null });
    expect(resolveSettingsRoute("/settings", "scope=bad&section=bad")).toEqual({
      scope: "account",
      section: "profile",
      targetSpace: null,
    });
  });
  it("进入设置不会替换工作区返回地址或打开的业务页签", () => {
    const draft = "/workflows/edit?id=workflow-a";
    let last = workspacePathFor(draft);
    last = workspacePathFor(
      settingsHref({ scope: "spaces", section: "members", targetSpace: "team-b" }),
      last,
    );
    last = workspacePathFor("/admin/capabilities?id=capability-a", last);
    expect(last).toBe(draft);
    expect(workspacePathFor("/reports?file=chart-a", last)).toBe("/reports?file=chart-a");
  });
  it("普通用户不获得平台菜单，但账户和空间设置均可进入", () => {
    expect(settingsScopesFor("viewer")).toEqual(["account", "spaces"]);
    expect(settingsScopesFor(undefined)).toEqual(["account", "spaces"]);
    expect(settingsNavigationFor("platform", "viewer")).toEqual([]);
    expect(settingsNavigationFor("platform", "admin").map((item) => item.section)).toContain(
      "capabilities",
    );
    expect(settingsNavigationFor("spaces", "viewer").map((item) => item.section)).toContain(
      "members",
    );
  });
  it("空间里的 MCP 调用记录只给能管理空间的人", () => {
    const has = (spaceManage: boolean) =>
      settingsNavigationFor("spaces", "viewer", undefined, { spaceManage }).some(
        (item) => item.section === "mcp-calls",
      );
    expect(has(false)).toBe(false);
    expect(has(true)).toBe(true);
    expect(
      settingsNavigationFor("platform", "admin").some((item) => item.section === "mcp-calls"),
    ).toBe(true);
  });
  it("非默认租户的管理员在平台域里只看到他那个租户用得了的几项", () => {
    const sections = (tenant?: string) =>
      settingsNavigationFor("platform", "admin", tenant).map((item) => item.section);

    expect(sections("t1")).toEqual([
      "ai",
      "credentials",
      "system-variables",
      "mcp-calls",
      "recycle",
    ]);

    for (const closed of [
      "users",
      "providers",
      "outbound",
      "connections",
      "clients",
      "capabilities",
      "storage",
      "timezone",
      "branding",
      "cube",
      "semantic-server",
      "drivers",
      "error-logs",
      "system-logs",
      "alert-channels",
    ])
      expect(sections("t1")).not.toContain(closed);

    const ops = settingsNavigationFor("platform", "admin").map((item) => item.section);
    expect(ops.indexOf("system-logs")).toBe(ops.indexOf("error-logs") + 1);
    expect(
      settingsNavigationFor("platform", "admin").find((item) => item.section === "system-logs")
        ?.group,
    ).toBe("operations");

    expect(
      settingsNavigationFor("platform", "admin").find((item) => item.section === "alert-channels")
        ?.group,
    ).toBe("operations");

    expect(sections("default")).toEqual(sections());
    expect(sections("default")).toEqual(
      settingsNavigationFor("platform", "admin").map((item) => item.section),
    );
    expect(sections("default")).toContain("users");
    expect(TENANT_PLATFORM_SECTIONS.every((section) => sections("default").includes(section))).toBe(
      true,
    );

    expect(settingsNavigationFor("platform", "viewer", "t1")).toEqual([]);
    expect(settingsNavigationFor("spaces", "admin", "t1")).toEqual(
      settingsNavigationFor("spaces", "admin"),
    );
  });
  it("空间设置里的「性能监控」只有给了 performance 才出现，归在维护组", () => {
    const sections = (performance?: boolean) =>
      settingsNavigationFor("spaces", "member", "default", { performance }).map(
        (item) => item.section,
      );
    expect(sections()).not.toContain("performance");
    expect(sections(false)).not.toContain("performance");
    expect(sections(true)).toContain("performance");
    const item = settingsNavigationFor("spaces", "member", "default", { performance: true }).find(
      (entry) => entry.section === "performance",
    );
    expect(item?.group).toBe("maintenance");
    expect(item?.labelKey).toBe("common:settings.section.performance");

    expect(resolveSettingsRoute("/settings", "scope=account&section=performance")?.section).toBe(
      "profile",
    );
    expect(resolveSettingsRoute("/settings", "scope=spaces&section=performance")?.section).toBe(
      "performance",
    );
  });
  it("旧平台URL的scope参数不能把管理员页伪装成账户设置", () => {
    expect(resolveSettingsRoute("/admin/providers", "scope=account&section=profile")).toEqual({
      scope: "platform",
      section: "providers",
      targetSpace: null,
    });
    expect(
      resolveSettingsRoute("/settings/outbound", "scope=spaces&section=overview"),
    ).toMatchObject({ scope: "platform", section: "outbound" });
  });
});

describe("设置区域只挂在 /settings 一个路由上", () => {
  it("旧设置路径跳到 /settings 后落在同一个分区", () => {
    const queries = [
      "",
      "scope=account",
      "scope=platform",
      "scope=spaces&targetSpace=s1&section=members",
      "targetSpace=s1",
      "id=x",
    ];
    for (const path of Object.keys(LEGACY_ROUTES))
      for (const query of queries) {
        const href = legacySettingsRedirect(path, query)!;
        expect(href.startsWith("/settings?"), `${path}?${query}`).toBe(true);
        expect(resolveSettingsRoute("/settings", href.split("?")[1]), `${path}?${query}`).toEqual(
          resolveSettingsRoute(path, query),
        );
      }
    expect(legacySettingsRedirect("/settings", "scope=account")).toBeNull();
    expect(legacySettingsRedirect("/explore")).toBeNull();
  });

  it("外壳不引用设置区域：否则开发模式每个路由都连带编译全部设置页和 Lightdash（首编 20s，去掉后 2s）", () => {
    const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
    expect(shell).not.toMatch(/settings\/settings-content/);
  });

  it("成员空间（别人的个人空间）只给管理员，是“空间”这一层的入口", () => {
    const sections = (role: string) =>
      settingsNavigationFor("spaces", role).map((item) => item.section);
    expect(sections("admin")).toContain("member-spaces");
    expect(sections("viewer")).not.toContain("member-spaces");
    const route = resolveSettingsRoute("/settings", "scope=spaces&section=member-spaces");
    expect(route).toEqual({ scope: "spaces", section: "member-spaces", targetSpace: null });
  });
});
