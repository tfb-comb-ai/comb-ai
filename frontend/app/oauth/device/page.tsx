"use client";










import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";

import { BrandMark } from "@/components/brand/brand-mark";
import { PolicyLimits, ScopeChecklist } from "@/components/oauth/consent-parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { translate } from "@/i18n/runtime";
import { ApiError, tokens } from "@/lib/api";
import type { OAuthDeviceInfo } from "@/lib/contracts.gen";
import { consentLoginUrl, decideDevice, deviceInfo, formatUserCode } from "@/lib/mcp-oauth";

type State =
  | { kind: "loading" }
  | { kind: "enter" }
  | { kind: "ask"; info: OAuthDeviceInfo }
  | { kind: "done"; approved: boolean };


function login(code: string) {
  const here = window.location.pathname + (code ? `?user_code=${code}` : "");
  window.location.replace(consentLoginUrl(here, null));
}

function errorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) return translate("host:m_9fa86f041261");
  if (error instanceof ApiError && error.status === 429) return translate("host:m_bad0e77211d7");
  return error instanceof Error ? error.message : translate("host:m_418472412c9c");
}

export default function DevicePage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [kept, setKept] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.top !== window.self) return;
    const given = formatUserCode(
      new URLSearchParams(window.location.search).get("user_code") ?? "",
    );
    if (!tokens.access) {
      login(given);
      return;
    }
    setCode(given);
    setState({ kind: "enter" });
  }, []);

  async function run(action: () => Promise<State>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setState(await action());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return login(code);

      if (err instanceof ApiError && err.status === 404) setState({ kind: "enter" });
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const lookup = () =>
    run(async () => {
      const info = await deviceInfo(code);
      setKept(info.checked?.length ? info.checked : (info.groups ?? []));
      return { kind: "ask", info };
    });

  const decide = (approve: boolean) =>
    run(async () => {
      await decideDevice(code, approve, approve ? kept : undefined);
      return { kind: "done", approved: approve };
    });

  return (
    <main className="bg-muted/30 flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-md" data-slot="oauth-device">
        <CardHeader className="space-y-3">
          <BrandMark size={32} />
          <CardTitle className="text-lg">{translate("host:m_7bdb015fdae5")}</CardTitle>
          {state.kind === "enter" && (
            <CardDescription>{translate("host:m_81c956efb673")}</CardDescription>
          )}
          {state.kind === "ask" && (
            <CardDescription className="break-words" data-slot="client-name">
              {translate("host:m_48af0e45019e", { v0: state.info.client_name })}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {state.kind === "loading" && (
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Spinner /> {translate("host:m_574ec7517de1")}
            </div>
          )}
          {error && (
            <Alert variant="destructive" data-slot="device-error">
              <ShieldAlert />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {state.kind === "enter" && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void lookup();
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="user-code">{translate("host:m_1aa65c55c6cc")}</Label>
                <Input
                  id="user-code"
                  className="figure h-12 text-center text-xl tracking-widest"
                  value={code}
                  onChange={(event) => setCode(formatUserCode(event.target.value))}
                  placeholder="XXXX-XXXX"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" disabled={busy || code.length !== 9}>
                  {busy ? <Spinner /> : null}
                  {translate("host:m_7c9691192f1b")}
                </Button>
              </div>
            </form>
          )}
          {state.kind === "ask" && (
            <>
              <div className="space-y-1 text-center">
                <p className="text-muted-foreground text-sm">{translate("host:m_1aa65c55c6cc")}</p>
                <p className="figure text-2xl font-semibold tracking-widest" data-slot="user-code">
                  {code}
                </p>
              </div>
              <Alert data-slot="device-warning">
                <ShieldAlert />
                <AlertDescription>{translate("host:m_8eb9f4293bd3")}</AlertDescription>
              </Alert>
              <PolicyLimits info={state.info} />
              <ScopeChecklist
                groups={state.info.groups ?? []}
                kept={kept}
                onChange={setKept}
                busy={busy}
              />
              <p className="text-muted-foreground text-xs">{translate("host:m_bc290c655952")}</p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={busy} onClick={() => void decide(false)}>
                  {translate("host:m_136de7a8c46f")}
                </Button>
                <Button
                  data-slot="approve"
                  disabled={busy || kept.length === 0 || !state.info.can_approve}
                  onClick={() => void decide(true)}
                >
                  {busy ? <Spinner /> : null}
                  {translate("host:m_905819e2e3a0")}
                </Button>
              </div>
            </>
          )}
          {state.kind === "done" && (
            <p className="flex gap-2 text-sm" role="status" data-slot="device-done">
              {state.approved ? (
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              ) : (
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              )}
              {state.approved ? translate("host:m_6a7064d6b45e") : translate("host:m_f0a6ded05565")}
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
