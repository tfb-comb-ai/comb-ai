"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { BrandMark } from "@/components/brand/brand-mark";
import { LegalCheckbox } from "@/components/legal";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ProviderIcon } from "@/components/provider-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api, API_BASE, ApiError, tokens } from "@/lib/api";
import type { TokenPair } from "@/lib/contracts.gen";
import { useLegal, useSignupStatus } from "@/lib/hooks";

const RESEND_SECONDS = 60;
const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type Turnstile = {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
};

function turnstileOf(): Turnstile | undefined {
  return (window as unknown as { turnstile?: Turnstile }).turnstile;
}





function useTurnstile(siteKey: string) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const target = box.current;
    if (!siteKey || !target) return;
    let cancelled = false;
    const mount = () => {
      const api = turnstileOf();
      if (cancelled || !api || widget.current) return;
      widget.current = api.render(target, {
        sitekey: siteKey,
        callback: (value: string) => {
          setFailed(false);
          setToken(value);
        },
        "expired-callback": () => setToken(""),
        "error-callback": () => {
          setToken("");
          setFailed(true);
        },
      });
    };
    let script = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SRC}"]`);
    if (turnstileOf()) mount();
    else {
      if (!script) {
        script = document.createElement("script");
        script.src = TURNSTILE_SRC;
        script.async = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mount);
    }
    const onError = () => setFailed(true);
    script?.addEventListener("error", onError);
    return () => {
      cancelled = true;
      script?.removeEventListener("load", mount);
      script?.removeEventListener("error", onError);
      if (widget.current) turnstileOf()?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  const reset = () => {
    setToken("");
    if (widget.current) turnstileOf()?.reset(widget.current);
  };
  return { box, token, failed, reset, required: !!siteKey };
}


function explain(error: unknown): string {
  if (!(error instanceof ApiError)) return translate("host:m_4a6b7d49e96c");
  const reason = String(error.params?.reason ?? "");
  if (reason === "signup_closed") return translate("host:m_24b5963adaf4");
  if (reason === "domain_not_allowed") return translate("host:m_c2ae42bfa1a3");
  if (reason === "bad_code") return translate("host:m_b026e3e003c9");
  if (reason === "captcha_required" || reason === "captcha_failed")
    return translate("host:m_2c28e0f70359");
  if (reason === "captcha_unavailable") return translate("host:m_fed0dac49305");
  if (reason === "legal_required") return translate("host:m_f96c2d058b0e");
  if (reason === "legal_outdated") return translate("host:m_a454c36b8ca9");
  if (error.status === 429) return translate("host:m_e0f555394c57");
  if (error.status === 422) return translate("host:m_ce113dba272e");
  return error.message;
}





export default function SignupPage() {
  const { locale } = useLocale();
  const router = useRouter();
  const client = useQueryClient();
  const status = useSignupStatus();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const human = useTurnstile(status.data?.enabled ? (status.data.turnstile_site_key ?? "") : "");
  const humanMissing = human.required && !human.token;
  const legal = useLegal();
  const legalDocs = legal.data?.docs ?? [];
  const [accepted, setAccepted] = useState(false);
  const legalMissing = legalDocs.length > 0 && !accepted;

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function sendCode() {
    if (sending || wait > 0 || !email.trim()) return;
    setSending(true);
    setError("");
    try {
      await api.request("/auth/signup/code", {
        method: "POST",
        body: { email: email.trim(), locale, turnstile_token: human.token },
        raw: true,
      });
      setSentTo(email.trim());
      setWait(RESEND_SECONDS);
    } catch (e) {
      setError(explain(e));
    } finally {
      setSending(false);
      if (human.required) human.reset();
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const pair = await api.request<TokenPair>("/auth/signup", {
        method: "POST",
        body: {
          email: email.trim(),
          code: code.trim(),
          password,
          display_name: displayName,
          locale,
          turnstile_token: human.token,
          accept_legal: accepted,

          legal_versions: Object.fromEntries(legalDocs.map((doc) => [doc.kind, doc.version ?? ""])),
        },
        raw: true,
      });
      tokens.save(pair.access_token, pair.refresh_token);
      client.clear();
      setPassword("");
      router.replace("/");
    } catch (e) {
      setError(explain(e));
      if (human.required) human.reset();
      if (e instanceof ApiError && e.params?.reason === "legal_outdated") {
        setAccepted(false);
        void legal.refetch();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-svh flex-col p-6">
      <div className="flex justify-end">
        <LanguageSwitcher compact />
      </div>
      <div className="mx-auto w-full max-w-sm pt-10 pb-10">
        <div className="mb-6 flex items-center gap-3">
          <BrandMark size={32} />
          <span className="font-semibold">{translate("host:m_34864478ea93")}</span>
        </div>
        <h1 className="page-heading-xl">{translate("host:m_679e917b16ef")}</h1>

        {status.isPending || legal.isPending ? (
          <Skeleton className="mt-8 h-64 w-full" />
        ) : !status.data?.enabled ? (
          <Alert className="mt-8">
            <AlertDescription>{translate("host:m_c70fcbafe25f")}</AlertDescription>
          </Alert>
        ) : (
          <form className="mt-8" onSubmit={submit} aria-busy={busy}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="signup-email">{translate("host:m_73075237fd0f")}</FieldLabel>
                <div className="flex gap-2">
                  <Input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={320}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={busy}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void sendCode()}
                    disabled={sending || wait > 0 || !email.trim() || busy || humanMissing}
                  >
                    {sending && <Spinner data-icon="inline-start" aria-hidden />}
                    {wait > 0 ? `${wait}s` : translate("host:m_3b91d186d44e")}
                  </Button>
                </div>
                {sentTo ? (
                  <FieldDescription>
                    {translate("host:m_dbefacb344bb", { v0: sentTo })}
                  </FieldDescription>
                ) : null}
              </Field>

              {human.required ? (
                <Field>
                  <div ref={human.box} className="min-h-[65px]" />
                  {human.failed ? (
                    <FieldDescription>{translate("host:m_fed0dac49305")}</FieldDescription>
                  ) : null}
                </Field>
              ) : null}
              <Field>
                <FieldLabel htmlFor="signup-code">{translate("host:m_bb015c60bafc")}</FieldLabel>
                <Input
                  id="signup-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={busy}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="signup-name">{translate("host:m_9c11441f6a3f")}</FieldLabel>
                <Input
                  id="signup-name"
                  autoComplete="name"
                  maxLength={200}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={busy}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="signup-password">
                  {translate("host:m_f265a7b34089")}
                </FieldLabel>
                <Input
                  id="signup-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={200}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
                <FieldDescription>{translate("host:m_d482f263cd9b")}</FieldDescription>
              </Field>
              {legalDocs.length > 0 ? (
                <LegalCheckbox
                  docs={legalDocs}
                  checked={accepted}
                  onChange={setAccepted}
                  disabled={busy}
                />
              ) : null}
              {error ? (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Button
                type="submit"
                size="lg"
                className="h-11 w-full"
                disabled={
                  busy ||
                  humanMissing ||
                  legalMissing ||
                  !email.trim() ||
                  code.trim().length !== 6 ||
                  password.length < 8
                }
              >
                {busy && <Spinner data-icon="inline-start" aria-hidden />}
                {translate("host:m_e1ec379a4043")}
              </Button>
            </FieldGroup>
          </form>
        )}


        {status.data?.enabled && (status.data.providers ?? []).length > 0 && (
          <div className="mt-8 flex flex-col gap-3">
            <FieldSeparator>{translate("host:m_636cf9d9f8eb")}</FieldSeparator>
            {(status.data.providers ?? []).map((provider) => (
              <Button
                key={provider.id}
                type="button"
                variant="outline"
                disabled={busy || legalMissing}
                className="h-11 w-full justify-start gap-2.5 px-4"
                onClick={() => {

                  const consent = legalDocs.length > 0 ? "?accept_legal=1" : "";
                  window.location.href = `${API_BASE}/auth/login/${encodeURIComponent(provider.id)}${consent}`;
                }}
              >
                <ProviderIcon icon={provider.icon} />
                {translate("host:m_586fc80c10ac", { v0: provider.display_name })}
              </Button>
            ))}
          </div>
        )}
        <p className="text-muted-foreground mt-6 text-sm">
          {translate("host:m_bbaffe14e0da")}{" "}
          <Link href="/login" className="text-foreground underline underline-offset-4">
            {translate("host:m_dd388142a51c")}
          </Link>
        </p>
      </div>
    </main>
  );
}
