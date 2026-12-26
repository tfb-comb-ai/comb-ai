import { describe, expect, it } from "vitest";

import { secretWhere, shareLink } from "./share";

describe("shareLink", () => {
  it("指向分享页，令牌编码后放在 token 参数里", () => {
    expect(shareLink("https://x.example", "abc_-DEF")).toBe(
      "https://x.example/ai/share?token=abc_-DEF",
    );
    expect(shareLink("https://x.example", "a b&c")).toBe(
      "https://x.example/ai/share?token=a%20b%26c",
    );
  });
});

describe("secretWhere", () => {
  it("从服务端那句提醒里取出行号和类别", () => {
    expect(
      secretWhere(
        "疑似带着密钥：第 3 行（私钥）、第 9 行（密码或密钥字面量）。分享或发布会把它带出去，请先去掉",
      ),
    ).toBe("第 3 行（私钥）、第 9 行（密码或密钥字面量）");
    expect(
      secretWhere("疑似带着密钥：第 1 行（JWT 令牌） 等 7 处。分享或发布会把它带出去，请先去掉"),
    ).toBe("第 1 行（JWT 令牌） 等 7 处");
  });

  it("认不出写法时整句原样给，不丢位置", () => {
    expect(secretWhere("第 2 行有令牌")).toBe("第 2 行有令牌");
  });
});
