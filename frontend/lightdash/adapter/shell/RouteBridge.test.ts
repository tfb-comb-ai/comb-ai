// @vitest-environment jsdom

import { Activity, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouteBridge } from "./RouteBridge";

const host = vi.hoisted(() => ({ push: vi.fn() }));
const nextRouter = { push: host.push };
vi.mock("next/navigation", () => ({ useRouter: () => nextRouter }));

const DASHBOARD = "/projects/s/dashboards/D/view";
let root: Root | undefined;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host.push.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});


async function mount(initial: string, reportId: string) {
  const router = createMemoryRouter(
    [{ path: "*", element: createElement(RouteBridge, { reportId }) }],
    { initialEntries: [initial] },
  );
  const view = (mode: "visible" | "hidden") =>
    createElement(Activity, { mode, children: createElement(RouterProvider, { router }) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(view("visible")));
  const go = (to: string) => act(async () => void (await router.navigate(to)));

  const switchAwayAndBack = async () => {
    await act(async () => root!.render(view("hidden")));
    await act(async () => root!.render(view("visible")));
  };
  return { router, go, switchAwayAndBack };
}

describe("RouteBridge", () => {
  it("看板里点「编辑图表」：宿主打开图表页签，看板自己的路由退回看板", async () => {
    const { router, go } = await mount(DASHBOARD, "D");
    expect(host.push).not.toHaveBeenCalled();

    await go("/projects/s/saved/C/edit?fromDashboard=D");
    await act(async () => {});
    expect(host.push).toHaveBeenCalledExactlyOnceWith("/reports?file=C");
    expect(router.state.location.pathname).toBe(DASHBOARD);
  });

  it("切回看板页签不会又把页签推回图表页（否则关掉图表页签也会被重新打开）", async () => {
    const { go, switchAwayAndBack } = await mount(DASHBOARD, "D");
    await go("/projects/s/saved/C/edit?fromDashboard=D");
    await act(async () => {});
    host.push.mockClear();

    await switchAwayAndBack();
    await switchAwayAndBack();
    expect(host.push).not.toHaveBeenCalled();
  });

  it("退不回去时（被未保存拦截挡住）同一条记录也只推一次", async () => {
    const { router, go, switchAwayAndBack } = await mount(DASHBOARD, "D");

    router.getBlocker("stay", ({ nextLocation }) => nextLocation.pathname === DASHBOARD);
    await go("/projects/s/saved/C/edit");
    await act(async () => {});
    expect(host.push).toHaveBeenCalledTimes(1);

    await switchAwayAndBack();
    expect(host.push).toHaveBeenCalledTimes(1);
  });

  it("看板自己的查看 ↔ 编辑不是桥接：不推宿主，也不退回（否则进不了编辑态）", async () => {
    const { router, go } = await mount(DASHBOARD, "D");
    await go("/projects/s/dashboards/D/edit");
    await act(async () => {});
    expect(host.push).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/projects/s/dashboards/D/edit");
  });

  it("不属于任何宿主页面的地址（取数页）不动", async () => {
    const { router, go } = await mount(DASHBOARD, "D");
    await go("/projects/s/tables/m__v");
    await act(async () => {});
    expect(host.push).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/projects/s/tables/m__v");
  });
});
