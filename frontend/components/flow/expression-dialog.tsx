"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { checkPath } from "@/lib/json-path";
import {
  explainPath,
  filterTree,
  fromShape,
  fromTables,
  fromVars,
  type TreeItem,
} from "@/lib/expr-tree";
import type { ShapeEntry } from "@/lib/contracts.gen";
import type { VarGroup } from "@/lib/flow-vars";
import { cn } from "@/lib/utils";


const CodeArea = dynamic(() => import("@/components/flow/code-area"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
});


export type ExprLang = "jsonpath" | "duckdb" | "foreign-sql" | "jinja2" | "vars";

const LANG_HINT: Record<ExprLang, string> = {
  get jsonpath() {
    return translate("host:m_1cac7bed8467");
  },
  get duckdb() {
    return translate("host:m_797f3a0523e6");
  },
  get "foreign-sql"() {
    return translate("host:m_ed222429a152");
  },
  get jinja2() {
    return translate("host:m_eaf4cc270824");
  },
  get vars() {
    return translate("host:m_eb300c79fdfd");
  },
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  lang: ExprLang;
  value: string;
  onChange: (next: string) => void;

  shape?: ShapeEntry[];

  vars?: VarGroup[];

  preview?: React.ReactNode;
}











export function ExpressionDialog({
  open,
  onOpenChange,
  title,
  lang,
  value,
  onChange,
  shape,
  vars,
  preview,
}: Props) {
  const { locale: uiLocale } = useLocale();

  const [keyword, setKeyword] = useState("");
  const [picked, setPicked] = useState<TreeItem | null>(null);


  const [draft, setDraft] = useState(value);

  const items = useMemo(() => {
    if (lang === "jsonpath") return fromShape(shape ?? []);
    if (lang === "duckdb") return fromTables(vars ?? []);
    return fromVars(vars ?? []);
  }, [lang, shape, vars, uiLocale]);

  const shown = useMemo(() => filterTree(items, keyword), [items, keyword]);
  const problems = lang === "jsonpath" ? checkPath(draft) : [];
  const explained = lang === "jsonpath" ? explainPath(shape ?? [], draft) : null;

  const insert = (item: TreeItem) => {
    setPicked(item);


    setDraft(lang === "jsonpath" ? item.insert : draft + item.insert);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>

      <DialogContent className="flex h-[82vh] max-h-[860px] w-[min(1200px,96vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="shrink-0 px-4 py-3">
          <DialogTitle className="text-sm">{title}</DialogTitle>
          <DialogDescription className="text-xs">{LANG_HINT[lang]}</DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 border-t">

          <div className="flex w-64 shrink-0 flex-col border-r">
            <div className="relative shrink-0 p-2">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2" />
              <Input
                className="h-8 pl-7 text-xs"
                placeholder={translate("host:m_01944c6b1214")}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto pb-2">
              {shown.length === 0 ? (
                <li className="text-muted-foreground px-3 py-2 text-xs leading-relaxed">
                  {items.length === 0
                    ? translate("host:m_5472c07a8c4f")
                    : translate("host:m_bc0aa11882ba")}
                </li>
              ) : (
                shown.map((item, index) => (
                  <li key={item.id}>
                    {(index === 0 || shown[index - 1].group !== item.group) && (
                      <p className="text-muted-foreground px-3 pt-2 pb-1 text-[10px]">
                        {item.group}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => insert(item)}
                      className={cn(
                        "flex w-full items-center gap-2 px-3 py-1 text-left text-xs",
                        picked?.id === item.id ? "bg-accent" : "hover:bg-accent/50",
                      )}
                    >
                      <span
                        className="figure truncate"
                        style={{ paddingLeft: `${item.depth * 10}px` }}
                      >
                        {localizedRecordField(item, "name", uiLocale)}
                      </span>
                      <span className="text-muted-foreground figure ml-auto shrink-0 text-[10px]">
                        {item.meta}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>


          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-hidden">
              <CodeArea lang={lang} value={draft} onChange={setDraft} />
            </div>
            <div className="h-48 shrink-0 space-y-2 overflow-y-auto border-t p-3">



              {picked && picked.insert !== draft.trim() ? (
                <div>
                  <p className="figure text-xs font-medium">{picked.insert}</p>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed whitespace-pre-line">
                    {picked.detail}
                  </p>
                </div>
              ) : null}
              {explained ? (
                <p
                  className={cn(
                    "text-xs leading-relaxed",
                    explained.level === "warn" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  <b className="text-foreground font-medium">{translate("host:m_f6d17e41ad8d")}</b>
                  {explained.text}
                </p>
              ) : null}
              {problems.map((problem, index) => (
                <p
                  key={index}
                  className={cn(
                    "text-xs leading-relaxed",
                    problem.level === "error" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {problem.message}
                </p>
              ))}
              {preview}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-2.5">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {" "}
            {translate("host:m_2cd0f3be8738")}{" "}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onChange(draft);
              onOpenChange(false);
            }}
          >
            {" "}
            {translate("host:m_70cd72be9f95")}{" "}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
