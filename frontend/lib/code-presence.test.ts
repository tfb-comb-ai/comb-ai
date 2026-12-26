import { describe, expect, it } from "vitest";

import type { CodePresenceUser } from "./contracts.gen";
import { TabRegistry, describeOthers } from "./code-presence";

const NOW = Date.parse("2026-10-22T12:00:00Z");
const user = (id: string, name: string, secondsAgo: number): CodePresenceUser => ({
  user_id: id,
  user_name: name,
  last_seen_at: new Date(NOW - secondsAgo * 1000).toISOString(),
});

describe("describeOthers：谁也打开了这个页面", () => {
  it("没有别人返回 null（不显示提示）", () => {
    expect(describeOthers([], NOW)).toBeNull();
    expect(describeOthers(undefined, NOW)).toBeNull();
  });
  it("最多写两个名字，活跃时间取最近的那一位；名字空就用用户编码", () => {
    const result = describeOthers(
      [user("u1", "张三", 600), user("u2", "", 30), user("u3", "王五", 60)],
      NOW,
    );
    expect(result?.names).toEqual(["张三", "u2"]);
    expect(result?.ago).toBe("刚刚");
  });
  it("一位：写他的名字和相对时间", () => {
    expect(describeOthers([user("u1", "李四", 120)], NOW)).toEqual({
      names: ["李四"],
      ago: "2 分钟前",
    });
  });
});

describe("TabRegistry：同一个浏览器里还有几个别的标签页开着同一个资源", () => {
  it("别的标签页在有效期内才算，超过就不算", () => {
    const registry = new TabRegistry();
    registry.seen("b", "dataset:sales", 1_000);
    expect(registry.others("dataset:sales", "a", 10_000)).toBe(1);
    expect(registry.others("dataset:sales", "a", 16_001)).toBe(0);
  });
  it("自己不算、不同资源不算、同一个标签页多次报到只算一个", () => {
    const registry = new TabRegistry();
    registry.seen("a", "dataset:sales", 1_000);
    registry.seen("b", "dataset:other", 1_000);
    registry.seen("c", "dataset:sales", 1_000);
    registry.seen("c", "dataset:sales", 2_000);
    expect(registry.others("dataset:sales", "a", 3_000)).toBe(1);
  });
  it("标签页换了资源：只算它最近报的那个", () => {
    const registry = new TabRegistry();
    registry.seen("b", "dataset:sales", 1_000);
    registry.seen("b", "dataset:other", 2_000);
    expect(registry.others("dataset:sales", "a", 3_000)).toBe(0);
    expect(registry.others("dataset:other", "a", 3_000)).toBe(1);
  });
});
