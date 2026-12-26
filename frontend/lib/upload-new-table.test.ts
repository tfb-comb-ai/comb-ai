// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import UploadPage from "@/app/(app)/admin/upload/page";
import { LocaleProvider } from "@/i18n/provider";
import { api } from "./api";
import type { CodeApplyItem, CodeApplyRecord } from "./contracts.gen";


const ui = vi.hoisted(() => ({
  pick: (_file: File) => {},
  item: null as unknown,
  queued: (_record: unknown) => {},
  done: (_record: unknown) => {},
  saved: [] as string[],
  code: {
    spaceId: "s1",
    current: null,
    apply: { modelReady: false, review: false, inDraft: new Set<string>() },
    ensure: async () => "draft",
    refresh: async () => {},
  },
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn() } };
});
vi.mock("@/lib/hooks", () => {
  const sheet = { name: "Sheet1", row_count: 1, columns: [{ column: "city", type: "string" }] };
  const preview = {
    data: { sheets: [sheet] },
    isPending: false,
    reset: () => {},
    mutate: (_input: unknown, on: { onSuccess: (result: unknown) => void }) =>
      on.onSuccess({ sheets: [sheet] }),
  };
  const idle = { data: undefined, isPending: false, isLoading: false, mutate: () => {} };
  const datasets = { data: [], refetch: async () => {} };
  return {
    useDatasets: () => datasets,
    usePreviewUpload: () => preview,
    useWhoAmI: () => ({ data: { role: "admin" } }),
    useCommitUpload: () => idle,
    useUploadDiff: () => idle,
    useUploadJob: () => idle,
    useVersions: () => idle,
    useVersionTableDetail: () => idle,
  };
});
vi.mock("@/lib/code-change", () => ({
  useCodeChange: () => ui.code,
  saveResource: async (_space: string, _into: string, _kind: string, code: string) => {
    ui.saved.push(code);
    return { code };
  },
}));
vi.mock("@/components/space-provider", () => ({
  useSpace: () => ({ current: { id: "s1", permissions: [] }, isLoading: false }),
}));
vi.mock("@/components/file-dropzone", () => ({
  FileDropzone: ({ onPick }: { onPick: (file: File) => void }) => {
    ui.pick = onPick;
    return null;
  },
}));
vi.mock("@/components/code/apply-dialog", () => ({
  ApplyDialog: (props: { item: unknown; onQueued: (record: unknown) => void }) => {
    ui.item = props.item;
    ui.queued = props.onQueued;
    return null;
  },
}));
vi.mock("@/components/code/apply-progress", () => ({
  ApplyProgress: ({ onDone }: { onDone: (record: unknown) => void }) => {
    ui.done = onDone;
    return null;
  },
}));
vi.mock("@/components/code/request-notice", () => ({
  applyRequestsKey: (space: string) => ["requests", space],
  isPendingRequest: (record: { state: string }) => record.state === "pending_review",
}));

vi.mock("@/components/icons/animated", () => ({ Upload: () => null, Copy: () => null }));
vi.mock("@/components/page-header", () => ({ PageHeader: () => null }));
vi.mock("@/components/datasets/column-editor", () => ({ ColumnEditor: () => null }));
vi.mock("@/components/uploads/dataset-picker", () => ({ DatasetPicker: () => null }));
vi.mock("@/components/uploads/data-preview-table", () => ({ DataPreviewTable: () => null }));
vi.mock("@/components/uploads/diff-review", () => ({ DiffReview: () => null }));
vi.mock("@/components/ui/select", () => {
  const None = () => null;
  return {
    Select: None,
    SelectContent: None,
    SelectItem: None,
    SelectTrigger: None,
    SelectValue: None,
  };
});
vi.mock("@/components/animate-ui/components/radix/tabs", () => {
  const None = () => null;
  return { Tabs: None, TabsContent: None, TabsList: None, TabsTrigger: None };
});

let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let n = 0;
  vi.mocked(api.post).mockReset();
  vi.mocked(api.post).mockImplementation(async () => ({ codes: [`c${++n}`] }));
  ui.saved = [];
  ui.item = null;
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  client = new QueryClient();
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const run = (action: () => void) =>
  act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const open = (mode: { modelReady?: boolean; review?: boolean }) => {
  ui.code.apply = { modelReady: false, review: false, inDraft: new Set<string>(), ...mode };
  const page = createElement(UploadPage);
  return run(() =>
    root.render(
      createElement(QueryClientProvider, { client }, createElement(LocaleProvider, null, page)),
    ),
  );
};
const nameBox = () => document.querySelector<HTMLInputElement>("#u-name")!;
const shownCode = () => document.querySelector("#u-id")!.getAttribute("data-code-value");
const choose = (file: string) => run(() => ui.pick(new File(["city"], file)));
const typeName = (value: string) =>
  run(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      nameBox(),
      value,
    );
    nameBox().dispatchEvent(new Event("input", { bubbles: true }));
  });

const submitButton = () => [...document.querySelectorAll("button")].at(-1)!;
const submit = () => run(() => submitButton().click());
const asked = () => (ui.item as CodeApplyItem).code;
const record = (state: CodeApplyRecord["state"]) => ({ id: state, state });


const ways = {
  写进草稿: {
    mode: {},
    finish: async () => {
      await submit();
      return ui.saved.at(-1);
    },
  },
  应用成功: {
    mode: { modelReady: true },
    finish: async () => {
      await submit();
      await run(() => ui.queued(record("queued")));
      await run(() => ui.done(record("applied")));
      return asked();
    },
  },
  提交审批: {
    mode: { review: true },
    finish: async () => {
      await submit();
      await run(() => ui.queued(record("pending_review")));
      return asked();
    },
  },
};

describe("上传页接着建下一张表", () => {
  it.each(Object.entries(ways))(
    "%s之后换一个文件：名称换成新文件名，编码也换新的",
    async (_name, way) => {
      await open(way.mode);
      await choose("走查.csv");
      expect(nameBox().value).toBe("走查");
      await typeName("指标明细");
      expect(await way.finish()).toBe("c1");

      await choose("库存.csv");
      expect(nameBox().value).toBe("库存");
      expect(shownCode()).toBe("");
      expect(await way.finish()).toBe("c2");
    },
  );

  it("提交审批之后同一份不能再交一次：再交就是另一张表", async () => {
    await open(ways.提交审批.mode);
    await choose("走查.csv");
    expect(submitButton().disabled).toBe(false);
    await ways.提交审批.finish();
    expect(submitButton().disabled).toBe(true);
  });

  it("应用失败不算交出去：换了文件名称还在，重试沿用同一个编码", async () => {
    await open(ways.应用成功.mode);
    await choose("走查.csv");
    await typeName("指标明细");
    await submit();
    await run(() => ui.queued(record("queued")));
    await run(() => ui.done(record("failed")));
    await choose("改好的.csv");
    expect(nameBox().value).toBe("指标明细");
    ui.item = null;
    await submit();
    expect(asked()).toBe("c1");
  });
});
