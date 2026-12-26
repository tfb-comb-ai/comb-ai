"use client";

import { Fragment, useEffect, useRef } from "react";
import Link from "next/link";
import { useLocale } from "@/i18n/provider";
import { useSpace } from "@/components/space-provider";
import { usePageTabs } from "@/components/page-tabs-provider";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { useGovernance } from "@/lib/authorization-hooks";
import { findNav } from "@/lib/nav";
import { tabIdentity, displayTabLabel } from "@/lib/page-tabs";
import { buildPageBreadcrumbs } from "@/lib/page-breadcrumbs";
import { cn } from "@/lib/utils";


export function PageBreadcrumbs({ className }: { className?: string }) {
  const { t } = useLocale();
  const { current } = useSpace();
  const { activePath, tabs } = usePageTabs();
  const resources = useGovernance(current?.id ?? "", "resources", !!current);
  const active = tabs.find((tab) => tabIdentity(tab.path) === tabIdentity(activePath));
  const pathname = activePath.split("?")[0];
  const navigation = findNav(pathname)?.item;
  const items = buildPageBreadcrumbs({
    path: activePath,
    home: t("host:m_f9e02d3c13aa"),
    space: current?.name,
    section: navigation?.label ?? pathname,
    sectionHref: navigation?.href ?? pathname,
    title: active ? displayTabLabel(active) : (navigation?.label ?? pathname),
    resources: resources.data?.items ?? [],
  });
  const currentItem = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    currentItem.current?.scrollIntoView({ inline: "end", block: "nearest" });
  }, [activePath, resources.data]);
  return (
    <Breadcrumb
      aria-label={t("host:pageBreadcrumbNavigation")}
      data-testid="page-breadcrumbs"
      data-page-navigation="current"
      className={cn("flex h-full min-w-0 flex-1 items-center overflow-x-auto", className)}
    >
      <BreadcrumbList className="flex-nowrap whitespace-nowrap">
        {items.map((item, index) => (
          <Fragment key={`${index}-${item.href ?? item.label}`}>
            {index > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem>
              {index === items.length - 1 ? (
                <BreadcrumbPage ref={currentItem}>{item.label}</BreadcrumbPage>
              ) : item.href ? (
                <BreadcrumbLink asChild>
                  <Link href={item.href} scroll={false}>
                    {item.label}
                  </Link>
                </BreadcrumbLink>
              ) : (
                <span>{item.label}</span>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
