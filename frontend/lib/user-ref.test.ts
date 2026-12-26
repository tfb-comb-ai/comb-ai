import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { LocaleProvider } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";

const post = vi.fn();
vi.mock("@/lib/api", () => ({ api: { post: (...args: unknown[]) => post(...args) } }));

const { lookupUser, profileSections } = await import("@/lib/user-ref");
const { UserRef, userRefLabel } = await import("@/components/user-ref");

beforeEach(() => post.mockReset());

it("一页里要认的编号并成一次请求、去重，没回来的当认不出", async () => {
  post.mockResolvedValue([{ id: "u1", kind: "user", display_name: "张三" }]);
  const [a, b, c] = await Promise.all([lookupUser("u1"), lookupUser("u1"), lookupUser("gone")]);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith("/users/lookup", { ids: ["u1", "gone"] });
  expect(a.display_name).toBe("张三");
  expect(b).toBe(a);
  expect(c).toEqual({ id: "gone", kind: "unknown" });
});

it("显示名字而不是编号；系统、外部调用方、删掉的账号各有说法", () => {
  expect(userRefLabel("u1", { id: "u1", kind: "user", display_name: "张三" })).toBe("张三");
  expect(userRefLabel("scheduler", { id: "scheduler", kind: "system" })).toBe(
    translate("host:m_eed4addf74a7"),
  );

  expect(userRefLabel("scheduler", undefined)).toBe(translate("host:m_eed4addf74a7"));
  expect(userRefLabel("c1", { id: "c1", kind: "client", display_name: "ERP" })).toContain("ERP");
  expect(userRefLabel("u9", { id: "u9", kind: "unknown" })).toBe(translate("host:m_055cded060a4"));

  expect(userRefLabel("u9", { id: "u9", kind: "unknown" }, "李四")).toBe("李四");
});

it("组件按缓存里的名字渲染，编号不作为文字出现", () => {
  const client = new QueryClient();
  client.setQueryData(["whoami"], { tenant_id: "default", actor_type: "user", actor_id: "me" });
  client.setQueryData(["user-ref", "default", "user:me", "b31ed78e"], {
    id: "b31ed78e",
    kind: "user",
    display_name: "张三",
  });
  const markup = renderToStaticMarkup(
    createElement(
      LocaleProvider,
      null,
      createElement(QueryClientProvider, { client }, createElement(UserRef, { id: "b31ed78e" })),
    ),
  );
  expect(markup).toContain(">张三<");
  expect(markup).not.toContain(">b31ed78e<");
});

it("卡片的「本空间」「数据权限」两段：没有名册权限、没取到、没有数据权限，各自不出现", () => {
  const profile = { member: true, data: null };
  expect(profileSections(undefined, profile)).toEqual({ space: false, data: false });
  expect(profileSections(["reports.manage"], profile)).toEqual({ space: false, data: false });

  expect(profileSections(["members.manage"])).toEqual({ space: false, data: false });

  expect(profileSections(["members.manage"], profile)).toEqual({ space: true, data: false });
  expect(
    profileSections(["members.manage"], {
      member: false,
      data: { access_groups: [], unrestricted_rules: [], keys: [] },
    }),
  ).toEqual({ space: true, data: true });

  expect(profileSections([], { member: true, data: { keys: [] } })).toEqual({
    space: false,
    data: false,
  });
});
