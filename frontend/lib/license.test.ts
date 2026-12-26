import { describe, expect, it } from "vitest";

import type { LicenseStatus } from "@/lib/contracts.gen";
import { translate } from "@/i18n/runtime";
import { canOpenDirect, expiryLabel, featureEntitled, licenseView } from "@/lib/license";

const s = (v: Partial<LicenseStatus>) => ({ features: [], ...v }) as LicenseStatus;

describe("licenseView", () => {
  it("社区版只显示说明、没有输入框", () => {
    expect(licenseView(s({ edition: "community", state: "community" }))).toEqual({
      tone: "muted",
      canEdit: false,
    });
  });
  it("宽限期是提醒色，库里的码可以换", () => {
    expect(licenseView(s({ edition: "enterprise", state: "grace", source: "db" }))).toEqual({
      tone: "warn",
      canEdit: true,
    });
  });
  it("环境变量给的码在界面上改不了", () => {
    expect(licenseView(s({ edition: "enterprise", state: "valid", source: "env" })).canEdit).toBe(
      false,
    );
  });
  it("商业版还没有码时可以贴", () => {
    expect(licenseView(s({ edition: "enterprise", state: "missing" }))).toEqual({
      tone: "muted",
      canEdit: true,
    });
  });
  it.each([
    ["valid", "ok"],
    ["expiring", "warn"],
    ["invalid", "bad"],
    ["frozen", "bad"],
  ] as const)("%s → %s", (state, tone) => {
    expect(licenseView(s({ edition: "enterprise", state, source: "db" })).tone).toBe(tone);
  });
});

describe("expiryLabel", () => {
  it("2099 年及以后显示永久", () => {
    expect(expiryLabel("2099-12-31")).toBe(translate("host:m_3e71ccc89a43"));
    expect(expiryLabel("2150-01-01")).toBe(translate("host:m_3e71ccc89a43"));
  });
  it("普通到期日原样显示", () => {
    expect(expiryLabel("2027-12-31")).toBe("2027-12-31");
  });
  it("没有到期日显示空", () => {
    expect(expiryLabel(null)).toBe("");
    expect(expiryLabel(undefined)).toBe("");
  });
});

describe("featureEntitled", () => {
  it.each([
    [undefined, false],
    [{ edition: "community", state: "community", features: [] }, false],
    [{ edition: "enterprise", state: "missing", features: [] }, false],
    [{ edition: "enterprise", state: "invalid", features: ["perf"] }, false],
    [{ edition: "enterprise", state: "frozen", features: ["perf"] }, true],
    [{ edition: "enterprise", state: "grace", features: ["perf"] }, true],
    [{ edition: "enterprise", state: "valid", features: ["approval"] }, false],
  ])("%o → %s", (status, want) => {
    expect(featureEntitled(status as LicenseStatus | undefined, "perf")).toBe(want);
  });
});

describe("canOpenDirect", () => {
  const open = { supports_direct_query: true, direct_query_feature: "" };
  const paid = { supports_direct_query: true, direct_query_feature: "warehouse_direct" };
  it("不要授权的类型：社区版、没读到授权都能开", () => {
    expect(canOpenDirect(open, s({ edition: "community", state: "community" }))).toBe(true);
    expect(canOpenDirect(open, undefined)).toBe(true);
  });
  it("要授权的类型：激活码里有才能开", () => {
    expect(canOpenDirect(paid, s({ edition: "community", state: "community" }))).toBe(false);
    expect(canOpenDirect(paid, s({ state: "valid", features: ["perf"] }))).toBe(false);
    expect(canOpenDirect(paid, s({ state: "valid", features: ["warehouse_direct"] }))).toBe(true);
  });
  it("不支持直连的类型有授权也不行", () => {
    const none = { supports_direct_query: false, direct_query_feature: "" };
    expect(canOpenDirect(none, s({ state: "valid", features: ["warehouse_direct"] }))).toBe(false);
    expect(canOpenDirect(undefined, undefined)).toBe(false);
  });
});
