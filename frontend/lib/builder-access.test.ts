import { describe, expect, it } from "vitest";
import {
  builderPermission,
  canDiscoverBuilders,
  canDiscoverWorkflows,
  canUpload,
} from "./builder-access";
import type { ResourceSummary } from "./contracts.gen";
import { navFor } from "./nav";

describe("安全定义建设与执行权限", () => {
  it("仅资源manage也能发现所属模块，外空间和共享目录不构造空间能力", () => {
    const resource = (
      kind: ResourceSummary["kind"],
      extra: Partial<ResourceSummary> = {},
    ): ResourceSummary => ({
      kind,
      id: "managed",
      name: "managed",
      space_id: "own",
      parent_id: null,
      parent_kind: null,
      permissions: ["manage"],
      inherit: true,
      shared: false,
      platform_required_actions: [],
      ...extra,
    });
    expect(canDiscoverBuilders([], [resource("table")], "own")).toBe(true);
    expect(canDiscoverWorkflows([], [resource("workflow")], "own")).toBe(true);
    expect(canDiscoverBuilders([], [resource("table", { space_id: "other" })], "own")).toBe(false);
    expect(canDiscoverWorkflows([], [resource("workflow", { shared: true })], "own")).toBe(false);
    expect(canDiscoverBuilders([], [resource("table")], undefined)).toBe(false);

    expect(canDiscoverBuilders([], [resource("folder")], "own")).toBe(false);
    expect(canDiscoverWorkflows([], [resource("folder")], "own")).toBe(false);

    expect(canDiscoverBuilders([], [resource("model", { permissions: ["view"] })], "own")).toBe(
      false,
    );
    expect(canDiscoverBuilders([], [resource("model")], "own")).toBe(true);
    const keys = navFor("viewer", [], [resource("table"), resource("workflow")], "own").flatMap(
      (section) => section.items.map((item) => item.key),
    );
    expect(keys).toEqual(expect.arrayContaining(["data-factory", "workflows"]));
    expect(keys).not.toContain("sql");
  });
  const editor = {
    kind: "model" as const,
    role: "viewer",
    spaceId: "space-a",
    capabilities: ["models.create", "models.edit", "models.publish"],
    resourceActions: ["view", "edit", "publish"],
    archived: false,
  };
  it("空间能力只负责发现与新建，已有定义仍必须有有效资源动作", () => {
    expect(canDiscoverBuilders(editor.capabilities)).toBe(true);
    expect(builderPermission(editor, "create")).toBe(true);
    expect(builderPermission(editor, "edit")).toBe(true);
    expect(builderPermission({ ...editor, resourceActions: ["view"] }, "edit")).toBe(false);
    expect(builderPermission({ ...editor, resourceActions: undefined }, "edit")).toBe(false);
  });
  it("模型定义发布可独立授权，SQL集合发布、预览、运行仍需平台管理员", () => {
    expect(builderPermission(editor, "publish")).toBe(true);
    for (const kind of ["collection", "workflow"] as const) {
      const access = { ...editor, kind, resourceActions: ["edit", "publish", "preview", "run"] };
      expect(builderPermission(access, "edit")).toBe(true);
      for (const action of ["publish", "preview", "run"] as const)
        expect(builderPermission(access, action)).toBe(false);
      expect(builderPermission({ ...access, role: "admin" }, "publish")).toBe(true);
    }
    expect(
      builderPermission({ ...editor, kind: "table", resourceActions: ["preview"] }, "preview"),
    ).toBe(false);
  });
  it("管理员不能绕过空间资源ACL；平台定义与归档保留原来的门槛", () => {
    expect(builderPermission({ ...editor, role: "admin", resourceActions: [] }, "edit")).toBe(
      false,
    );
    expect(builderPermission({ ...editor, spaceId: null }, "edit")).toBe(false);
    expect(builderPermission({ ...editor, role: "admin", spaceId: null }, "edit")).toBe(true);
    expect(builderPermission({ ...editor, archived: true }, "edit")).toBe(false);
    expect(builderPermission({ ...editor, archived: true }, "create")).toBe(false);
    expect(builderPermission({ ...editor, spaceId: undefined }, "edit")).toBe(false);
  });
  it("导航只增加获准定义模块，SQL、上传和运行历史保持平台门槛", () => {
    const items = navFor("viewer", ["models.edit", "workflows.create"]).flatMap((s) => s.items);
    expect(items.map((i) => i.key)).toEqual(expect.arrayContaining(["data-factory", "workflows"]));
    for (const key of ["sql", "upload", "runs", "workflow-runs", "jobs"])
      expect(items.some((i) => i.key === key)).toBe(false);
    expect(
      navFor("viewer", ["members.manage"])
        .flatMap((s) => s.items)
        .some((i) => i.key === "data-factory"),
    ).toBe(false);
  });
});

describe("「数据建设」整组只给建设者（空间角色重划 2026-11-24）", () => {
  const resource = (kind: ResourceSummary["kind"], permissions: string[]): ResourceSummary => ({
    kind,
    id: kind,
    name: kind,
    space_id: "own",
    parent_id: null,
    parent_kind: null,
    permissions: permissions as ResourceSummary["permissions"],
    inherit: true,
    shared: false,
    platform_required_actions: [],
  });
  const sections = (capabilities: string[], resources: ResourceSummary[] = []) =>
    navFor("viewer", capabilities, resources, "own").map((s) => s.key);

  const everyone = [resource("model", ["view", "use"]), resource("folder", ["manage"])];

  it("报表用户、报表管理员看不到数据建设", () => {
    const user = ["reports.view", "reports.create", "reports.edit", "models.use", "code.edit"];
    const admin = [...user, "reports.manage", "folders.manage", "code.review", "portal.edit"];
    expect(sections(user, everyone)).not.toContain("data");
    expect(sections(admin, everyone)).not.toContain("data");
  });

  it("数据分析师 / 数仓开发看得到，代码仓库和模型调用方式在里面", () => {
    const keys = navFor("viewer", ["datasets.view", "models.edit", "code.edit"], [], "own")
      .filter((s) => s.key === "data")
      .flatMap((s) => s.items.map((i) => i.key));
    expect(keys).toEqual(expect.arrayContaining(["data-factory", "code", "model-access"]));
  });

  it("被单独授权了一个数据集的人也看得到（它默认不可见，看得到就是授权的）", () => {
    expect(sections([], [resource("collection", ["view"])])).toContain("data");
  });

  it("平台管理员照旧看得到", () => {
    expect(navFor("admin").map((s) => s.key)).toContain("data");
  });
});

describe("「定时任务」和后端任务中心同一个范围", () => {
  const keys = (role: string, capabilities: string[]) =>
    navFor(role, capabilities, [], "own").flatMap((s) => s.items.map((i) => i.key));

  it("数据分析师 / 数仓开发看得到（原来只有平台管理员）", () => {
    expect(keys("viewer", ["datasets.view", "datasets.schedule"])).toContain("schedules");
  });

  it("报表用户、报表管理员看不到：进去也是空的", () => {
    const report = [
      "reports.view",
      "reports.manage",
      "models.use",
      "code.review",
      "folders.manage",
    ];
    expect(keys("viewer", report)).not.toContain("schedules");
  });

  it("平台管理员照旧看得到；其余平台入口不跟着放开", () => {
    expect(keys("admin", [])).toContain("schedules");
    const analyst = keys("viewer", ["datasets.view"]);
    for (const key of ["runs", "jobs", "workflow-runs"]) expect(analyst).not.toContain(key);
  });
});

describe("canUpload", () => {
  it("平台管理员可以", () => expect(canUpload("admin", [])).toBe(true));
  it("有新建或编辑表资产权限的成员可以", () => {
    expect(canUpload("viewer", ["tables.create"])).toBe(true);
    expect(canUpload("viewer", ["tables.edit"])).toBe(true);
  });
  it("只能查看的不行", () => {
    expect(canUpload("viewer", ["tables.view", "datasets.run"])).toBe(false);
    expect(canUpload(undefined, [])).toBe(false);
  });
});
