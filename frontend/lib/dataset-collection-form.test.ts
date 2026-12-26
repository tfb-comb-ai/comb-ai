import { describe, expect, it } from "vitest";

import type {
  CodeResourceDocument,
  CollectionJobRecord,
  DatasetCollectionDraft,
  DatasetCollectionRecord,
  DatasetTableEntry,
} from "./contracts.gen";
import {
  buildProgressText,
  columnDiff,
  defaultRefreshPick,
  refreshChoices,
  tableOriginText,
  upgradableBindings,
  SOURCE_KIND_OPTIONS,
  blankEntry,
  initialEditorState,
  type EditorState,
  isSelectableSourceKind,
  reduceCollectionEditor,
  resumeReady,
  validateEntryDraft,
  collectionDraftIssues,
  collectionLiveStatus,
  createTableEntry,
  datasetSaveState,
  dateTableColumns,
  previewPageCount,
  previewPageCacheVersion,
  previewJobAfterCancel,
  previewDefinitionKey,
  sqlInputCandidates,
  suggestAlias,
  withDateGrain,
} from "./dataset-collection-form";
import { DATE_TABLE_COLUMNS } from "./date-table.gen";

it("自动生成表入口，名称不重复；新表直接本地物化（2026-10-29：不再从「不存」起步）", () => {
  const a = createTableEntry("upload", []);
  const b = createTableEntry("upload", [a]);
  expect(a.source.kind).toBe("upload");
  expect(a.storage_mode).toBe("materialized");
  expect(a.readiness).toBe("never_refreshed");
  expect(a.id).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/);
  expect(b.id).not.toBe(a.id);
  expect(b.name).not.toBe(a.name);
});

it("工作台保存检查所有表，而不是仅检查当前表", () => {
  const good = tableEntry({ source: { kind: "table_asset", table_asset_id: "asset" } });
  expect(collectionDraftIssues(draft({ tables: [good] }))).toEqual([]);
  const bad = createTableEntry("sql", [good]);
  const issues = collectionDraftIssues(draft({ tables: [good, bad] }));
  expect(issues.map((i) => i.text).join(" ")).toContain("请填写 SQL 查询");


  expect(new Set(issues.map((i) => i.tableId))).toEqual(new Set([bad.id]));
});

it("上传表不在定义里记文件：没传过文件的上传表也能保存", () => {

  expect(collectionDraftIssues(draft({ tables: [createTableEntry("upload", [])] }))).toEqual([]);
});

it("生成数据的表没选结果唯一键照样能保存和预览（结果唯一键可选）", () => {
  const calendar = createTableEntry("date_table", []);
  const materialized = { ...calendar, storage_mode: "materialized" as const, grain: [] };
  expect(collectionDraftIssues(draft({ tables: [materialized] }))).toEqual([]);
});

it("预览定义键忽略保存接口补齐的 SQL 输入默认字段，但保留 SQL 改动", () => {
  const current = draft({
    tables: [
      {
        ...createTableEntry("sql", []),
        id: "query",
        name: "查询",
        source: {
          kind: "sql",
          sql: "SELECT * FROM 日期表",
          inputs: [{ alias: "日期表", table_id: "calendar" }],
        },
      },
    ],
  });
  const saved = draft({
    ...current,
    tables: [
      {
        ...current.tables![0],
        source: {
          kind: "sql",
          sql: "SELECT * FROM 日期表",
          inputs: [{ alias: "日期表", table_id: "calendar", table_asset_id: "" }],
          externals: [],
          query_context: null,
        },
      },
    ],
  });
  expect(previewDefinitionKey(current)).toBe(previewDefinitionKey(saved));
  expect(
    previewDefinitionKey({
      ...saved,
      tables: [
        {
          ...saved.tables![0],
          source: { ...saved.tables![0].source, sql: "SELECT year FROM 日期表" },
        },
      ],
    }),
  ).not.toBe(previewDefinitionKey(saved));
});

it("新建的日期表就是合法的，不会连带把别的表堵住", () => {


  const calendar = createTableEntry("date_table", []);
  expect(collectionDraftIssues(draft({ tables: [calendar] }))).toEqual([]);
});

it("数据集只在部署过之后才算上线", () => {
  expect(collectionLiveStatus({ ...record(2, draft()), published_revision: null })).toBe(
    "尚未上线",
  );
  expect(collectionLiveStatus({ ...record(2, draft()), published_revision: 2 })).toBe("已上线 r2");
});

it("保存响应晚到时保留用户在请求期间的编辑，并更新保存基线和文件基线", () => {
  const submitted = draft({ name: "已提交" });
  const pending = reduceCollectionEditor(initialEditorState, {
    type: "loaded",
    document: document({ "dataset.yaml": "v1" }, submitted),
  });
  const edited = reduceCollectionEditor(pending, {
    type: "edit",
    draft: draft({ name: "继续编辑" }),
  });
  const next = reduceCollectionEditor(edited, {
    type: "saveSuccess",
    document: document({ "dataset.yaml": "v2" }, submitted),
    submitted,
  });
  expect(next.draft?.name).toBe("继续编辑");
  expect(next.base).toEqual({ "dataset.yaml": "v2" });
  expect(next.baseline).toBe(JSON.stringify(submitted));
});

it("换上暂存时连同它的基线：这期间线上变过，再应用就是冲突，不是拿此刻的线上悄悄盖掉", () => {
  const loaded = reduceCollectionEditor(initialEditorState, {
    type: "loaded",
    document: document({ "dataset.yaml": "v2" }, draft()),
  });
  const restored = reduceCollectionEditor(loaded, {
    type: "edit",
    draft: draft({ name: "暂存里的" }),
    base: { "dataset.yaml": "v1" },
  });
  expect(restored.base).toEqual({ "dataset.yaml": "v1" });
  const typed = reduceCollectionEditor(restored, {
    type: "edit",
    draft: draft({ name: "接着改" }),
  });
  expect(typed.base).toEqual({ "dataset.yaml": "v1" });
});

it("线上已经和手上的一样（申请被批准、没看着上线的应用）：换上线上的文件基线；不一样的照旧不换", () => {
  const mine = draft({ name: "我提交的" });
  const editing = reduceCollectionEditor(
    reduceCollectionEditor(initialEditorState, {
      type: "loaded",
      document: document({ "dataset.yaml": "v1" }, draft()),
    }),
    { type: "edit", draft: mine },
  );
  const approved = reduceCollectionEditor(editing, {
    type: "loaded",
    document: document({ "dataset.yaml": "v2" }, mine),
  });
  expect(approved.base).toEqual({ "dataset.yaml": "v2" });
  expect(approved.baseline).toBe(JSON.stringify(mine));
  const theirs = reduceCollectionEditor(editing, {
    type: "loaded",
    document: document({ "dataset.yaml": "v2" }, draft({ name: "同事的" })),
  });
  expect(theirs).toBe(editing);
});

it("保存成功但服务器读不回定义时，页面上的草稿就是刚提交的那份，问题清单照样显示", () => {

  const submitted = draft({ name: "已提交" });
  const issues = [{ severity: "error" as const, path: "c1/a.yaml", message: "没有结果唯一键" }];
  const next = reduceCollectionEditor(initialEditorState, {
    type: "saveSuccess",
    document: { ...document({ "a.yaml": "v1" }, null), issues },
    submitted,
  });
  expect(next.draft).toEqual(submitted);
  expect(next.baseline).toBe(JSON.stringify(submitted));
  expect(next.base).toEqual({ "a.yaml": "v1" });
  expect(next.issues).toEqual(issues);
});

it("刚存下的文件解码不过，重新读回来（还是同一份文件）也不换掉页面上的草稿", () => {
  const submitted = draft({ name: "已提交" });
  const saved = reduceCollectionEditor(initialEditorState, {
    type: "saveSuccess",
    document: document({ "a.yaml": "v1" }, null),
    submitted,
  });
  const issues = [{ severity: "error" as const, path: "c1/a.yaml", message: "x" }];
  const same = reduceCollectionEditor(saved, {
    type: "loaded",
    document: { ...document({ "a.yaml": "v1" }, null), issues },
  });
  expect(same.draft).toEqual(submitted);
  expect(same.issues).toEqual(issues);

  expect(
    reduceCollectionEditor(saved, { type: "loaded", document: document({ "a.yaml": "v2" }, null) })
      .draft,
  ).toBeNull();
});

function draft(overrides: Partial<DatasetCollectionDraft> = {}): DatasetCollectionDraft {
  return { id: "c1", name: "集合", description: "", space_id: null, tables: [], ...overrides };
}


function record(revision: number, d: DatasetCollectionDraft): DatasetCollectionRecord {
  return { draft: d, draft_revision: revision, published_revision: null };
}


function document(
  files: Record<string, string>,
  definition: DatasetCollectionDraft | null,
): CodeResourceDocument {
  return {
    kind: "dataset",
    code: "c1",
    directory: "c1",
    name: definition?.name ?? "c1",
    files,
    definition: definition as unknown as Record<string, unknown> | null,
    issues: [],
  };
}

function tableEntry(overrides: Partial<DatasetTableEntry> = {}): DatasetTableEntry {
  return {
    ...blankEntry(),
    id: "t1",
    name: "表",
    availability: "available",
    unavailable_reason: "",
    ...overrides,
  };
}

describe("表入口来源的可选项", () => {
  it("未开放来源标成不可选，且带原因", () => {
    for (const kind of ["connection_table", "workflow_output"] as const) {
      const option = SOURCE_KIND_OPTIONS.find((o) => o.kind === kind);
      expect(option?.disabled).toBe(true);
      expect(option?.reason).toBeTruthy();
      expect(isSelectableSourceKind(kind)).toBe(false);
    }
  });

  it("未开放来源各自说明为什么没开，不是共用一句话", () => {
    const gated = SOURCE_KIND_OPTIONS.filter((o) => o.disabled);
    expect(new Set(gated.map((o) => o.reason)).size).toBe(gated.length);

    expect(SOURCE_KIND_OPTIONS.find((o) => o.kind === "connection_table")?.reason).toContain(
      "本数据集内的表",
    );
  });

  it("table_asset / upload / date_table / sql / python 五种可选", () => {
    for (const kind of ["table_asset", "upload", "date_table", "sql", "python"] as const) {
      const option = SOURCE_KIND_OPTIONS.find((o) => o.kind === kind);
      expect(option?.disabled).toBe(false);
      expect(isSelectableSourceKind(kind)).toBe(true);
    }
  });
});

describe("表入口草稿的本地校验", () => {
  it("id 撞车时报错，不必等后端 422", () => {
    const entry: DatasetTableEntry = { ...blankEntry(), id: "t1", name: "新表" };
    const issues = validateEntryDraft(entry, { ids: ["t1"], names: [] });
    expect(issues.some((i) => i.field === "id")).toBe(true);
  });

  it("name 撞车时报错", () => {
    const entry: DatasetTableEntry = { ...blankEntry(), id: "t2", name: "重名" };
    const issues = validateEntryDraft(entry, { ids: [], names: ["重名"] });
    expect(issues.some((i) => i.field === "name")).toBe(true);
  });

  it("date_table 结束日期早于开始日期时报错", () => {
    const entry: DatasetTableEntry = {
      ...blankEntry(),
      id: "cal",
      name: "日历",
      source: { kind: "date_table", start: "2026-02-01", end: "2026-01-01", grain: "day" },
    };
    const issues = validateEntryDraft(entry, { ids: [], names: [] });
    expect(issues.some((i) => i.field === "source")).toBe(true);
  });

  it("填好的 table_asset 来源不报错", () => {
    const entry: DatasetTableEntry = {
      id: "t1",
      name: "表",
      description: "",
      source: { kind: "table_asset", table_asset_id: "asset1" },
    };
    expect(validateEntryDraft(entry, { ids: [], names: [] })).toEqual([]);
  });
});

describe("保存冲突不丢用户输入（规格 §7.6）", () => {
  it("409 之后草稿和文件基线原样保留，只是打开冲突提示", () => {
    const loaded = reduceCollectionEditor(initialEditorState, {
      type: "loaded",
      document: document({ "dataset.yaml": "v3" }, draft()),
    });

    const usersEdit = draft({ name: "用户正在改的名字，还没保存" });
    const edited = reduceCollectionEditor(loaded, { type: "edit", draft: usersEdit });

    const afterConflict = reduceCollectionEditor(edited, {
      type: "saveConflict",
      message: "资源已被其他人修改，请重新读取后再保存",
    });




    expect(afterConflict.draft).toEqual(usersEdit);
    expect(afterConflict.base).toEqual({ "dataset.yaml": "v3" });
    expect(afterConflict.conflict).toContain("已被其他人修改");
  });

  it("只有显式「重新读取」才会替换草稿和基线", () => {
    const loaded = reduceCollectionEditor(initialEditorState, {
      type: "loaded",
      document: document({ "dataset.yaml": "v3" }, draft()),
    });
    const edited = reduceCollectionEditor(loaded, {
      type: "edit",
      draft: draft({ name: "用户还没保存的修改" }),
    });
    const conflicted = reduceCollectionEditor(edited, { type: "saveConflict", message: "冲突了" });

    const serverDraft = draft({ name: "别人已经保存的名字" });
    const discarded = reduceCollectionEditor(conflicted, {
      type: "discardForServerVersion",
      document: document({ "dataset.yaml": "v4" }, serverDraft),
    });

    expect(discarded.draft).toEqual(serverDraft);
    expect(discarded.base).toEqual({ "dataset.yaml": "v4" });
    expect(discarded.conflict).toBeNull();
  });

  it("dismissConflict 关掉提示但不动草稿，用户可以继续编辑", () => {
    const loaded = reduceCollectionEditor(initialEditorState, {
      type: "loaded",
      document: document({}, draft()),
    });
    const edited = reduceCollectionEditor(loaded, {
      type: "edit",
      draft: draft({ name: "编辑中" }),
    });
    const conflicted = reduceCollectionEditor(edited, { type: "saveConflict", message: "冲突了" });
    const dismissed = reduceCollectionEditor(conflicted, { type: "dismissConflict" });

    expect(dismissed.conflict).toBeNull();
    expect(dismissed.draft?.name).toBe("编辑中");
  });

  it("重新收到 loaded 不会冲掉正在编辑的草稿，也不会换掉它的文件基线", () => {
    const loaded = reduceCollectionEditor(initialEditorState, {
      type: "loaded",
      document: document({ "dataset.yaml": "v1" }, draft()),
    });
    const edited = reduceCollectionEditor(loaded, {
      type: "edit",
      draft: draft({ name: "编辑中" }),
    });
    const reloaded = reduceCollectionEditor(edited, {
      type: "loaded",
      document: document({ "dataset.yaml": "v2" }, draft({ name: "服务器版本" })),
    });
    expect(reloaded.draft?.name).toBe("编辑中");

    expect(reloaded.base).toEqual({ "dataset.yaml": "v1" });
  });

  it("没有未保存的改动时，重新读到的版本会被采用", () => {
    const loaded = reduceCollectionEditor(initialEditorState, {
      type: "loaded",
      document: document({ "dataset.yaml": "v1" }, draft()),
    });
    const reloaded = reduceCollectionEditor(loaded, {
      type: "loaded",
      document: document({ "dataset.yaml": "v2" }, draft({ name: "别人改的" })),
    });
    expect(reloaded.draft?.name).toBe("别人改的");
    expect(reloaded.base).toEqual({ "dataset.yaml": "v2" });
  });
});

it("上传晚到时仅更新原表文件标识，保留期间修改；已移除的表不复活", () => {
  const table = tableEntry({ source: { kind: "upload", upload_id: "", sheet: "新工作表" } });
  const state = reduceCollectionEditor(initialEditorState, {
    type: "loaded",
    document: document({}, draft({ name: "新名称", tables: [table] })),
  });
  const action = {
    type: "sourceChanged" as const,
    tableId: table.id,
    source: (current: typeof table.source) =>
      current.kind === "upload" ? { ...current, upload_id: "late" } : current,
  };
  const updated = reduceCollectionEditor(state, action);
  expect(updated.draft?.name).toBe("新名称");
  expect(updated.draft?.tables?.[0].source).toEqual({
    kind: "upload",
    upload_id: "late",
    sheet: "新工作表",
  });
  const removed = reduceCollectionEditor(state, { type: "edit", draft: draft() });
  expect(reduceCollectionEditor(removed, action).draft?.tables).toEqual([]);
});

it("SQL 来源已开放，新表的就绪态符合后端契约", () => {
  expect(isSelectableSourceKind("sql")).toBe(true);
  const sql = createTableEntry("sql", []);
  expect(sql.source.kind).toBe("sql");
  expect(sql.storage_mode).toBe("materialized");

  expect(createTableEntry("table_asset", []).readiness).toBe("ready");
});

describe("SQL 输入表的候选", () => {

  const sql = (id: string, ...inputs: string[]): DatasetTableEntry => ({
    ...blankEntry(),
    id,
    name: id,
    source: {
      kind: "sql",
      sql: "SELECT 1",
      inputs: inputs.map((t, i) => ({ alias: `i${i}`, table_id: t })),
    },
  });
  const upload = (id: string): DatasetTableEntry => ({
    ...blankEntry(),
    id,
    name: id,
    source: { kind: "upload", upload_id: "u" },
  });
  const ids = (tables: DatasetTableEntry[], self: string) =>
    sqlInputCandidates(tables, self).map((c) => `${c.table.id}${c.disabled ? "!" : ""}`);

  it("自己不在候选里", () => {
    expect(ids([upload("a"), sql("b")], "b")).toEqual(["a"]);
  });

  it("引用了本表的表标成不可选，并说明会形成循环", () => {
    const candidates = sqlInputCandidates([upload("a"), sql("b", "a"), sql("c", "b")], "b");
    const c = candidates.find((item) => item.table.id === "c");
    expect(c?.disabled).toBe(true);
    expect(c?.reason).toContain("循环");
    expect(candidates.find((item) => item.table.id === "a")?.disabled).toBe(false);
  });

  it("隔着一层引用本表的表同样不可选", () => {

    expect(ids([upload("z"), sql("a"), sql("b", "a"), sql("c", "b")], "a").sort()).toEqual([
      "b!",
      "c!",
      "z",
    ]);
  });

  it("引用了别的表、但和本表无关的表照常可选", () => {
    expect(ids([upload("x"), sql("a"), sql("b", "x")], "a").sort()).toEqual(["b", "x"]);
  });

  it("非 SQL 来源的表永远可选", () => {
    expect(ids([upload("a"), upload("b"), sql("me")], "me").sort()).toEqual(["a", "b"]);
  });

  it("草稿里已经存在循环时照样返回候选，不会卡住", () => {

    expect(ids([sql("a", "b"), sql("b", "a"), sql("c"), upload("d")], "c").sort()).toEqual([
      "a",
      "b",
      "d",
    ]);
  });

  it("集合里只有自己时候选为空", () => {
    expect(sqlInputCandidates([sql("only")], "only")).toEqual([]);
  });
});

describe("SQL 来源的保存校验", () => {
  const entry = (overrides: Partial<DatasetTableEntry> = {}): DatasetTableEntry => ({
    ...createTableEntry("sql", []),
    id: "q",
    name: "查询",
    ...overrides,
  });

  it("一张表都没选时不让保存", () => {
    const issues = validateEntryDraft(
      entry({ source: { kind: "sql", sql: "SELECT 1", inputs: [] } }),
      { ids: [], names: [] },
    );
    expect(issues.map((i) => i.message).join(" ")).toContain("选定要查询的表");
  });

  it("选了连接来源就够了：整段交给那个库，不逐表绑定（2026-10-14 统一）", () => {
    const issues = validateEntryDraft(
      entry({
        source: {
          kind: "sql",
          sql: "SELECT building, sum(amount) FROM leases GROUP BY 1",
          inputs: [],
          query_context: { connection_id: "hive", schema_name: "archive" },
        },
      }),
      { ids: [], names: [] },
    );
    expect(issues).toEqual([]);
  });

  it("绑平台数据表的输入不必存在于本数据集里", () => {
    const issues = validateEntryDraft(
      entry({
        source: {
          kind: "sql",
          sql: "SELECT * FROM asset",
          inputs: [{ alias: "asset", table_asset_id: "fact_apm_valuation" }],
        },
      }),
      { ids: [], names: [] },
    );
    expect(issues).toEqual([]);
  });

  it("新建的 SQL 表不预置可跑的查询，直接保存会被要求先写 SQL", () => {
    const fresh = createTableEntry("sql", []);
    expect(fresh.source.kind === "sql" && fresh.source.sql).toBe("");
    expect(
      validateEntryDraft(fresh, { ids: [], names: [] })
        .map((i) => i.message)
        .join(" "),
    ).toContain("请填写 SQL 查询");
  });

  it("选了输入表并写了 SQL 就能保存", () => {
    const issues = validateEntryDraft(
      entry({
        source: {
          kind: "sql",
          sql: "SELECT * FROM src",
          inputs: [{ alias: "src", table_id: "t1" }],
        },
      }),
      { ids: ["t1"], names: [] },
    );
    expect(issues).toEqual([]);
  });
});

describe("Python 表（代码管理阶段 3d）", () => {
  const python = (overrides: Partial<DatasetTableEntry> = {}): DatasetTableEntry => ({
    ...createTableEntry("python", []),
    id: "py",
    name: "加工",
    ...overrides,
  });
  const messages = (entry: DatasetTableEntry, ids: string[] = []) =>
    validateEntryDraft(entry, { ids, names: [] })
      .map((i) => i.message)
      .join(" ");

  it("新建即生成数据、带 handle 骨架，不挑输入也能直接保存和预览", () => {
    const fresh = createTableEntry("python", []);
    expect(fresh.source).toMatchObject({ kind: "python", inputs: [] });
    expect(fresh.source.kind === "python" && fresh.source.code).toContain("def handle(inputs)");

    expect(fresh.storage_mode).toBe("materialized");
    expect(fresh.readiness).toBe("never_refreshed");
    expect(collectionDraftIssues(draft({ tables: [fresh] }))).toEqual([]);
  });

  it("没有 handle 入口不让保存", () => {
    expect(
      messages(
        python({ source: { kind: "python", code: "def main(x):\n  return []", inputs: [] } }),
      ),
    ).toContain("handle(inputs)");
  });

  it("改成引用形态不让保存（代码视图里能改出来）", () => {
    expect(messages(python({ storage_mode: "query_ref", readiness: "ready" }))).toContain(
      "只能生成数据",
    );
  });

  it("输入别名不区分大小写地唯一，指向的表要还在本数据集里", () => {
    const source = (inputs: { alias: string; table_id?: string; table_asset_id?: string }[]) =>
      python({ source: { kind: "python", code: "def handle(inputs):\n  return []", inputs } });
    expect(
      messages(
        source([
          { alias: "orders", table_id: "t1" },
          { alias: "Orders", table_asset_id: "fact" },
        ]),
        ["t1"],
      ),
    ).toContain("别名必须唯一");
    expect(messages(source([{ alias: "gone", table_id: "t9" }]), ["t1"])).toContain("已移除");
    expect(messages(source([{ alias: "x" }]))).toContain("要么绑本数据集里的表");
    expect(
      messages(
        source([
          { alias: "orders", table_id: "t1" },
          { alias: "rates", table_asset_id: "fact" },
        ]),
        ["t1"],
      ),
    ).toBe("");
  });

  it("Python 表的输入同样是集合内的边：读了本表的 Python 表不能再被本表引用", () => {
    const reader = python({
      id: "b",
      name: "b",
      source: {
        kind: "python",
        code: "def handle(i): ...",
        inputs: [{ alias: "a", table_id: "a" }],
      },
    });
    const a = { ...blankEntry(), id: "a", name: "a" };
    expect(sqlInputCandidates([a, reader], "a").find((c) => c.table.id === "b")?.disabled).toBe(
      true,
    );
  });

  it("刷新时勾了上游，读它的 Python 表跟着重算", () => {
    const reader = python({
      id: "b",
      name: "表b",
      source: {
        kind: "python",
        code: "def handle(i): ...",
        inputs: [{ alias: "a", table_id: "a" }],
      },
    });
    const rows = refreshChoices([reader, mat("a")], new Set(["a"]));
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(rows.find((r) => r.id === "b")).toMatchObject({ checked: true, lockedBy: "表a" });
  });
});

describe("SQL 别名", () => {
  it("表名本身是合法标识时就用它——FROM revenue 比 FROM t1 好读", () => {
    expect(suggestAlias("revenue", [])).toBe("revenue");
  });

  it("中文名、带空格、以数字开头的表名退回 t", () => {
    expect(suggestAlias("销售明细", [])).toBe("t");
    expect(suggestAlias("2024 revenue", [])).toBe("t");
  });

  it("撞名加序号，大小写也算撞", () => {
    expect(suggestAlias("revenue", ["revenue"])).toBe("revenue2");
    expect(suggestAlias("revenue", ["REVENUE", "revenue2"])).toBe("revenue3");
    expect(suggestAlias("销售明细", ["t", "t2"])).toBe("t3");
  });

  it("不会生成 __shuzi_ 开头的保留别名", () => {
    expect(suggestAlias("__shuzi_src", [])).toBe("t");
  });
});

describe("预览的页数", () => {
  it("停止接口不返回数据时保留已读取的结果，同时更新取消状态和错误", () => {
    const previous = {
      job_id: "job",
      collection_id: "c",
      table_id: "query",
      kind: "preview",
      status: "running",
      result: {
        columns: [],
        rows: [{ id: 1 }],
        complete: false,
        available_rows: 1,
        total_rows: null,
      },
    } as CollectionJobRecord;
    const cancelled = {
      ...previous,
      status: "cancelled",
      error: "已取消",
      result: null,
    } as CollectionJobRecord;
    expect(previewJobAfterCancel(previous, cancelled)).toMatchObject({
      status: "cancelled",
      error: "已取消",
      result: previous.result,
    });
    expect(previewJobAfterCancel(undefined, cancelled).result).toBeNull();
  });

  it("总数未知时只允许翻已读取的页，不能把200行首屏当全部结果", () => {
    expect(previewPageCount(null, null, 200, false, 450)).toBe(3);
    expect(previewPageCount(null, null, 500, false, 450)).toBe(1);
    expect(previewPageCount(null, null, 200, false, 0)).toBe(1);
  });

  it("未读满的尾页随批次增长刷新，已读满的页保持缓存，完成后刷新完整结果", () => {
    expect(previewPageCacheVersion(false, 250, 1, 200)).toBe(
      previewPageCacheVersion(false, 400, 1, 200),
    );
    expect(previewPageCacheVersion(false, 250, 2, 200)).not.toBe(
      previewPageCacheVersion(false, 400, 2, 200),
    );
    expect(previewPageCacheVersion(true, 400, 2, 200)).not.toBe(
      previewPageCacheVersion(false, 400, 2, 200),
    );
  });

  it("没筛选时按总行数算", () => {
    expect(previewPageCount(49875, 0, 200, false)).toBe(250);
    expect(previewPageCount(450, 0, 500, false)).toBe(1);
  });

  it("真实总数超过10万及inline小结果都保留准确页数，零匹配不回退", () => {
    expect(previewPageCount(100001, 100001, 200, false)).toBe(501);
    expect(previewPageCount(150, 150, 100, false)).toBe(2);
    expect(previewPageCount(100001, 1, 200, true)).toBe(1);
    expect(previewPageCount(100001, 0, 200, true)).toBe(1);
  });

  it("作业结果里 matched_rows 是 0 时不能把页数算成 1", () => {



    expect(previewPageCount(49875, 0, 200, false)).not.toBe(1);
  });

  it("筛选之后按匹配行数算，筛出 0 行就是 1 页空的", () => {

    expect(previewPageCount(49875, 3, 200, true)).toBe(1);
    expect(previewPageCount(49875, 0, 200, true)).toBe(1);
    expect(previewPageCount(49875, 1000, 200, true)).toBe(5);
  });

  it("页大小为 0 也不会除出 Infinity", () => {
    expect(previewPageCount(450, 0, 0, false)).toBe(450);
  });
});

const mat = (id: string, inputs: string[] = []): DatasetTableEntry =>
  ({
    id,
    name: `表${id}`,
    storage_mode: "materialized",
    source: inputs.length
      ? {
          kind: "sql",
          sql: "SELECT 1",
          inputs: inputs.map((t) => ({ alias: `in_${t}`, table_id: t })),
        }
      : { kind: "table_asset", table_asset_id: "src" },
    columns: [],
    grain: [],
  }) as unknown as DatasetTableEntry;

describe("刷新确认框", () => {
  const tables = [
    mat("b", ["a"]),
    mat("a"),
    mat("c"),
    { ...mat("r"), storage_mode: "query_ref" } as DatasetTableEntry,
  ];

  it("默认勾选全部要生成数据的表，引用表不落数据不在其中", () => {
    expect([...defaultRefreshPick(tables)]).toEqual(["b", "a", "c"]);
  });

  it("上游在前；勾了上游，下游锁定勾选并说明原因", () => {
    const rows = refreshChoices(tables, new Set(["a"]));
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(rows.find((r) => r.id === "b")).toMatchObject({ checked: true, lockedBy: "表a" });
    expect(rows.find((r) => r.id === "c")).toMatchObject({ checked: false, lockedBy: null });
  });

  it("只勾下游时上游不受影响", () => {
    const rows = refreshChoices(tables, new Set(["b"]));
    expect(rows.find((r) => r.id === "a")).toMatchObject({ checked: false, lockedBy: null });
    expect(rows.find((r) => r.id === "b")).toMatchObject({ checked: true, lockedBy: null });
  });
});

describe("刷新确认框：级联与缺失表", () => {
  it("链式级联：勾 a，c 被 b 带上", () => {
    const rows = refreshChoices([mat("a"), mat("b", ["a"]), mat("c", ["b"])], new Set(["a"]));
    expect(rows.find((r) => r.id === "c")).toMatchObject({ checked: true, lockedBy: "表b" });
  });

  it("级联穿过引用表：a→r→c，勾 a，c 被 a 带上（r 不落数据，c 读它时按新 a 现算）", () => {
    const r = { ...mat("r", ["a"]), storage_mode: "query_ref" } as DatasetTableEntry;
    const rows = refreshChoices([mat("a"), r, mat("c", ["r"])], new Set(["a"]));
    expect(rows.map((x) => x.id)).toEqual(["a", "c"]);
    expect(rows.find((x) => x.id === "c")).toMatchObject({ checked: true, lockedBy: "表a" });

    const none = refreshChoices([mat("a"), r, mat("c", ["r"])], new Set());
    expect(none.find((x) => x.id === "c")).toMatchObject({ checked: false, lockedBy: null });
  });

  it("当前版本没有数据的表一定重建，其下游随之被锁", () => {
    const rows = refreshChoices([mat("a"), mat("b", ["a"]), mat("c")], new Set(), new Set(["c"]));
    expect(rows.find((x) => x.id === "a")).toMatchObject({
      checked: true,
      missing: true,
      lockedBy: null,
    });
    expect(rows.find((x) => x.id === "b")).toMatchObject({ checked: true, missing: true });
    expect(rows.find((x) => x.id === "c")).toMatchObject({ checked: false, missing: false });

    const withB = refreshChoices(
      [mat("a"), mat("b", ["a"]), mat("c")],
      new Set(),
      new Set(["b", "c"]),
    );
    expect(withB.find((x) => x.id === "b")).toMatchObject({
      checked: true,
      missing: false,
      lockedBy: "表a",
    });
  });
});

describe("进度与来源文案", () => {
  it("准备中与没有用时的分支", () => {
    const running = (p: object) =>
      ({ status: "running", progress: { total: 2, done: 0, ...p } }) as never;
    expect(buildProgressText(running({ current_table: "" }), 0)).toBe("准备中");
    expect(buildProgressText(running({ current_table: "估值事实" }), 0)).toBe(
      "1/2 · 正在生成：估值事实",
    );
  });

  it("构建做完、模型还没切过去：写在等模型切换，不写正在生成", () => {
    const job = {
      status: "running",
      progress: { total: 1, done: 1, current_table: "估值事实", rows: 0 },
      follow: { stage: "replicas", started_at: "2026-09-25T00:00:00Z", waiting: "表 a 在等" },
    } as never;
    expect(buildProgressText(job, 0)).toBe("等待模型切换到新数据");
  });

  it("运行中显示第几张、当前表和已用时间", () => {
    const job = {
      status: "running",
      progress: {
        total: 5,
        done: 2,
        current_table: "估值事实",
        current_started_at: "2026-09-25T00:00:00Z",
        rows: 0,
      },
    } as never;
    expect(buildProgressText(job, Date.parse("2026-09-25T00:02:10Z"))).toBe(
      "3/5 · 正在生成：估值事实（已 2 分 10 秒）",
    );
    expect(
      buildProgressText(
        { status: "queued", progress: { total: 0, done: 0, current_table: "", rows: 0 } } as never,
        0,
      ),
    ).toBe("排队中");
  });

  it("表来源", () => {
    expect(tableOriginText({ origin: "reused", from_number: 3 } as never)).toBe("沿用第 3 版");
    expect(tableOriginText({ origin: "cascade" } as never)).toBe("因上游刷新重算");
    expect(tableOriginText({ origin: "built" } as never)).toBe("本次生成");

    expect(tableOriginText({ origin: "imported" } as never)).toBe("来自迁移包");

    const note = "数据源连接 ds_gone 在这个环境里没有：沿用第 2 版的数据，没按新定义刷新";
    expect(tableOriginText({ origin: "reused", from_number: 2, note } as never)).toBe(note);
  });
});

describe("列差异", () => {
  it("新增、删除、类型变化", () => {
    const before = [
      { column: "id", type: "string" },
      { column: "n", type: "integer" },
      { column: "old", type: "string" },
    ] as never;
    const after = [
      { column: "id", type: "string" },
      { column: "n", type: "decimal", precision: 18, scale: 2 },
      { column: "new", type: "date" },
    ] as never;
    expect(columnDiff(before, after)).toEqual({
      added: ["new"],
      removed: ["old"],
      changed: [{ column: "n", from: "integer", to: "decimal(18,2)" }],
    });
  });
});

describe("可升级的绑定", () => {
  const bindings = {
    a: { collection_id: "c", table_id: "t", definition_revision: 4 },
    b: { collection_id: "c", table_id: "u", definition_revision: 4 },
    d: { dataset_id: "legacy" },
  } as never;
  const t6 = { collection_id: "c", table_id: "t", definition_revision: 6, available: true };
  const t4 = { collection_id: "c", table_id: "t", definition_revision: 4, available: true };
  const u6 = { collection_id: "c", table_id: "u", definition_revision: 6, available: false };
  const u4 = { collection_id: "c", table_id: "u", definition_revision: 4, available: true };

  it("只数绑定修订落后于最新可用修订的", () => {
    expect(upgradableBindings(bindings, [t6, t4, u6, u4] as never)).toBe(1);
  });

  it("不依赖候选的顺序（升序到达也一样）", () => {
    expect(upgradableBindings(bindings, [u4, u6, t4, t6] as never)).toBe(1);
  });
});

it("新建的日期表预填带类型的列声明和结果唯一键，编码读得懂（calendar），不是一串随机字符", () => {
  const calendar = createTableEntry("date_table", []);
  expect(calendar.id).toBe("calendar");
  const columns = calendar.columns ?? [];
  expect(columns.map((c) => c.column)).toEqual(DATE_TABLE_COLUMNS.day.map((c) => c.column));
  const byName = Object.fromEntries(columns.map((c) => [c.column, c]));
  expect(byName.date_key).toMatchObject({ type: "date", nullable: false });
  expect(byName.year_month).toMatchObject({ type: "string", label: "年月" });
  expect(byName.year_quarter.description).toContain("2026Q3");
  expect(byName.week_start.type).toBe("date");

  expect(calendar.grain).toEqual(["date_key"]);
  expect(collectionDraftIssues(draft({ tables: [calendar] }))).toEqual([]);
  expect(createTableEntry("date_table", [calendar]).id).toBe("calendar_2");
});

it("别的新表编码也读得懂，重名加序号", () => {
  expect(createTableEntry("sql", []).id).toBe("sql_table");
  expect(createTableEntry("python", []).id).toBe("python_table");
  expect(createTableEntry("upload", []).id).toBe("upload");
  const first = createTableEntry("table_asset", []);
  expect(first.id).toBe("table");
  expect(createTableEntry("table_asset", [first]).id).toBe("table_2");
});

it("切换日期表粒度：没改过的列声明跟着换；用户改过的不动", () => {
  const day = createTableEntry("date_table", []);
  const month = withDateGrain(day, "month");
  expect(month.source).toMatchObject({ kind: "date_table", grain: "month" });
  expect(month.columns?.map((c) => c.column)).toEqual(
    DATE_TABLE_COLUMNS.month.map((c) => c.column),
  );
  expect(month.columns?.some((c) => c.column === "week_start")).toBe(false);

  const edited = {
    ...day,
    columns: dateTableColumns("day").map((c) =>
      c.column === "year_month" ? { ...c, label: "月份" } : c,
    ),
  };
  const kept = withDateGrain(edited, "quarter");
  expect(kept.source).toMatchObject({ grain: "quarter" });
  expect(kept.columns).toEqual(edited.columns);
});

describe("数据集编辑页的保存状态（暂存模式）", () => {
  const base = { dirty: false, stashing: true, stashSaved: false, inDraft: false, live: true };
  it("新建的数据集重开：和基线（就是暂存）一样，有暂存照样能应用、显示已保存", () => {
    expect(datasetSaveState({ ...base, live: false, stashSaved: true })).toEqual({
      unsaved: false,
      applicable: true,
    });
  });
  it("已上线的数据集，暂存和线上一样（没续上、没改）：没东西可应用", () => {
    expect(datasetSaveState({ ...base, stashSaved: true })).toEqual({
      unsaved: false,
      applicable: false,
    });
  });
  it("改过、暂存写成了：已保存，页头不再写“未保存修改”", () => {
    expect(datasetSaveState({ ...base, dirty: true, stashSaved: true }).unsaved).toBe(false);
  });
  it("改过、暂存还没写成：未保存；没改也没有暂存：没东西可应用", () => {
    expect(datasetSaveState({ ...base, dirty: true })).toEqual({ unsaved: true, applicable: true });
    expect(datasetSaveState(base).applicable).toBe(false);
  });
  it("草稿模式只看和基线比、草稿里有没有它", () => {
    const draft = { ...base, stashing: false, stashSaved: true };
    expect(datasetSaveState({ ...draft, dirty: true }).unsaved).toBe(true);
    expect(datasetSaveState(draft).applicable).toBe(false);
    expect(datasetSaveState({ ...draft, inDraft: true }).applicable).toBe(true);
  });
});

describe("续上暂存（旧草稿搬进暂存后，页面先拿着草稿那份，线上那份随后才到）", () => {
  const D = draft({ name: "草稿" });
  const L = draft({ name: "线上" });
  const live = document({ "c1/dataset.yml": "live" }, L);
  const saved = (definition: DatasetCollectionDraft) => ({
    definition: definition as unknown as Record<string, unknown>,
    base: { "c1/dataset.yml": "stash" },
  });

  const reordered = (d: DatasetCollectionDraft) =>
    Object.fromEntries(Object.entries(d).reverse()) as unknown as DatasetCollectionDraft;
  const onDraft = reduceCollectionEditor(initialEditorState, {
    type: "loaded",
    document: document({ "c1/dataset.yml": "draft" }, D),
  });

  const both = (state: EditorState, stash: DatasetCollectionDraft) => {
    const resume = { type: "resume", saved: saved(stash), document: live } as const;
    const loaded = { type: "loaded", document: live } as const;
    const first = reduceCollectionEditor(reduceCollectionEditor(state, resume), loaded);
    const second = reduceCollectionEditor(reduceCollectionEditor(state, loaded), resume);
    expect(second).toEqual(first);
    return first;
  };

  for (const [order, stash] of [
    ["键序相同", D],
    ["键序不同", reordered(D)],
  ] as const) {
    it(`没改过：换上暂存，基线是线上那份、版本号是暂存的（${order}）`, () => {
      const next = both(onDraft, stash);
      expect(next.draft?.name).toBe("草稿");
      expect(next.baseline).toBe(JSON.stringify(L));
      expect(next.base).toEqual({ "c1/dataset.yml": "stash" });
    });

    it(`暂存就是原来的基线、手上改过：留着手上的（${order}）`, () => {
      const typed = reduceCollectionEditor(onDraft, {
        type: "edit",
        draft: draft({ name: "改过" }),
      });
      const next = both(typed, stash);
      expect(next.draft?.name).toBe("改过");
      expect(next.baseline).toBe(JSON.stringify(L));
      expect(next.base).toEqual({ "c1/dataset.yml": "stash" });
    });
  }

  it("手上改过、暂存却不是原来的基线：换上暂存", () => {
    const typed = reduceCollectionEditor(onDraft, { type: "edit", draft: draft({ name: "改过" }) });
    expect(both(typed, draft({ name: "别处" })).draft?.name).toBe("别处");
  });

  it("暂存和线上那份一样（键序不同）：什么都不动", () => {
    const resumed = reduceCollectionEditor(onDraft, {
      type: "resume",
      saved: saved(reordered(L)),
      document: live,
    });
    expect(resumed).toBe(onDraft);
  });
});

describe("什么时候能续暂存", () => {
  it("读到线上那份才续；换变更时沿用的上一份不算；读失败就拿手上那份续", () => {
    expect(resumeReady({ data: undefined, ref: null, failed: false })).toBe(false);
    expect(resumeReady({ data: null, ref: null, failed: false })).toBe(true);
    expect(resumeReady({ data: {}, ref: "chg", failed: false })).toBe(false);
    expect(resumeReady({ data: undefined, ref: null, failed: true })).toBe(true);
  });
});
