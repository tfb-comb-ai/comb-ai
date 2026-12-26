"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

import { mentionIcon } from "@/components/assistant/mention-tag";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { localizedRecordField } from "@/i18n/record-text";
import { useLocale } from "@/i18n/provider";
import { api } from "@/lib/api";
import { codeOfInstance } from "@/lib/assistant/context-label";
import { useAttachments } from "@/lib/assistant/hooks";
import {
  buildMentionGroups,
  optionOf,
  type MentionGroup,
  type MentionGroupKey,
  type MentionOption,
} from "@/lib/assistant/mention-options";
import type { Mention } from "@/lib/assistant/mentions";
import { usePublishedForExamples } from "@/lib/assistant/options";
import type { MenuEntry } from "@/lib/assistant/presets";
import { t } from "@/lib/assistant/text";
import type { DatasetCollectionRecord, LibraryPage } from "@/lib/contracts.gen";
import { formatBytes } from "@/lib/download-center";
import { gt } from "@/lib/page-gallery/text";
import type { PageComponent, PageStyle } from "@/lib/page-kit";
import { REPORT_KINDS, reportsPath } from "@/lib/studio/assets";
import { st } from "@/lib/studio/text";
import { cn } from "@/lib/utils";

const GROUP_LABEL: Record<MentionGroupKey, () => string> = {
  recent: () => t.mentionRecent(),
  data: () => t.cardPropsData(),
  reports: () => st.reports(),
  components: () => gt.kindComponent(),
  analyses: () => t.analysisTemplate(),
  styles: () => t.pageStyle(),
  skills: () => t.kindSkill(),
  files: () => st.files(),
};





export function useMentionSources({
  enabled,
  spaceId,
  sessionId,
  styles,
  components,
  analyses,
  skills,
}: {
  enabled: boolean;
  spaceId: string | null | undefined;
  sessionId: string | null;
  styles: PageStyle[];
  components: PageComponent[];

  analyses: { id: string; name: string; description?: string }[];
  skills: MenuEntry[];
}): Partial<Record<Exclude<MentionGroupKey, "recent">, MentionOption[]>> {
  const { locale } = useLocale();
  const published = usePublishedForExamples(enabled);
  const collections = useQuery({
    queryKey: ["dataset-collections"],
    queryFn: () => api.get<DatasetCollectionRecord[]>("/dataset-collections"),
    enabled,
  });
  const pages = useQueries({
    queries: REPORT_KINDS.map((kind) => ({

      queryKey: ["studio-reports", spaceId, kind],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<LibraryPage>(reportsPath(spaceId!, kind), signal),
      enabled: enabled && Boolean(spaceId),
    })),
  });
  const files = useAttachments(enabled ? sessionId : null);
  const inScope = (owner: string | null | undefined) => !owner || owner === spaceId;
  const reportData = pages.map((p) => p.data);
  return useMemo(() => {
    const data: MentionOption[] = [
      ...(published.data ?? [])
        .filter((model) => inScope(model.space_id))
        .flatMap((model) =>
          model.members.map((view) =>
            optionOf(
              {
                kind: "view",
                id: `${model.id}.${view.name}`,
                label: localizedRecordField(view, "title", locale) || view.name,
              },
              { description: localizedRecordField(model, "name", locale) || model.id },
            ),
          ),
        ),
      ...(collections.data ?? [])
        .filter((c) => inScope(c.draft.space_id))
        .map((c) =>
          optionOf({
            kind: "dataset",
            id: codeOfInstance(c.draft.id),
            label: localizedRecordField(c.draft, "name", locale) || c.draft.id,
          }),
        ),
    ];
    const reports = reportData.flatMap((page) =>
      (page?.items ?? []).flatMap((item) =>
        (REPORT_KINDS as readonly string[]).includes(item.kind)
          ? [
              optionOf({
                kind: item.kind as Mention["kind"],
                id: item.id,
                label: localizedRecordField(item, "name", locale) || item.name,
              }),
            ]
          : [],
      ),
    );

    const latest = new Map<string, PageComponent>();
    for (const c of components)
      if ((latest.get(c.id)?.version ?? -1) < c.version) latest.set(c.id, c);
    return {
      data,
      reports,
      components: [...latest.values()].map((c) =>
        optionOf(
          { kind: "component", id: `${c.id}@${c.version}`, label: c.name || c.id },
          { description: c.description },
        ),
      ),
      analyses: analyses.map((a) =>
        optionOf(
          a.id.startsWith("mine:")
            ? { kind: "template", id: a.id.slice(5), label: a.name }
            : { kind: "analysis", id: a.id, label: a.name },
          { description: a.description },
        ),
      ),
      styles: styles.map((s) =>
        optionOf(
          { kind: "style", id: s.id, label: s.name },
          { description: s.description, swatches: s.swatches },
        ),
      ),
      skills: skills
        .filter((s) => s.kind === "skill")
        .map((s) =>
          optionOf({ kind: "skill", id: s.name, label: s.name }, { description: s.description }),
        ),
      files: [
        { key: "action:upload", action: "upload", label: st.uploadFile() },
        ...(files.data ?? []).map((f) =>
          optionOf({ kind: "file", id: f.id, label: f.name }, { description: formatBytes(f.size) }),
        ),
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    published.data,
    collections.data,
    ...reportData,
    files.data,
    components,
    analyses,
    styles,
    skills,
    spaceId,
    locale,
  ]);
}





export function MentionMenu({
  groups,
  active,
  onActive,
  onPick,
}: {
  groups: MentionGroup[];
  active: string | null;
  onActive: (key: string) => void;
  onPick: (option: MentionOption) => void;
}) {
  useLocale();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[data-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  return (
    <Command
      shouldFilter={false}
      value={active ?? ""}
      onValueChange={onActive}
      className="mt-2 h-auto rounded-lg! border shadow-sm"
      data-slot="mention-menu"
      label={t.mention()}
    >
      <CommandList ref={list} className="max-h-64">
        <CommandEmpty className="text-muted-foreground py-3 text-xs">{st.noMatch()}</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup
            key={group.key}
            heading={GROUP_LABEL[group.key]()}
            data-mention-group={group.key}
          >
            {group.options.map((option) => {
              const Icon = option.action ? Upload : mentionIcon(option.mention!);
              return (
                <CommandItem
                  key={option.key}
                  value={option.key}
                  data-mention-option={option.key}
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => onPick(option)}
                  className="gap-2 py-1"
                >
                  <Icon className="text-muted-foreground size-3.5" />
                  {option.swatches?.length ? (
                    <span className="flex shrink-0 -space-x-0.5" aria-hidden>
                      {option.swatches.slice(0, 3).map((color, index) => (
                        <span
                          key={index}
                          className="ring-background size-2.5 rounded-full ring-1"
                          style={{ background: color }}
                        />
                      ))}
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate">{option.label}</span>
                  {option.description || option.mention?.kind === "component" ? (
                    <span
                      className={cn(
                        "text-muted-foreground ml-auto min-w-0 shrink truncate pl-2 text-xs",
                        option.mention?.kind === "component" && "font-mono",
                      )}
                    >
                      {option.mention?.kind === "component"
                        ? option.mention.id
                        : option.description}
                    </span>
                  ) : null}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
      <div className="text-muted-foreground border-t px-2 pt-1.5 pb-0.5 text-[11px]">
        {t.mentionMenuHint()}
      </div>
    </Command>
  );
}

export { buildMentionGroups };
