"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, ExternalLink } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsList, TabsTrigger } from "@/components/animate-ui/components/radix/tabs";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/animate-ui/components/radix/switch";
import { Textarea } from "@/components/ui/textarea";
import type { SemanticModelIssue } from "@/lib/contracts.gen";
import { t } from "@/lib/model-editor-text";
import { describeMember, IDENTIFIER, type NativeObject } from "@/lib/semantic-model";
import type { MemberKind, SqlReference } from "@/lib/semantic-members";
import {
  HELP_TEXT,
  helpLanguage,
  measureExamples,
  MEASURES_GUIDE,
  MEASURES_REFERENCE,
  NAMING_DOC,
  referenceForms,
  sqlSnippets,
  type HelpLanguage,
  EXAMPLE_GROUPS,
  type ExampleGroup,
  type MeasureExample,
} from "@/lib/semantic-measure-help";
import {
  advancedKeys,
  dumpMember,
  fitsForm,
  hasAdvanced,
  mergeIntoMember,
  parseMember,
} from "@/lib/semantic-member-code";
import { displayOf, displayUnits, withDisplay } from "@/lib/member-display";
import { synonymsOf, withSynonyms } from "@/lib/member-synonyms";
import { cn } from "@/lib/utils";

import { IdentifierInput, SeverityDot } from "./member-fields";
import { SynonymsInput } from "./synonyms-input";

const MemberCodeEditor = dynamic(
  () => import("./member-code-editor").then((m) => m.MemberCodeEditor),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);


const SqlEditor = dynamic(() => import("@/components/sql/editor"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

export const KIND_LABEL = {
  get dimensions() {
    return translate("host:m_4fa164bacd53");
  },
  get measures() {
    return translate("host:m_105181cf0135");
  },
  get segments() {
    return translate("host:m_01818eb451f6");
  },
} as const;
export const TYPES: Record<MemberKind, [string, string][]> = {
  get dimensions(): [string, string][] {
    return [
      ["string", translate("common:text")],
      ["number", translate("common:number")],
      ["time", translate("common:time")],
      ["boolean", translate("common:boolean")],
    ];
  },

  get measures(): [string, string][] {
    return [
      ["count", translate("common:count")],
      ["sum", translate("common:sum")],
      ["avg", translate("common:average")],
      ["min", translate("common:minimum")],
      ["max", translate("common:maximum")],
      ["count_distinct", translate("common:distinctCount")],
      ["number", translate("common:custom")],
    ];
  },
};
export const formats = (): [string, string][] => [
  ["none", translate("common:default")],
  ["number", translate("common:number")],
  ["percent", translate("common:percent")],
  ["currency", translate("common:currency")],
];


function Pick({
  value,
  options,
  label,
  placeholder,
  className,
  disabled,
  onChange,
}: {
  value: string;
  options: [string, string][];
  label: string;
  placeholder: string;
  className: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const all: [string, string][] =
    !value || options.some(([v]) => v === value) ? options : [...options, [value, value]];
  return (
    <Select value={value || undefined} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger size="sm" className={cn("text-xs", className)} aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {all.map(([v, text]) => (
          <SelectItem key={v} value={v}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}





export function MemberEditor({
  kind,
  member,
  columnComment,
  references,
  issues,
  disabled,
  keyless = false,
  tables,
  validate,
  onRename,
  onPatch,
  onReplace,
  onBack,
}: {
  kind: MemberKind;
  member: NativeObject;

  columnComment: string;

  references: SqlReference[];
  issues: SemanticModelIssue[];
  disabled: boolean;




  keyless?: boolean;
  tables: Record<string, string[]>;
  validate: (text: string) => string;
  onRename: (to: string) => void;
  onPatch: (patch: NativeObject) => void;

  onReplace: (member: NativeObject) => void;
  onBack: () => void;
}) {
  const { locale: uiLocale } = useLocale();

  const language = helpLanguage(uiLocale);

  const [mode, setMode] = useState<"form" | "code">(() => (hasAdvanced(member) ? "code" : "form"));
  const [buffer, setBuffer] = useState<string | null>(null);
  const [codeError, setCodeError] = useState("");
  const dumped = useMemo(() => dumpMember(member), [member]);
  const text = buffer ?? dumped;
  const dirty = buffer !== null && buffer !== dumped;
  const advanced = advancedKeys(member);
  const snippets = sqlSnippets(language, kind === "measures");
  const applyCode = () => {
    const parsed = parseMember(text);
    if (!parsed.value)
      return setCodeError(`${parsed.error.message}（${parsed.error.line}:${parsed.error.column}）`);
    const next = parsed.value;
    if (typeof next.name !== "string" || !next.name) return setCodeError(t.memberShape());
    const problem = !IDENTIFIER.test(next.name)
      ? translate("host:m_d2fc7b4cb788")
      : next.name === member.name
        ? ""
        : validate(next.name);
    if (problem) return setCodeError(problem);
    setCodeError("");
    setBuffer(null);
    onReplace(next);
  };


  const applyExample = (example: MeasureExample) => {
    if (mode === "form" && fitsForm(example.patch)) return onPatch(example.patch);
    const merged = mergeIntoMember(text, example.patch);
    if (merged === null) return setCodeError(t.memberShape());
    setCodeError("");
    setMode("code");
    setBuffer(merged);
  };
  const name = String(member.name ?? "");
  const locked = member.primary_key === true && !keyless;
  const type = typeof member.type === "string" ? member.type : "";
  const format =
    member.format === undefined ? "none" : typeof member.format === "string" ? member.format : "";
  return (
    <section
      aria-label={t.editMember(KIND_LABEL[kind], name)}
      className="flex flex-col gap-3 text-sm"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Button variant="ghost" size="icon-xs" aria-label={t.backToList()} onClick={onBack}>
          <ArrowLeft />
        </Button>
        <strong className="truncate">{t.editMember(KIND_LABEL[kind], name)}</strong>
        <SeverityDot issues={issues} />
      </div>
      <p className="text-muted-foreground text-xs break-all">{describeMember(member, kind)}</p>
      <Tabs value={mode} onValueChange={(value) => setMode(value as "form" | "code")}>
        <TabsList className="h-7" aria-label={t.editingMode()}>
          <TabsTrigger
            value="form"
            className="h-6 px-2.5 text-xs"
            disabled={dirty}
            title={dirty ? t.applyOrDiscardFirst() : undefined}
          >
            {t.formMode()}
          </TabsTrigger>
          <TabsTrigger value="code" className="h-6 px-2.5 text-xs">
            {t.codeMode()}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {mode === "code" ? (
        <>
          {dirty ? (
            <div
              role="status"
              className="border-warning/30 bg-warning/10 flex items-center gap-2 rounded-md border px-2 py-1 text-xs"
            >
              <span className="min-w-0 flex-1">{translate("host:m_1d32464d686b")}</span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setBuffer(null);
                  setCodeError("");
                }}
              >
                {translate("host:m_e7f51b070eff")}
              </Button>
              <Button size="xs" disabled={disabled} onClick={applyCode}>
                {translate("host:m_63c73c4730f4")}
              </Button>
            </div>
          ) : null}
          <div className="h-72 overflow-hidden rounded-md border">
            <MemberCodeEditor
              text={text}
              kind={kind}
              language={language}
              references={references}
              snippets={snippets}
              label={`${name} YAML`}
              readOnly={disabled}
              onChange={(next) => {
                setBuffer(next === dumped ? null : next);
                setCodeError("");
              }}
            />
          </div>
          {codeError ? (
            <p role="alert" className="text-destructive text-xs">
              {codeError}
            </p>
          ) : null}
          {kind === "measures" ? (
            <MeasureHelp language={language} disabled={disabled} onApply={applyExample} />
          ) : null}
        </>
      ) : (
        <>
          {advanced.length ? (
            <p className="text-muted-foreground bg-muted rounded-md px-2 py-1 text-xs">
              {t.advancedHint(advanced.join(", "))}
            </p>
          ) : null}
          <Field className="gap-1">
            <FieldLabel className="text-xs">
              {translate("host:m_729eed499928", { v0: KIND_LABEL[kind] })}
            </FieldLabel>

            <IdentifierInput
              key={name}
              value={name}
              label={translate("host:m_729eed499928", { v0: KIND_LABEL[kind] })}
              disabled={disabled}
              validate={validate}
              onCommit={onRename}
            />
          </Field>
          <Field className="gap-1">
            <FieldLabel className="text-xs">{translate("host:m_4587cc06a981")}</FieldLabel>
            <Input
              size="sm"
              aria-label={translate("host:m_621c172cd253", { v0: name })}
              className="h-7"
              placeholder={translate("host:m_706356685ed1")}
              value={String(member.title ?? "")}
              disabled={disabled}
              onChange={(e) => onPatch({ title: e.target.value || undefined })}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Pick
              value={type}
              options={TYPES[kind]}
              label={translate("host:m_88889a032364", { v0: name })}
              placeholder={translate("host:m_c11330b85234")}
              className="w-28"
              disabled={disabled || locked}
              onChange={(v) => onPatch({ type: v })}
            />
            {kind === "measures" ? (
              <Pick
                value={format}
                options={formats()}
                label={translate("host:m_b639054d804b", { v0: name })}
                placeholder={translate("host:m_6591edff4d1a")}
                className="w-28"
                disabled={disabled}
                onChange={(v) => onPatch({ format: v === "none" ? undefined : v })}
              />
            ) : null}
            {kind === "measures" ? (
              <>

                <Input
                  type="number"
                  min={0}
                  max={10}
                  size="sm"
                  className="h-7 w-44"
                  aria-label={translate("host:m_946ba775eddf", { v0: name })}
                  placeholder={translate("host:m_efa5e2b95513")}
                  value={displayOf(member).decimals ?? ""}
                  disabled={disabled}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const n = Number(raw);
                    onPatch(
                      withDisplay(member, {
                        decimals:
                          raw === "" || !Number.isInteger(n) ? null : Math.min(10, Math.max(0, n)),
                      }),
                    );
                  }}
                />
                <Pick
                  value={displayOf(member).unit ?? "none"}
                  options={displayUnits()}
                  label={translate("host:m_a1c82f7a26ca", { v0: name })}
                  placeholder={translate("host:m_3be9bf13138e")}
                  className="w-36"
                  disabled={disabled}
                  onChange={(v) => onPatch(withDisplay(member, { unit: v === "none" ? null : v }))}
                />
              </>
            ) : null}
            <label className="flex items-center gap-2 text-xs">
              <Switch
                size="sm"
                aria-label={translate("host:m_fafacac53097", { v0: name })}
                checked={member.public !== false}
                disabled={disabled}
                onCheckedChange={(on) => onPatch({ public: on ? undefined : false })}
              />
              {translate("host:m_7a73baf0ce9a")}
            </label>
            {keyless && kind === "dimensions" ? (
              <label className="flex items-center gap-2 text-xs">
                <Switch
                  size="sm"
                  aria-label={`${translate("host:m_ecfc9d2e0157")} ${name}`}
                  checked={member.primary_key === true}
                  disabled={disabled}
                  onCheckedChange={(on) => onPatch({ primary_key: on ? true : undefined })}
                />
                {translate("host:m_ecfc9d2e0157")}
              </label>
            ) : null}
          </div>
          {locked ? (
            <p className="text-muted-foreground text-xs">{translate("host:m_d84f7af93d20")}</p>
          ) : null}
          {kind === "measures" && type === "number" ? (
            <p className="text-muted-foreground text-xs">
              {" "}
              {translate("host:m_e932968d096f")} {'SUM({CUBE}."amount")'}
              {translate("host:m_003df04f646c")} {"{amount_sum} / {count}"}
              {translate("host:m_9d1019d3d0a7")}{" "}
            </p>
          ) : null}
          <div
            role="group"
            aria-label={`${name} SQL`}
            className="h-28 overflow-hidden rounded-md border"
          >
            <SqlEditor
              value={String(member.sql ?? "")}
              tables={tables}
              references={references}
              snippets={snippets}
              readOnly={disabled || locked}
              onChange={(sql) => onPatch({ sql })}
            />
          </div>
          {kind === "measures" ? (
            <MeasureHelp language={language} disabled={disabled} onApply={applyExample} />
          ) : null}
          {columnComment ? (
            <div className="flex items-start gap-2 text-xs">
              <p className="text-muted-foreground min-w-0 flex-1 break-all">
                {t.columnComment(columnComment)}
              </p>
              {member.description !== columnComment ? (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={disabled}
                  onClick={() => onPatch({ description: columnComment })}
                >
                  {t.useAsDescription()}
                </Button>
              ) : null}
            </div>
          ) : null}
          <Textarea
            aria-label={translate("host:m_2e940de33f4c", { v0: name })}
            placeholder={translate("host:m_bd5b18f0c139")}
            rows={3}
            className="text-xs"
            value={String(member.description ?? "")}
            disabled={disabled}
            onChange={(e) => onPatch({ description: e.target.value || undefined })}
          />

          <Field className="gap-1">
            <FieldLabel className="text-xs">{translate("host:m_a6e42240d995")}</FieldLabel>
            <SynonymsInput
              value={synonymsOf(member)}
              label={translate("host:m_cf4180de9387", { v0: name })}
              disabled={disabled}
              onChange={(next) => onPatch(withSynonyms(member, next))}
            />
            <p className="text-muted-foreground text-xs">{translate("host:m_111633eafdaf")}</p>
          </Field>
        </>
      )}
    </section>
  );
}






function MeasureHelp({
  language,
  disabled,
  onApply,
}: {
  language: HelpLanguage;
  disabled: boolean;
  onApply: (example: MeasureExample) => void;
}) {
  const text = (key: keyof typeof HELP_TEXT) => HELP_TEXT[key][language];
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const examples = measureExamples(language)
    .map((example) => ({ ...example, code: dumpMember(example.patch) }))
    .filter(
      (example) =>
        !needle ||
        [example.title, example.note, example.code].some((value) =>
          value.toLowerCase().includes(needle),
        ),
    );
  return (
    <Collapsible className="rounded-md border text-xs">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="group w-full justify-start">
          <ChevronRight className="transition-transform group-data-[state=open]:rotate-90" />
          {text("title")}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 border-t p-2">
        <p className="text-muted-foreground">{text("intro")}</p>
        <section aria-label={text("referencesTitle")} className="flex flex-col gap-1">
          <span className="font-medium">{text("referencesTitle")}</span>
          <table className="w-full text-[11px]">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-0.5 pr-2 text-left font-normal" />
                <th className="py-0.5 pr-2 text-left font-normal">{text("recommended")}</th>
                <th className="py-0.5 text-left font-normal">{text("alsoSupported")}</th>
              </tr>
            </thead>
            <tbody>
              {referenceForms(language).map((form) => (
                <tr key={form.recommended} className="align-top">
                  <td className="text-muted-foreground py-0.5 pr-2">{form.what}</td>
                  <td className="py-0.5 pr-2 font-mono break-all">{form.recommended}</td>
                  <td className="text-muted-foreground py-0.5 font-mono break-all">
                    {form.alternative ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section aria-label={text("namingTitle")} className="flex flex-col gap-1">
          <span className="font-medium">{text("namingTitle")}</span>
          <p className="text-muted-foreground">{text("naming")}</p>
          <Link
            href={NAMING_DOC}
            className="text-primary self-start underline-offset-2 hover:underline"
          >
            {text("namingDoc")}
          </Link>
        </section>
        <Input
          size="sm"
          className="h-7"
          aria-label={text("search")}
          placeholder={text("search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {(Object.keys(EXAMPLE_GROUPS) as ExampleGroup[]).map((group) => {
          const items = examples.filter((example) => example.group === group);
          if (!items.length) return null;
          return (
            <section key={group} aria-label={EXAMPLE_GROUPS[group][language]}>
              <h5 className="text-muted-foreground mb-1 font-medium">
                {EXAMPLE_GROUPS[group][language]}
              </h5>
              <ul className="flex flex-col gap-2">
                {items.map((example) => (
                  <li key={example.title} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{example.title}</span>
                      {example.admin ? (
                        <span className="text-warning border-warning/40 rounded border px-1 text-[10px]">
                          {text("admin")}
                        </span>
                      ) : null}
                      <Button
                        variant="outline"
                        size="xs"
                        className="ml-auto"
                        disabled={disabled}
                        aria-label={`${text("apply")} ${example.title}`}
                        onClick={() => onApply(example)}
                      >
                        {text("apply")}
                      </Button>
                    </div>
                    <p className="text-muted-foreground">{example.note}</p>
                    <pre className="bg-muted overflow-x-auto rounded px-2 py-1 font-mono text-[11px] whitespace-pre-wrap">
                      {example.code}
                    </pre>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <p className="flex flex-wrap gap-3">
          <a
            href={MEASURES_GUIDE}
            target="_blank"
            rel="noreferrer"
            className="text-primary inline-flex items-center gap-1 underline-offset-2 hover:underline"
          >
            {text("guide")} <ExternalLink className="size-3" />
          </a>
          <a
            href={MEASURES_REFERENCE}
            target="_blank"
            rel="noreferrer"
            className="text-primary inline-flex items-center gap-1 underline-offset-2 hover:underline"
          >
            {text("reference")} <ExternalLink className="size-3" />
          </a>
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}
