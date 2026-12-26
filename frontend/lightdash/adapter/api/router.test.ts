import { describe, expect, it } from "vitest";
import { classifyEndpoint } from "./registry";
import { dispatchLightdashApi, registerHandler } from "./router";

describe("classifyEndpoint", () => {
  it("具体规则先于通配规则：SQL Runner 的查询不被当成 1a-2 的查询轮询", () => {
    expect(classifyEndpoint("/projects/p1/query/sql")).toMatchObject({ status: "unsupported" });
    expect(classifyEndpoint("/projects/p1/query/q-123")).toMatchObject({
      status: "planned",
      milestone: "1a-2",
    });
  });
  it("仅模板规则只参与静态覆盖检查，运行时不命中", () => {
    expect(classifyEndpoint("*/render-metadata")).toBeUndefined();
    expect(classifyEndpoint("*/render-metadata", { includeTemplateOnly: true })).toMatchObject({
      status: "unsupported",
    });
  });
});

describe("dispatchLightdashApi", () => {

  type Thrown = {
    status: string;
    error: { name: string; message: string; data: { kind?: string } };
  };
  const call = (url: string) =>
    dispatchLightdashApi<never>({ method: "GET", url }).catch((e: Thrown) => ({
      kind: e.error.data.kind,
      message: e.error.message,
      name: e.error.name,
      status: e.status,
    }));

  it("未登记的接口明确报错，不静默返回", async () => {
    const e = await call("/brand-new/endpoint");
    expect(e).toMatchObject({ status: "error", name: "LightdashEndpointError", kind: "unknown" });
  });
  it("不支持的功能说明原因", async () => {
    const e = await call("/ai/p1/custom-viz");
    expect(e.kind).toBe("unsupported");
    expect(e.message).toMatch(/AI/);
  });
  it("已规划未实现的接口指明里程碑", async () => {
    const e = await call("/projects/p1/dashboards?x=1");
    expect(e.kind).toBe("planned");
    expect(e.message).toMatch(/1c/);
  });
  it("登记了实现就转交实现，查询串不影响分类", async () => {
    const off = registerHandler("/projects/*/explores", async (req) => ({ echoed: req.url }));
    await expect(
      dispatchLightdashApi({ method: "GET", url: "/projects/p1/explores?x=1" }),
    ).resolves.toEqual({
      echoed: "/projects/p1/explores?x=1",
    });
    off();
    expect((await call("/projects/p1/explores")).kind).toBe("planned");
  });
  it("实现里抛的普通错误也转成 ApiError 形状", async () => {
    const off = registerHandler("/projects/*/explores", async () => {
      throw Object.assign(new Error("后端超时"), { status: 504 });
    });
    await expect(
      dispatchLightdashApi({ method: "GET", url: "/projects/p1/explores" }),
    ).rejects.toMatchObject({ status: "error", error: { statusCode: 504, message: "后端超时" } });
    off();
  });
  it("返回值做一次 JSON 往返，和走真实网络的形状一致（日期变字符串，redux 才不报不可序列化）", async () => {
    const off = registerHandler("/projects/*/explores", async () => ({
      at: new Date(0),
      n: "1.10",
    }));
    await expect(
      dispatchLightdashApi({ method: "GET", url: "/projects/p1/explores" }),
    ).resolves.toEqual({ at: "1970-01-01T00:00:00.000Z", n: "1.10" });
    off();
  });
  it("不能给不支持的接口登记实现", () => {
    expect(() => registerHandler("/ai/**", async () => null)).toThrow();
  });
});
