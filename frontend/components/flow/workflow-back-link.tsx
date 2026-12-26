"use client";

import type { ComponentProps } from "react";
import Link from "next/link";
import { usePageTabs } from "@/components/page-tabs-provider";
import { useSpace } from "@/components/space-provider";
import type { WorkflowSummary } from "@/lib/contracts.gen";
import { workflowLibraryHref } from "@/lib/workflow-folders";

export function WorkflowBackLink({
  workflow,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & { workflow?: WorkflowSummary }) {
  const { current } = useSpace();
  const { switchSpace } = usePageTabs();
  const href = workflowLibraryHref(workflow);
  return (
    <Link
      {...props}
      href={href}
      onClick={(event) => {
        props.onClick?.(event);
        if (
          !event.defaultPrevented &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey &&
          workflow?.space_id &&
          current?.id !== workflow.space_id
        ) {
          event.preventDefault();
          switchSpace(workflow.space_id, href);
        }
      }}
    />
  );
}
