// @vitest-environment jsdom


import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { IdentityKeys } from "@/components/settings/identity-keys";
import { LocaleProvider } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import type { OidcProviderOut } from "@/lib/contracts.gen";

const save = vi.hoisted(() => vi.fn(async (_payload: Record<string, unknown>) => ({})));
const idle = { mutate: () => {}, isPending: false };

vi.mock("@/lib/hooks", () => ({ useSaveOidcProvider: () => ({ mutateAsync: save }) }));
vi.mock("@/lib/identity-key-hooks", () => ({
  useIdentityKeys: () => ({
    data: [{ id: "emp", name: "工号", is_default: false, rules: 0, pending: 0 }],
    isLoading: false,
    isError: false,
  }),
  useSaveIdentityKey: () => idle,
  useDeleteIdentityKey: () => idle,
}));

const feishu = {
  id: "feishu",
  display_name: "飞书",
  issuer: "https://open.feishu.cn",
  client_id: "cli_x",
  scopes: "",
  claim_map: { subject: "union_id" },
  enabled: true,
  tenant_id: "default",
  auto_provision: true,
  protocol: "oauth2",
  endpoints: { token_endpoint: "https://open.feishu.cn/token", tenant_key: "tk" },
  match: { claim: "enterprise_email", target: "email" },
  match_linked: true,
};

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
  save.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("改来源规则再保存，协议、地址、匹配规则和开关都不变", async () => {
  const provider = {
    ...feishu,
    key_map: { emp: { claim: "email", take: "whole" } },
  } as unknown as OidcProviderOut;
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(LocaleProvider, null, createElement(IdentityKeys, { providers: [provider] })),
      ),
    ),
  );

  const claim = document.querySelector<HTMLInputElement>("td input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      claim,
      "employee_no",
    );
    claim.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === translate("host:m_a3030bf8f16d"),
  )!;
  await act(async () => button.click());

  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]![0]).toEqual({
    ...feishu,
    key_map: { emp: { claim: "employee_no", take: "whole" } },
  });
});
