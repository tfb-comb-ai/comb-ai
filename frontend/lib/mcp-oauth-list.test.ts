import { describe, expect, it } from "vitest";

import type { OAuthClientOut, OAuthGrantOut } from "@/lib/contracts.gen";
import {
  clientSummary,
  filterClients,
  filterCounts,
  filterGrants,
  usersPreview,
} from "@/lib/mcp-oauth-list";

const client = (over: Partial<OAuthClientOut>): OAuthClientOut => ({
  client_id: "dcr_x",
  client_name: "豆包工作",
  source: "dcr",
  auth_method: "client_secret_basic",
  redirect_hosts: ["work.doubao.com"],
  verified: false,
  trusted_by_policy: false,
  blocked: false,
  created_at: "2026-11-30T01:00:00Z",
  last_used_at: null,
  active_grants: 0,
  max_scopes: null,
  created_ip: "",
  users: [],
  ...over,
});

const used = client({
  client_id: "dcr_used",
  last_used_at: "2026-11-30T02:00:00Z",
  active_grants: 2,
  created_ip: "203.0.113.7",
  users: [
    { user_id: "u1", name: "张三", email: "zhangsan@corp.test", scopes: [], last_used_at: null },
    { user_id: "u2", name: "Li Si", email: "lisi@corp.test", scopes: [], last_used_at: null },
  ],
});
const fresh = client({ client_id: "dcr_fresh" });
const trusted = client({
  client_id: "https://claude.ai/oauth/client.json",
  client_name: "Claude",
  source: "cimd",
  redirect_hosts: ["claude.ai"],
  verified: true,
  trusted_by_policy: true,
  last_used_at: "2026-11-29T00:00:00Z",
});
const blocked = client({
  client_id: "dcr_bad",
  blocked: true,
  last_used_at: "2026-11-01T00:00:00Z",
});
const all = [used, fresh, trusted, blocked];

describe("管理员的客户端列表", () => {
  it("默认只看有人在用的，从没用过的动态注册客户端不出现", () => {
    expect(filterClients(all, "active", "").map((c) => c.client_id)).toEqual(["dcr_used"]);
    expect(filterClients(all, "unused", "").map((c) => c.client_id)).toEqual(["dcr_fresh"]);
    expect(filterClients(all, "blocked", "").map((c) => c.client_id)).toEqual(["dcr_bad"]);
    expect(filterClients(all, "all", "")).toHaveLength(4);
  });

  it("拉黑的即使还有授权数也不算有人在用", () => {
    const odd = client({ blocked: true, active_grants: 1 });
    expect(filterClients([odd], "active", "")).toEqual([]);
  });

  it("按名字、回调主机、编号、登记 IP、授权用户的名字和邮箱搜，不分大小写、多个词都要中", () => {
    const ids = (q: string) => filterClients(all, "all", q).map((c) => c.client_id);
    expect(ids("张三")).toEqual(["dcr_used"]);
    expect(ids("LISI@")).toEqual(["dcr_used"]);
    expect(ids("claude.ai")).toEqual(["https://claude.ai/oauth/client.json"]);
    expect(ids("dcr_fresh")).toEqual(["dcr_fresh"]);
    expect(ids("203.0.113")).toEqual(["dcr_used"]);
    expect(ids("豆包 李")).toEqual([]);
    expect(ids("豆包 li")).toEqual(["dcr_used"]);
    expect(ids("  ")).toHaveLength(4);
  });

  it("筛选计数和摘要", () => {
    expect(filterCounts(all)).toEqual({ active: 1, all: 4, blocked: 1, unused: 1 });
    expect(clientSummary(all)).toEqual({ total: 4, inUse: 1 });
  });

  it("一行最多列 3 个人，其余是“等 N 人”", () => {
    expect(usersPreview([1, 2])).toEqual({ head: [1, 2], rest: 0 });
    expect(usersPreview([1, 2, 3, 4, 5])).toEqual({ head: [1, 2, 3], rest: 2 });
  });
});

describe("个人的已授权的应用", () => {
  const grant = (over: Partial<OAuthGrantOut>): OAuthGrantOut => ({
    client_id: "dcr_a",
    client_name: "豆包工作",
    redirect_hosts: ["work.doubao.com"],
    scopes: [],
    resources: [],
    created_at: "2026-11-30T01:00:00Z",
    last_used_at: null,
    device: null,
    authorized_ip: null,
    client_created_ip: null,
    ...over,
  });
  const list = [
    grant({ client_id: "a", device: "macOS · Chrome", authorized_ip: "198.51.100.5" }),
    grant({ client_id: "b", device: "Windows · Edge", client_created_ip: "10.0.0.8" }),
    grant({ client_id: "c", client_name: "Claude", redirect_hosts: ["claude.ai"] }),
  ];
  it("按设备、IP、名字、回调主机搜", () => {
    const ids = (q: string) => filterGrants(list, q).map((g) => g.client_id);
    expect(ids("mac")).toEqual(["a"]);
    expect(ids("10.0.0")).toEqual(["b"]);
    expect(ids("198.51")).toEqual(["a"]);
    expect(ids("claude")).toEqual(["c"]);
    expect(ids("")).toEqual(["a", "b", "c"]);
  });
});
