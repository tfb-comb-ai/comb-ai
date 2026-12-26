













import { isFeishuClient } from "@/lib/feishu-inapp";

export const LOGIN_HINT_PARAM = "via";

export type HintProvider = { id: string; inapp?: string | null; client_id?: string | null };

export type AutoLogin<P extends HintProvider> =
  { kind: "inapp"; provider: P } | { kind: "redirect"; provider: P } | null;

export function pickAutoLogin<P extends HintProvider>(input: {
  search: string;
  hash: string;
  userAgent: string;
  providers: readonly P[];
  scope?: Record<string, unknown>;
}): AutoLogin<P> {
  const fragment = new URLSearchParams(input.hash.replace(/^#/, ""));

  if (fragment.has("sso_error") || fragment.has("access_token")) return null;
  const via = new URLSearchParams(input.search).get(LOGIN_HINT_PARAM)?.trim() || "";
  const named = via ? input.providers.find((p) => p.id === via) : undefined;

  if (isFeishuClient(input.userAgent, input.scope)) {
    const usable = (p: P) => p.inapp === "feishu" && Boolean(p.client_id);
    const inapp = named && usable(named) ? named : input.providers.find(usable);
    if (inapp) return { kind: "inapp", provider: inapp };
  }
  return named ? { kind: "redirect", provider: named } : null;
}


export function withoutHint(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(LOGIN_HINT_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
