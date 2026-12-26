



import { settingsHref } from "@/lib/settings-route";

export const CONNECT_PATH = "/connect";


export const NEW_MCP_TOKEN = "mcp";
export const newMcpTokenHref = () =>
  settingsHref(
    { scope: "account", section: "tokens" },
    new URLSearchParams({ new: NEW_MCP_TOKEN }),
  );


export const oauthSwitchHref = () => settingsHref({ scope: "platform", section: "ai" });


export const officeMcpUrl = (baseUrl: string) =>
  `${baseUrl.replace(/\/+$/, "")}/api/v1/assistant/office/mcp`;


export const GUIDE_SHOTS = {
  chatgptPlugins: "/connect-guide/chatgpt-1-plugins.png",
  chatgptForm: "/connect-guide/chatgpt-2-form.png",
  claudeForm: "/connect-guide/claude-1-form.png",
  doubaoPluginUpload: "/connect-guide/doubao-plugin-0-upload.png",
  doubaoPluginConnect: "/connect-guide/doubao-plugin-1-connect.png",
  doubaoPluginAuthorize: "/connect-guide/doubao-plugin-2-authorize.png",
  doubaoPluginConsent: "/connect-guide/doubao-plugin-3-consent.png",
} as const;
