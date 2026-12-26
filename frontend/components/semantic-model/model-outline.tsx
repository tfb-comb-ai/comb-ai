"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { localizedText } from "@/i18n/localized";

import type { ReactNode } from "react";
import { Copy, CopyPlus, Eye, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { SemanticModelDraft, SemanticModelIssue } from "@/lib/contracts.gen";
import { cubes, objects, type Selection } from "@/lib/semantic-model";
import { t } from "@/lib/model-editor-text";
import { cn } from "@/lib/utils";

import { issuesAt, worstSeverity } from "./issues-badge";

const DOT = {
  error: {
    className: "bg-destructive",
    get label() {
      return translate("host:m_7deaf76d44fa");
    },
  },
  warning: {
    className: "bg-warning",
    get label() {
      return translate("host:m_36fb22fd245a");
    },
  },
  info: {
    className: "bg-muted-foreground/50",
    get label() {
      return translate("host:m_ff8f561ecee9");
    },
  },
};

function Row({
  icon: Icon,
  name,
  title,
  issues,
  active,
  badges,
  source,
  onClick,
}: {
  icon: typeof Eye;
  name: string;
  title?: string;
  issues: SemanticModelIssue[];
  active: boolean;
  badges: string[];

  source?: string;
  onClick: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const worst = worstSeverity(issues);
  const titled = !!title && title !== name;
  return (
    <button
      type="button"
      aria-current={active || undefined}
      className={cn(
        "flex w-full min-w-0 flex-col justify-center rounded-sm px-2 text-left text-xs",
        source ? "min-h-9 py-1 pr-7" : "h-7",
        active ? "bg-sidebar-accent text-sidebar-accent-foreground" : "hover:bg-muted/60",
      )}
      onClick={onClick}
    >
      <span className="flex w-full min-w-0 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 opacity-70" />

        <span className={cn("min-w-0 truncate", source && titled && "font-medium")}>
          {source && titled ? title : name}
        </span>
        {titled && (
          <span
            className={cn(
              "text-muted-foreground min-w-0 shrink-[3] truncate text-[11px]",
              source && "font-mono",
            )}
          >
            {source ? name : title}
          </span>
        )}
        {worst && (
          <span
            role="img"
            aria-label={translate("host:m_ae9403cb4487", {
              v0: DOT[worst].label,
              v1: issues.length,
            })}
            title={translate("host:m_ae9403cb4487", { v0: DOT[worst].label, v1: issues.length })}
            className={cn("size-1.5 shrink-0 rounded-full", DOT[worst].className)}
          />
        )}

        {source ? null : (
          <span className="ml-auto flex shrink-0 gap-1">
            {badges.map((badge) => (
              <Badge
                key={badge}
                variant="outline"
                className="h-4 shrink-0 px-1 text-[10px] font-normal"
              >
                {badge}
              </Badge>
            ))}
          </span>
        )}
      </span>
      {source ? (
        <span className="flex w-full min-w-0 items-center gap-1 pl-5">
          <span className="text-muted-foreground min-w-0 truncate text-[11px]" title={source}>
            {source}
          </span>
          {badges.map((badge) => (
            <Badge
              key={badge}
              variant="outline"
              className="h-4 shrink-0 px-1 text-[10px] font-normal"
            >
              {badge}
            </Badge>
          ))}
        </span>
      ) : null}
    </button>
  );
}





function ObjectRow({
  kind,
  name,
  disabled,
  onEdit,
  onDuplicate,
  onRemove,
  children,
}: {
  kind: "cube" | "view";
  name: string;
  disabled: boolean;
  onEdit: () => void;
  onDuplicate?: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  const cube = kind === "cube";
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group/row relative">
          {children}
          <Button
            variant="ghost"
            size="icon-xs"
            className="absolute top-1 right-1 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
            aria-label={translate("host:m_f6de91250ef4", { v0: name })}
            onClick={onEdit}
          >
            <Pencil />
          </Button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={onEdit}>
          <Pencil /> {cube ? translate("host:m_f42b3b863502") : translate("host:m_051836569928")}
        </ContextMenuItem>
        {onDuplicate ? (
          <ContextMenuItem disabled={disabled} onSelect={onDuplicate}>
            <CopyPlus /> {translate("host:m_63a7dbc1f652")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem
          onSelect={() =>
            void navigator.clipboard.writeText(name).then(
              () => toast.success(cube ? translate("host:m_d63de53e7436") : t.nameCopied()),
              () => toast.error(cube ? translate("host:m_fbd8873a602f") : t.copyNameFailed()),
            )
          }
        >
          <Copy /> {cube ? translate("host:m_ce8200acaf36") : t.copyName()}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" disabled={disabled} onSelect={onRemove}>
          <Trash2 /> {cube ? translate("host:m_4218d52ad841") : t.removeView()}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}






export function ModelOutline({
  draft,
  issues,
  selection,
  disabled,
  onSelect,
  onNewView,
  sourceLabel,
  onEdit,
  onDuplicate,
  onRemove,
  onRemoveView,
  onEditView,
}: {
  draft: SemanticModelDraft;
  issues: SemanticModelIssue[];
  selection: Selection;
  disabled: boolean;
  onSelect: (s: Selection) => void;
  onNewView: () => void;
  sourceLabel: (cube: string) => string;
  onEdit: (cube: string) => void;
  onDuplicate: (cube: string) => void;
  onRemove: (cube: string) => void;
  onRemoveView: (view: string) => void;

  onEditView: (view: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const tables = cubes(draft);
  const views = objects(draft.native?.views);
  const connected = new Set<string>();
  for (const cube of tables)
    for (const join of objects(cube.joins)) {
      connected.add(String(cube.name));
      connected.add(String(join.name));
    }
  const onPaths = new Set(
    views.flatMap((view) =>
      objects(view.cubes).flatMap((path) =>
        typeof path.join_path === "string" ? path.join_path.split(".") : [],
      ),
    ),
  );
  const heading = "text-muted-foreground flex h-7 items-center px-2 text-xs font-medium";

  return (
    <div className="flex shrink-0 flex-col gap-2">
      <section aria-label={translate("host:m_c559e25aebcd")}>
        <h3 className={heading}>
          {translate("host:m_5cc5ab9370fa")}
          {tables.length}）
        </h3>
        {tables.map((cube) => {
          const name = String(cube.name);
          const role = draft.layout?.[name]?.role;
          return (
            <ObjectRow
              key={name}
              kind="cube"
              name={name}
              disabled={disabled}
              onEdit={() => onEdit(name)}
              onDuplicate={() => onDuplicate(name)}
              onRemove={() => onRemove(name)}
            >
              <Row
                icon={Table2}
                name={name}
                title={typeof cube.title === "string" ? cube.title : undefined}
                issues={issuesAt(issues, ["cubes", name])}
                active={selection.kind === "cube" && selection.name === name}
                source={sourceLabel(name)}
                badges={[
                  ...(role ? [role] : []),
                  ...(connected.has(name) ? [] : [translate("host:m_6b75a3539312")]),
                  ...(views.length && !onPaths.has(name) ? [translate("host:m_5c3dc8e79833")] : []),
                ]}
                onClick={() => onSelect({ kind: "cube", name })}
              />
            </ObjectRow>
          );
        })}
        {!tables.length && (
          <p className="text-muted-foreground px-2 py-1 text-xs">
            {translate("host:m_352616d75cd2")}
          </p>
        )}
      </section>
      <section aria-label={translate("host:m_1c5c06713870")}>
        <div className={heading}>
          <h3>
            {translate("host:m_724624be9fb8")}
            {views.length}）
          </h3>
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label={translate("host:m_4658b651af02")}
            disabled={disabled || !tables.length}
            onClick={onNewView}
          >
            <Plus />
          </Button>
        </div>
        {views.map((view) => {
          const name = String(view.name);
          return (
            <ObjectRow
              key={name}
              kind="view"
              name={name}
              disabled={disabled}
              onEdit={() => onEditView(name)}
              onRemove={() => onRemoveView(name)}
            >
              <Row
                icon={Eye}
                name={name}
                title={localizedText(
                  draft.view_localizations?.[name],
                  "title",
                  uiLocale,
                  typeof view.title === "string" ? view.title : name,
                )}
                issues={issuesAt(issues, ["views", name])}
                active={selection.kind === "view" && selection.name === name}
                badges={[]}
                onClick={() => onSelect({ kind: "view", name })}
              />
            </ObjectRow>
          );
        })}
        {!views.length && (
          <p className="text-muted-foreground px-2 py-1 text-xs">
            {" "}
            {translate("host:m_e457998cc2da")}{" "}
          </p>
        )}
      </section>
    </div>
  );
}
