"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { nodeGroupLabel } from "@/lib/flow-types";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import {
  Copy,
  CopyPlus,
  HelpCircle,
  Info,
  Replace,
  SquareChevronRight,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";

import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import {
  isBoundary,
  NODE_GROUPS,
  NODE_ICONS,
  NODE_META,
  nodesInGroup,
  type NodeKind,
} from "@/lib/flow-types";

export interface NodeMenuHandlers {
  onRunUntil: (id: string) => void;
  onDebugNode: (id: string) => void;
  onDuplicate: (id: string) => void;
  onCopy: (id: string) => void;
  onChangeKind: (id: string, kind: NodeKind) => void;
  onDelete: (id: string) => void;
  onHelp: (id: string) => void;
  onInfo: (id: string) => void;
  busy: boolean;
  canRun?: boolean;
}

interface Entry {
  key: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;

  gap?: boolean;
}

function entries(id: string, kind: NodeKind, h: NodeMenuHandlers): Entry[] {
  const boundary = isBoundary(kind);
  return [
    {
      key: "until",
      label: translate("host:m_34b2db9152dc"),
      icon: SquareChevronRight,
      run: () => h.onRunUntil(id),
      disabled: h.canRun === false || h.busy || boundary,
    },
    {
      key: "debug",
      label: translate("host:m_8f2550f55d58"),
      icon: Zap,
      run: () => h.onDebugNode(id),
      disabled: h.canRun === false || h.busy || boundary,
    },
    {
      key: "duplicate",
      label: translate("host:m_f6825f1e73a1"),
      icon: CopyPlus,
      run: () => h.onDuplicate(id),
      disabled: boundary,
      gap: true,
    },
    { key: "copy", label: translate("host:m_4f175ffb81e1"), icon: Copy, run: () => h.onCopy(id) },
    {
      key: "help",
      label: translate("host:m_8914957fc91d"),
      icon: HelpCircle,
      run: () => h.onHelp(id),
      gap: true,
    },
    { key: "info", label: translate("host:m_7f09c51b8909"), icon: Info, run: () => h.onInfo(id) },
    {
      key: "delete",
      label: translate("host:m_685e2d0bf82f"),
      icon: Trash2,
      run: () => h.onDelete(id),
      disabled: boundary,
      danger: true,
      gap: true,
    },
  ];
}








export function NodeMenu({
  id,
  kind,
  handlers,
  variant,
}: {
  id: string;
  kind: NodeKind;
  handlers: NodeMenuHandlers;
  variant: "dropdown" | "context";
}) {
  const { locale: uiLocale } = useLocale();

  const items = entries(id, kind, handlers);
  const boundary = isBoundary(kind);

  if (variant === "context") {
    return (
      <ContextMenuContent className="w-52">
        <ContextMenuLabel className="text-muted-foreground text-xs">
          {localizedRecordField(NODE_META[kind], "label", uiLocale)}
        </ContextMenuLabel>
        <ContextMenuSeparator />
        {items.map((item) => (
          <div key={item.key} className="contents">
            {item.gap ? <ContextMenuSeparator /> : null}
            <ContextMenuItem
              variant={item.danger ? "destructive" : "default"}
              disabled={item.disabled}
              onSelect={item.run}
            >
              <item.icon />
              {localizedRecordField(item, "label", uiLocale)}
            </ContextMenuItem>
            {item.key === "copy" && !boundary ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <Replace /> {translate("host:m_d2ca42d4145b")}{" "}
                </ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-48">
                  <KindItems
                    current={kind}
                    onPick={(next) => handlers.onChangeKind(id, next)}
                    Item={ContextMenuItem}
                    Label={ContextMenuLabel}
                  />
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : null}
          </div>
        ))}
      </ContextMenuContent>
    );
  }

  return (
    <DropdownMenuContent align="end" className="w-52">
      <DropdownMenuLabel className="text-muted-foreground text-xs">
        {localizedRecordField(NODE_META[kind], "label", uiLocale)}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {items.map((item) => (
        <div key={item.key} className="contents">
          {item.gap ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem
            variant={item.danger ? "destructive" : "default"}
            disabled={item.disabled}
            onSelect={item.run}
          >
            <item.icon />
            {localizedRecordField(item, "label", uiLocale)}
          </DropdownMenuItem>
          {item.key === "copy" && !boundary ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Replace /> {translate("host:m_d2ca42d4145b")}{" "}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-48">
                <KindItems
                  current={kind}
                  onPick={(next) => handlers.onChangeKind(id, next)}
                  Item={DropdownMenuItem}
                  Label={DropdownMenuLabel}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
        </div>
      ))}
    </DropdownMenuContent>
  );
}


function KindItems({
  current,
  onPick,
  Item,
  Label,
}: {
  current: NodeKind;
  onPick: (kind: NodeKind) => void;
  Item: React.ComponentType<{
    children: React.ReactNode;
    disabled?: boolean;
    onSelect: () => void;
  }>;
  Label: React.ComponentType<{ children: React.ReactNode; className?: string }>;
}) {
  const { locale: uiLocale } = useLocale();

  return (
    <>
      {NODE_GROUPS.map((group) => (
        <div key={group} className="contents">
          <Label className="text-muted-foreground text-xs">{nodeGroupLabel(group)}</Label>
          {nodesInGroup(group).map((kind) => {
            const Icon = NODE_ICONS[kind];
            return (
              <Item key={kind} disabled={kind === current} onSelect={() => onPick(kind)}>
                <Icon />
                {localizedRecordField(NODE_META[kind], "label", uiLocale)}
              </Item>
            );
          })}
        </div>
      ))}
    </>
  );
}
