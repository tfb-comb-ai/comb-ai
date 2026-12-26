"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { LanguageSwitcher } from "@/components/language-switcher";
import { AppearanceSettings } from "@/components/appearance/settings";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, EyeOff, TriangleAlert } from "lucide-react";
import { Eye } from "@/components/icons/animated";
import { toast } from "sonner";

import { BrandMark } from "@/components/brand/brand-mark";
import { CopyForAdmin } from "@/components/help/copy-for-admin";
import { CombArt } from "@/components/login/comb-art";
import { LegalLinks } from "@/components/legal";
import { ProviderIcon } from "@/components/provider-icon";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, API_BASE, ApiError, tokens } from "@/lib/api";
import type { TokenPair } from "@/lib/contracts.gen";
import { requestFeishuCode } from "@/lib/feishu-inapp";
import { useLegal, useLoginProviders, useSignupStatus } from "@/lib/hooks";
import { pickAutoLogin, withoutHint } from "@/lib/login-hint";
import { NEXT_KEY, safeNext } from "@/lib/safe-next";
import { readSsoReturn } from "@/lib/sso-return";
import "./login.css";

const rise = (index: number) => ({ "--i": index }) as CSSProperties;
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;





function takeNext(): string {
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(NEXT_KEY);
    sessionStorage.removeItem(NEXT_KEY);
  } catch {

  }
  return (
    safeNext(new URLSearchParams(window.location.search).get("next")) ?? safeNext(stored) ?? "/"
  );
}

export default function LoginPage() {
  const { locale: uiLocale } = useLocale();

  const router = useRouter();
  const client = useQueryClient();
  const { data: providers, isLoading, isError } = useLoginProviders();

  const signupOpen = useSignupStatus().data?.enabled === true;
  const legalDocs = useLegal().data?.docs ?? [];
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);

  const [done, setDone] = useState(false);
  const [loginError, setLoginError] = useState<ApiError | "network" | null>(null);

  const [ssoDetail, setSsoDetail] = useState("");
  const [errorCount, setErrorCount] = useState(0);
  const submitting = useRef(false);

  const [autoLogin, setAutoLogin] = useState<string | null>(null);
  const autoTried = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const invalidCredentials = loginError instanceof ApiError && loginError.status === 401;
  const errorMessage =
    loginError instanceof ApiError && loginError.messageKey
      ? loginError.message
      : loginError instanceof ApiError && loginError.status === 401
        ? translate("host:loginInvalidCredentials")
        : loginError instanceof ApiError && loginError.status === 403
          ? translate("host:loginAccountUnavailable")
          : translate("host:loginRequestFailed");


  const filled = (username.trim() ? 1 : 0) + (password ? 1 : 0);
  const stage = (busy || done ? 3 : filled) as 0 | 1 | 2 | 3;
  const stageLabels = [
    translate("host:m_f3b392459761"),
    translate("host:m_590a4e600ccb"),
    translate("host:m_2e81b3dff580"),
  ];

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setLoginError(null);
    setSsoDetail("");
    try {
      const form = new FormData();
      form.append("username", username.trim());
      form.append("password", password);

      const pair = await api.request<TokenPair>("/auth/password", {
        method: "POST",
        body: form,
        raw: true,
      });
      tokens.save(pair.access_token, pair.refresh_token);

      client.clear();
      setPassword("");
      setDone(true);

      if (!prefersReducedMotion()) await new Promise((resolve) => setTimeout(resolve, 420));
      router.replace(takeNext());
    } catch (error) {
      setLoginError(error instanceof ApiError ? error : "network");
      setErrorCount((count) => count + 1);

      if (!prefersReducedMotion())
        formRef.current?.animate(
          [0, -7, 6, -4, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
          { duration: 420, easing: "ease-out" },
        );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }



  useEffect(() => {
    if (typeof window === "undefined") return;
    const back = readSsoReturn(window.location.hash);
    if (!back) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    if (back.kind === "tokens") {
      tokens.save(back.access, back.refresh);
      client.clear();
      if (back.linked) toast.success(translate("host:ssoLinked"));
      router.replace(takeNext());
    } else if (back.flow === "link" && tokens.access) {

      toast.error(translate("host:ssoLinkFailed"), {
        description: back.message,
        duration: 15000,
        action: back.detail
          ? {
              label: translate("host:ssoCopyDetail"),
              onClick: () => void navigator.clipboard?.writeText(back.detail),
            }
          : undefined,
      });
      router.replace(takeNext());
    } else {
      setLoginError(new ApiError("SSO_FAILED", back.message, 400, null, "sso"));
      setSsoDetail(back.detail);
      setErrorCount((count) => count + 1);
    }
  }, [client, router]);



  useEffect(() => {
    if (autoTried.current || !providers) return;
    const auto = pickAutoLogin({
      search: window.location.search,
      hash: window.location.hash,
      userAgent: navigator.userAgent,
      providers,
      scope: window as unknown as Record<string, unknown>,
    });
    if (!auto) return;
    autoTried.current = true;
    setAutoLogin(auto.provider.display_name);
    if (auto.kind === "redirect") {


      const next = safeNext(new URLSearchParams(window.location.search).get("next"));
      if (next) {
        try {
          sessionStorage.setItem(NEXT_KEY, next);
        } catch {

        }
      }

      window.history.replaceState(
        null,
        "",
        window.location.pathname + withoutHint(window.location.search),
      );
      window.location.href = `${API_BASE}/auth/login/${encodeURIComponent(auto.provider.id)}`;
      return;
    }
    void (async () => {
      const code = await requestFeishuCode(auto.provider.client_id ?? "");
      if (!code) {
        setAutoLogin(null);
        return;
      }
      try {
        const pair = await api.request<TokenPair>(
          `/auth/code/${encodeURIComponent(auto.provider.id)}`,
          { method: "POST", body: { code }, raw: true },
        );
        tokens.save(pair.access_token, pair.refresh_token);
        client.clear();
        router.replace(takeNext());
      } catch (error) {

        setLoginError(
          error instanceof ApiError
            ? new ApiError("SSO_FAILED", error.message, 400, null, "sso")
            : "network",
        );
        setErrorCount((count) => count + 1);
        setAutoLogin(null);
      }
    })();
  }, [providers, client, router]);


  useEffect(() => {
    const next = safeNext(new URLSearchParams(window.location.search).get("next"));
    if (!next) return;
    try {
      sessionStorage.setItem(NEXT_KEY, next);
    } catch {

    }
  }, []);

  return (
    <main
      data-stage={stage}
      className="grid min-h-svh grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:grid-rows-1"
    >
      <aside className="login-art flex min-h-[15.5rem] flex-col justify-between p-6 sm:min-h-[19rem] lg:min-h-svh lg:p-12">
        <CombArt stage={stage} snag={errorCount} className="login-canvas" />
        <div className="login-rise flex items-center gap-3" style={rise(0)}>
          <BrandMark size={36} className="text-white" />
          <p className="text-base font-semibold text-white/95">
            {translate("host:m_c0a6a1292900")}
          </p>
        </div>
        <div>
          <p className="login-statement login-rise" style={rise(1)}>
            {translate("host:m_5729577e34db")}
            <br />
            <span className="login-statement-accent">
              {translate("host:m_f4b5dd8c2bc0")}
              <span className="login-comb" aria-hidden />
            </span>
          </p>
          <p
            className="login-tagline login-rise mt-5 hidden max-w-md text-sm leading-relaxed text-white/70 sm:block"
            style={rise(2)}
          >
            {translate("host:m_eed840114d85")}
          </p>
          <ol className="login-pipeline login-rise mt-9 hidden lg:flex" aria-hidden style={rise(3)}>
            {stageLabels.map((label, index) => (
              <li key={label} data-on={stage > index}>
                {label}
              </li>
            ))}
          </ol>
        </div>
      </aside>

      <section className="login-surface relative flex flex-col p-6 lg:p-10">
        <div className="flex items-center justify-end gap-1">
          <LanguageSwitcher compact />
          <AppearanceSettings triggerClassName="w-auto" />
        </div>
        <div className="mx-auto w-full max-w-sm pt-10 pb-10 lg:pt-[clamp(3rem,17svh,9rem)]">
          <h1 className="page-heading-xl login-rise" style={rise(1)}>
            {translate("host:m_1e2df9c3075a")}
          </h1>
          <p className="text-muted-foreground login-rise mt-2 mb-8" style={rise(2)}>
            {translate("host:loginDescription")}
          </p>

          {autoLogin !== null && (
            <p
              role="status"
              className="text-muted-foreground animate-in fade-in-0 mb-6 flex items-center gap-2 text-sm"
            >
              <Spinner aria-hidden />
              {translate("host:m_9b803a7e9685", { v0: autoLogin })}
            </p>
          )}
          <form
            ref={formRef}
            onSubmit={signIn}
            aria-label={translate("host:loginPasswordSignIn")}
            aria-busy={busy}
          >
            <FieldGroup>
              <Field
                data-invalid={invalidCredentials}
                data-disabled={busy}
                className="login-rise"
                style={rise(3)}
              >
                <FieldLabel htmlFor="login-username">{translate("host:loginUsername")}</FieldLabel>
                <Input
                  id="login-username"
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  maxLength={320}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={busy}
                  aria-invalid={invalidCredentials}
                  aria-describedby={loginError ? "password-login-error" : undefined}
                  className="h-11 text-base"
                />
              </Field>
              <Field
                data-invalid={invalidCredentials}
                data-disabled={busy}
                className="login-rise"
                style={rise(4)}
              >
                <FieldLabel htmlFor="login-password">{translate("host:loginPassword")}</FieldLabel>
                <div className="relative">
                  <Input
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    maxLength={200}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    onKeyDown={(event) => setCapsLock(event.getModifierState("CapsLock"))}
                    onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
                    onBlur={() => setCapsLock(false)}
                    disabled={busy}
                    aria-invalid={invalidCredentials}
                    aria-describedby={
                      [loginError ? "password-login-error" : "", capsLock ? "login-caps-lock" : ""]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    className="h-11 pr-11 text-base"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground absolute top-1/2 right-1.5 -translate-y-1/2"
                    aria-label={translate(
                      showPassword ? "host:m_dd1d07bd9ceb" : "host:m_ffe21a671190",
                    )}
                    aria-pressed={showPassword}
                    disabled={busy}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                  </Button>
                </div>
                <div aria-live="polite">
                  {capsLock && (
                    <p
                      id="login-caps-lock"
                      className="text-warning-foreground animate-in fade-in-0 flex items-center gap-1.5 text-xs"
                    >
                      <TriangleAlert className="size-3.5" aria-hidden />
                      {translate("host:m_5cebbb28ddff")}
                    </p>
                  )}
                </div>
              </Field>
              {loginError && (
                <Alert
                  key={errorCount}
                  id="password-login-error"
                  variant="destructive"
                  className="animate-in fade-in-0 slide-in-from-top-1"
                >
                  <AlertTitle>{translate("host:loginFailed")}</AlertTitle>
                  <AlertDescription className="flex flex-col items-start gap-2">
                    <p>{errorMessage}</p>
                    {ssoDetail ? (
                      <CopyForAdmin text={ssoDetail} label={translate("host:ssoCopyDetail")} />
                    ) : null}
                  </AlertDescription>
                </Alert>
              )}
              <Field className="login-rise" style={rise(5)}>
                <Button
                  type="submit"
                  size="lg"
                  className="group h-11 w-full text-base"
                  disabled={busy || autoLogin !== null || !username.trim() || !password}
                >
                  {busy && <Spinner data-icon="inline-start" aria-hidden />}
                  {translate(busy ? "host:loginSubmitting" : "host:loginSubmit")}
                  {!busy && (
                    <ArrowRight
                      data-icon="inline-end"
                      aria-hidden
                      className="transition-transform duration-200 group-hover:translate-x-0.5"
                    />
                  )}
                </Button>
              </Field>
            </FieldGroup>
          </form>

          {signupOpen && (
            <p className="text-muted-foreground mt-6 text-sm">
              {translate("host:m_23e526538b99")}{" "}
              <Link href="/signup" className="text-foreground underline underline-offset-4">
                {translate("host:m_c4fb62202bad")}
              </Link>
            </p>
          )}

          {legalDocs.length > 0 && (
            <p className="text-muted-foreground mt-6 text-sm">
              <LegalLinks docs={legalDocs} />
            </p>
          )}

          {(isLoading || isError || (providers ?? []).length > 0) && (
            <div className="login-rise mt-8 flex flex-col gap-3" style={rise(6)}>
              <FieldSeparator>{translate("host:loginWithSso")}</FieldSeparator>
              {isLoading ? (
                <>
                  <Skeleton className="h-11 w-full" />
                  <Skeleton className="h-11 w-full" />
                </>
              ) : isError ? (
                <Alert variant="destructive">
                  <AlertTitle>{translate("host:m_4648a1a46535")}</AlertTitle>
                  <AlertDescription>{translate("host:m_6de85fe0adf7")}</AlertDescription>
                </Alert>
              ) : (
                (providers ?? []).map((provider) => (
                  <Button
                    key={provider.id}
                    type="button"
                    variant="outline"
                    disabled={busy || autoLogin !== null}
                    className="h-11 w-full justify-start gap-2.5 px-4 text-[0.95rem]"
                    onClick={() => {
                      window.location.href = `${API_BASE}/auth/login/${provider.id}`;
                    }}
                  >
                    <ProviderIcon icon={provider.icon} />
                    {translate("host:m_04e45efb3be8")} {provider.display_name}{" "}
                    {translate("host:m_1e2df9c3075a")}{" "}
                  </Button>
                ))
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
