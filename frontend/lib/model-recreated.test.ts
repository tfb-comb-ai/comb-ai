import { describe, expect, it } from "vitest";

import { recreatedOf, trackRemoved } from "./model-recreated";

const model = (cubes: Record<string, string[]>) => ({
  native: {
    cubes: Object.entries(cubes).map(([name, members]) => ({
      name,
      dimensions: members.filter((m) => m.startsWith("d_")).map((name) => ({ name })),
      measures: members.filter((m) => !m.startsWith("d_")).map((name) => ({ name })),
    })),
  },
});

describe("删了又建的同名成员", () => {
  const live = model({ orders: ["d_city", "n", "amount"] });

  it("删了再建同名：认出来；只是改了属性、没删过的不算", () => {
    const deleted = model({ orders: ["d_city", "amount"] });
    let removed = trackRemoved(new Set(), live, deleted);
    const back = model({ orders: ["d_city", "amount", "n"] });
    removed = trackRemoved(removed, deleted, back);
    expect(recreatedOf(removed, live, back)).toEqual(["orders.n"]);
    expect(recreatedOf(new Set(), live, back)).toEqual([]);
  });

  it("改名再把旧名建回来、删表再建同名表：都算；线上没有的新成员不算；删了没建回来的不算", () => {
    const renamed = model({ orders: ["d_city", "amount", "count"] });
    let removed = trackRemoved(new Set(), live, renamed);
    const again = model({ orders: ["d_city", "amount", "count", "n", "brand_new"] });
    removed = trackRemoved(removed, renamed, again);
    expect(recreatedOf(removed, live, again)).toEqual(["orders.n"]);

    const noTable = model({});
    const removedAll = trackRemoved(new Set(), live, noTable);
    const rebuilt = model({ orders: ["d_city"] });
    expect(recreatedOf(removedAll, live, rebuilt)).toEqual(["orders.d_city"]);
  });
});
