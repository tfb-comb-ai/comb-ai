"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { PanelRightClose, PanelRightOpen } from "@/components/icons/animated";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { functionsOf } from "@/lib/sql/dialects";
import { functionReference } from "@/lib/sql/function-reference";
import { ENGINE_NAME, type SqlDialect } from "@/lib/sql/source";
import { cn } from "@/lib/utils";








export function FunctionReference({
  dialect,
  onInsert,
  readOnly,
  className,
}: {
  dialect: SqlDialect;
  onInsert: (text: string) => void;
  readOnly?: boolean;
  className?: string;
}) {
  const { locale } = useLocale();

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    setSearch("");
    setSelected(null);
  }, [dialect]);
  const functions = functionsOf(dialect)
    .filter((name) => name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  const reference = selected ? functionReference(dialect, selected) : undefined;
  const insert = (name: string) => {
    if (!readOnly) onInsert(`${name}(`);
  };

  const keepFocus = (event: React.MouseEvent) => event.preventDefault();
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <aside
        data-testid="sql-functions"
        aria-label={translate("common:sql.functions.title")}
        className={cn(
          "flex min-h-0 shrink-0 flex-col overflow-hidden",
          open ? "w-52" : "w-9",
          className,
        )}
      >
        <div className={cn("flex shrink-0 items-center gap-1 border-b p-1", !open && "flex-col")}>
          <CollapsibleTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={translate(
                open ? "common:sql.functions.collapse" : "common:sql.functions.expand",
              )}
            >
              {open ? <PanelRightClose /> : <PanelRightOpen />}
            </Button>
          </CollapsibleTrigger>
          <span
            data-testid="sql-functions-engine"
            className={cn(
              "text-muted-foreground truncate text-xs",
              !open && "mt-1 [writing-mode:vertical-rl]",
            )}
          >
            {ENGINE_NAME[dialect]}
          </span>
        </div>
        <CollapsibleContent className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 p-1.5">
            <Input
              aria-label={translate("common:sql.functions.search")}
              placeholder={translate("common:sql.functions.search")}
              title={translate("common:sql.functions.hint")}
              className="h-7 text-xs md:text-xs"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <ul
            aria-label={translate("common:sql.functions.title")}
            className="min-h-0 flex-1 overflow-y-auto px-1 pb-1"
          >
            {functions.map((name) => (
              <li key={name}>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-pressed={selected === name}
                  className="aria-pressed:bg-accent w-full justify-start font-normal"
                  onMouseDown={keepFocus}
                  onClick={() => setSelected(name)}
                  onDoubleClick={() => insert(name)}
                >
                  <span className="truncate">{name}</span>
                </Button>
              </li>
            ))}
            {!functions.length && (
              <li className="text-muted-foreground px-2 py-1 text-xs">
                {translate("common:sql.functions.empty")}
              </li>
            )}
          </ul>
          {selected && (
            <section
              data-testid="sql-function-detail"
              className="flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-t p-2 text-xs"
            >
              <div className="flex items-start gap-1">
                <code
                  aria-label={translate("common:sql.functions.syntax")}
                  className="text-primary min-w-0 flex-1 font-mono font-medium break-words"
                >
                  {reference?.syntax ?? `${selected}()`}
                </code>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={translate("common:sql.functions.closeDetail")}
                  onClick={() => setSelected(null)}
                >
                  <X />
                </Button>
              </div>
              {reference && (
                <>
                  <p aria-label={translate("common:sql.functions.usage")}>
                    {locale === "zh-CN" ? reference.usage.zh : reference.usage.en}
                  </p>
                  <div>
                    <p className="text-muted-foreground mb-1">
                      {translate("common:sql.functions.example")}
                    </p>
                    <pre className="bg-muted rounded-sm p-1.5 font-mono break-words whitespace-pre-wrap">
                      {reference.example}
                    </pre>
                  </div>
                </>
              )}
              <Button
                variant="outline"
                size="xs"
                className="self-start"
                disabled={readOnly}
                onMouseDown={keepFocus}
                onClick={() => insert(selected)}
              >
                {translate("common:sql.functions.insert")}
              </Button>
            </section>
          )}
        </CollapsibleContent>
      </aside>
    </Collapsible>
  );
}
