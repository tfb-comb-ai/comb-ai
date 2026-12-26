"use client";

import { CheckCircle2, Circle, LoaderCircle } from "lucide-react";

import { t } from "@/lib/assistant/text";
import type { TodoItem } from "@/lib/assistant/tool-groups";
import { cn } from "@/lib/utils";


export function TodoCard({ items }: { items: TodoItem[] }) {
  const done = items.filter((item) => item.status === "done").length;
  return (
    <div className="w-full rounded-md border px-3 py-2 text-sm" data-slot="todo-card">
      <div className="text-muted-foreground mb-1 flex items-center justify-between text-xs">
        <span>{t.todoTitle()}</span>
        <span>{t.todoProgress(done, items.length)}</span>
      </div>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2" data-status={item.status}>
            {item.status === "done" ? (
              <CheckCircle2
                className="text-primary mt-0.5 size-4 shrink-0"
                aria-label={t.todoDone()}
              />
            ) : item.status === "in_progress" ? (
              <LoaderCircle
                className="mt-0.5 size-4 shrink-0 animate-spin"
                aria-label={t.todoActive()}
              />
            ) : (
              <Circle
                className="text-muted-foreground mt-0.5 size-4 shrink-0"
                aria-label={t.todoPending()}
              />
            )}
            <span className={cn(item.status === "done" && "text-muted-foreground line-through")}>
              {item.text}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
