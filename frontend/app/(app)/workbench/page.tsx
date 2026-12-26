"use client";

import Link from "next/link";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";

import {
  AttentionPanel,
  attentionItems,
  ModelsPanel,
  OpenedPanel,
  ReportsPanel,
  RunsPanel,
  StatStrip,
  usePublishedModels,
  useAdminOverview,
  useRecentFiles,
  type Stat,
} from "@/components/home/workbench-panels";
import { NoTeamSpaceNotice } from "@/components/home/no-team-space-notice";
import { usePageTabs } from "@/components/page-tabs-provider";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { useWhoAmI } from "@/lib/hooks";
import { HOME_PATH } from "@/lib/page-tabs";



let introPlayed = false;

const greetingFor = (hour: number) =>
  hour < 5
    ? translate("host:m_659983ea3282")
    : hour < 12
      ? translate("host:m_3cc2e31eb28e")
      : hour < 18
        ? translate("host:m_552594ef8057")
        : translate("host:m_d8e9a7fa2086");


function Spark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 48 48"
      className={className}
      fill="none"
      stroke="var(--pink, #f5c0c0)"
      strokeWidth="2.2"
      strokeLinecap="square"
    >
      <path d="M24 4v10M24 34v10M4 24h10M34 24h10M10 10l7 7M31 31l7 7M38 10l-7 7M17 31l-7 7" />
    </svg>
  );
}

export default function UserWorkbenchPage() {
  const { locale } = useLocale();
  const { tabs } = usePageTabs();
  const { data } = useWhoAmI();
  const isAdmin = data?.role === "admin";
  const name = data?.display_name || data?.actor_id;
  const opened = tabs.filter((tab) => tab.path !== HOME_PATH);

  const models = usePublishedModels();
  const files = useRecentFiles();
  const { runs, datasets, workflows, nameOf } = useAdminOverview(isAdmin);

  const [animate] = useState(() => !introPlayed);
  useEffect(() => {
    introPlayed = true;
  }, []);



  const [now, setNow] = useState<Date | null>(null);
  const [modifier, setModifier] = useState<string | null>(null);
  useEffect(() => {
    setNow(new Date());
    setModifier(/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl");
  }, []);
  const greeting = now ? greetingFor(now.getHours()) : translate("host:m_cb1d97794707");
  const dateLabel = now
    ? new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", weekday: "long" }).format(
        now,
      )
    : " ";

  const attention = isAdmin ? attentionItems(runs.data, workflows.data, nameOf) : [];
  const attentionReady = !runs.isPending && !workflows.isPending;

  const modelCount = models.data?.length ?? 0;

  const lede =
    modelCount > 0 && attention.length > 0
      ? translate("host:m_6d59521c1fd9", {
          v0: modelCount,
          v1: attention.length,
        })
      : modelCount > 0
        ? translate("host:m_eace4b91eb25", { v0: modelCount })
        : attention.length > 0
          ? translate("host:m_204e4258bc58", { v0: attention.length })
          : translate("host:m_841d89798534");

  const measures = (models.data ?? []).reduce(
    (n, m) => n + m.members.reduce((k, v) => k + v.measures.length, 0),
    0,
  );
  const dimensions = (models.data ?? []).reduce(
    (n, m) => n + m.members.reduce((k, v) => k + v.dimensions.length, 0),
    0,
  );
  const published = files.data?.files.filter((f) => f.published_version).length ?? 0;
  const failedFlows = (workflows.data ?? []).filter((w) => w.last_run_status === "failed").length;
  const enabledSets = (datasets.data ?? []).filter((d) => d.enabled !== false).length;

  const stats: Stat[] = [
    {
      key: "models",
      label: translate("host:m_194fda9b716d"),
      value: models.isPending ? "—" : String(modelCount),
      hint: models.isPending
        ? ""
        : translate("host:m_1786009ed43b", { v0: measures, v1: dimensions }),
      href: "/explore",
    },
    {
      key: "reports",
      label: translate("host:m_d6acac1c33a3"),
      value: files.data ? `${files.data.files.length}${files.data.more ? "+" : ""}` : "—",
      hint: files.data
        ? translate("host:m_e47664e32b0b", {
            v0: published,
            v1: files.data.files.length - published,
          })
        : files.isError
          ? translate("host:m_b3168fd7bfe4")
          : "",
      href: "/reports",
    },
    ...(isAdmin
      ? [
          {
            key: "datasets",
            label: translate("host:m_bc51fb4e2e35"),
            value: datasets.data ? String(datasets.data.length) : "—",
            hint: datasets.data ? translate("host:m_41f558d90cfc", { v0: enabledSets }) : "",
            href: "/data-factory",
          },
          {
            key: "flows",
            label: translate("host:m_c71d0bca46eb"),
            value: workflows.data ? String(workflows.data.length) : "—",
            hint: workflows.data ? (
              failedFlows > 0 ? (
                <span className="text-destructive font-medium">
                  {translate("host:m_574b43efc984", { v0: failedFlows })}
                </span>
              ) : (
                translate("host:m_f5165aa4e69f")
              )
            ) : (
              ""
            ),
            href: "/workflows",
          },
        ]
      : []),
  ];

  const rise = (index: number) => ({ "--i": index }) as React.CSSProperties;

  return (

    <div className="minimal-paper -m-4 flex-1 p-4 md:-m-6 md:p-6 lg:-m-8 lg:p-8">
      <main
        data-intro={animate ? "play" : undefined}
        className="mx-auto flex w-full max-w-6xl flex-col gap-8"
      >
        <header
          className="home-hero home-rise grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-end"
          style={rise(0)}
        >
          <div className="relative min-w-0 pt-2">
            <p className="minimal-label mb-5">{dateLabel}</p>
            <h1>
              {name ? (
                <>
                  <span className="home-title-serif">
                    {translate("host:m_2aad40d8e847", { v0: greeting })}
                  </span>
                  <span className="home-title-sans">{name}</span>
                </>
              ) : (
                <span className="home-title-serif">{greeting}</span>
              )}
            </h1>
            <Spark className="home-spark absolute top-0 right-2 hidden size-10 sm:block lg:right-auto lg:left-[min(100%,26rem)]" />
          </div>
          <div className="flex min-w-0 flex-col gap-5 lg:pb-1">
            <p className="max-w-[30rem] text-[1.0625rem] leading-relaxed text-(--ink-2,var(--foreground))">
              {lede}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
              <Link href="/explore" className="minimal-cta minimal-handles">
                {translate("host:m_590a4e600ccb")}
              </Link>
              <Link href="/reports" className="minimal-cta minimal-cta--plain">
                {translate("host:m_d10bcf105100")}
              </Link>
              {isAdmin ? (
                <>
                  <Link
                    href="/data-factory"
                    className="px-2 text-sm text-(--ink-2,var(--foreground)) underline-offset-4 hover:underline"
                  >
                    {translate("host:m_9b08ce0032da")}
                  </Link>
                  <Link
                    href="/workflows"
                    className="px-2 text-sm text-(--ink-2,var(--foreground)) underline-offset-4 hover:underline"
                  >
                    {translate("host:m_c71d0bca46eb")}
                  </Link>
                </>
              ) : null}
            </div>
          </div>
        </header>
        <NoTeamSpaceNotice />

        <button
          type="button"
          className="minimal-prompt home-rise"
          style={rise(1)}
          onClick={() => window.dispatchEvent(new Event("shuzi:command-palette"))}
        >
          <Search className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{translate("host:m_76d9cdf99719")}</span>
          {modifier ? (
            <kbd className="border-border bg-muted text-muted-foreground rounded-[4px] border px-1.5 font-sans text-[11px] leading-5">
              {modifier} K
            </kbd>
          ) : null}
        </button>

        <div className="home-rise" style={rise(2)}>
          <StatStrip stats={stats} />
        </div>

        {isAdmin ? (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <div className="home-rise flex min-w-0 flex-col gap-6" style={rise(3)}>
              <ModelsPanel />
              <ReportsPanel />
            </div>
            <div className="home-rise flex min-w-0 flex-col gap-6" style={rise(4)}>
              <RunsPanel runs={runs} nameOf={nameOf} />
              <AttentionPanel items={attention} ready={attentionReady} />
              <OpenedPanel tabs={opened} />
            </div>
          </div>
        ) : (

          <div className="home-rise flex flex-col gap-6" style={rise(3)}>
            <div className="grid items-start gap-6 md:grid-cols-2">
              <ModelsPanel />
              <ReportsPanel />
            </div>
            <OpenedPanel tabs={opened} />
          </div>
        )}
      </main>
    </div>
  );
}
