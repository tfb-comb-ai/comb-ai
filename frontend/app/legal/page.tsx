"use client";

import { translate } from "@/i18n/runtime";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

import { isLegalUrl, legalContent, legalTitle } from "@/components/legal";
import { LanguageSwitcher } from "@/components/language-switcher";
import { MarkdownView } from "@/components/markdown/markdown-view";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale } from "@/i18n/provider";
import { useLegal } from "@/lib/hooks";





function LegalPage() {
  const { locale } = useLocale();
  const kind = useSearchParams().get("doc") === "privacy" ? "privacy" : "terms";
  const legal = useLegal();
  const doc = legal.data?.docs.find((item) => item.kind === kind);
  const content = doc ? legalContent(doc, locale) : "";
  const url = isLegalUrl(content) ? content : "";

  useEffect(() => {
    if (url) window.location.replace(url);
  }, [url]);

  return (
    <main className="flex min-h-svh flex-col p-6">
      <div className="flex justify-end">
        <LanguageSwitcher compact />
      </div>
      <article className="mx-auto w-full max-w-3xl pt-6 pb-16">
        <h1 className="page-heading-xl">{legalTitle(kind)}</h1>
        {legal.isPending ? (
          <Skeleton className="mt-8 h-64 w-full" />
        ) : url ? (
          <p className="mt-8">
            <a href={url} className="underline underline-offset-4">
              {url}
            </a>
          </p>
        ) : content ? (
          <>
            {doc?.version ? (
              <p className="text-muted-foreground mt-2 text-sm">
                {translate("host:m_b6c0bf349599")}
                {doc.version}
              </p>
            ) : null}
            <MarkdownView text={content} className="mt-8" />
          </>
        ) : (
          <p className="text-muted-foreground mt-8">{translate("host:m_7019d8065b32")}</p>
        )}
      </article>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense>
      <LegalPage />
    </Suspense>
  );
}
