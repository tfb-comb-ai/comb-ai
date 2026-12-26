"use client";
import { translate } from "@/i18n/runtime";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  checkedFields,
  filterTree,
  modelState,
  toggleFieldIn,
  toggleHideValue,
  toggleView,
  viewState,
  type NodeState,
} from "@/lib/access-tree";
import { confirmDialog } from "@/lib/confirm";
import type { AccessCatalogModel, AccessCatalogView, AccessGroupView } from "@/lib/contracts.gen";

type Member = NonNullable<AccessCatalogView["members"]>[number];

const boxState = (s: NodeState) => (s === "partial" ? "indeterminate" : s === "on");


function Name({ title, code }: { title?: string | null; code: string }) {
  return (
    <span className="min-w-0 truncate">
      {title && title !== code && <span className="mr-1.5">{title}</span>}
      <code className="text-muted-foreground text-xs">{code}</code>
    </span>
  );
}







export function AccessTree({
  catalog,
  value,
  onChange,
  readOnly = false,
  viewNote,
  hideModels = false,
}: {
  catalog: AccessCatalogModel[];
  value: AccessGroupView[];
  onChange?: (views: AccessGroupView[]) => void;
  readOnly?: boolean;
  viewNote?: (model: string, view: string) => ReactNode;
  hideModels?: boolean;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const shown = filterTree(catalog, q);

  const full = new Map<string, string[]>(
    catalog.flatMap((m) => m.views.map((v) => [`${m.model}\u0000${v.view}`, v.fields] as const)),
  );
  const pick = (model: string, view: string) =>
    value.find((v) => v.model === model && v.view === view);
  const change = readOnly ? undefined : onChange;

  const setField = async (model: string, view: string, field: string, on: boolean) => {
    const got = toggleFieldIn(
      value,
      model,
      view,
      field,
      on,
      full.get(`${model}\u0000${view}`) ?? [],
    );
    if (
      got.convertedFromExclude &&
      !(await confirmDialog({ title: translate("host:m_2aef2abf038b") }))
    )
      return;
    change?.(got.views);
  };

  return (
    <div className="flex flex-col gap-2" data-access-tree>
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={translate("host:m_7c1baf1887bb")}
        className="h-8 text-sm"
        data-access-tree-search
      />
      {q.trim() && !shown.length && (
        <p className="text-muted-foreground text-xs">{translate("host:m_46a2671cfffb")}</p>
      )}
      {shown.map((model) => {

        const whole = catalog.find((m) => m.model === model.model) ?? model;
        const modelNode = modelState(whole, value);
        return (
          <div key={model.model} className="space-y-1" data-access-model={model.model}>
            {!hideModels && (
              <label className="flex items-center gap-2 text-sm font-medium">
                {!readOnly && (
                  <Checkbox
                    checked={boxState(modelNode)}
                    onCheckedChange={(c) => {
                      const on = c === true;

                      const all = whole.views;
                      change?.(
                        all.reduce((acc, v) => toggleView(acc, model.model, v.view, on), value),
                      );
                    }}
                  />
                )}
                <Name title={model.name} code={model.model} />
              </label>
            )}
            {!hideModels && !model.view_access_enabled && (
              <p className="text-muted-foreground pl-6 text-xs" data-access-model-off>
                {translate("host:m_385c735a11bd")}
              </p>
            )}
            {model.views.map((entry) => {
              const key = `${model.model}\u0000${entry.view}`;
              const members = full.get(key) ?? [];
              const item = pick(model.model, entry.view);
              const state = viewState(item, members);
              const checked = new Set(checkedFields(item, members));
              const masked = new Set(item?.masked ?? []);
              const expanded = !!q.trim() || open.has(key);
              const meta = new Map((entry.members ?? []).map((m) => [m.name, m]));
              const groups: [string, Member[]][] = [
                ["host:m_4fa164bacd53", []],
                ["host:m_105181cf0135", []],
              ];
              for (const f of entry.fields) {
                const m = meta.get(f) ?? { name: f, kind: "dimension" as const };
                groups[m.kind === "measure" ? 1 : 0][1].push(m);
              }
              return (
                <div
                  key={entry.view}
                  className={hideModels ? "" : "pl-4"}
                  data-access-view={entry.view}
                >
                  <div className="flex items-center gap-2 text-sm">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={entry.title || entry.view}
                      className="text-muted-foreground"
                      onClick={() =>
                        setOpen((now) => {
                          const next = new Set(now);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                    >
                      <ChevronRight
                        className={`size-4 transition-transform ${expanded ? "rotate-90" : ""}`}
                      />
                    </button>
                    <label className="flex min-w-0 items-center gap-2">
                      {!readOnly && (
                        <Checkbox
                          checked={boxState(state)}
                          data-access-view-check={entry.view}
                          onCheckedChange={(c) =>
                            change?.(toggleView(value, model.model, entry.view, c === true))
                          }
                        />
                      )}
                      <Name title={entry.title} code={entry.view} />
                    </label>
                    {state === "partial" && (
                      <span className="text-muted-foreground text-xs">
                        {translate("host:m_f23e79afa120", { v0: checked.size, v1: members.length })}
                      </span>
                    )}
                    {item?.field_mode === "exclude" && (
                      <Badge variant="outline" className="text-xs">
                        {translate("host:m_ff407cd152ec")}
                      </Badge>
                    )}
                    {viewNote && (
                      <div className="ml-auto flex shrink-0 items-center gap-2">
                        {viewNote(model.model, entry.view)}
                      </div>
                    )}
                  </div>
                  {expanded &&
                    groups.map(
                      ([label, fields]) =>
                        fields.length > 0 && (
                          <div key={label} className="pl-10">
                            <p className="text-muted-foreground mt-1 text-xs">{translate(label)}</p>
                            {fields.map((f) => {
                              const on = checked.has(f.name);
                              const hidden = on && masked.has(f.name);
                              return (
                                <div
                                  key={f.name}
                                  className="flex items-center gap-2 py-0.5 text-sm"
                                  title={f.description || undefined}
                                  data-access-field={f.name}
                                >
                                  <label className="flex min-w-0 items-center gap-2">
                                    {readOnly ? (
                                      <Badge
                                        variant={
                                          on ? (hidden ? "outline" : "secondary") : "outline"
                                        }
                                        className={`text-xs ${on ? "" : "text-muted-foreground"}`}
                                      >
                                        {translate(
                                          !on
                                            ? "host:m_460b3574e4bd"
                                            : hidden
                                              ? "host:m_0d970a955d41"
                                              : "host:m_aa08437d6f3e",
                                        )}
                                      </Badge>
                                    ) : (
                                      <Checkbox
                                        checked={on}
                                        onCheckedChange={(c) =>
                                          void setField(model.model, entry.view, f.name, c === true)
                                        }
                                      />
                                    )}
                                    <Name title={f.title} code={f.name} />
                                  </label>
                                  {!readOnly && on && (
                                    <label
                                      className="text-muted-foreground ml-auto flex items-center gap-1.5 text-xs"
                                      title={translate("host:m_a442707bef15")}
                                    >
                                      {translate("host:m_0d970a955d41")}
                                      <Switch
                                        size="sm"
                                        checked={hidden}
                                        data-access-hide={f.name}
                                        onCheckedChange={(c) =>
                                          change?.(
                                            toggleHideValue(
                                              value,
                                              model.model,
                                              entry.view,
                                              f.name,
                                              c,
                                            ),
                                          )
                                        }
                                      />
                                    </label>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ),
                    )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
