






import { useQuery } from "@tanstack/react-query";

import { translate } from "@/i18n/runtime";
import { API_BASE, api, fetchWithAuth } from "@/lib/api";
import type { AiClientEntry, AiClientSnippet, AiClientsInfo } from "@/lib/contracts.gen";
import { GUIDE_SHOTS, officeMcpUrl } from "@/lib/connect-ai";
import { saveToDownloadCenter } from "@/lib/download-center";
import { mcpClientSnippets } from "@/lib/model-access";

export type AiClientKind = AiClientEntry["kind"];
export type AiClientSnippetKey = AiClientSnippet["key"];


export const AI_CLIENT_KINDS: AiClientKind[] = ["doubao", "chatgpt", "claude", "claude-code"];


export const AI_CLIENT_LOGO = `${API_BASE}/integrations/ai-clients/logo.png`;

export const useAiClients = () =>
  useQuery({
    queryKey: ["ai-clients"],
    queryFn: ({ signal }) => api.get<AiClientsInfo>("/integrations/ai-clients", signal),
  });

export function clientOf(info: AiClientsInfo, kind: AiClientKind): AiClientEntry | undefined {
  return info.clients.find((c) => c.kind === kind);
}

export function snippetOf(
  entry: AiClientEntry | undefined,
  key: AiClientSnippetKey,
): AiClientSnippet | undefined {
  return entry?.snippets.find((s) => s.key === key);
}


export function packageOf(entry: AiClientEntry | undefined): string | null {
  return entry?.package_filename ?? null;
}

export function packagePath(kind: AiClientKind): string {
  return `/integrations/ai-clients/package?client=${encodeURIComponent(kind)}`;
}





export async function downloadPackage(kind: AiClientKind, filename: string) {
  const response = await fetchWithAuth(`${API_BASE}${packagePath(kind)}`);
  const blob = await response.blob();
  return saveToDownloadCenter(blob, filename, "application/zip");
}

export type Shot = { src: string; alt: () => string; wide?: boolean };






export type StepBlock = {
  text: () => string;
  snippets?: AiClientSnippetKey[];
  code?: { label: () => string; value: string }[];
  shots?: Shot[];
  download?: boolean;
  login?: boolean;
  token?: boolean;
};

export type Step = StepBlock[];





export type Guide = {
  site?: { href: string; label: () => string };
  note?: () => string;
  main: Step[];
  manual?: Step[];

  views?: {
    main: () => string;
    mainIntro: () => string;
    manual: () => string;
    manualIntro: () => string;
  };
  token: Step[];
};


export function guideFor(kind: AiClientKind, baseUrl: string, mcpUrl: string): Guide {
  switch (kind) {
    case "doubao":
      return {
        site: { href: "https://www.doubao.com/", label: () => translate("host:m_cc6ee65fcab1") },
        main: [
          [{ text: () => translate("host:m_78dc21c21b76"), download: true }],
          [
            {
              text: () => translate("host:m_05aed0883c33"),
              shots: [
                {
                  src: GUIDE_SHOTS.doubaoPluginUpload,
                  alt: () => translate("host:m_db4c593de41f"),
                },
              ],
            },
          ],
          [
            {
              text: () => translate("host:m_ae75fc87f201"),
              shots: [
                {
                  src: GUIDE_SHOTS.doubaoPluginConnect,
                  alt: () => translate("host:m_14a649bdd3ee"),
                },
                {
                  src: GUIDE_SHOTS.doubaoPluginAuthorize,
                  alt: () => translate("host:m_a7c56e8edbbf"),
                },
              ],
              login: true,
            },
          ],
          [
            {
              text: () => translate("host:m_4b6fcfa5615b"),
              shots: [
                {
                  src: GUIDE_SHOTS.doubaoPluginConsent,
                  alt: () => translate("host:m_301b367dce4f"),
                },
              ],
              login: true,
            },
          ],
          [{ text: () => translate("host:m_ca1ed353bba4") }],
        ],
        views: {
          main: () => translate("host:m_9063298e4552"),
          mainIntro: () => translate("host:m_92eac4548845"),
          manual: () => translate("host:m_3f211352cd01"),
          manualIntro: () => translate("host:m_8ec31205efe7"),
        },
        manual: [
          [
            {
              text: () => translate("host:m_2d8e323f4a3d"),
              shots: [],
            },
          ],
          [
            {
              text: () => translate("host:m_d001957a50c1"),
              shots: [],
            },
          ],
          [
            {
              text: () => translate("host:m_917365b5da5a"),
              snippets: ["server_name", "mcp_url"],
              shots: [],
            },
          ],
          [
            {
              text: () => translate("host:m_8f1495468817"),
              shots: [
                {
                  src: GUIDE_SHOTS.doubaoPluginAuthorize,
                  alt: () => translate("host:m_a7c56e8edbbf"),
                },
                {
                  src: GUIDE_SHOTS.doubaoPluginConsent,
                  alt: () => translate("host:m_301b367dce4f"),
                },
              ],
              login: true,
            },
          ],
          [
            { text: () => translate("host:m_d8c8fda8d8d6") },
            {
              text: () => translate("host:m_0ea581a43853"),
              code: [{ label: () => "Office", value: officeMcpUrl(baseUrl) }],
            },
          ],
          [{ text: () => translate("host:m_ca1ed353bba4") }],
        ],
        token: [
          [{ text: TOKEN_FIRST, token: true }],
          [{ text: () => translate("host:m_5d79e57d26b5"), snippets: ["http_header"] }],
          [
            {
              text: () => translate("host:m_c75e2e01b016"),
              snippets: ["stdio_command", "stdio_args", "stdio_env"],
            },
          ],
        ],
      };
    case "chatgpt":
      return {
        site: { href: "https://chatgpt.com/", label: () => "chatgpt.com" },
        main: [
          [
            {
              text: () => translate("host:m_16040785abb9"),
              shots: [
                {
                  src: GUIDE_SHOTS.chatgptPlugins,
                  alt: () => translate("host:m_7b85221cec4f"),
                  wide: true,
                },
              ],
            },
          ],
          [
            {
              text: () => translate("host:m_552476900fcf"),
              snippets: ["server_name", "mcp_url"],
              shots: [
                {
                  src: GUIDE_SHOTS.chatgptForm,
                  alt: () => translate("host:m_002f825fb45e"),
                  wide: true,
                },
              ],
            },
          ],
          [{ text: () => translate("host:m_a77d1e40de7b"), login: true }],
          [{ text: () => translate("host:m_a21f4fa0dede") }],
        ],
        token: [
          [
            {
              text: () => translate("host:m_1b1fc929b527"),
              token: true,
              code: [
                {
                  label: () => translate("host:m_4fda6ec2d031"),
                  value: 'launchctl setenv SHUZI_TOKEN "pat_…"',
                },
                {
                  label: () => translate("host:m_24247c3fce25"),
                  value: 'setx SHUZI_TOKEN "pat_…"',
                },
              ],
            },
            { text: () => translate("host:m_e7cba484b8a4") },
          ],
        ],
      };
    case "claude":
      return {
        site: { href: "https://claude.ai/", label: () => "claude.ai" },
        note: () => translate("host:m_0bfae8d76855"),
        main: [
          [{ text: () => translate("host:m_5d030d2aa424") }],
          [
            {
              text: () => translate("host:m_4e9dfe4cebdb"),
              snippets: ["server_name", "mcp_url"],
              shots: [{ src: GUIDE_SHOTS.claudeForm, alt: () => translate("host:m_12c2e2b5fb5c") }],
            },
          ],
          [{ text: () => translate("host:m_753e35514837"), login: true }],
          [
            { text: () => translate("host:m_e5031e2bd3b6"), download: true },
            { text: () => translate("host:m_1081e2279234") },
          ],
        ],

        token: [],
      };
    case "claude-code": {
      const dev = mcpClientSnippets(mcpUrl);
      return {
        main: [
          [{ text: () => translate("host:m_9ec5b623b4fd"), download: true }],
          [
            {
              text: () => translate("host:m_1d2a4598a125"),
              snippets: ["marketplace_add", "plugin_install"],
              login: true,
            },
          ],
          [{ text: () => translate("host:m_b41ae617dac6"), snippets: ["mcp_add"], login: true }],
          [
            {
              text: () => translate("host:m_57848e9dedf4"),
              snippets: ["mcp_json"],
              login: true,
            },
          ],
        ],
        token: [
          [{ text: TOKEN_FIRST, token: true }, { text: () => translate("host:m_263d987cf5a8") }],
          [
            {
              text: () => translate("host:m_4d2f8605ae71"),
              code: [
                { label: () => "Claude Code", value: dev.claudeCode },
                { label: () => "Cursor (~/.cursor/mcp.json)", value: dev.config },
              ],
            },
          ],
        ],
      };
    }
  }
}


const TOKEN_FIRST = () => translate("host:m_b09bc3f15b15");


export function snippetLabel(key: AiClientSnippetKey): string {
  switch (key) {
    case "server_name":
      return translate("host:m_6773310492a9");
    case "mcp_url":
      return translate("host:m_ee58ddc56a63");
    case "http_header":
      return translate("host:m_7fc8bf03e149");
    case "stdio_command":
      return translate("host:m_e53f35dc006b");
    case "stdio_args":
      return translate("host:m_9634fb0832be");
    case "stdio_env":
      return translate("host:m_ae27b474ea4d");
    case "marketplace_add":
      return translate("host:m_4e5634c65839");
    case "plugin_install":
      return translate("host:m_edc3f02843ff");
    case "mcp_add":
      return translate("host:m_4ab635e1035d");
    case "mcp_json":
      return ".mcp.json";
  }
}

export function clientTitle(kind: AiClientKind): string {
  switch (kind) {
    case "doubao":
      return translate("host:m_57975e7708ef");
    case "claude":
      return translate("host:m_a46a3ba08865");
    case "claude-code":
      return "Claude Code / Cursor";
    case "chatgpt":
      return "ChatGPT";
  }
}
