import { describe, expect, it } from "vitest";

import { parseKvText, textIssues, toKvText } from "@/lib/kv-text";

describe("parseKvText 认得出人手里现成的几种形状", () => {
  it("冒号", () => {
    expect(parseKvText("Authorization: Bearer abc").value).toEqual({
      Authorization: "Bearer abc",
    });
  });

  it("等号", () => {
    expect(parseKvText("page = 1\nsize = 200").value).toEqual({ page: "1", size: "200" });
  });

  it("制表符——从表格里粘过来就是这个样子", () => {
    expect(parseKvText("start_date\t2026-01-01").value).toEqual({ start_date: "2026-01-01" });
  });

  it("curl 的 -H", () => {
    const text = ["-H 'Content-Type: application/json'", '--header "X-Token: t1"'].join("\n");
    expect(parseKvText(text).value).toEqual({
      "Content-Type": "application/json",
      "X-Token": "t1",
    });
  });

  it("整段 JSON", () => {
    const parsed = parseKvText('{"page": 1, "keyword": "SHUZI", "flag": true}');

    expect(parsed.value).toEqual({ page: "1", keyword: "SHUZI", flag: "true" });
    expect(parsed.issues).toEqual([]);
  });
});

describe("解析的边角", () => {
  it("值里的冒号不当分隔符——URL 和 {{a.b}} 都靠这个", () => {
    expect(parseKvText("callback: https://x.test/cb?a=1").value).toEqual({
      callback: "https://x.test/cb?a=1",
    });
  });

  it("{{}} 原样留着，不做任何解释", () => {
    const text = "task_id: {{提交取数任务.body.data.id}}";
    const parsed = parseKvText(text);
    expect(parsed.value.task_id).toBe("{{提交取数任务.body.data.id}}");
    expect(toKvText(parsed.value)).toBe(text);
  });

  it("空行、注释、行尾逗号都不算错", () => {
    const parsed = parseKvText(["# 分页", "page: 1,", "", "// size 先不传", "size: 20"].join("\n"));
    expect(parsed.value).toEqual({ page: "1", size: "20" });
    expect(parsed.issues).toEqual([]);
  });

  it("空值保留——「传这个参数但值为空」和「不传」不是一回事", () => {
    expect(parseKvText("keyword:").value).toEqual({ keyword: "" });
  });

  it("来回一趟不丢东西", () => {
    const value = { a: "1", "X-Token": "b:c=d", 中文: "值 里 有 空格" };
    expect(parseKvText(toKvText(value)).value).toEqual(value);
  });
});

describe("不合规范的要说出来，不能静默丢掉", () => {
  it("看不出分隔符：报行号，且这一行不采用", () => {
    const parsed = parseKvText("page: 1\n这是一句话\nsize: 20");
    expect(parsed.value).toEqual({ page: "1", size: "20" });
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.issues[0].line).toBe(2);
    expect(parsed.issues[0].fatal).toBe(true);
  });

  it("参数名里带空格：多半是分隔位置错了，得提示", () => {
    const parsed = parseKvText("Content Type application/json");
    expect(parsed.value).toEqual({});
    expect(parsed.issues[0].message).toContain("分隔");
  });

  it("参数名是空的", () => {
    const parsed = parseKvText(": 1");
    expect(parsed.value).toEqual({});
    expect(parsed.issues[0].fatal).toBe(true);
  });

  it("重名：后面的赢，但要说清覆盖了第几行", () => {
    const parsed = parseKvText("page: 1\npage: 2");
    expect(parsed.value).toEqual({ page: "2" });
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.issues[0].fatal).toBe(false);
    expect(parsed.issues[0].message).toContain("第 1 行");
  });

  it("JSON 里的嵌套结构：一行一条表达不了，拒掉并点名", () => {
    const parsed = parseKvText('{"page": 1, "filter": {"a": 1}, "ids": [1, 2]}');
    expect(parsed.value).toEqual({ page: "1" });
    expect(parsed.issues.map((i) => i.text).sort()).toEqual(["filter", "ids"]);
    expect(parsed.issues.every((i) => i.fatal)).toBe(true);
  });

  it("JSON 里的值带换行：同样拒掉", () => {
    const parsed = parseKvText('{"body": "a\\nb"}');
    expect(parsed.value).toEqual({});
    expect(parsed.issues[0].message).toContain("换行");
  });

  it("不是合法 JSON 的 { 开头，退回逐行解析，不能整段判死", () => {
    const parsed = parseKvText("{page: 1");
    expect(parsed.issues).toEqual([]);
    expect(parsed.value).toEqual({ "{page": "1" });
  });
});

describe("textIssues 拦住切不过去的表", () => {
  it("值里有换行就不给切", () => {
    const issues = textIssues({ ok: "1", body: "a\nb" });
    expect(issues).toHaveLength(1);
    expect(issues[0].text).toBe("body");
  });

  it("正常的表随便切", () => {
    expect(textIssues({ a: "1", b: "" })).toEqual([]);
  });
});
