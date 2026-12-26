"use client";

import { FileCode2, FolderClosed, FolderOpen } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { translate } from "@/i18n/runtime";
import { statusMark, type CodeTreeNode } from "@/lib/code-repo";
import { cn } from "@/lib/utils";

const t = (key: string, params?: Record<string, string | number>) =>
  translate(`common:codeRepo.${key}`, params);

const MARK_CLASS = {
  A: "text-emerald-600 dark:text-emerald-400",
  M: "text-amber-600 dark:text-amber-400",
  D: "text-destructive",
  "": "",
} as const;

export function CodeFileTree({
  nodes,
  active,
  onOpen,
  onDelete,
}: {
  nodes: CodeTreeNode[];
  active: string;
  onOpen: (path: string) => void;

  onDelete?: (path: string, blob: string) => void;
}) {
  return (
    <ul role="tree" aria-label={t("files")} className="text-sm">
      {nodes.map((node) => (
        <TreeItem
          key={`${node.children ? "d" : "f"}:${node.path}`}
          node={node}
          depth={0}
          active={active}
          onOpen={onOpen}
          onDelete={onDelete}
        />
      ))}
    </ul>
  );
}

function TreeItem({
  node,
  depth,
  active,
  onOpen,
  onDelete,
}: {
  node: CodeTreeNode;
  depth: number;
  active: string;
  onOpen: (path: string) => void;
  onDelete?: (path: string, blob: string) => void;
}) {
  const [open, setOpen] = useState(depth < 1);
  const indent = { paddingLeft: `${depth * 12 + 6}px` };
  if (node.children) {
    const Icon = open ? FolderOpen : FolderClosed;
    return (
      <li role="treeitem" aria-expanded={open} aria-selected={false}>
        <button
          type="button"
          style={indent}
          onClick={() => setOpen(!open)}
          className="hover:bg-muted flex w-full items-center gap-1.5 rounded-sm py-1 pr-2 text-left"
        >
          <Icon aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          {node.changed && (
            <span aria-label={t("changedInside")} className="size-1.5 rounded-full bg-amber-500" />
          )}
        </button>
        {open && (
          <ul role="group">
            {node.children.map((child) => (
              <TreeItem
                key={`${child.children ? "d" : "f"}:${child.path}`}
                node={child}
                depth={depth + 1}
                active={active}
                onOpen={onOpen}
                onDelete={onDelete}
              />
            ))}
          </ul>
        )}
      </li>
    );
  }
  const entry = node.entry!;
  const mark = statusMark(entry.status);
  const deleted = entry.status === "deleted";
  return (
    <li role="treeitem" aria-selected={active === node.path} className="group relative">
      <button
        type="button"
        style={indent}
        disabled={deleted}
        aria-current={active === node.path ? "true" : undefined}
        onClick={() => onOpen(node.path)}
        className={cn(
          "hover:bg-muted flex w-full items-center gap-1.5 rounded-sm py-1 pr-8 text-left disabled:cursor-default",
          active === node.path && "bg-muted font-medium",
        )}
      >
        <FileCode2 aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
        <span
          className={cn("min-w-0 flex-1 truncate", deleted && "text-muted-foreground line-through")}
        >
          {node.name}
        </span>
        {mark && (
          <span
            title={
              t(`fileStatus.${entry.status}`) + (entry.uncommitted ? ` · ${t("uncommitted")}` : "")
            }
            className={cn("font-mono text-xs", MARK_CLASS[mark])}
          >
            {mark}
            {entry.uncommitted ? "*" : ""}
          </span>
        )}
      </button>
      {onDelete && entry.blob && (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t("deleteFileNamed", { path: node.path })}
          className="absolute top-0.5 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => onDelete(node.path, entry.blob!)}
        >
          <Trash2 />
        </Button>
      )}
    </li>
  );
}
