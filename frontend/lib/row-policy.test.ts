import { describe, expect, it } from "vitest";
import type { RowPolicyChoice } from "./contracts.gen";
import {
  canBindRowPolicies,
  canViewAsOthers,
  choiceReady,
  deploymentFinished,
  outcomeOf,
  summarizeChoice,
  withChoice,
  defaultMatch,
  matchChangeComparable,
  matchOptions,
  matchToSend,
  percent,
  recommendColumns,
  rulesOf,
  withRules,
} from "./row-policy";

const BUILTINS = [
  { id: "code", name: "登录码" },
  { id: "email", name: "邮箱" },
  { id: "name", name: "姓名" },
];
const KEYS = [
  { id: "emp", name: "工号", is_default: false },
  { id: "prefix", name: "邮箱前缀", is_default: true },
];

describe("行权限的前端小工具", () => {
  it("命中率按整数百分比显示", () => {
    expect(percent(0.666)).toBe("67%");
    expect(percent(1)).toBe("100%");
  });

  describe("匹配方式的选项", () => {
    it("默认键排第一，其后是内置三种和别的键", () => {
      const options = matchOptions(BUILTINS, KEYS, []);
      expect(options.map((o) => o.value)).toEqual(["prefix", "code", "email", "name", "emp"]);
      expect(options[0]).toMatchObject({ label: "邮箱前缀", isDefault: true, builtin: false });
      expect(options.filter((o) => o.isDefault)).toHaveLength(1);
    });

    it("没有默认键时内置三种在前，登录码仍排第一", () => {
      const options = matchOptions(BUILTINS, [{ id: "emp", name: "工号", is_default: false }], []);
      expect(options.map((o) => o.value)).toEqual(["code", "email", "name", "emp"]);
      expect(options.some((o) => o.isDefault)).toBe(false);
    });

    it("命中率取自推荐，没有推荐的显示为空而不是 0%", () => {
      const options = matchOptions(BUILTINS, KEYS, [
        { column: "person", user_match: "emp", hit_rate: 0.5, sampled: 10 },
        { column: "person", user_match: "email", hit_rate: 1, sampled: 10 },
      ]);
      const rate = (value: string) => options.find((o) => o.value === value)?.hitRate;
      expect(rate("emp")).toBe(0.5);
      expect(rate("email")).toBe(1);
      expect(rate("prefix")).toBeNull();
      expect(rate("code")).toBeNull();
    });

    it("指定了人员列就只认这一列的推荐", () => {
      const suggestions = [
        { column: "person", user_match: "emp", hit_rate: 0.9, sampled: 10 },
        { column: "boss", user_match: "emp", hit_rate: 0.1, sampled: 10 },
      ];
      const rate = (column: string | undefined) =>
        matchOptions(BUILTINS, KEYS, suggestions, column).find((o) => o.value === "emp")?.hitRate;
      expect(rate("person")).toBe(0.9);
      expect(rate("boss")).toBe(0.1);
      expect(rate("nobody")).toBeNull();
    });

    it("规则已经在用的匹配方式不在清单里时也要留着，免得下拉显示空白", () => {
      const options = matchOptions(BUILTINS, [], [], undefined, "gone");
      expect(options.map((o) => o.value)).toContain("gone");
      expect(options.find((o) => o.value === "gone")?.label).toBe("gone");
    });
  });

  it("自定义键和内置匹配方式重名时补上编号，下拉里分得清", () => {
    const options = matchOptions(BUILTINS, [{ id: "emp", name: "登录码", is_default: false }], []);
    expect(options.find((o) => o.value === "emp")?.label).toBe("登录码（emp）");
    expect(options.find((o) => o.value === "code")?.label).toBe("登录码");
    const twins = matchOptions(
      BUILTINS,
      [
        { id: "a", name: "编号", is_default: false },
        { id: "b", name: "编号", is_default: false },
      ],
      [],
    );
    expect(twins.find((o) => o.value === "a")?.label).toBe("编号");
    expect(twins.find((o) => o.value === "b")?.label).toBe("编号（b）");
  });

  it("新规则默认选默认键，没有默认键用登录码", () => {
    expect(defaultMatch(KEYS)).toBe("prefix");
    expect(defaultMatch([{ id: "emp", name: "工号", is_default: false }])).toBe("code");
    expect(defaultMatch([])).toBe("code");
  });

  describe("保存时发什么匹配方式", () => {
    it("新规则没明确选过就不发，让后端按租户的默认键定", () => {
      expect(matchToSend(null)).toBeUndefined();
    });

    it("明确选过（含选回登录码）就原样发", () => {
      expect(matchToSend("emp")).toBe("emp");
      expect(matchToSend("code")).toBe("code");
    });
  });

  describe("选好权限表后推荐人员列", () => {
    const suggestions = (user: { column: string; user_match: string; hit_rate: number }[]) => ({
      columns: ["person", "company", "note"],
      user: user.map((u) => ({ ...u, sampled: 10 })),
    });

    it("先看当前匹配方式能对上哪一列", () => {
      const result = suggestions([
        { column: "note", user_match: "code", hit_rate: 1 },
        { column: "person", user_match: "prefix", hit_rate: 0.5 },
      ]);
      expect(recommendColumns(result, "prefix")).toEqual({
        userColumn: "person",
        valueColumn: "company",
      });
    });

    it("默认键一个都对不上时只推荐别的匹配方式命中最高的那一列，不返回匹配方式", () => {
      const result = suggestions([{ column: "person", user_match: "code", hit_rate: 1 }]);
      const best = recommendColumns(result, "prefix");
      expect(best).toEqual({ userColumn: "person", valueColumn: "company" });

      expect(Object.keys(best ?? {})).not.toContain("userMatch");
    });

    it("一个命中都没有就不推荐", () => {
      expect(recommendColumns(suggestions([]), "prefix")).toBeNull();
    });
  });

  describe("换匹配方式的对比什么时候还能给人看", () => {
    const saved = { dataset_id: "d1", user_column: "person", value_column: "company" };
    it("权限表和两列都没动才算数", () => {
      expect(
        matchChangeComparable(saved, {
          datasetId: "d1",
          userColumn: "person",
          valueColumn: "company",
        }),
      ).toBe(true);
    });

    it("改了权限表、人员列或权限值列，对比说的就不是这次保存的结果", () => {
      const form = { datasetId: "d1", userColumn: "person", valueColumn: "company" };
      expect(matchChangeComparable(saved, { ...form, datasetId: "d2" })).toBe(false);
      expect(matchChangeComparable(saved, { ...form, userColumn: "boss" })).toBe(false);
      expect(matchChangeComparable(saved, { ...form, valueColumn: "dept" })).toBe(false);
    });
  });

  describe("谁能给模型选数据范围", () => {
    it("仓库管理员或带「设置模型的数据权限」的人，其余只读", () => {
      expect(canBindRowPolicies("admin", [])).toBe(true);
      expect(canBindRowPolicies("edit", ["rowpolicy.bind"])).toBe(true);
      expect(canBindRowPolicies("edit", ["rowpolicy.manage"])).toBe(false);
      expect(canBindRowPolicies("review", undefined)).toBe(false);
      expect(canBindRowPolicies(undefined, ["rowpolicy.bind"])).toBe(true);
    });
  });

  describe("试查询里谁能以某人身份查看", () => {
    it("能选数据范围的、或有「管理行权限」的，其余没有入口", () => {
      expect(canViewAsOthers("admin", [])).toBe(true);
      expect(canViewAsOthers("edit", ["rowpolicy.bind"])).toBe(true);
      expect(canViewAsOthers("edit", ["rowpolicy.manage"])).toBe(true);
      expect(canViewAsOthers("edit", ["code.edit", "reports.edit"])).toBe(false);
      expect(canViewAsOthers("review", undefined)).toBe(false);
      expect(canViewAsOthers(undefined, undefined)).toBe(false);
    });
  });

  describe("模型页上的数据范围", () => {
    it("当前选择分三种：没选、不受限、按规则", () => {
      expect(summarizeChoice(undefined)).toEqual({ kind: "unset" });
      expect(summarizeChoice({ unrestricted: true })).toEqual({ kind: "unrestricted" });
      expect(summarizeChoice({ policy_id: "rp1", member: "orders.company" })).toEqual({
        kind: "rule",
        rules: [{ policyId: "rp1", member: "orders.company" }],
      });
    });

    it("改一个模型时别的模型的选择原样带回（接口整份替换），清掉 = 去掉这一项", () => {
      const current = { a: { unrestricted: true }, b: { policy_id: "rp1", member: "x.y" } };
      expect(withChoice(current, "a", { policy_id: "rp2", member: "o.c" })).toEqual({
        a: { policy_id: "rp2", member: "o.c" },
        b: { policy_id: "rp1", member: "x.y" },
      });
      expect(withChoice(current, "b", undefined)).toEqual({ a: { unrestricted: true } });
      expect(withChoice(current, "new", { unrestricted: true })).toEqual({
        ...current,
        new: { unrestricted: true },
      });
      expect(current.a).toEqual({ unrestricted: true });
    });

    it("选择按仓库里的模型编码存，不是线上实例编号（非默认租户的实例编号带 __ 后缀）", () => {


      const code = "finance";
      const instance = "finance__ab12cd34";
      const current: Record<string, RowPolicyChoice> = {
        [code]: { unrestricted: true },
        other: { unrestricted: true },
      };
      expect(summarizeChoice(current[code])).toEqual({ kind: "unrestricted" });
      expect(summarizeChoice(current[instance])).toEqual({
        kind: "unset",
      });
      const saved = withChoice(current, code, { policy_id: "rp1", member: "o.c" });
      expect(Object.keys(saved).sort()).toEqual([code, "other"]);
      expect(saved[code]).toEqual({ policy_id: "rp1", member: "o.c" });

      expect(Object.keys(withChoice(current, instance, { unrestricted: true })).sort()).toEqual(
        [code, instance, "other"].sort(),
      );
    });

    it("按规则要选了规则、填了成员才能保存", () => {
      expect(choiceReady(undefined)).toBe(true);
      expect(choiceReady({ unrestricted: true })).toBe(true);
      expect(choiceReady({ policy_id: "rp1", member: "o.c" })).toBe(true);
      expect(choiceReady({ policy_id: "", member: "o.c" })).toBe(false);
      expect(choiceReady({ policy_id: "rp1", member: "  " })).toBe(false);
      const two = (b: string) => ({
        rules: [
          { policy_id: "rp1", member: "o.c" },
          { policy_id: "rp2", member: b },
        ],
      });
      expect(choiceReady(two("r.code"))).toBe(true);
      expect(choiceReady(two(""))).toBe(false);
      expect(choiceReady(two("o.c"))).toBe(false);
    });

    it("多条规则：一条时写回老写法（后端编译键不变），几条时写 rules，别的设置原样带着", () => {
      const base = { policy_id: "rp1", member: "o.c", public_cubes: ["dim"], view_access: true };
      const two = withRules(base, [
        { policyId: "rp1", member: "o.c" },
        { policyId: "rp2", member: "r.code" },
      ]);
      expect(two).toEqual({
        public_cubes: ["dim"],
        view_access: true,
        rules: [
          { policy_id: "rp1", member: "o.c" },
          { policy_id: "rp2", member: "r.code" },
        ],
      });
      expect(rulesOf(two)).toHaveLength(2);
      expect(withRules(two, rulesOf(two).slice(0, 1))).toEqual(base);
      expect(rulesOf(base)).toEqual([{ policyId: "rp1", member: "o.c" }]);
    });

    it("排了部署就盯那一单，没排说明原因", () => {
      expect(outcomeOf({ deployment_id: "d1", deploy_skipped: null })).toEqual({
        kind: "deploying",
        deploymentId: "d1",
      });
      expect(outcomeOf({ deployment_id: null, deploy_skipped: "never_deployed" })).toEqual({
        kind: "saved",
        reason: "never_deployed",
      });
      expect(outcomeOf({ deployment_id: null, deploy_skipped: "protected" })).toEqual({
        kind: "saved",
        reason: "protected",
      });
      expect(outcomeOf({ deployment_id: null, deploy_skipped: null })).toEqual({
        kind: "saved",
        reason: "unpublished",
      });
    });

    it("部署单成功、失败、取消都算走到头", () => {
      for (const status of ["succeeded", "failed", "cancelled"])
        expect(deploymentFinished(status)).toBe(true);
      for (const status of ["pending", "queued", "running", undefined])
        expect(deploymentFinished(status)).toBe(false);
    });
  });
});
