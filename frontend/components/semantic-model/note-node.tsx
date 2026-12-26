"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useEffect, useRef, useState } from "react";
import { type Node, type NodeProps } from "@xyflow/react";
import { useSpace } from "@/components/space-provider";
import { Button } from "@/components/ui/button";
import { UserRef } from "@/components/user-ref";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { X } from "lucide-react";
import { Trash2 } from "@/components/icons/animated";

export type NoteNodeData = {
  content: string;
  author: string;
  authorId: string;
  mine: boolean;
  onSave: (content: string) => Promise<string | null>;
  onDelete: () => void;
};

export function NoteNode({ data }: NodeProps<Node<NoteNodeData>>) {
  const { locale: uiLocale } = useLocale();
  const space = useSpace().current;

  const [content, setContent] = useState(data.content);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setContent(data.content);
  }, [data.content]);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className="w-56 rounded-sm border border-amber-300 bg-amber-100 p-3 text-amber-950 shadow-md dark:border-amber-700 dark:bg-amber-900 dark:text-amber-50"
          onContextMenu={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 border-b border-amber-300/70 pb-1 text-xs dark:border-amber-700">
            <span className="nodrag min-w-0 truncate" title={data.author}>
              <UserRef
                id={data.authorId}
                name={data.author}
                space={space?.id}
                spacePerms={space?.permissions}
              />
            </span>
            {data.mine && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={translate("host:m_96863ca4c56c")}
                onClick={data.onDelete}
              >
                <X />
              </Button>
            )}
          </div>
          {data.mine ? (
            <textarea
              aria-label={translate("host:m_7f1e12a190eb")}
              className="nodrag nowheel mt-2 min-h-28 w-full resize-y bg-transparent text-sm outline-none"
              maxLength={4000}
              placeholder={translate("host:m_16523a667a95")}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              onFocus={() => {
                editing.current = true;
              }}
              onBlur={() => {
                editing.current = false;
                if (content !== data.content)
                  void data.onSave(content).then((latest) => {
                    if (latest !== null) setContent(latest);
                  });
              }}
            />
          ) : (
            <p className="mt-2 min-h-28 text-sm break-words whitespace-pre-wrap">
              {content || translate("host:m_2ddc3ee3efa9")}
            </p>
          )}
        </div>
      </ContextMenuTrigger>
      {data.mine && (
        <ContextMenuContent>
          <ContextMenuItem variant="destructive" onSelect={data.onDelete}>
            <Trash2 /> {translate("host:m_96863ca4c56c")}{" "}
          </ContextMenuItem>
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}
