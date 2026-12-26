import { expect, it } from "vitest";
import type { NodeDescription } from "./contracts.gen";
import { canRetry, createNodeData, parseNodeConfig } from "./flow-catalog";

const catalog: NodeDescription[] = [
  {
    kind: "http",
    version: "1",
    latest: false,
    config_schema: {},
    default_config: { url: "" },
    repeatable: "read_only_method",
    local_vars: [],
    literal_fields: [],
  },
  {
    kind: "http",
    version: "2",
    latest: true,
    config_schema: {},
    default_config: { tags: [] },
    repeatable: "never",
    local_vars: [],
    literal_fields: [],
  },
];

it("新增和换类型使用目录版本与独立默认值，未知类型不回退", () => {
  const first = createNodeData("http", "请求", catalog)!;
  expect(first.version).toBe("2");
  expect(first.config).toEqual({ tags: [] });
  (first.config.tags as string[]).push("changed");
  expect(createNodeData("http", "请求", catalog)?.config).toEqual({ tags: [] });
  expect(createNodeData("tool", "工具", catalog)).toBeUndefined();
});

it("重试判断按固定版本，目录缺失时不猜测", () => {
  expect(canRetry(catalog[0], { method: "get" })).toBe(true);
  expect(canRetry(catalog[0], { method: "POST" })).toBe(false);
  expect(canRetry(catalog[1], { method: "GET" })).toBe(false);
  expect(canRetry(undefined, {})).toBe(false);
});

it("通用配置只接受 JSON 对象，不能把数组或空值覆盖到节点配置", () => {
  expect(parseNodeConfig('{"limit": 5}')).toEqual({ limit: 5 });
  for (const invalid of ["null", "[]", '"text"', "{oops"])
    expect(() => parseNodeConfig(invalid)).toThrow();
});
