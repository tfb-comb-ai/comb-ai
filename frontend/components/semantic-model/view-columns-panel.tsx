"use client";

import { Pencil, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

import {
  KIND_LABEL,
  KindIcon,
  MEMBER_DRAG,
  type MemberDrag,
} from "@/components/semantic-model/view-kinds";
import { useViewWorkbench } from "@/components/semantic-model/view-workbench";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { t } from "@/lib/model-editor-text";
import { IDENTIFIER } from "@/lib/semantic-model";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { columnRows, groupByKind, type ColumnRow } from "@/lib/view-columns";






export function ViewColumnsPanel() {
  const { locale: uiLocale } = useLocale();
  const wb = useViewWorkbench();
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null);
  const [over, setOver] = useState(false);

  const cancel = useRef(false);
  const rows = useMemo(() => (wb ? columnRows(wb.draft, wb.view) : []), [wb]);

  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    seen.current = new Set(rows.map((row) => row.key));
  }, [rows]);

  const reduceMotion = usePrefersReducedMotion();
  const ease = { duration: reduceMotion ? 0 : 0.15, ease: "easeOut" } as const;
  if (!wb) return null;
  const { disabled, clashOf, roots } = wb;

  const groups = groupByKind(rows.map((row) => ({ ...row, name: row.member })));
  const commit = (row: ColumnRow) => {
    if (!editing) return;
    const alias = editing.text.trim();
    if (alias && !IDENTIFIER.test(alias)) return;
    setEditing(null);
    wb.setAlias(row.joinPath, row.member, alias);
  };
  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setOver(false);
    const raw = event.dataTransfer.getData(MEMBER_DRAG);
    if (!raw || disabled) return;
    const drag = JSON.parse(raw) as MemberDrag;
    if (drag.from !== "tree" || wb.has(drag.joinPath, drag.member)) return;
    wb.setMany(drag.joinPath, roots.includes(drag.joinPath), [drag.member], true);
  };

  return (
    <div
      data-slot="view-columns"
      className={cn(
        "flex h-full min-h-0 flex-col gap-2 p-3 transition-colors",
        over && "bg-primary/5 outline-primary/40 outline-dashed",
      )}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false);
      }}
      onDrop={onDrop}
    >
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-xs font-medium">{t.viewColumns()}</h3>
        <span className="text-muted-foreground figure text-xs">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t.viewColumnsEmpty()}</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
          {groups.map((group) => (
            <section key={group.kind} data-kind-group={group.kind} className="flex flex-col gap-px">
              <h4 className="text-muted-foreground px-1 pb-0.5 text-[10px] font-medium">
                {KIND_LABEL[group.kind]} · {group.items.length}
              </h4>
              <AnimatePresence initial={false}>
                {group.items.map((item) => {
                  const row = item as unknown as ColumnRow;
                  const fresh = !!seen.current && !seen.current.has(row.key);
                  const clash = clashOf.get(row.key);
                  const isEditing = editing?.key === row.key;
                  const bad =
                    isEditing && !!editing.text.trim() && !IDENTIFIER.test(editing.text.trim());
                  return (


                    <motion.div
                      key={row.key}
                      layout={reduceMotion ? false : "position"}
                      initial={{ opacity: 0, height: 0, overflow: "hidden" }}
                      animate={{
                        opacity: 1,
                        height: "auto",
                        transitionEnd: { overflow: "visible" },
                      }}
                      exit={{ opacity: 0, height: 0, overflow: "hidden" }}
                      transition={ease}
                      className="relative"
                    >
                      {fresh && !reduceMotion && (
                        <motion.span
                          aria-hidden
                          className="bg-primary/15 pointer-events-none absolute inset-0 rounded-sm"
                          initial={{ opacity: 1 }}
                          animate={{ opacity: 0 }}
                          transition={{ duration: 0.8, delay: 0.15, ease: "easeOut" }}
                        />
                      )}
                      <div
                        data-column={row.key}
                        draggable={!disabled && !isEditing}
                        onDragStart={(event) => {
                          const drag: MemberDrag = {
                            joinPath: row.joinPath,
                            member: row.member,
                            from: "columns",
                          };
                          event.dataTransfer.setData(MEMBER_DRAG, JSON.stringify(drag));
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        className="hover:bg-muted flex min-w-0 flex-col rounded-sm px-1 py-0.5"
                      >
                        <div className="flex min-w-0 items-center gap-1.5 text-xs">
                          <KindIcon
                            kind={row.kind}
                            type={row.type}
                            dateOnly={wb.dateOnly(row.cube, row.sql)}
                            className="size-3"
                          />
                          {isEditing ? (
                            <Input
                              autoFocus
                              aria-label={translate("host:m_37550c42fdee", { v0: row.member })}
                              aria-invalid={bad}
                              className="figure h-6 min-w-0 flex-1"
                              value={editing.text}
                              onChange={(e) => setEditing({ key: row.key, text: e.target.value })}
                              onBlur={() => {
                                if (!cancel.current) return commit(row);
                                cancel.current = false;
                                setEditing(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !bad) e.currentTarget.blur();
                                if (e.key === "Escape") {
                                  e.stopPropagation();
                                  cancel.current = true;
                                  e.currentTarget.blur();
                                }
                              }}
                            />
                          ) : (
                            <span
                              className={cn("min-w-0 flex-1 truncate", clash && "text-destructive")}
                              title={row.exposed}
                            >
                              {row.title || row.exposed}
                              {row.title && (
                                <span className="text-muted-foreground figure ml-1.5 text-[11px]">
                                  {row.exposed}
                                </span>
                              )}
                            </span>
                          )}
                          {!isEditing && (
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              className="shrink-0"
                              aria-label={translate("host:m_0092c37ef93e", { v0: row.exposed })}
                              disabled={disabled}
                              onClick={() =>
                                setEditing({ key: row.key, text: row.alias ?? row.member })
                              }
                            >
                              <Pencil />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="shrink-0"
                            aria-label={t.removeColumn(row.exposed)}
                            disabled={disabled}
                            onClick={() =>
                              wb.setMany(
                                row.joinPath,
                                roots.includes(row.joinPath),
                                [row.member],
                                false,
                              )
                            }
                          >
                            <X />
                          </Button>
                        </div>
                        <p className="text-muted-foreground figure truncate pl-[18px] text-[10px]">
                          {row.cubeTitle}
                          {row.joinPath.includes(".") ? ` · ${row.joinPath}` : ""}
                        </p>
                        {bad && (
                          <p className="text-destructive pl-5 text-xs">
                            {translate("host:m_562f7f336e8d")}
                          </p>
                        )}
                        {clash && (
                          <p className="text-destructive pl-5 text-xs">
                            {translate("host:m_2ea7cb954776", {
                              v0: clash
                                .map((o) => `${o.joinPath}.${o.member}（${KIND_LABEL[o.kind]}）`)
                                .join("、"),
                            })}
                          </p>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
