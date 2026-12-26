import { describe, expect, it } from "vitest";

import { fromCron, toCron, type Frequency } from "./task-frequency";

describe("频率 ↔ cron", () => {
  const cases: [string, Frequency][] = [
    ["30 2 * * *", { kind: "daily", hour: 2, minute: 30 }],
    ["0 6 * * 1", { kind: "weekly", weekday: 1, hour: 6, minute: 0 }],
    ["0 6 * * 0", { kind: "weekly", weekday: 0, hour: 6, minute: 0 }],
    ["15 3 1 * *", { kind: "monthly", day: 1, hour: 3, minute: 15 }],
    ["5 */4 * * *", { kind: "hours", every: 4, minute: 5 }],
    ["0 * * * *", { kind: "hours", every: 1, minute: 0 }],
  ];
  it.each(cases)("%s 往返一致", (cron, freq) => {
    expect(fromCron(cron)).toEqual(freq);
    expect(toCron(freq)).toBe(cron);
  });

  it("7 也是周日，写回成 0", () => {
    expect(fromCron("0 6 * * 7")).toEqual({ kind: "weekly", weekday: 0, hour: 6, minute: 0 });
  });

  it.each(["0 6 * * 1-5", "0 0 1 * 1", "*/10 * * * *", "0 2 * 1 *", "nope", "0 25 * * *"])(
    "认不出的 %s 原样当自定义",
    (cron) => {
      expect(fromCron(cron)).toEqual({ kind: "custom", cron });
      expect(toCron(fromCron(cron))).toBe(cron);
    },
  );
});
