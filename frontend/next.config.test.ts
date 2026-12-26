import { describe, expect, it } from "vitest";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import { defaultConfig } from "next/dist/server/config-shared";
import config from "./next.config";












describe("next.config：构建/开发两个 phase 的行为", () => {
  it("构建阶段开启静态导出", () => {
    expect(config(PHASE_PRODUCTION_BUILD).output).toBe("export");
  });

  it("开发阶段不能开启导出——它会连 dev server 的 rewrites 一起禁掉", () => {
    expect(config(PHASE_DEVELOPMENT_SERVER).output).toBeUndefined();
  });


  it("开发阶段开着 gzip（流式接口靠 no-transform 绕开），否则慢链路下打开看板要几分钟", () => {
    expect(config(PHASE_DEVELOPMENT_SERVER).compress).toBe(true);
  });

  it("开发阶段必须提供 /api 反代，否则前端够不到后端", async () => {
    const rewrites = await config(PHASE_DEVELOPMENT_SERVER).rewrites?.();
    expect(rewrites).toContainEqual({
      source: "/api/:path*",
      destination: "http://127.0.0.1:8000/api/:path*",
    });
  });

  it("助手服务的前缀必须排在通用 /api 反代之前，否则请求会被后端截走", async () => {
    const rewrites = (await config(PHASE_DEVELOPMENT_SERVER).rewrites?.()) as {
      source: string;
      destination: string;
    }[];
    const assistant = rewrites.findIndex((r) => r.source === "/api/v1/assistant/:path*");
    const generic = rewrites.findIndex((r) => r.source === "/api/:path*");
    expect(assistant).toBeGreaterThanOrEqual(0);
    expect(assistant).toBeLessThan(generic);
    expect(rewrites[assistant].destination).toBe("http://127.0.0.1:8001/api/v1/assistant/:path*");
  });

  it("开发代理允许完整转发 200 MiB 驱动及 multipart 包装，不能按默认 10 MiB 截断", () => {
    const limit =
      config(PHASE_DEVELOPMENT_SERVER).experimental?.proxyClientMaxBodySize ??
      defaultConfig.experimental.proxyClientMaxBodySize;
    expect(limit).toBeGreaterThan(200 * 1024 * 1024);
  });

  it("构建阶段不定义 rewrites：静态导出用不上，留着只会每次告警", () => {
    expect(config(PHASE_PRODUCTION_BUILD).rewrites).toBeUndefined();
  });
});
