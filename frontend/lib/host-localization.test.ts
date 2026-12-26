import { afterEach, describe, expect, it } from "vitest";
import { setRuntimeLocale } from "@/i18n/runtime";
import { localizedRecordField } from "@/i18n/record-text";
import { activeHref, navFor } from "./nav";
import { canonicalTabPath, displayTabLabel, openTab, tabIdentity, type PageTab } from "./page-tabs";
import { NODE_META, nodeGroupLabel, nodesInGroup } from "./flow-types";
import { patchCube, removeCube, renameCube, renameMember } from "./semantic-model";
import type { SemanticModelDraft } from "./contracts.gen";

afterEach(async () => {
  await setRuntimeLocale("zh-CN");
});

describe("host language changes keep application identity", () => {
  it("refreshes labels without changing permissions, routes, section keys or node group IDs", async () => {
    const before = navFor("viewer");
    const administratorKeys = navFor("admin").flatMap((section) =>
      section.items.map((item) => item.key),
    );
    const zhNode = NODE_META.transform.label;
    const groupIds = nodesInGroup("数据处理");
    await setRuntimeLocale("en");
    const after = navFor("viewer");
    expect(after.map((section) => section.key)).toEqual(before.map((section) => section.key));
    expect(after.map((section) => section.label)).not.toEqual(
      before.map((section) => section.label),
    );
    expect(after.flatMap((section) => section.items.map((item) => [item.key, item.href]))).toEqual(
      before.flatMap((section) => section.items.map((item) => [item.key, item.href])),
    );
    expect(navFor("admin").flatMap((section) => section.items.map((item) => item.key))).toEqual(
      administratorKeys,
    );
    expect(activeHref("/models/edit")).toBe("/data-factory");
    expect(NODE_META.transform.label).not.toBe(zhNode);
    expect(NODE_META.transform.group).toBe("数据处理");
    expect(nodesInGroup("数据处理")).toEqual(groupIds);
    expect(nodeGroupLabel("数据处理")).not.toBe("数据处理");
  });

  it("updates persisted default tab labels while preserving custom names, order and canonical identity", async () => {
    const tabs: PageTab[] = [
      { path: "/", label: "AI 工作台" },
      { path: "/sql", label: "SQL 查询", titleKind: "default" },
      { path: "/models/edit?id=42", label: "Revenue 模型", titleKind: "custom" },
    ];
    const before = tabs.map((tab) => tabIdentity(tab.path));
    await setRuntimeLocale("en");
    expect(displayTabLabel(tabs[0])).toBe("AI Studio");
    expect(displayTabLabel(tabs[1])).toBe("SQL queries");
    expect(displayTabLabel(tabs[2])).toContain("Revenue 模型");
    expect(tabs.map((tab) => tabIdentity(tab.path))).toEqual(before);
    expect(
      openTab(tabs, { ...tabs[1], label: displayTabLabel(tabs[1]) }).map((tab) => tab.path),
    ).toEqual(tabs.map((tab) => tab.path));
    expect(canonicalTabPath("/models")).toBe("/data-factory?kind=model");
  });

  it("uses only authored metadata translations and preserves original object identity and exact data", () => {
    const record = {
      id: "amount",
      name: "金额",
      localizations: { en: { name: "Amount" } },
      amount: "12345678901234567890.123456789",
    };
    expect(localizedRecordField(record, "name", "en")).toBe("Amount");
    expect(localizedRecordField(record, "name", "zh-CN")).toBe("金额");
    expect(record).toEqual({
      id: "amount",
      name: "金额",
      localizations: { en: { name: "Amount" } },
      amount: "12345678901234567890.123456789",
    });
  });
});

const model: SemanticModelDraft = {
  id: "test",
  name: "Sales",
  native: {
    cubes: [
      {
        name: "orders",
        dimensions: [{ name: "amount", sql: '{CUBE}."amount"', type: "number" }],
        measures: [],
      },
    ],
    views: [
      { name: "sales", cubes: [{ join_path: "orders", includes: ["amount"] }] },
      {
        name: "aliased",
        cubes: [{ join_path: "orders", includes: [{ name: "amount", alias: "revenue" }] }],
      },
    ],
  },
  member_localizations: {
    "orders.amount": { en: { title: "Amount" } },
    "sales.amount": { en: { title: "Sales amount" } },
    "aliased.revenue": { en: { title: "Revenue" } },
  },
};

describe("semantic draft translations follow references", () => {
  it("renames cube member translation keys without modifying text or the original draft", () => {
    const renamed = renameCube(model, "orders", "purchases");
    expect(renamed.member_localizations?.["purchases.amount"]).toEqual(
      model.member_localizations?.["orders.amount"],
    );
    expect(renamed.member_localizations?.["orders.amount"]).toBeUndefined();
    expect(renamed.member_localizations?.["sales.amount"]).toEqual(
      model.member_localizations?.["sales.amount"],
    );
    expect(model.member_localizations?.["orders.amount"]).toBeDefined();
  });

  it("renames unaliased view member keys and preserves explicit view aliases", () => {
    const renamed = renameMember(model, "orders", "dimensions", "amount", "balance");
    expect(renamed.member_localizations?.["orders.balance"]?.en?.title).toBe("Amount");
    expect(renamed.member_localizations?.["sales.balance"]?.en?.title).toBe("Sales amount");
    expect(renamed.member_localizations?.["orders.amount"]).toBeUndefined();
    expect(renamed.member_localizations?.["sales.amount"]).toBeUndefined();
    expect(renamed.member_localizations?.["aliased.revenue"]?.en?.title).toBe("Revenue");
  });

  it("cube rename migrates prefixed view keys and preserves explicit aliases", () => {
    const prefixed: SemanticModelDraft = {
      ...model,
      native: {
        ...model.native,
        views: [
          {
            name: "summary",
            cubes: [{ join_path: "customers.orders", prefix: true, includes: "*" }],
          },
          {
            name: "explicit",
            cubes: [
              {
                join_path: "orders",
                prefix: true,
                includes: [{ name: "amount", alias: "revenue" }],
              },
            ],
          },
        ],
      },
      member_localizations: {
        ...model.member_localizations,
        "summary.orders_amount": { en: { title: "Prefixed amount" } },
        "explicit.revenue": { en: { title: "Explicit revenue" } },
      },
    };
    const renamed = renameCube(prefixed, "orders", "purchases");
    expect(renamed.member_localizations?.["summary.purchases_amount"]?.en?.title).toBe(
      "Prefixed amount",
    );
    expect(renamed.member_localizations?.["summary.orders_amount"]).toBeUndefined();
    expect(renamed.member_localizations?.["explicit.revenue"]).toEqual(
      prefixed.member_localizations?.["explicit.revenue"],
    );
    expect(renamed.member_localizations?.["explicit.purchases_revenue"]).toBeUndefined();
    expect(prefixed.member_localizations?.["summary.orders_amount"]).toBeDefined();
  });

  it("member rename migrates prefixed view keys while excluding hidden members and explicit aliases", () => {
    const prefixed: SemanticModelDraft = {
      ...model,
      native: {
        ...model.native,
        views: [
          { name: "summary", cubes: [{ join_path: "orders", prefix: true, includes: ["amount"] }] },
          {
            name: "explicit",
            cubes: [
              {
                join_path: "orders",
                prefix: true,
                includes: [{ name: "amount", alias: "revenue" }],
              },
            ],
          },
          {
            name: "hidden",
            cubes: [{ join_path: "orders", prefix: true, includes: "*", excludes: ["amount"] }],
          },
        ],
      },
      member_localizations: {
        ...model.member_localizations,
        "summary.orders_amount": { en: { title: "Prefixed amount" } },
        "explicit.revenue": { en: { title: "Explicit revenue" } },
        "hidden.orders_amount": { en: { title: "Unrelated metadata" } },
      },
    };
    const renamed = renameMember(prefixed, "orders", "dimensions", "amount", "balance");
    expect(renamed.member_localizations?.["summary.orders_balance"]?.en?.title).toBe(
      "Prefixed amount",
    );
    expect(renamed.member_localizations?.["summary.orders_amount"]).toBeUndefined();
    expect(renamed.member_localizations?.["summary.balance"]).toBeUndefined();
    expect(renamed.member_localizations?.["explicit.revenue"]).toEqual(
      prefixed.member_localizations?.["explicit.revenue"],
    );
    expect(renamed.member_localizations?.["hidden.orders_amount"]).toEqual(
      prefixed.member_localizations?.["hidden.orders_amount"],
    );
    expect(prefixed.member_localizations?.["summary.orders_amount"]).toBeDefined();
  });

  it("deleting a member clears its owned and exposed-view translations", () => {
    const removed = patchCube(model, "orders", { dimensions: [] });
    expect(removed.member_localizations).toEqual({});
    expect(model.member_localizations?.["orders.amount"]).toBeDefined();
  });

  it("deleting a cube clears its owned translations so a later same-name cube cannot inherit them", () => {
    const removed = removeCube(model, "orders");
    expect(removed.member_localizations?.["orders.amount"]).toBeUndefined();
    expect(removed.member_localizations?.["sales.amount"]).toBeUndefined();
    expect(removed.member_localizations?.["aliased.revenue"]).toBeUndefined();
    expect(model.member_localizations?.["orders.amount"]).toBeDefined();
  });
});
