// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LocaleProvider } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { SpacePersonProfile } from "@/lib/contracts.gen";

const { post, get, toastError, toastSuccess } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));
vi.mock("@/lib/api", () => ({ api: { post, get } }));
vi.mock("sonner", () => ({ toast: { error: toastError, success: toastSuccess } }));

const { UserRefCardBody } = await import("@/components/user-ref");
const { PersonLabel } = await import("@/components/user-picker");

const SPACE = "sp1";
const ROSTER = ["members.manage"];
const t = (key: string) => translate(`host:${key}`);

const SPACE_TITLE = () => t("m_e62999cc3ba7");
const DATA_TITLE = () => t("m_4cffce2eeabc");

let root: Root | undefined;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  post.mockResolvedValue([{ id: "u1", kind: "user", display_name: "张三" }]);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["whoami"], { tenant_id: "default", actor_type: "user", actor_id: "me" });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  client.clear();
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function open(spacePerms?: readonly string[]) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(
        LocaleProvider,
        null,
        createElement(
          QueryClientProvider,
          { client },
          createElement(UserRefCardBody, { id: "u1", space: SPACE, spacePerms }),
        ),
      ),
    );
  });

  await vi.waitFor(() => expect(container.textContent).toContain("张三"));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return container;
}

const peopleCalls = () => get.mock.calls.filter(([path]) => String(path).includes("/people/"));

it("没有名册读权限：不请求空间资料、没有「本空间」段、不弹提示", async () => {
  const card = await open(["reports.manage"]);
  expect(peopleCalls()).toHaveLength(0);
  expect(card.textContent).not.toContain(SPACE_TITLE());
  expect(card.textContent).not.toContain(DATA_TITLE());
  expect(toastError).not.toHaveBeenCalled();
});

it("接口 403 / 404：卡片静默退回基础信息，不显示这两段也不弹提示", async () => {
  for (const status of [403, 404]) {
    get.mockReset();
    get.mockRejectedValue(Object.assign(new Error("denied"), { status }));
    client.clear();
    client.setQueryData(["whoami"], { tenant_id: "default", actor_type: "user", actor_id: "me" });
    const card = await open(ROSTER);
    expect(peopleCalls()).toHaveLength(1);
    expect(peopleCalls()[0][0]).toBe(`/spaces/${SPACE}/people/u1`);
    expect(card.textContent).toContain("张三");
    expect(card.textContent).not.toContain(SPACE_TITLE());
    expect(card.textContent).not.toContain(DATA_TITLE());
    expect(toastError).not.toHaveBeenCalled();
    await act(async () => root?.unmount());
    document.body.replaceChildren();
  }
});

it("有名册权限、没有「管理行权限」：有「本空间」段（含补上的邮箱），没有「数据权限」段和链接", async () => {
  const profile: SpacePersonProfile = {
    member: true,
    email: "zhangsan@corp.example",
    roles: [{ id: "r1", name: "数据分析师" }],
    groups: [{ id: "g1", name: "财务部" }],
    sso_groups: ["FIN-ALL"],
    data: null,
  };
  get.mockResolvedValue(profile);
  const card = await open(ROSTER);
  expect(card.textContent).toContain(SPACE_TITLE());
  expect(card.textContent).toContain("数据分析师");
  expect(card.textContent).toContain("财务部");
  expect(card.textContent).toContain("FIN-ALL");
  expect(card.textContent).toContain("zhangsan@corp.example");
  expect(card.textContent).not.toContain(DATA_TITLE());
  expect(card.querySelector("a")).toBeNull();
});

it("不是本空间成员：写明不是成员", async () => {
  get.mockResolvedValue({ member: false, data: null } satisfies SpacePersonProfile);
  const card = await open(ROSTER);
  expect(card.textContent).toContain(t("m_54940cd1fb4f"));
});

it("有「管理行权限」：多「数据权限」段，链接指到数据权限页的这个人", async () => {
  get.mockResolvedValue({
    member: true,
    data: {
      access_groups: [{ id: "dag_1", name: "财务组" }],
      unrestricted_rules: [{ id: "rp1", name: "园区权限" }],
      keys: [
        { key: "email_prefix", name: "邮箱前缀", value: "zhangsan" },
        { key: "empno", name: "工号", value: null },
      ],
    },
  } satisfies SpacePersonProfile);
  const card = await open(ROSTER);
  expect(card.textContent).toContain(DATA_TITLE());
  expect(card.textContent).toContain("财务组");
  expect(card.textContent).toContain("园区权限");
  expect(card.textContent).toContain("邮箱前缀 = zhangsan");
  expect(card.textContent).toContain("工号 = —");
  const href = card.querySelector("a")!.getAttribute("href")!;
  const url = new URL(href, "http://x");
  expect(url.pathname).toBe("/settings");
  expect(url.searchParams.get("scope")).toBe("spaces");
  expect(url.searchParams.get("section")).toBe("row-policy");
  expect(url.searchParams.get("targetSpace")).toBe(SPACE);
  expect(url.searchParams.get("tab")).toBe("people");
  expect(url.searchParams.get("user")).toBe("u1");
});

it("PersonLabel 传 card 才是能点的人员卡触发器，不传和原来一样", () => {
  const render = (card?: { space?: string }) =>
    renderToStaticMarkup(
      createElement(
        LocaleProvider,
        null,
        createElement(
          QueryClientProvider,
          { client },
          createElement(PersonLabel, { person: { user_id: "u1", display_name: "张三" }, card }),
        ),
      ),
    );
  expect(render({ space: SPACE })).toContain('data-user-ref="u1"');
  expect(render({ space: SPACE })).toContain("<button");
  expect(render()).not.toContain("data-user-ref");
  expect(render()).not.toContain("<button");
});
