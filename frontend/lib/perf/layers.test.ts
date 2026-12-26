import { describe, expect, it } from "vitest";

import type { PerfAnalysisOut, PerfStage } from "@/lib/contracts.gen";
import type { ClientTiming } from "@/lightdash/adapter";

import { compareLayers, fmtMs, LAYERS, toLayers } from "./layers";

const stages = (ms: Partial<Record<PerfStage["layer"], number | null>>): PerfStage[] =>
  LAYERS.map((layer) => ({ layer, ms: ms[layer] ?? null, detail: {} }));
const out = (ms: Partial<Record<PerfStage["layer"], number | null>>): PerfAnalysisOut => ({
  id: "a1",
  status: "done",
  created_at: "2026-11-04T00:00:00Z",
  result: { stages: stages(ms), findings: [] },
});
const client = (patch: Partial<ClientTiming> = {}): ClientTiming => ({
  prepareMs: 12.4,
  networkMs: 80.6,
  renderMs: 40,
  serverMs: {},
  requestIds: [],
  recordedPages: [],
  bytes: 0,
  rows: 0,
  at: 0,
  ...patch,
});

describe("toLayers：七层一次列全", () => {
  it("七层顺序固定；每层都在时占比之和是 1", () => {
    const layers = toLayers(
      out({
        prepare: 100,
        network: 200,
        platform: 300,
        cube: 1500,
        database: 1000,
        postprocess: 400,
        render: 500,
      }),
    );
    expect(layers.map((l) => l.layer)).toEqual([...LAYERS]);
    expect(layers.reduce((sum, l) => sum + l.share, 0)).toBeCloseTo(1);
  });

  it("R12：Cube 段含查询库执行，两者都在时 Cube 只算自身（扣掉查询库），不小于 0", () => {
    const layers = toLayers(out({ platform: 100, cube: 3000, database: 2500 }));
    const by = Object.fromEntries(layers.map((l) => [l.layer, l]));
    expect(by.cube.ms).toBe(500);
    expect(by.database.ms).toBe(2500);

    expect(by.database.share).toBeCloseTo(2500 / 3100);
    expect(toLayers(out({ cube: 1000, database: 2500 })).find((l) => l.layer === "cube")!.ms).toBe(
      0,
    );
  });

  it("Cube 或查询库有一个没量到：不扣", () => {
    const only = (ms: Partial<Record<PerfStage["layer"], number>>) =>
      toLayers(out(ms)).find((l) => l.layer === "cube")!.ms;
    expect(only({ cube: 3000 })).toBe(3000);
    expect(only({ cube: 3000, database: undefined })).toBe(3000);
  });

  it("没量到的层 ms 是 null、占比 0，不进分母", () => {
    const layers = toLayers(out({ platform: 100, database: 300 }));
    const prepare = layers.find((l) => l.layer === "prepare")!;
    expect(prepare).toEqual({ layer: "prepare", ms: null, share: 0 });
    expect(layers.find((l) => l.layer === "database")!.share).toBeCloseTo(0.75);
  });

  it("什么都没量到不出 NaN；没有结果（排队中）也是七层 null", () => {
    expect(toLayers(out({})).every((l) => l.ms === null && l.share === 0)).toBe(true);
    const pending: PerfAnalysisOut = { id: "a", status: "queued", created_at: "x" };
    const layers = toLayers(pending);
    expect(layers).toHaveLength(7);
    expect(layers.every((l) => l.ms === null && l.share === 0)).toBe(true);
  });

  it("浏览器那几层后端没给时，用传进来的客户端计时补（取整）；后端给了的不覆盖", () => {
    const layers = toLayers(out({ platform: 100, render: 999 }), client());
    const ms = Object.fromEntries(layers.map((l) => [l.layer, l.ms]));
    expect(ms.prepare).toBe(12);
    expect(ms.network).toBe(81);
    expect(ms.render).toBe(999);
  });

  it("客户端的渲染没量到（null）就保持没有", () => {
    const layers = toLayers(out({ platform: 100 }), client({ renderMs: null }));
    expect(layers.find((l) => l.layer === "render")!.ms).toBeNull();
  });
});

describe("compareLayers：改前 / 改后只比服务器上两次都量到的层", () => {
  it("浏览器那几层和 Cube 往返不比；合计只算比了的层", () => {
    const before = toLayers(
      out({ prepare: 10, platform: 100, cube: 900, database: 5000, postprocess: 40, render: 300 }),
    );
    const after = toLayers(out({ platform: 120, cube: 180, database: 400 }));
    const cmp = compareLayers(before, after);

    expect(cmp.rows).toEqual([
      { layer: "platform", before: 100, after: 120 },
      { layer: "database", before: 5000, after: 400 },
    ]);
    expect(cmp.total).toEqual({ before: 5100, after: 520 });
  });

  it("改前的执行计划超时（只有估计值）：查询库那一行照样给，写“超时”，不进合计", () => {
    const before = toLayers(out({ platform: 100, cube: 900 }));
    const after = toLayers(out({ platform: 120, database: 400 }));
    const cmp = compareLayers(before, after, { before: true, after: false });
    expect(cmp.rows).toEqual([
      { layer: "platform", before: 100, after: 120 },
      { layer: "database", before: "timeout", after: 400 },
    ]);
    expect(cmp.total).toEqual({ before: 100, after: 120 });
  });

  it("没有超时标记时，只有一边量到的查询库不出现；两边都超时也要写出来（试跑一样慢）", () => {
    const before = toLayers(out({ platform: 100 }));
    const after = toLayers(out({ platform: 120, database: 400 }));
    expect(compareLayers(before, after).rows.map((r) => r.layer)).toEqual(["platform"]);
    const both = compareLayers(before, toLayers(out({ platform: 120 })), {
      before: true,
      after: true,
    });
    expect(both.rows[1]).toEqual({ layer: "database", before: "timeout", after: "timeout" });
    expect(both.total).toEqual({ before: 100, after: 120 });
  });

  it("一层都对不上：合计是 null", () => {
    const cmp = compareLayers(toLayers(out({ render: 1 })), toLayers(out({ database: 1 })));
    expect(cmp.rows).toEqual([]);
    expect(cmp.total).toBeNull();
  });
});

describe("fmtMs", () => {
  it("不到 1 秒写毫秒，不到 1 分钟写秒，再大写分钟；null 是破折号", () => {
    expect(fmtMs(0)).toBe("0 ms");
    expect(fmtMs(999)).toBe("999 ms");
    expect(fmtMs(1500)).toBe("1.5 s");
    expect(fmtMs(65000)).toBe("1.1 min");
    expect(fmtMs(null)).toBe("—");
  });
});
