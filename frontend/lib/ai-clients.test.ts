import { describe, expect, it } from "vitest";

import {
  AI_CLIENT_KINDS,
  clientOf,
  guideFor,
  packageOf,
  packagePath,
  snippetOf,
  type AiClientKind,
  type AiClientSnippetKey,
  type Guide,
} from "./ai-clients";
import type { AiClientsInfo } from "./contracts.gen";


const SNIPPETS: Record<string, AiClientSnippetKey[]> = {
  doubao: ["server_name", "mcp_url", "http_header", "stdio_command", "stdio_args", "stdio_env"],
  claude: ["server_name", "mcp_url"],
  "claude-code": ["marketplace_add", "plugin_install", "mcp_add", "mcp_json"],
  chatgpt: ["server_name", "mcp_url"],
};

const info = {
  version: "0.0.0+abcd1234",
  base_url: "https://x",
  base_url_configured: true,
  oauth_enabled: true,
  mcp_url: "https://x/api/v1/mcp",
  assistant_mcp_url: "https://x/api/v1/assistant/mcp",
  logo_url: "https://x/api/v1/integrations/ai-clients/logo.png",
  skills: [],

  clients: [...AI_CLIENT_KINDS].reverse().map((kind) => ({
    kind,
    package_filename: kind === "chatgpt" ? null : `shuzi-${kind}-0.0.0.zip`,
    snippets: SNIPPETS[kind].map((key) => ({ key, format: "text", value: `${kind}:${key}` })),
  })),
} as AiClientsInfo;

describe("接入 AI 客户端", () => {
  it("按 kind 取客户端、按 key 取片段，不按顺序", () => {
    const doubao = clientOf(info, "doubao");
    expect(snippetOf(doubao, "stdio_args")?.value).toBe("doubao:stdio_args");
    expect(snippetOf(doubao, "mcp_add")).toBeUndefined();
  });

  const all = (g: Guide) => [...g.main, ...(g.manual ?? []), ...g.token].flat();
  const guide = (kind: AiClientKind) => guideFor(kind, "https://x", "https://x/api/v1/mcp");

  it("每个步骤引用的片段后端都给了，后端给的片段也都摆出来了", () => {
    for (const kind of AI_CLIENT_KINDS) {
      const used = all(guide(kind)).flatMap((b) => b.snippets ?? []);
      expect(new Set(used), kind).toEqual(new Set(SNIPPETS[kind]));
      for (const key of used) expect(snippetOf(clientOf(info, kind), key), key).toBeDefined();
    }
  });

  it("主路径一律是登录授权：不出现令牌片段、令牌按钮和 pat_", () => {
    const TOKEN_SNIPPETS: AiClientSnippetKey[] = [
      "http_header",
      "stdio_command",
      "stdio_args",
      "stdio_env",
    ];
    for (const kind of AI_CLIENT_KINDS) {
      for (const block of guide(kind).main.flat()) {
        expect(block.token, kind).toBeFalsy();
        for (const key of block.snippets ?? [])
          expect(TOKEN_SNIPPETS, `${kind} ${key}`).not.toContain(key);
        for (const c of block.code ?? []) expect(c.value, kind).not.toContain("pat_");
        expect(block.text(), kind).not.toContain("pat_");
      }
    }
  });

  it("能用令牌的客户端才有令牌折叠，第一步给出「去生成令牌」；Claude 从云端连，没有", () => {
    for (const kind of ["doubao", "chatgpt", "claude-code"] as const)
      expect(
        guide(kind).token[0].some((b) => b.token),
        kind,
      ).toBe(true);
    expect(guide("claude").token).toEqual([]);
  });

  it("豆包工作第一步是下载插件包，有接入包的客户端都放了下载按钮", () => {
    expect(guide("doubao").main[0][0].download).toBe(true);
    for (const kind of AI_CLIENT_KINDS) {
      const hasDownload = all(guide(kind)).some((b) => b.download);
      expect(hasDownload, kind).toBe(packageOf(clientOf(info, kind)) !== null);
    }
  });

  it("ChatGPT 没有接入包，其余三个用后端给的文件名", () => {
    expect(packageOf(clientOf(info, "chatgpt"))).toBeNull();
    expect(packageOf(clientOf(info, "claude-code"))).toBe("shuzi-claude-code-0.0.0.zip");
    expect(packagePath("claude-code")).toBe("/integrations/ai-clients/package?client=claude-code");
  });
});
