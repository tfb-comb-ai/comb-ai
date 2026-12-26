"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";

import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { usePageTabTitle } from "@/components/page-tabs-provider";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DEFAULT_DOC,
  docContentPath,
  docLocale,
  docUrl,
  findDoc,
  resolveDocHref,
  visibleDocGroups,
} from "@/lib/docs";
import { useWhoAmI } from "@/lib/hooks";
import { buildToc, flattenToc } from "@/lib/markdown/toc";
import { cn } from "@/lib/utils";


const Markdown = dynamic(() => import("@/components/markdown/markdown-view"), {
  ssr: false,
  loading: () => <Skeleton className="h-64 w-full" />,
});

type Heading = { id: string; text: string; level: number };


function useHeadings(text: string | undefined): Heading[] {
  return useMemo(
    () =>
      text
        ? flattenToc(buildToc(text, 3))
            .filter((item) => item.level >= 2)
            .map((item) => ({ id: item.id, text: item.title, level: item.level }))
        : [],
    [text],
  );
}


function DocLink({ href = "", children, ...rest }: React.ComponentProps<"a">) {
  const target = resolveDocHref(href);
  if (target.startsWith("/docs?p="))
    return (
      <Link href={target} {...(rest as object)}>
        {children}
      </Link>
    );
  const external = /^[a-z][a-z\d+.-]*:/i.test(target);
  return (
    <a
      href={target}
      {...rest}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {children}
    </a>
  );
}

export function DocsView() {
  const { locale } = useLocale();
  const params = useSearchParams();
  const requested = params.get("p");
  const admin = useWhoAmI().data?.role === "admin";
  const found = findDoc(requested ?? DEFAULT_DOC, admin);
  const language = docLocale(locale);
  const title = found?.page.title[language];
  usePageTabTitle(title ? `${translate("common:docsTitle")} · ${title}` : undefined);

  const content = useQuery({
    queryKey: ["doc", language, found?.page.slug],
    queryFn: async () => {
      const response = await fetch(docContentPath(found!.page.slug, locale));
      if (!response.ok) throw new Error(String(response.status));
      return response.text();
    },
    enabled: !!found,
    staleTime: Infinity,
  });

  const headings = useHeadings(content.data);

  useEffect(() => {
    if (!headings.length || !window.location.hash) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    const timer = setTimeout(() => document.getElementById(id)?.scrollIntoView(), 50);
    return () => clearTimeout(timer);
  }, [headings]);

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)_13rem]">
      <nav
        aria-label={translate("common:docsTitle")}
        className="lg:sticky lg:top-16 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto"
      >
        <p className="text-foreground mb-3 flex items-center gap-2 text-sm font-semibold">
          <BookOpen className="size-4" />
          {translate("common:docsTitle")}
        </p>
        {visibleDocGroups(admin).map((group) => (
          <div key={group.key} className="mb-4">
            <p className="text-muted-foreground mb-1 px-2 text-xs font-medium tracking-wide">
              {group.title[language]}
            </p>
            <ul className="space-y-0.5">
              {group.pages.map((page) => {
                const active = page.slug === found?.page.slug;
                return (
                  <li key={page.slug}>
                    <Link
                      href={docUrl(page.slug)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "block rounded-md px-2 py-1.5 text-sm transition-colors",
                        active
                          ? "bg-muted text-foreground font-medium"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      {page.title[language]}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="min-w-0">
        {!found ? (
          <div className="py-16 text-center">
            <p className="text-foreground mb-3 text-lg font-medium">
              {translate("common:docsNotFound")}
            </p>
            <Link
              href={docUrl(DEFAULT_DOC)}
              className="text-primary text-sm underline-offset-4 hover:underline"
            >
              {translate("common:docsBackToStart")}
            </Link>
          </div>
        ) : (
          <article>
            <header className="mb-6">
              <p className="text-muted-foreground mb-1 text-xs font-medium">
                {found.group.title[language]}
              </p>
              <h1 className="text-3xl font-semibold tracking-tight">
                {found.page.title[language]}
              </h1>
              <p className="text-muted-foreground mt-2 text-base">
                {found.page.description[language]}
              </p>
              {language !== locale && (
                <p
                  className="bg-muted text-muted-foreground mt-3 rounded-md px-3 py-2 text-sm"
                  role="note"
                >
                  {translate("common:docsEnglishOnly")}
                </p>
              )}
            </header>
            <div>
              {content.isError ? (
                <p className="text-destructive text-sm" role="alert">
                  {translate("common:docsLoadFailed")}
                </p>
              ) : content.data === undefined ? (
                <Skeleton className="h-64 w-full" />
              ) : (
                <Markdown text={content.data} renderLink={(props) => <DocLink {...props} />} />
              )}
            </div>
            <footer className="mt-12 grid gap-3 border-t pt-6 sm:grid-cols-2">
              {found.prev ? (
                <Link
                  href={docUrl(found.prev.slug)}
                  className="hover:bg-muted/60 rounded-lg border px-4 py-3 transition-colors"
                >
                  <span className="text-muted-foreground flex items-center gap-1 text-xs">
                    <ChevronLeft className="size-3.5" />
                    {translate("common:docsPrevious")}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium">
                    {found.prev.title[language]}
                  </span>
                </Link>
              ) : (
                <span />
              )}
              {found.next && (
                <Link
                  href={docUrl(found.next.slug)}
                  className="hover:bg-muted/60 rounded-lg border px-4 py-3 text-right transition-colors sm:col-start-2"
                >
                  <span className="text-muted-foreground flex items-center justify-end gap-1 text-xs">
                    {translate("common:docsNext")}
                    <ChevronRight className="size-3.5" />
                  </span>
                  <span className="mt-0.5 block text-sm font-medium">
                    {found.next.title[language]}
                  </span>
                </Link>
              )}
            </footer>
          </article>
        )}
      </div>

      <aside className="hidden xl:block">
        {headings.length > 0 && (
          <div className="sticky top-16">
            <p className="text-foreground mb-2 text-xs font-semibold">
              {translate("common:docsOnThisPage")}
            </p>
            <ul className="border-border space-y-1.5 border-l text-sm">
              {headings.map((h) => (
                <li key={h.id}>
                  <a
                    href={`#${h.id}`}
                    className={cn(
                      "text-muted-foreground hover:text-foreground block transition-colors",
                      h.level === 3 ? "pl-6" : "pl-3",
                    )}
                  >
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </div>
  );
}
