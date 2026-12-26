// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ProvidersPage from "@/app/(app)/admin/providers/page";
import { LocaleProvider } from "@/i18n/provider";

const state = vi.hoisted(() => ({
  licensed: true,
  providers: [] as Record<string, unknown>[],
  save: vi.fn(),
  confirm: vi.fn(),
}));
const idle = { mutate: () => {}, isPending: false };

vi.mock("@/components/settings/identity-keys", () => ({ IdentityKeys: () => null }));
vi.mock("@/components/settings/session-policy-card", () => ({ SessionPolicyCard: () => null }));
vi.mock("@/components/settings/signup-policy-card", () => ({ SignupPolicyCard: () => null }));
vi.mock("@/components/settings/sso-pending", () => ({ SsoPending: () => null }));
vi.mock("@/lib/identity-key-hooks", () => ({ useIdentityKeys: () => ({ data: [] }) }));
vi.mock("@/lib/confirm", () => ({ confirmDialog: state.confirm }));
vi.mock("@/lib/license", () => ({ useFeature: () => state.licensed }));
vi.mock("@/lib/hooks", () => ({
  useOidcProviders: () => ({ data: state.providers, isLoading: false }),
  useOidcPresets: () => ({ data: [] }),
  useSaveOidcProvider: () => ({ mutate: state.save, isPending: false }),
  useCheckOidcProvider: () => idle,
  useDeleteOidcProvider: () => idle,
}));

let root: Root | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  state.save.mockClear();
  state.confirm.mockReset().mockResolvedValue(true);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});


async function edit(tenant: string, licensed: boolean) {
  state.licensed = licensed;
  state.providers = [
    {
      id: "idp",
      display_name: "公司登录",
      issuer: "https://idp.example.com",
      client_id: "c",
      scopes: "openid",
      claim_map: {},
      enabled: true,
      tenant_id: tenant,
    },
  ];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(createElement(LocaleProvider, null, createElement(ProvidersPage))),
  );
  await act(async () => document.querySelector<HTMLElement>("td button")!.click());
  const advanced = document.querySelector<HTMLElement>(
    '#provider-form [data-slot="collapsible-trigger"]',
  )!;
  await act(async () => advanced.click());
}

const field = () => document.querySelector<HTMLInputElement>("#p-tenant");

async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    document
      .querySelector("#provider-form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

async function saved() {
  await submit();
  return state.save.mock.calls[0]![0].tenant_id;
}

it("填了租户就带着保存", async () => {
  await edit("default", true);
  await type(" acme ");
  expect(await saved()).toBe("acme");
});

it("再存一次还是原来的租户，没有授权也一样", async () => {
  await edit("acme", false);
  expect(field()!.value).toBe("acme");
  expect(await saved()).toBe("acme");
  expect(state.confirm).not.toHaveBeenCalled();
});

it("清空这一栏：不消失，也不当成改回默认（不带这个字段，后端留在原来的租户）", async () => {
  await edit("acme", false);
  await type("");
  expect(field()).not.toBeNull();
  expect(await saved()).toBeUndefined();
  expect(state.confirm).not.toHaveBeenCalled();
});

it("没有授权的默认租户：看不到这一栏", async () => {
  await edit("default", false);
  expect(field()).toBeNull();
  expect(await saved()).toBe("default");
});

it("换租户先确认：写明从哪个换到哪个，点了确认才发请求", async () => {
  let answer!: (ok: boolean) => void;
  state.confirm.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
  await edit("acme", true);
  await type("globex");
  await submit();
  expect(state.confirm).toHaveBeenCalledOnce();
  const { title, description } = state.confirm.mock.calls[0]![0];
  expect(title).toContain("acme");
  expect(title).toContain("globex");
  expect(description).toContain("globex");
  expect(state.save).not.toHaveBeenCalled();
  await act(async () => answer(true));
  expect(state.save).toHaveBeenCalledOnce();
  expect(state.save.mock.calls[0]![0].tenant_id).toBe("globex");
});

it("换租户点了取消：不发请求，编辑框还开着、填的还在", async () => {
  state.confirm.mockResolvedValue(false);
  await edit("default", true);
  await type("acme");
  await submit();
  expect(state.confirm).toHaveBeenCalledOnce();
  expect(state.save).not.toHaveBeenCalled();
  expect(field()!.value).toBe("acme");
});
