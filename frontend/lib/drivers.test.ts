import { describe, expect, it } from "vitest";

import type { DriverInstanceStatus, JdbcCatalogOut, JdbcDriverOut } from "./contracts.gen";
import { entryStatus, isDefaultDriver, refreshFast, restartPlan } from "./drivers";

const driver = (patch: Partial<JdbcDriverOut> = {}): JdbcDriverOut => ({
  id: "d1",
  driver: "hive-jdbc",
  sha256: "a".repeat(64),
  filename: "hive.jar",
  version: "2.3.9",
  driver_class: "org.apache.hive.jdbc.HiveDriver",
  size: 1,
  source: "upload",
  status: "ready",
  error: "",
  active: true,
  created_at: "2026-10-12T00:00:00Z",
  created_by: "admin",
  path: "/runtime/jars/x.jar",
  ...patch,
});

const instance = (state: DriverInstanceStatus["state"]): DriverInstanceStatus => ({
  instance: `n:${state}`,
  node: "n",
  service: "cube",
  state,
  loaded: "",
  message: "",
});

const entry = (patch: Partial<JdbcCatalogOut> = {}): JdbcCatalogOut => ({
  id: "hive-jdbc",
  label: "Apache Hive JDBC",
  kinds: ["hive"],
  driver_class: "org.apache.hive.jdbc.HiveDriver",
  builtin: false,
  downloadable: true,
  download_url: "https://repo1.maven.org/x.jar",
  download_version: "2.3.9",
  help_url: "",
  current: driver(),
  pending: null,
  instances: [instance("active")],
  needs_restart: false,
  ...patch,
});

describe("entryStatus", () => {
  it("内置驱动不用装", () => {
    expect(entryStatus(entry({ builtin: true, current: null, instances: [] }))).toBe("builtin");
  });

  it("下载中优先于其它状态", () => {
    expect(entryStatus(entry({ pending: driver({ status: "downloading", active: false }) }))).toBe(
      "downloading",
    );
  });

  it("没有启用的驱动：下载失败与未安装分开", () => {
    expect(entryStatus(entry({ current: null }))).toBe("missing");
    const failed = driver({ status: "failed", active: false, error: "x" });
    expect(entryStatus(entry({ current: null, pending: failed }))).toBe("failed");
  });

  it("有实例待重启就提示重启，其次同步失败、同步中，全部生效才算生效", () => {
    const states = (...list: DriverInstanceStatus["state"][]) =>
      entryStatus(entry({ instances: list.map(instance) }));
    expect(states("active", "pending_restart", "sync_failed")).toBe("pending_restart");
    expect(states("active", "sync_failed", "syncing")).toBe("sync_failed");
    expect(states("active", "syncing")).toBe("syncing");
    expect(states("active", "active")).toBe("active");

    expect(states("active", "offline")).toBe("active");
  });

  it.each<{ label: string; states: DriverInstanceStatus["state"][] }>([
    { label: "没有实例", states: [] },
    { label: "单实例离线", states: ["offline"] },
    { label: "全部离线", states: ["offline", "offline"] },
    { label: "状态未知", states: ["unknown"] },
    { label: "实例未安装", states: ["missing"] },
    { label: "离线与未知", states: ["offline", "unknown"] },
    { label: "生效与未知", states: ["active", "unknown"] },
    { label: "生效与未安装", states: ["active", "missing"] },
    { label: "生效、离线与未知", states: ["active", "offline", "unknown"] },
  ])("已安装但$label，不能宣称已生效", ({ states }) => {
    expect(entryStatus(entry({ instances: states.map(instance) }))).toBe("unconfirmed");
  });

  it.each<DriverInstanceStatus["state"]>(["pending_restart", "sync_failed", "syncing"])(
    "需要处理的 %s 优先于未知上报",
    (state) => {
      expect(entryStatus(entry({ instances: [instance("unknown"), instance(state)] }))).toBe(state);
    },
  );
});

describe("isDefaultDriver", () => {
  const defaults = {
    filename: "ImpalaJDBC42-2.6.42.1076.jar",
    version: "2.6.42.1076",
    driver_class: "com.cloudera.impala.jdbc.Driver",
    size: 14389948,
    sha256: "a".repeat(64),
  };

  it("用户上传相同SHA的包仍为默认，不依赖来源、版本文字或文件名", () => {
    expect(
      isDefaultDriver(
        entry({
          default_driver: defaults,
          current: driver({ filename: "manual.jar", version: "", created_by: "admin" }),
        }),
      ),
    ).toBe(true);
  });

  it("不同SHA不能因为系统actor、同文件名或版本号被认作默认", () => {
    expect(
      isDefaultDriver(
        entry({
          default_driver: defaults,
          current: driver({
            filename: defaults.filename,
            version: defaults.version,
            created_by: "system:bundled",
            sha256: "b".repeat(64),
          }),
        }),
      ),
    ).toBe(false);
  });

  it("缺少默认资源或当前驱动时不能显示已选择默认", () => {
    expect(isDefaultDriver(entry())).toBe(false);
    expect(isDefaultDriver(entry({ default_driver: null }))).toBe(false);
    expect(isDefaultDriver(entry({ default_driver: defaults, current: null }))).toBe(false);
    expect(
      isDefaultDriver(entry({ default_driver: defaults, current: driver({ sha256: null }) })),
    ).toBe(false);
  });
});

describe("refreshFast", () => {
  it("下载中或同步中、待重启时快刷", () => {
    expect(refreshFast(undefined)).toBe(false);
    expect(refreshFast([entry()])).toBe(false);
    expect(refreshFast([entry({ instances: [instance("syncing")] })])).toBe(true);
    expect(refreshFast([entry({ instances: [instance("pending_restart")] })])).toBe(true);
    expect(
      refreshFast([entry({ pending: driver({ status: "downloading", active: false }) })]),
    ).toBe(true);
  });
});

describe("restartPlan", () => {
  const pending = (service: string): DriverInstanceStatus => ({
    ...instance("pending_restart"),
    instance: `n:${service}`,
    service,
  });

  it("API 实例走滚动重启；刷新进程不在滚动重启里，要单独重启（实测滚完它还停在待重启）", () => {
    expect(restartPlan(entry({ instances: [pending("cube")] }))).toEqual({
      rolling: true,
      workers: false,
    });
    expect(restartPlan(entry({ instances: [pending("cube-refresh-worker")] }))).toEqual({
      rolling: false,
      workers: true,
    });
    expect(
      restartPlan(entry({ instances: [pending("cube"), pending("cube-refresh-worker")] })),
    ).toEqual({ rolling: true, workers: true });
    expect(restartPlan(entry())).toEqual({ rolling: false, workers: false });
  });
});
