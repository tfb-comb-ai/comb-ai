import { describe, expect, it } from "vitest";

import { ownPasswordEntry, resetOpensPasswordLogin } from "./password-entry";

const sso = { provider_label: "Microsoft Entra" } as never;

describe("自己的改口令入口", () => {
  it("只走 SSO 的不给改，说出提供商", () => {
    expect(
      ownPasswordEntry({ can_change_password: false, has_password: false, identities: [sso, sso] }),
    ).toEqual({ kind: "sso", providers: "Microsoft Entra" });
  });
  it("口令登录的（含混合账号）给改", () => {
    expect(
      ownPasswordEntry({ can_change_password: true, has_password: true, identities: [sso] }),
    ).toEqual({ kind: "change" });
  });
  it("没绑提供商也不给改时退回 SSO 字样", () => {
    expect(ownPasswordEntry({ can_change_password: false, has_password: false })).toEqual({
      kind: "sso",
      providers: "SSO",
    });
  });
});

describe("管理员重置口令的提醒", () => {
  it("只走 SSO 的才提醒", () => {
    expect(resetOpensPasswordLogin({ has_password: false, identities: [sso] } as never)).toBe(true);
    expect(resetOpensPasswordLogin({ has_password: true, identities: [sso] } as never)).toBe(false);
    expect(resetOpensPasswordLogin({ has_password: false, identities: [] } as never)).toBe(false);
    expect(resetOpensPasswordLogin(null)).toBe(false);
  });
});
