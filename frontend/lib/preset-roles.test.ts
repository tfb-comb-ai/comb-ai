import { describe, expect, it } from "vitest";

import { isPresetRole, roleDisplayDescription, roleDisplayName } from "./preset-roles";

describe("预置角色的显示", () => {
  it("预置角色按 system 键显示译名，自建角色原样显示", () => {
    expect(roleDisplayName({ name: "报表查看人员", system: "report_viewer" })).toBe("报表用户");
    expect(roleDisplayName({ name: "空间管理员", system: "space_admin" })).toBe("空间管理员");
    expect(roleDisplayName({ name: "自建", system: null })).toBe("自建");
    expect(roleDisplayName({ name: "自建" })).toBe("自建");

    expect(roleDisplayName({ name: "新模板", system: "future_role" })).toBe("新模板");
  });

  it("说明只在还是种入时的原文才译；管理员改过的原样显示", () => {
    const seeded =
      "改、删别人的报表，整理报表中心，批准并发布别人的申请，决定共享给谁；看不到数据集";
    expect(roleDisplayDescription({ description: seeded, system: "report_admin" })).toBe(seeded);

    const legacy =
      "批准并发布别人的申请，决定共享给谁、允不允许另存副本；空间设置允许时可以直接发布自己的修改";
    expect(roleDisplayDescription({ description: legacy, system: "report_admin" })).toBe(seeded);
    expect(roleDisplayDescription({ description: "我改过", system: "report_admin" })).toBe(
      "我改过",
    );
    expect(roleDisplayDescription({ description: "任意", system: null })).toBe("任意");
  });

  it("isPresetRole 看 system 标记", () => {
    expect(isPresetRole({ system: "report_admin" })).toBe(true);
    expect(isPresetRole({ system: null })).toBe(false);
    expect(isPresetRole({})).toBe(false);
  });
});
