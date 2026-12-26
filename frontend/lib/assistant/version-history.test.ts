// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ArtifactVersionOut } from "@/lib/assistant.gen";

import { cardChanges, groupVersions } from "./version-history";

const MSG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MSG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const version = (n: number, over: Partial<ArtifactVersionOut> = {}): ArtifactVersionOut => ({
  version: n,
  content: `v${n}`,
  created_at: `2026-11-13T10:0${n}:00Z`,
  source: "assistant",
  message_id: null,
  note: "",
  marked: false,
  request: null,
  ...over,
});

describe("groupVersions：把同一条消息引出的连续几版合成一行，新的在前", () => {
  it("三版出自同一条消息 = 一行（v1–v3），note 取最后一版的，时间是最后一版的", () => {
    const rows = groupVersions([
      version(1, { message_id: MSG_A, note: "搭骨架", request: "做个看板" }),
      version(2, { message_id: MSG_A, note: "加趋势图", request: "做个看板" }),
      version(3, { message_id: MSG_A, note: "加排行表", request: "做个看板" }),
    ]);
    expect(rows).toEqual([
      {
        from: 1,
        to: 3,
        source: "assistant",
        note: "加排行表",
        request: "做个看板",
        messageId: MSG_A,
        createdAt: "2026-11-13T10:03:00Z",
        marked: false,
        name: null,
        remark: "",
        actorName: null,
        present: [],
      },
    ]);
  });

  it("Office 文件：谁存的、当时还有谁在（合并的几版各人只列一次）", () => {
    const rows = groupVersions([
      version(1, {
        message_id: MSG_A,
        actor_name: "张三",
        present: [{ id: "u2", name: "李四", kind: "user" }],
      }),
      version(2, {
        message_id: MSG_A,
        present: [
          { id: "u2", name: "李四", kind: "user" },
          { id: "u1", name: "AI 助手", kind: "assistant" },
        ],
      }),
    ]);
    expect(rows[0]).toMatchObject({ actorName: "张三", present: ["李四", "AI 助手"] });
  });

  it("换风格 / 回滚没有 message_id：各占一行，不和前后的版本合并；顺序是新的在前", () => {
    const rows = groupVersions([
      version(1, { message_id: MSG_A, request: "做个看板" }),
      version(2, { message_id: MSG_A, request: "做个看板" }),
      version(3, { source: "style", note: "换风格：A → B" }),
      version(4, { source: "style", note: "换风格：B → C" }),
      version(5, { message_id: MSG_B, request: "加个图" }),
      version(6, { source: "rollback", note: "回滚到第 2 版" }),
    ]);
    expect(rows.map((r) => [r.from, r.to, r.source])).toEqual([
      [6, 6, "rollback"],
      [5, 5, "assistant"],
      [4, 4, "style"],
      [3, 3, "style"],
      [1, 2, "assistant"],
    ]);
  });

  it("两条不同的消息各一行；同一条消息但中间隔了别的版本不合并（只合并连续的）", () => {
    const rows = groupVersions([
      version(1, { message_id: MSG_A }),
      version(2, { source: "style", note: "换风格" }),
      version(3, { message_id: MSG_A }),
    ]);
    expect(rows.map((r) => [r.from, r.to])).toEqual([
      [3, 3],
      [2, 2],
      [1, 1],
    ]);
  });

  it("任何一版有标记，这一行就是已标记的；输入乱序也按版本号处理", () => {
    const rows = groupVersions([
      version(3, { message_id: MSG_A }),
      version(1, { message_id: MSG_A, marked: true }),
      version(2, { message_id: MSG_A }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ from: 1, to: 3, marked: true });
  });

  it("另存过的版本自己占一行、排在最前面（新的在前）；不和同一条消息的版本合并", () => {
    const rows = groupVersions([
      version(1, { message_id: MSG_A, marked: true, name: "给老板的", remark: "周会用" }),
      version(2, { message_id: MSG_A }),
      version(3, { message_id: MSG_B }),
      version(4, { marked: true, name: "终版", source: "edit" }),
      version(5, { message_id: MSG_B }),
    ]);
    expect(rows.map((r) => [r.from, r.to, r.name])).toEqual([
      [4, 4, "终版"],
      [1, 1, "给老板的"],
      [5, 5, null],
      [3, 3, null],
      [2, 2, null],
    ]);
    expect(rows[1]).toMatchObject({ remark: "周会用", marked: true });
  });

  it("没有版本 = 没有行", () => {
    expect(groupVersions([])).toEqual([]);
  });
});

const page = (cards: string, head = "<header>标题</header>") =>
  `<html data-style="light"><body>${head}<main>${cards}</main></body></html>`;
const card = (id: string, title: string, inner: string) =>
  `<section data-card="${id}" data-card-title="${title}">${inner}</section>`;

describe("cardChanges：按 data-card 比两版正文", () => {
  const trend = card("trend", "趋势图", "<div>A</div>");
  const rank = card("rank", "排行表", "<table>1</table>");

  it("完全相同 = 全空", () => {
    expect(cardChanges(page(trend + rank), page(trend + rank))).toEqual({
      changed: [],
      added: [],
      removed: [],
      other: false,
    });
  });

  it("只改一张图卡就只报那一张（值是图卡标题）", () => {
    const after = page(card("trend", "趋势图", "<div>B</div>") + rank);
    expect(cardChanges(page(trend + rank), after)).toEqual({
      changed: ["趋势图"],
      added: [],
      removed: [],
      other: false,
    });
  });

  it("加 / 删图卡；没有标题的图卡用编号", () => {
    const bare = '<section data-card="kpi"><b>1</b></section>';
    expect(cardChanges(page(trend), page(trend + rank + bare))).toEqual({
      changed: [],
      added: ["排行表", "kpi"],
      removed: [],
      other: false,
    });
    expect(cardChanges(page(trend + rank), page(trend))).toEqual({
      changed: [],
      added: [],
      removed: ["排行表"],
      other: false,
    });
  });

  it("只改了图卡之外的部分（<header>）= other，没有图卡被报", () => {
    expect(
      cardChanges(page(trend, "<header>旧</header>"), page(trend, "<header>新</header>")),
    ).toEqual({ changed: [], added: [], removed: [], other: true });
  });

  it("换风格只动了根元素的属性：算页面其他部分", () => {
    const before = page(trend);
    expect(cardChanges(before, before.replace('"light"', '"dark-board"')).other).toBe(true);
  });

  it("缩进、换行的差别不算改动", () => {
    expect(cardChanges(page(trend), page(`\n  ${trend}\n`)).other).toBe(false);
    expect(
      cardChanges(
        page(card("trend", "趋势图", "<div>A</div>")),
        page(card("trend", "趋势图", "<div>\n  A\n</div>")),
      ).changed,
    ).toEqual([]);
  });

  it("图卡和页面其他部分一起改：两样都报", () => {
    const got = cardChanges(
      page(trend, "<header>旧</header>"),
      page(card("trend", "趋势图", "<p>C</p>"), "<header>新</header>"),
    );
    expect(got).toMatchObject({ changed: ["趋势图"], other: true });
  });
});

describe("groupVersions：来由那句话能跳回对话", () => {
  it("合成的一行带那条消息的编号；换风格 / 回滚没有", () => {
    const v = (version: number, extra: object) =>
      ({ version, content: "", created_at: "2026-11-13T00:00:00Z", ...extra }) as never;
    const rows = groupVersions([
      v(1, { source: "assistant", message_id: "m1" }),
      v(2, { source: "assistant", message_id: "m1" }),
      v(3, { source: "style", message_id: null }),
    ]);
    expect(rows.map((r) => r.messageId)).toEqual([null, "m1"]);
  });
});
