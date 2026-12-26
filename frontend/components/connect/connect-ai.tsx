"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { BookOpen, ChevronDown, ExternalLink, KeyRound, Settings2 } from "lucide-react";
import { Download } from "@/components/icons/animated";

import { Snippet } from "@/components/model-access/model-access";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { PageHeader } from "@/components/page-header";
import { OAuthAppsCard } from "@/components/settings/oauth-apps-card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import {
  AI_CLIENT_KINDS,
  clientOf,
  clientTitle,
  downloadPackage,
  guideFor,
  packageOf,
  snippetLabel,
  snippetOf,
  useAiClients,
  type AiClientKind,
  type Step,
} from "@/lib/ai-clients";
import { newMcpTokenHref, oauthSwitchHref } from "@/lib/connect-ai";
import type { AiClientsInfo } from "@/lib/contracts.gen";
import { docUrl } from "@/lib/docs";
import { useWhoAmI } from "@/lib/hooks";
import { cn } from "@/lib/utils";






export function ConnectAi() {
  useLocale();
  usePageTabTitle(translate("host:m_feff78e9f545"));
  const query = useAiClients();
  const admin = useWhoAmI().data?.role === "admin";
  const info = query.data;

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-slot="connect-ai">
      <PageHeader
        title={translate("host:m_feff78e9f545")}
        description={translate("host:m_23c5339331d1")}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={docUrl("access/ai-tools")}>
              <BookOpen /> {translate("host:m_8e7d7fbf7d65")}
            </Link>
          </Button>
        }
      />
      {query.isPending ? <Skeleton className="h-64 w-full" /> : null}
      {query.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{query.error.message}</AlertDescription>
        </Alert>
      ) : null}
      {info ? (
        <>
          <Prerequisites info={info} admin={admin} />
          <Tabs defaultValue={AI_CLIENT_KINDS[0]}>
            <TabsList className="max-w-full overflow-x-auto">
              {AI_CLIENT_KINDS.map((kind) => (
                <TabsTrigger key={kind} value={kind}>
                  {clientTitle(kind)}
                </TabsTrigger>
              ))}
            </TabsList>
            {AI_CLIENT_KINDS.map((kind) => (
              <TabsContent key={kind} value={kind} className="pt-3" data-slot={`connect-${kind}`}>
                <ClientGuide info={info} kind={kind} />
              </TabsContent>
            ))}
          </Tabs>
        </>
      ) : null}
      <OAuthAppsCard />
    </div>
  );
}


function Prerequisites({ info, admin }: { info: AiClientsInfo; admin: boolean }) {
  return (
    <>
      {!info.base_url_configured ? (
        <Alert>
          <AlertDescription>
            {translate("host:m_3e0e09d11b77", { v0: info.base_url })}
          </AlertDescription>
        </Alert>
      ) : null}
      {!info.oauth_enabled ? (
        <Alert data-slot="connect-needs-admin">
          <AlertTitle>{translate("host:m_a198b713c682")}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{translate("host:m_bc90503d806a")}</p>
            {admin ? (
              <Button asChild size="sm" variant="outline">
                <Link href={oauthSwitchHref()}>
                  <Settings2 /> {translate("host:m_6c6704396ffb")}
                </Link>
              </Button>
            ) : (
              <p>{translate("host:m_e62e979294a0")}</p>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}

function ClientGuide({ info, kind }: { info: AiClientsInfo; kind: AiClientKind }) {
  const guide = guideFor(kind, info.base_url, info.mcp_url);
  return (
    <div className="space-y-4">
      {guide.site ? <OpenSite href={guide.site.href} label={guide.site.label()} /> : null}
      {guide.note ? (
        <Alert>
          <AlertDescription>{guide.note()}</AlertDescription>
        </Alert>
      ) : null}
      {guide.manual && guide.views ? (

        <Tabs defaultValue="main" className="gap-4">
          <TabsList variant="line">
            <TabsTrigger value="main">{guide.views.main()}</TabsTrigger>
            <TabsTrigger value="manual">{guide.views.manual()}</TabsTrigger>
          </TabsList>
          <TabsContent value="main" className="space-y-4" data-slot="connect-main">
            <p className="text-muted-foreground text-sm">{guide.views.mainIntro()}</p>
            <Steps info={info} kind={kind} steps={guide.main} />
          </TabsContent>
          <TabsContent value="manual" className="space-y-4" data-slot="connect-manual">
            <p className="text-muted-foreground text-sm">{guide.views.manualIntro()}</p>
            <Steps info={info} kind={kind} steps={guide.manual} />
          </TabsContent>
        </Tabs>
      ) : (
        <Steps info={info} kind={kind} steps={guide.main} />
      )}
      {guide.token.length ? (

        <Fold title={translate("host:m_1ac0e52fe820")} slot="connect-token">
          <Steps info={info} kind={kind} steps={guide.token} muted />
        </Fold>
      ) : null}
    </div>
  );
}

function Fold({
  title,
  slot,
  children,
}: {
  title: string;
  slot: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border" data-slot={slot}>
      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground flex w-full items-center justify-between px-4 py-3 text-left text-sm">
        {title}
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t px-4 py-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function Steps({
  info,
  kind,
  steps,
  muted,
}: {
  info: AiClientsInfo;
  kind: AiClientKind;
  steps: Step[];
  muted?: boolean;
}) {
  const entry = clientOf(info, kind);
  return (
    <ol className="space-y-5">
      {steps.map((step, index) => (
        <li key={index} className="flex gap-3">
          <span
            className={cn(
              "figure flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium",
              muted ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
            )}
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-2 text-sm leading-relaxed">
            {step.map((block, b) => (
              <div key={b} className="space-y-2">
                <p className={cn(b > 0 && "text-muted-foreground")}>{block.text()}</p>
                {block.login && !info.oauth_enabled ? (
                  <p className="text-muted-foreground">{translate("host:m_dc2518de227c")}</p>
                ) : null}
                {block.download ? <DownloadButton info={info} kind={kind} /> : null}
                {block.token ? <TokenButton /> : null}
                {(block.snippets ?? []).map((key) => {
                  const snippet = snippetOf(entry, key);
                  return snippet ? (
                    <Snippet key={key} label={snippetLabel(key)} code={snippet.value} />
                  ) : null;
                })}
                {(block.code ?? []).map((c) => (
                  <Snippet key={c.value} label={c.label()} code={c.value} />
                ))}
                {block.shots?.length ? (
                  <div
                    className={cn(
                      "grid gap-2",
                      block.shots.length > 1 ? "max-w-2xl sm:grid-cols-2" : "",
                    )}
                  >
                    {block.shots.map((shot) => (

                      <a key={shot.src} href={shot.src} target="_blank" rel="noreferrer">
                        <img
                          src={shot.src}
                          alt={shot.alt()}
                          loading="lazy"
                          className={cn(
                            "w-full rounded-lg border shadow-sm",
                            shot.wide ? "max-w-2xl" : block.shots!.length > 1 ? "" : "max-w-md",
                          )}
                        />
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}

function DownloadButton({ info, kind }: { info: AiClientsInfo; kind: AiClientKind }) {
  const filename = packageOf(clientOf(info, kind));
  const [busy, setBusy] = useState(false);
  if (!filename) return null;
  const onDownload = async () => {
    setBusy(true);
    try {

      await downloadPackage(kind, filename);
    } catch (error) {
      toast.error(translate("host:m_618b2184264c"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={busy} onClick={() => void onDownload()}>
        {busy ? <Spinner /> : <Download />} {translate("host:m_5259486e4c4d")}
      </Button>
      <span className="figure text-muted-foreground truncate text-xs">
        {translate("host:m_d9f279255768", { v0: info.base_url })} ·{" "}
        {translate("host:m_76bdcb54fe1e", { v0: info.version })}
      </span>
    </div>
  );
}

function TokenButton() {
  return (
    <Button asChild size="sm" variant="outline">
      <Link href={newMcpTokenHref()}>
        <KeyRound /> {translate("host:m_f4f9f5f9f504")}
      </Link>
    </Button>
  );
}

function OpenSite({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-primary inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
    >
      {label} <ExternalLink className="size-3.5" />
    </a>
  );
}
