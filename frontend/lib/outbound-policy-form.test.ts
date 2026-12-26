import { describe, expect, it } from "vitest";

import { fieldErrorsFromMessage, joinRules, splitRules, toDraft } from "./outbound-policy-form";

describe("出站规则表单", () => {
  it("每行一条并忽略空行", () => {
    expect(splitRules(" api.example.com \n\n*.example.com\n")).toEqual([
      "api.example.com",
      "*.example.com",
    ]);
  });

  it("把服务端规范化结果稳定回填到多行输入", () => {
    expect(
      toDraft({
        site_rules: ["*", "xn--fsqu00a.xn--55qx5d.cn"],
        ip_rules: ["10.96.0.0/24", "2001:4860:4860::8888"],
        updated_by: "admin",
        updated_at: null,
      }),
    ).toEqual({
      sites: "*\nxn--fsqu00a.xn--55qx5d.cn",
      ips: "10.96.0.0/24\n2001:4860:4860::8888",
    });
    expect(joinRules(["a.example.com", "*.example.com"])).toBe("a.example.com\n*.example.com");
  });

  it("把后端统一错误文案拆回对应输入框", () => {
    expect(
      fieldErrorsFromMessage(
        "请求参数不合法: site_rules: Value error, 站点规则只能填写主机名或 *.example.com",
      ),
    ).toEqual({ sites: "站点规则只能填写主机名或 *.example.com" });
    expect(
      fieldErrorsFromMessage(
        "请求参数不合法: site_rules: Value error, 站点规则不是有效域名; ip_rules: Value error, IP 规则必须是 IPv4、IPv6 或 CIDR",
      ),
    ).toEqual({ sites: "站点规则不是有效域名", ips: "IP 规则必须是 IPv4、IPv6 或 CIDR" });
    expect(fieldErrorsFromMessage("请求失败（HTTP 500）")).toEqual({});
  });
});
