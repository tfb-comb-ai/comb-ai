"use client";
















import { useEffect, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";

import { BrandMark } from "@/components/brand/brand-mark";
import { PolicyLimits, ScopeChecklist } from "@/components/oauth/consent-parts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { translate } from "@/i18n/runtime";
import { ApiError, tokens } from "@/lib/api";
import type { OAuthConsentInfo } from "@/lib/contracts.gen";
import {
  consentInfo,
  consentLoginUrl,
  decideConsent,
  isLoopback,
  safeRedirect,
} from "@/lib/mcp-oauth";


const HANDOFF_MS = 2500;

type State =
  | { kind: "loading" }
  | { kind: "framed" }
  | { kind: "error"; message: string }
  | { kind: "ask"; info: OAuthConsentInfo }

  | { kind: "bad"; info: OAuthConsentInfo }
  | { kind: "leaving" }
  | { kind: "handoff"; client: string };


const CLIENT_REASONS: Record<string, () => string> = {
  unregistered: () => translate("host:m_c850eca30c01"),
  blocked: () => translate("host:m_6d782ad061b3"),
  outbound: () => translate("host:m_5c0323afdcc7"),
  fetch: () => translate("host:m_a8ab2e9c99f8"),
  unreachable: () => translate("host:m_854e99b561eb"),
  metadata: () => translate("host:m_f27cc959db8c"),
  throttled: () => translate("host:m_c0c4033a31b4"),
};

function errorText(code: string, reason: string | null = null): string {
  if (code === "disabled") return translate("host:m_cd1fe331b661");
  if (code === "invalid_client") {
    const text = reason && Object.hasOwn(CLIENT_REASONS, reason) ? CLIENT_REASONS[reason] : null;
    return text ? text() : translate("host:m_ab5fc7eab721");
  }
  if (code === "invalid_redirect_uri") return translate("host:m_1ed864d89e59");
  return translate("host:m_418472412c9c");
}

export default function ConsentPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  const [kept, setKept] = useState<string[]>([]);
  const deciding = useRef(false);
  const clientName = useRef("");

  async function decide(request: string, approve: boolean, scopes?: string[]) {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(true);
    try {
      const { redirect } = await decideConsent(request, approve, scopes);
      const target = safeRedirect(redirect);
      if (!target) throw new Error("bad redirect");
      if (approve && isLoopback(target)) {



        setState({ kind: "handoff", client: clientName.current });
        window.setTimeout(() => window.location.assign(target), HANDOFF_MS);
        return;
      }
      setState({ kind: "leaving" });
      window.location.assign(target);
    } catch (error) {
      deciding.current = false;
      setBusy(false);
      setState({
        kind: "error",
        message:
          error instanceof ApiError && error.status === 404
            ? translate("host:m_e5590222f082")
            : error instanceof Error
              ? error.message
              : translate("host:m_418472412c9c"),
      });
    }
  }

  useEffect(() => {
    if (window.top !== window.self) {
      setState({ kind: "framed" });
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    const request = params.get("request");
    if (error || !request) {
      setState({ kind: "error", message: errorText(error ?? "", params.get("reason")) });
      return;
    }
    const here = window.location.pathname + window.location.search;
    const login = () => window.location.replace(consentLoginUrl(here, params.get("login")));
    if (!tokens.access) {
      login();
      return;
    }
    consentInfo(request)
      .then((info) => {
        clientName.current = info.client_name;
        if (info.error) setState({ kind: "bad", info });
        else if (info.skip) void decide(info.request, true);
        else {
          setKept(info.checked?.length ? info.checked : (info.groups ?? []));
          setState({ kind: "ask", info });
        }
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) return login();
        setState({
          kind: "error",
          message:
            err instanceof ApiError && err.status === 404
              ? translate("host:m_e5590222f082")
              : err instanceof Error
                ? err.message
                : translate("host:m_418472412c9c"),
        });
      });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state.kind === "framed") return null;

  return (
    <main className="bg-muted/30 flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-md" data-slot="oauth-consent">
        <CardHeader className="space-y-3">
          <BrandMark size={32} />
          <CardTitle className="text-lg">{translate("host:m_7bdb015fdae5")}</CardTitle>
          {state.kind === "ask" && (
            <CardDescription>
              {translate("host:m_48af0e45019e", { v0: state.info.client_name })}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {state.kind === "handoff" && (
            <div className="space-y-3 py-2" data-slot="oauth-handoff">
              <p className="flex items-center gap-2 text-xl font-semibold">
                <ShieldCheck className="size-6 text-emerald-600" />{" "}
                {translate("host:m_4f45aa279aea")}
              </p>
              <p className="text-base leading-relaxed">
                {translate("host:m_a05209b28278", { v0: state.client })}
              </p>
              <p className="text-muted-foreground flex items-center gap-2 text-sm">
                <Spinner /> {translate("host:m_574ec7517de1")}
              </p>
            </div>
          )}
          {(state.kind === "loading" || state.kind === "leaving") && (
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Spinner /> {translate("host:m_574ec7517de1")}
            </div>
          )}
          {state.kind === "error" && (
            <Alert variant="destructive">
              <ShieldAlert />
              <AlertTitle>{translate("host:m_1b05d12ad70d")}</AlertTitle>
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          )}
          {state.kind === "bad" && (
            <>
              <Alert variant="destructive">
                <ShieldAlert />
                <AlertTitle>
                  {translate("host:m_0b847a932094", { v0: state.info.client_name })}
                </AlertTitle>
                <AlertDescription>
                  <span className="figure break-all">
                    {state.info.error}
                    {state.info.error_description ? ` · ${state.info.error_description}` : ""}
                  </span>
                </AlertDescription>
              </Alert>
              <p className="text-muted-foreground text-sm">
                {translate("host:m_888f9a0e6b3e", { v0: state.info.redirect_host })}
              </p>
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  disabled={busy}
                  data-slot="back-to-client"
                  onClick={() => void decide(state.info.request, false)}
                >
                  {translate("host:m_d799189e29ac")}
                </Button>
              </div>
            </>
          )}
          {state.kind === "ask" && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">{translate("host:m_63c73c4730f4")}</dt>
                <dd className="font-medium break-all" data-slot="client-name">
                  {state.info.client_name}
                </dd>
                <dt className="text-muted-foreground">{translate("host:m_8dcd24cee38a")}</dt>
                <dd className="figure break-all" data-slot="redirect-host">
                  {state.info.redirect_host}
                </dd>
              </dl>
              {state.info.loopback && (
                <Alert>
                  <ShieldAlert />
                  <AlertDescription>{translate("host:m_f4c435fdc7e9")}</AlertDescription>
                </Alert>
              )}
              <PolicyLimits info={state.info} />
              <ScopeChecklist
                groups={state.info.groups ?? []}
                fallback={(state.info.limits ?? []).length ? [] : state.info.scopes}
                kept={kept}
                onChange={setKept}
                busy={busy}
              />
              <p className="text-muted-foreground text-xs">{translate("host:m_bc290c655952")}</p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void decide(state.info.request, false)}
                >
                  {translate("host:m_136de7a8c46f")}
                </Button>
                <Button
                  data-slot="approve"
                  disabled={busy || kept.length === 0 || state.info.can_approve === false}
                  onClick={() =>
                    void decide(
                      state.info.request,
                      true,
                      (state.info.groups ?? []).length ? kept : undefined,
                    )
                  }
                >
                  {busy ? <Spinner /> : null}
                  {translate("host:m_905819e2e3a0")}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
