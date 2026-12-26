import { describe, expect, it } from "vitest";

import { isFeishuClient, requestFeishuCode } from "@/lib/feishu-inapp";
import { pickAutoLogin, withoutHint } from "@/lib/login-hint";

const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
const FEISHU_PC =
  "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/119.0 Safari/537.36 Lark/7.30.5 LarkLocale/zh_CN";
const FEISHU_MOBILE = "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Feishu/7.31.0";

const feishu = { id: "feishu", inapp: "feishu", client_id: "cli_x" };
const corp = { id: "corp", inapp: "", client_id: "" };

describe("isFeishuClient", () => {
  it("按 UA 里的 Lark/ 或 Feishu/ 认，大小写不论", () => {
    expect(isFeishuClient(FEISHU_PC)).toBe(true);
    expect(isFeishuClient(FEISHU_MOBILE)).toBe(true);
    expect(isFeishuClient(FEISHU_MOBILE.toLowerCase())).toBe(true);
    expect(isFeishuClient(CHROME)).toBe(false);
  });

  it("UA 没写但已经注入了 h5sdk / tt 的也算", () => {
    expect(isFeishuClient(CHROME, { h5sdk: {} })).toBe(true);
    expect(isFeishuClient(CHROME, { tt: {} })).toBe(true);
    expect(isFeishuClient(CHROME, {})).toBe(false);
  });

  it("名字里带 lark 但不是客户端标记的不算", () => {
    expect(isFeishuClient("Mozilla/5.0 Larkspur Browser")).toBe(false);
  });
});

describe("pickAutoLogin", () => {
  const base = { search: "", hash: "", userAgent: CHROME, providers: [corp, feishu] };

  it("没带 via、不在飞书里：照常显示登录页", () => {
    expect(pickAutoLogin(base)).toBeNull();
  });

  it("?via=编号 直接跳到那个登录方式", () => {
    expect(pickAutoLogin({ ...base, search: "?via=corp&next=%2Fmodels" })).toEqual({
      kind: "redirect",
      provider: corp,
    });
  });

  it("不认识的编号当没带", () => {
    expect(pickAutoLogin({ ...base, search: "?via=nope" })).toBeNull();
  });

  it("在飞书里：有能免登的就免登，via 点名的优先", () => {
    expect(pickAutoLogin({ ...base, userAgent: FEISHU_PC })).toEqual({
      kind: "inapp",
      provider: feishu,
    });
    const other = { id: "feishu-2", inapp: "feishu", client_id: "cli_y" };
    expect(
      pickAutoLogin({
        ...base,
        userAgent: FEISHU_PC,
        providers: [corp, feishu, other],
        search: "?via=feishu-2",
      }),
    ).toEqual({ kind: "inapp", provider: other });
  });

  it("在飞书里但 via 点名的是别的登录方式：免登优先于跳转", () => {
    expect(pickAutoLogin({ ...base, userAgent: FEISHU_PC, search: "?via=corp" })).toEqual({
      kind: "inapp",
      provider: feishu,
    });
  });

  it("在飞书里但没有能免登的登录方式：退回 via 或登录页", () => {
    expect(pickAutoLogin({ ...base, userAgent: FEISHU_PC, providers: [corp] })).toBeNull();
    expect(
      pickAutoLogin({ ...base, userAgent: FEISHU_PC, providers: [corp], search: "?via=corp" }),
    ).toEqual({ kind: "redirect", provider: corp });
  });

  it("刚从单点登录回来（失败或成功）不再自动跳：否则失败了就是死循环", () => {
    expect(
      pickAutoLogin({ ...base, search: "?via=corp", hash: "#sso_error=x&flow=login" }),
    ).toBeNull();
    expect(pickAutoLogin({ ...base, userAgent: FEISHU_PC, hash: "#access_token=t" })).toBeNull();
  });
});

describe("OAuth 同意页带 via 来登录", () => {
  it("同意页 → /login?next=<同意页>&via=… → 跳那个登录方式，去掉 via 后 next 原样留着", () => {
    const consent = "/oauth/authorize?request=abc%3D%3D";
    const search = `?${new URLSearchParams({ next: consent, via: "feishu" })}`;
    expect(
      pickAutoLogin({ ...{ hash: "", userAgent: CHROME, providers: [corp, feishu] }, search }),
    ).toEqual({
      kind: "redirect",
      provider: feishu,
    });
    expect(new URLSearchParams(withoutHint(search)).get("next")).toBe(consent);
  });
});

describe("withoutHint", () => {
  it("只去掉 via，别的参数留着", () => {
    expect(withoutHint("?via=corp&next=%2Fmodels")).toBe("?next=%2Fmodels");
    expect(withoutHint("?via=corp")).toBe("");
  });
});

describe("requestFeishuCode", () => {
  it("已注入 JSSDK 时等 ready 再 requestAccess，拿到码", async () => {
    const calls: unknown[] = [];
    const win = {
      document: {},
      h5sdk: { ready: (cb: () => void) => cb() },
      tt: {
        requestAccess: (options: { appID: string; success: (r: { code: string }) => void }) => {
          calls.push(options.appID);
          options.success({ code: "c-1" });
        },
      },
    } as unknown as Window;
    await expect(requestFeishuCode("cli_x", win)).resolves.toBe("c-1");
    expect(calls).toEqual(["cli_x"]);
  });

  it("用户拒绝 / 老客户端没有 requestAccess：返回 null 退回登录页", async () => {
    const refuse = {
      document: {},
      h5sdk: { ready: (cb: () => void) => cb() },
      tt: { requestAccess: (options: { fail: (e: unknown) => void }) => options.fail("deny") },
    } as unknown as Window;
    await expect(requestFeishuCode("cli_x", refuse)).resolves.toBeNull();
    const old = {
      document: {},
      h5sdk: { ready: (cb: () => void) => cb() },
      tt: {},
    } as unknown as Window;
    await expect(requestFeishuCode("cli_x", old)).resolves.toBeNull();
  });
});
