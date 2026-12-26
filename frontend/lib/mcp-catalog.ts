










import { useQuery } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { McpCatalogTool } from "@/lib/contracts.gen";


export const OFFICE_GROUP = "office";
export const OFFICE_MCP_PATH = "/assistant/office/mcp";


export const MCP_GROUPS = [
  "mcp:query",
  "mcp:sql",
  "mcp:reports",
  "mcp:factory",
  "mcp:source",
  "mcp:write",
  OFFICE_GROUP,
] as const;

export function groupTitle(group: string): string {
  switch (group) {
    case "mcp:query":
      return translate("host:m_590a4e600ccb");
    case "mcp:sql":
      return "SQL";
    case "mcp:reports":
      return translate("host:m_d80bcc7e20e8");
    case "mcp:factory":
      return translate("host:m_2988c9eec7b5");
    case "mcp:source":
      return translate("host:m_7d1057068ba5");
    case "mcp:write":
      return translate("host:m_cd91afcfc166");
    case OFFICE_GROUP:
      return translate("host:m_79fb18ce0d8b");
    default:
      return group;
  }
}


export function groupNote(group: string): string | null {
  if (group === "mcp:write") return translate("host:m_7b19f00d7abd");
  if (group === OFFICE_GROUP) return translate("host:m_b76c009bc5eb");
  return null;
}

const TITLES: Record<string, () => string> = {
  cube_list_models: () => translate("host:m_d783b9ff452d"),
  space_list: () => translate("host:m_1ec05c3fb38c"),
  cube_get_metadata: () => translate("host:m_14abd27c9e31"),
  cube_query: () => translate("host:m_627d468ca1d6"),
  cube_values: () => translate("host:m_437dab145f1c"),
  cube_profile: () => translate("host:m_4ecbfe484147"),
  cube_my_access: () => translate("host:m_52ff332403e7"),
  cube_validate_query: () => translate("host:m_5d7c6a0d26e2"),
  cube_compare: () => translate("host:m_cb791eb3e035"),
  cube_sql: () => translate("host:m_9010258b3cf8"),
  cube_sql_query: () => translate("host:m_a6de13e052a1"),
  report_search: () => translate("host:m_e0e5314e1936"),
  report_get: () => translate("host:m_24bb2bb13e5f"),
  metric_search: () => translate("host:m_08e2029d351d"),
  source_query: () => translate("host:m_ffa18a782157"),
  shuzi_overview: () => translate("host:m_280e894dd5ef"),
  shuzi_freshness: () => translate("host:m_6ef1c9b5d57f"),
  shuzi_find: () => translate("host:m_3ead8edf4935"),
  table_describe: () => translate("host:m_d349e47e20e8"),
  code_list: () => translate("host:m_d3b65891d543"),
  code_get: () => translate("host:m_7b1aa99e179c"),
  code_example: () => translate("host:m_37ff1bd865dc"),
  code_validate: () => translate("host:m_af979be63181"),
  change_get: () => translate("host:m_7d31332eee36"),
  factory_status: () => translate("host:m_4d0c4a82cd88"),
  cube_pre_aggregations: () => translate("host:m_2273f875e658"),
  data_profile: () => translate("host:m_8c7c7ba6d51a"),
  data_key_check: () => translate("host:m_6bf3e89d0077"),
  code_save: () => translate("host:m_def912f5a8fc"),
  code_apply_check: () => translate("host:m_c7f3455f27e7"),
  code_apply: () => translate("host:m_72ddd33ac9b7"),
  code_apply_status: () => translate("host:m_fa630b1bb4ae"),
  office_files: () => translate("host:m_697939120426"),
  office_read: () => translate("host:m_346b2a12f3bf"),
  office_commands: () => translate("host:m_802131899ae4"),
  office_skill: () => translate("host:m_5727e8144dea"),
  office_propose: () => translate("host:m_5d9e0d2933d1"),
  office_preview: () => translate("host:m_050f6f511ced"),
};


export const hasTitle = (name: string) => Object.hasOwn(TITLES, name);





export function firstSentence(text: string, max = 80): string {
  const line = text.trim().split("\n")[0] ?? "";
  const end = line.search(/[。！？]|[.!?](?=\s|$)/);
  const sentence = (end >= 0 ? line.slice(0, end + 1) : line).trim();
  return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

export type CatalogTool = {
  name: string;
  group: string;

  summary: string;
  readOnly: boolean;
  enabled: boolean;
};

export function summaryOf(name: string, description: string, title?: string | null): string {
  return TITLES[name]?.() ?? (title?.trim() || firstSentence(description));
}

export function fromPlatform(tool: McpCatalogTool): CatalogTool {
  return {
    name: tool.name,
    group: tool.group,
    summary: summaryOf(tool.name, tool.description),
    readOnly: tool.read_only,
    enabled: tool.enabled,
  };
}


export type McpListedTool = {
  name: string;
  title?: string | null;
  description?: string | null;
  annotations?: { readOnlyHint?: boolean | null } | null;
};

export function fromOffice(tool: McpListedTool): CatalogTool {
  return {
    name: tool.name,
    group: OFFICE_GROUP,
    summary: summaryOf(tool.name, tool.description ?? "", tool.title),
    readOnly: tool.annotations?.readOnlyHint !== false,
    enabled: true,
  };
}


export function groupTools(tools: CatalogTool[]): { group: string; tools: CatalogTool[] }[] {
  const order = (g: string) => {
    const at = (MCP_GROUPS as readonly string[]).indexOf(g);
    return at < 0 ? MCP_GROUPS.length : at;
  };
  const groups = [...new Set(tools.map((t) => t.group))].sort((a, b) => order(a) - order(b));
  return groups.map((group) => ({ group, tools: tools.filter((t) => t.group === group) }));
}

export const useMcpCatalog = () =>
  useQuery({
    queryKey: ["mcp-catalog"],
    queryFn: ({ signal }) => api.get<McpCatalogTool[]>("/mcp/catalog", signal),
    staleTime: 5 * 60_000,
  });


export const useOfficeMcpTools = () =>
  useQuery({
    queryKey: ["office-mcp-tools"],
    queryFn: async ({ signal }) => {
      const reply = await api.post<{ result?: { tools?: McpListedTool[] } }>(
        OFFICE_MCP_PATH,
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        signal,
      );
      return reply.result?.tools ?? [];
    },
    retry: false,
    staleTime: 5 * 60_000,
  });
