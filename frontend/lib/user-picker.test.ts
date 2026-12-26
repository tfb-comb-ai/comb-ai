// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UserPicker } from "@/components/user-picker";
import { LocaleProvider } from "@/i18n/provider";
import { groupMemberStatus } from "@/lib/group-member-status";
import { filterPeople, highlight, matchRank, type PickerPerson } from "@/lib/person-match";


const zhang: PickerPerson = {
  user_id: "6f1c2a90-0000-4000-8000-000000000001",
  display_name: "张三",
  code: "san.zhang",
  email: "san.zhang@corp.example",
  sources: ["Microsoft"],
};
const xiao: PickerPerson = {
  user_id: "6f1c2a90-0000-4000-8000-000000000002",
  display_name: "小张",
  code: "xsan.zhang",
  email: "xsan.zhang@corp.example",
  sources: [],
};
const li: PickerPerson = { user_id: "u-li", display_name: "李四", email: "lisi@corp.example" };

describe("matchRank / filterPeople", () => {
  it("认名字、登录码、完整邮箱、邮箱前缀，不分大小写", () => {
    expect(matchRank(zhang, "张三")).toBe(0);
    expect(matchRank(zhang, "SAN.ZHANG")).toBe(0);
    expect(matchRank(zhang, "san.zhang@corp.example")).toBe(0);
    expect(matchRank(li, "lisi")).toBe(0);
    expect(matchRank(zhang, "san")).toBe(1);
    expect(matchRank(xiao, "san")).toBe(2);
    expect(matchRank(li, "wang")).toBeNull();
  });
  it("编号只认完整的，片段不算", () => {
    expect(matchRank(zhang, zhang.user_id)).toBe(0);
    expect(matchRank(zhang, "6f1c")).toBeNull();
  });
  it("整串相等 > 开头相同 > 包含", () => {
    expect(filterPeople([xiao, li, zhang], "san").map((p) => p.display_name)).toEqual([
      "张三",
      "小张",
    ]);
  });
  it("标出命中的那一段", () => {
    expect(highlight("san.zhang@corp.example", "ZHANG")).toEqual([
      { text: "san.", hit: false },
      { text: "zhang", hit: true },
      { text: "@corp.example", hit: false },
    ]);
  });
});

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
  HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(props: Parameters<typeof UserPicker>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(LocaleProvider, null, createElement(UserPicker, props)),
      ),
    ),
  );
}

async function type(text: string) {
  const input = document.querySelector<HTMLInputElement>("[data-user-picker-input]")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const options = () =>
  [...document.querySelectorAll<HTMLElement>("[data-user-option]")].map(
    (el) => el.dataset.userOption,
  );

describe("UserPicker", () => {
  it("本地名单：按邮箱前缀筛，选项显示邮箱和登录方式、不显示编号", async () => {
    const onChange = vi.fn();
    await mount({ value: "", onChange, people: [li, xiao, zhang] });
    await act(async () => document.querySelector<HTMLButtonElement>("[data-user-picker]")!.click());
    await type("san.zh");
    expect(options()).toEqual([zhang.user_id, xiao.user_id]);
    const first = document.querySelector<HTMLElement>(`[data-user-option="${zhang.user_id}"]`)!;
    expect(first.textContent).toContain("san.zhang@corp.example");
    expect(first.textContent).toContain("Microsoft");
    expect(first.textContent).not.toContain(zhang.user_id);
    expect(first.querySelector("mark")?.textContent).toBe("san.zh");

    expect(
      document.querySelector(`[data-user-option="${xiao.user_id}"]`)!.textContent,
    ).not.toContain("Microsoft");
    await act(async () => first.click());
    expect(onChange).toHaveBeenCalledWith(zhang.user_id, zhang);
  });

  it("服务端搜索：停手才查，结果原样按服务端顺序列出", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const search = vi.fn(async (q: string) => (q ? [zhang] : [li, zhang]));
    await mount({ value: "", onChange() {}, search, searchKey: ["test"] });
    await act(async () => document.querySelector<HTMLButtonElement>("[data-user-picker]")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(search).toHaveBeenLastCalledWith("", expect.anything());
    await type("s");
    await type("sa");
    await type("san");
    await act(async () => vi.advanceTimersByTimeAsync(250));

    expect(search.mock.calls.map((c) => c[0])).toEqual(["", "san"]);

    await vi.waitFor(() => expect(options()).toEqual([zhang.user_id]));
  });

  it("多选：已选的人显示成带名字的标签，能移除", async () => {
    const onChange = vi.fn();
    await mount({ multiple: true, value: [zhang.user_id], onChange, people: [zhang, li] });
    const chip = document.querySelector<HTMLElement>(`[data-user-chip="${zhang.user_id}"]`)!;
    expect(chip.textContent).toContain("张三");
    await act(async () => chip.querySelector("button")!.click());
    expect(onChange).toHaveBeenCalledWith([]);
  });
  it("选项上带调用方给的状态标签（用户组：服务端里有张三，表单改成了李四）", async () => {
    const server = { member_ids: [zhang.user_id] };
    const value = [li.user_id];
    await mount({
      multiple: true,
      value,
      onChange: vi.fn(),
      people: [zhang, li, xiao],
      optionTag: (id) => {
        const status = groupMemberStatus(id, value, server);
        return status && createElement("span", { "data-member-status": status }, status);
      },
    });
    await act(async () =>
      document.querySelector<HTMLButtonElement>("[data-user-picker] > button")!.click(),
    );
    const tag = (id: string) =>
      document
        .querySelector(`[data-user-option="${id}"] [data-member-status]`)
        ?.getAttribute("data-member-status") ?? null;
    expect(tag(zhang.user_id)).toBe("leaving");
    expect(tag(li.user_id)).toBe("joining");
    expect(tag(xiao.user_id)).toBeNull();

    expect(
      document.querySelector<HTMLElement>(`[data-user-option="${li.user_id}"]`)!.dataset.checked,
    ).toBe("true");
  });
});
