"use client";







import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronDown, ChevronRight } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { MessageResponse } from "@/components/ai-elements/message";
import { usePageOpeningNavigation } from "@/components/page-opening-provider";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { api } from "@/lib/api";
import type { SpaceReadme as Readme } from "@/lib/contracts.gen";
import { internalReportHref, readmeCollapsed, setReadmeCollapsed } from "@/lib/space-readme";

export function SpaceReadme({ spaceId }: { spaceId: string }) {
  useLocale();
  const { openPage } = usePageOpeningNavigation();
  const [collapsed, setCollapsed] = useState(() => readmeCollapsed(spaceId));
  const readme = useQuery({
    queryKey: ["space-readme", spaceId],
    queryFn: ({ signal }) =>
      api.get<Readme>(`/spaces/${encodeURIComponent(spaceId)}/code/readme`, signal),
  });
  const content = readme.data?.content.trim();
  if (!content) return null;

  const toggle = () => {
    setReadmeCollapsed(spaceId, !collapsed);
    setCollapsed(!collapsed);
  };
  const components: ComponentProps<typeof MessageResponse>["components"] = {
    a: ({ href, children }) => {
      const internal = internalReportHref(href);
      return internal ? (
        <a
          href={internal}
          onClick={(event) => {
            event.preventDefault();
            openPage(internal);
          }}
        >
          {children}
        </a>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    },
  };

  return (
    <section
      data-slot="space-readme"
      aria-label={translate("host:m_7637a99d226d")}
      className="bg-muted/30 mx-3 mt-3 rounded-md border sm:mx-4"
    >
      <div className="flex items-center gap-2 px-3 py-1.5">
        <BookOpen className="text-muted-foreground size-4 shrink-0" />
        <span className="text-muted-foreground flex-1 text-xs font-medium">
          {translate("host:m_7637a99d226d")}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={!collapsed}
          onClick={toggle}
          className="h-7 gap-1 text-xs"
        >
          {collapsed ? <ChevronRight /> : <ChevronDown />}
          {translate(collapsed ? "host:m_4cad07c5d32a" : "host:m_e77e3a08990b")}
        </Button>
      </div>
      {collapsed ? null : (
        <div className="max-h-80 overflow-auto px-4 pb-3 text-sm">
          <MessageResponse skipHtml components={components}>
            {content}
          </MessageResponse>
        </div>
      )}
    </section>
  );
}
