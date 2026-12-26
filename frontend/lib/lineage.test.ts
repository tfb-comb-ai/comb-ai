import { describe, expect, it } from "vitest";

import cases from "./lineage.cases.json";
import { datasetIds, modelIds, normalizeDataset, normalizeModel } from "./lineage";

describe("稳定编号：模型（共用用例）", () => {
  for (const c of cases.model)
    it(c.name, () => {
      const lineage = c.lineage as Record<string, string>;
      expect(modelIds(c.native, lineage)).toEqual(c.ids);
      const once = normalizeModel(c.native, lineage);
      expect(once).toEqual(c.normalized);

      expect(normalizeModel(c.native, once)).toEqual(once);
    });
});

describe("稳定编号：数据集（共用用例）", () => {
  for (const c of cases.dataset)
    it(c.name, () => {
      const tables = c.tables as Parameters<typeof datasetIds>[0];
      const outputs = c.output_columns as Record<string, string[]>;
      expect(datasetIds(tables, outputs)).toEqual(c.ids);
      const once = normalizeDataset(tables, outputs);
      expect(once).toEqual(c.normalized);
      const again = tables.map((t) => ({ ...t, lineage: once[t.id] }));
      expect(normalizeDataset(again, outputs)).toEqual(once);
    });
});
