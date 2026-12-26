"use client";
import { localizedRecordField } from "@/i18n/record-text";

import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { Plus } from "@/components/icons/animated";

import { LandFields } from "@/components/flow/land-fields";
import { KeyValueEditor } from "@/components/sources/kv-editor";
import { Button } from "@/components/ui/button";
import { TableQueryFields } from "@/components/flow/table-query";
import { NodeHeaderSlot } from "@/components/flow/node-header-slot";
import { ModeRow, ModeSwitch, TransformFields } from "@/components/flow/transform-steps";
import { PathField } from "@/components/flow/path-picker";
import type { FlowNodeData } from "@/components/flow/flow-node";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { VarInput } from "@/components/flow/var-input";
import { NOTIFY_TEMPLATES } from "@/lib/notify-templates";
import { isBoundary, NODE_META } from "@/lib/flow-types";
import { canRetry, parseNodeConfig } from "@/lib/flow-catalog";
import type { NodeDescription, ScriptDefinition } from "@/lib/contracts.gen";
import { cn } from "@/lib/utils";
import type { VarGroup } from "@/lib/flow-vars";
import { useNodeCatalog, useCapabilities, useCapability, useConnections } from "@/lib/hooks";
import { fetchResource, useCodeChange, useCodeResources } from "@/lib/code-change";

interface Props {
  node: { id: string; data: FlowNodeData } | null;
  onChange: (id: string, part: Partial<FlowNodeData>) => void;

  vars: VarGroup[];

  workflowId: string | null;








  fill?: boolean;
  inputNodes?: string[];
}

const DATABASE_MODES = [
  { value: "ui", label: "UI" },
  { value: "sql", label: "SQL" },
] as const;


const str = (config: Record<string, unknown>, key: string, fallback = "") =>
  config[key] === undefined || config[key] === null ? fallback : String(config[key]);

export function Inspector({ node, onChange, vars, workflowId, fill, inputNodes = [] }: Props) {
  const { locale: uiLocale } = useLocale();



  const [tab, setTab] = useState<"basic" | "advanced">("basic");
  const catalog = useNodeCatalog();
  const connections = useConnections();

  if (!node) {
    return (
      <p className="text-muted-foreground p-4 text-sm"> {translate("host:m_425bb6867224")} </p>
    );
  }

  const version = node.data.version || "1";
  const description = catalog.data?.find(
    (item) => item.kind === node.data.kind && item.version === version,
  );
  if (!description) {
    return (
      <div className="space-y-3 p-4 text-sm">
        <p>
          {catalog.isPending
            ? translate("host:m_c6b7f355b3cb")
            : catalog.isError
              ? translate("host:m_bb0d64265dca")
              : translate("host:m_af7a45604bd5", { v0: version })}
        </p>
        <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>
          {" "}
          {translate("host:m_7bdd5ce1e298")}{" "}
        </Button>
      </div>
    );
  }

  const config = node.data.config;
  const patch = (part: Record<string, unknown>) =>
    onChange(node.id, { config: { ...config, ...part } });

  return (


    <div className={cn("space-y-4 p-4", fill && "flex h-full min-h-0 flex-col")}>

      {isBoundary(node.data.kind) ? null : (
        <NodeHeaderSlot>
          <ModeSwitch
            mode={tab}
            onPick={setTab}
            options={[
              { value: "basic", label: translate("host:m_25c2fd632ab2") },
              { value: "advanced", label: translate("host:m_d6e61888b078") },
            ]}
          />
        </NodeHeaderSlot>
      )}

      {tab === "advanced" ? (
        <AdvancedFields node={node} onChange={onChange} description={description} />
      ) : version !== "1" ? (
        <VersionConfig
          key={`${node.id}:${version}:${JSON.stringify(config)}`}
          config={config}
          description={description}
          onApply={(next) => onChange(node.id, { config: next })}
        />
      ) : (
        <FieldGroup className={cn(fill && "flex min-h-0 flex-1 flex-col")}>
          {node.data.kind === "start" && (
            <Field>
              <FieldLabel>{translate("host:m_fcde9d2b09cf")}</FieldLabel>
              <KeyValueEditor
                value={(config.params ?? {}) as Record<string, string>}
                onChange={(params) => patch({ params })}
                keyPlaceholder="year"
                valuePlaceholder="2026"
              />
              <FieldDescription>
                {" "}
                {translate("host:m_4683f9d08e20")}{" "}
                <span className="figure">
                  {"{{" + node.data.label + translate("host:m_37858aac0464")}
                </span>{" "}
                {translate("host:m_56a77ba1f36d")}{" "}
              </FieldDescription>
            </Field>
          )}

          {node.data.kind === "end" && (
            <Field>
              <FieldLabel htmlFor="n-note">{translate("host:m_daede9881787")}</FieldLabel>
              <Textarea
                id="n-note"
                rows={2}
                value={str(config, "note")}
                placeholder={translate("host:m_ebecf6b72f3a")}
                onChange={(e) => patch({ note: e.target.value })}
              />
              <FieldDescription> {translate("host:m_b4b49468ed2c")} </FieldDescription>
            </Field>
          )}

          {(node.data.kind === "http" ||
            node.data.kind === "poll" ||
            node.data.kind === "iterate") && (
            <>
              <Field>


                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="n-url">{translate("host:m_37aac5b4e639")}</FieldLabel>
                  {node.data.kind !== "poll" ? (
                    <Select
                      value={str(config, "method", "GET")}
                      onValueChange={(v) => patch({ method: v })}
                    >
                      <SelectTrigger size="sm" className="figure h-7 w-20">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GET">GET</SelectItem>
                        <SelectItem value="POST">POST</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : null}
                </div>
                <VarInput
                  id="n-url"
                  grow
                  groups={vars}
                  placeholder={translate("host:m_58a9b9bf8b79")}
                  value={str(config, "url")}
                  onChange={(url) => patch({ url })}
                />
              </Field>

              <Field>
                <FieldLabel>{translate("host:m_1904a09fab00")}</FieldLabel>
                <KeyValueEditor
                  value={(config.query ?? {}) as Record<string, string>}
                  onChange={(v) => patch({ query: v })}
                  keyPlaceholder="start_date"
                  valuePlaceholder="{{开始.年份}}-01-01"
                  vars={vars}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_526558b775b1")} <span className="figure">&</span>{" "}
                  {translate("host:m_3fdc5a26965f")}{" "}
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel>{translate("host:m_cea1aafe9416")}</FieldLabel>
                <KeyValueEditor
                  value={(config.headers ?? {}) as Record<string, string>}
                  onChange={(v) => patch({ headers: v })}
                  keyPlaceholder="token"
                  valuePlaceholder="{{取 token}}"
                  vars={vars}
                />
              </Field>
            </>
          )}

          {(node.data.kind === "http" || node.data.kind === "iterate") && (
            <>
              {str(config, "method", "GET") === "POST" ? (
                <Field>
                  <FieldLabel htmlFor="n-body">{translate("host:m_c3760858cdb6")}</FieldLabel>
                  <VarInput
                    id="n-body"
                    multiline
                    rows={5}
                    groups={vars}
                    className="min-h-20"
                    value={str(config, "body")}
                    onChange={(body) => patch({ body })}
                  />
                </Field>
              ) : null}

              <Field>



                <FieldLabel htmlFor="n-pluck">{translate("host:m_a51c413bb77f")}</FieldLabel>
                <PathField
                  id="n-pluck"
                  want="value"
                  workflowId={workflowId}
                  nodeId={node.id}
                  placeholder={translate("host:m_220a855e6496")}
                  value={str(config, "pluck")}
                  onChange={(pluck) => patch({ pluck })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_307d9e80fd2f")}
                  <b className="font-medium">{translate("host:m_e75d8132c3c3")}</b>{" "}
                  {translate("host:m_e94412c785b8")}{" "}
                  <span className="figure">{"{{" + node.data.label + "}}"}</span>{" "}
                  {translate("host:m_c7bea5876be9")}{" "}
                </FieldDescription>
              </Field>

              {!config.pluck ? (
                <>
                  <Field>
                    <FieldLabel htmlFor="n-items">{translate("host:m_97700fabfbc3")}</FieldLabel>
                    <PathField
                      id="n-items"
                      want="rows"
                      workflowId={workflowId}
                      nodeId={node.id}
                      value={str(config, "items_path", "$")}
                      onChange={(items_path) => patch({ items_path })}
                    />
                    <FieldDescription>
                      {" "}
                      {translate("host:m_fc632682bd75")} <span className="figure">$</span>。
                    </FieldDescription>
                  </Field>
                  {!config.ready_path ? (
                    <Field>
                      <FieldLabel htmlFor="n-page">{translate("host:m_41299d9be866")}</FieldLabel>
                      <div className="flex gap-2">
                        <Input
                          id="n-page"
                          className="figure"
                          placeholder={translate("host:m_05100e799243")}
                          value={str(config, "page_param")}
                          onChange={(e) => patch({ page_param: e.target.value })}
                        />
                        <Input
                          className="figure"
                          placeholder="$.has_more"
                          value={str(config, "has_more_path")}
                          onChange={(e) => patch({ has_more_path: e.target.value })}
                        />
                      </div>
                    </Field>
                  ) : null}
                </>
              ) : null}
            </>
          )}

          {node.data.kind === "http" && (
            <WaitFields config={config} patch={patch} workflowId={workflowId} nodeId={node.id} />
          )}

          {node.data.kind === "poll" && (
            <>
              <Field>



                <FieldLabel htmlFor="n-ready">{translate("host:m_97112dc3bd5c")}</FieldLabel>
                <PathField
                  id="n-ready"
                  want="flag"
                  workflowId={workflowId}
                  nodeId={node.id}
                  value={str(config, "ready_path", "$.data")}
                  onChange={(ready_path) => patch({ ready_path })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_876566ef3ab7")}
                  <b className="font-medium">{translate("host:m_2f45795e8d12")}</b>
                  {translate("host:m_1e7801c67b83")}{" "}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="n-items2">{translate("host:m_cdc32dddd095")}</FieldLabel>
                <PathField
                  id="n-items2"
                  want="rows"
                  workflowId={workflowId}
                  nodeId={node.id}
                  value={str(config, "items_path", "$.data")}
                  onChange={(items_path) => patch({ items_path })}
                />
              </Field>




              <WaitBudgetFields config={config} patch={patch} />
            </>
          )}

          {node.data.kind === "script" && <ScriptFields config={config} patch={patch} />}

          {node.data.kind === "tool" && (
            <ToolFields
              config={config}
              patch={patch}
              vars={vars}
              workflowId={workflowId}
              nodeId={node.id}
            />
          )}

          {node.data.kind === "transform" && (
            <TransformFields
              config={config}
              patch={patch}
              vars={vars}
              fill={fill}
              sqlField={
                <Field>
                  <FieldLabel htmlFor="n-sql">SQL</FieldLabel>
                  <VarInput
                    id="n-sql"
                    multiline
                    rows={7}
                    groups={vars}
                    className="min-h-32"
                    value={str(config, "sql")}
                    onChange={(sql) => patch({ sql })}
                  />
                  <FieldDescription>
                    {" "}
                    {translate("host:m_f2f07e2994bf")} <span className="figure">input</span>{" "}
                    {translate("host:m_568425a18366")} <b>{translate("host:m_a0e87f3a6dc0")}</b>
                    {translate("host:m_84ac56fe5974")}{" "}
                    <span className="figure">{translate("host:m_bb5f97e7b349")}</span>
                    {translate("host:m_e9ab31aafda1")}{" "}
                    <span className="figure">{translate("host:m_6d62fdaaaad6")}</span>。
                  </FieldDescription>
                </Field>
              }
            />
          )}

          {node.data.kind === "iterate" && (
            <>
              <Field>
                <FieldLabel htmlFor="n-items3">{translate("host:m_baf30cf98b3b")}</FieldLabel>
                <PathField
                  id="n-items3"
                  want="rows"
                  workflowId={workflowId}
                  nodeId={node.id}
                  value={str(config, "items_path", "$")}
                  onChange={(items_path) => patch({ items_path })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_11b80e7f8f5c")}{" "}
                  <span className="figure">{translate("host:m_1b9c30a97efe")}</span>{" "}
                  {translate("host:m_453f72cf2586")}{" "}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel>{translate("host:m_abea08a59372")}</FieldLabel>
                <div className="flex items-center gap-2">
                  <Input
                    className="figure w-20"
                    aria-label={translate("host:m_f33bc7f6cdbb")}
                    value={str(config, "concurrency", "4")}
                    onChange={(e) => patch({ concurrency: Number(e.target.value) || 1 })}
                  />
                  <Select
                    value={str(config, "on_error", "stop")}
                    onValueChange={(v) => patch({ on_error: v })}
                  >
                    <SelectTrigger size="sm" className="flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="stop">{translate("host:m_b60764040e8f")}</SelectItem>
                      <SelectItem value="skip">{translate("host:m_97eef3997fe1")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <FieldDescription> {translate("host:m_8273cfa5174b")} </FieldDescription>
              </Field>
            </>
          )}

          {node.data.kind === "rename" && (
            <RenameEditor
              rules={(config.rules ?? []) as RenameRow[]}
              keepUnmapped={config.keep_unmapped !== false}
              onChange={(rules, keep_unmapped) => patch({ rules, keep_unmapped })}
            />
          )}

          {node.data.kind === "template" && (
            <Field>
              <FieldLabel htmlFor="n-tpl">{translate("host:m_62b95daecb7f")}</FieldLabel>
              <Textarea
                id="n-tpl"
                className="figure min-h-32"
                placeholder={"{% for r in rows %}{{ r.id }},{% endfor %}"}
                value={str(config, "template")}
                onChange={(e) => patch({ template: e.target.value })}
              />
              <FieldDescription>
                {" "}
                {translate("host:m_ae76fd6a7398")} <span className="figure">rows</span>{" "}
                {translate("host:m_db2973730126")} <span className="figure">count</span>
                {translate("host:m_c9e55f252ce6")}{" "}
              </FieldDescription>
            </Field>
          )}

          {node.data.kind === "condition" && (
            <ConditionEditor
              vars={vars}
              conditions={(config.conditions ?? []) as ConditionRow[]}
              logic={str(config, "logic", "and")}
              onChange={(conditions, logic) => patch({ conditions, logic })}
            />
          )}

          {node.data.kind === "loop" && (
            <>
              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="n-url">{translate("host:m_37aac5b4e639")}</FieldLabel>
                  <Select
                    value={str(config, "method", "GET")}
                    onValueChange={(v) => patch({ method: v })}
                  >
                    <SelectTrigger size="sm" className="figure h-7 w-20">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="GET">GET</SelectItem>
                      <SelectItem value="POST">POST</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <VarInput
                  id="n-url"
                  grow
                  groups={vars}
                  placeholder="https://upstream/api/list"
                  value={str(config, "url")}
                  onChange={(url) => patch({ url })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_2fac94e57e1f")}{" "}
                  <span className="figure">{"{{loop.cursor}}"}</span>{" "}
                  {translate("host:m_6a00b717b822")}{" "}
                  <span className="figure">{"{{loop.index}}"}</span>{" "}
                  {translate("host:m_1d43976577a6")}{" "}
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel>{translate("host:m_1904a09fab00")}</FieldLabel>
                <KeyValueEditor
                  value={(config.query ?? {}) as Record<string, string>}
                  onChange={(v) => patch({ query: v })}
                  keyPlaceholder="cursor"
                  valuePlaceholder="{{loop.cursor}}"
                  vars={vars}
                />
              </Field>
              <Field>
                <FieldLabel>{translate("host:m_cea1aafe9416")}</FieldLabel>
                <KeyValueEditor
                  value={(config.headers ?? {}) as Record<string, string>}
                  onChange={(v) => patch({ headers: v })}
                  keyPlaceholder="Authorization"
                  valuePlaceholder="Bearer {{secret.名字}}"
                  vars={vars}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="n-items">{translate("host:m_97700fabfbc3")}</FieldLabel>
                <PathField
                  id="n-items"
                  want="rows"
                  workflowId={workflowId}
                  nodeId={node.id}
                  value={str(config, "items_path", "$")}
                  onChange={(items_path) => patch({ items_path })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="n-cursor">{translate("host:m_9e3212f9ed73")}</FieldLabel>
                <PathField
                  id="n-cursor"
                  want="value"
                  workflowId={workflowId}
                  nodeId={node.id}
                  placeholder="$.next_cursor"
                  value={str(config, "cursor_path")}
                  onChange={(cursor_path) => patch({ cursor_path })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_b7205816c02b")}{" "}
                  <span className="figure">{"{{loop.cursor}}"}</span>{" "}
                  {translate("host:m_6d6493fe1730")}{" "}
                </FieldDescription>
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="n-initial">{translate("host:m_0317c79a9dd2")}</FieldLabel>
                <Input
                  id="n-initial"
                  className="figure w-40"
                  value={str(config, "initial_cursor")}
                  onChange={(e) => patch({ initial_cursor: e.target.value })}
                />
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor="n-max">{translate("host:m_c6d87047ccf2")}</FieldLabel>
                <Input
                  id="n-max"
                  type="number"
                  className="figure w-24"
                  value={str(config, "max_iterations", "100")}
                  onChange={(e) => patch({ max_iterations: Number(e.target.value) || 100 })}
                />
              </Field>
              <FieldDescription className="-mt-2">
                {" "}
                {translate("host:m_3b4ed82325c3")}{" "}
              </FieldDescription>
            </>
          )}

          {node.data.kind === "aggregate" && (
            <>
              <Field>
                <FieldLabel htmlFor="n-mode">{translate("host:m_83d2e36d0297")}</FieldLabel>
                <Select
                  value={str(config, "mode", "concat")}
                  onValueChange={(v) => patch({ mode: v })}
                >
                  <SelectTrigger id="n-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="concat">{translate("host:m_fa11dd431c97")}</SelectItem>
                    <SelectItem value="first">{translate("host:m_9e0e80924801")}</SelectItem>
                  </SelectContent>
                </Select>
                <FieldDescription> {translate("host:m_9da14ebe9074")} </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="n-dedupe">{translate("host:m_f15cde5a7c4e")}</FieldLabel>
                <Input
                  id="n-dedupe"
                  className="figure"
                  placeholder={translate("host:m_db5e99f63f26")}
                  value={((config.dedupe_by ?? []) as string[]).join(", ")}
                  onChange={(e) =>
                    patch({
                      dedupe_by: e.target.value
                        .split(",")
                        .map((x) => x.trim())
                        .filter(Boolean),
                    })
                  }
                />
                <FieldDescription>{translate("host:m_98a549a535d1")}</FieldDescription>
              </Field>
            </>
          )}

          {node.data.kind === "database" && (
            <>
              <Field>
                <FieldLabel>{translate("host:m_186be2232e2c")}</FieldLabel>
                <Select
                  value={str(config, "connection_id") || undefined}
                  onValueChange={(v) => patch({ connection_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={translate("host:m_dfec09c4f1d2")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(connections.data ?? []).map((item) => (
                      <SelectItem key={item.spec.id} value={item.spec.id}>
                        {localizedRecordField(item.spec, "name", uiLocale)}（{item.spec.kind}）
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription> {translate("host:m_7d8fad9846af")} </FieldDescription>
              </Field>



              <ModeRow
                label={translate("host:m_3e8a78047742")}
                mode={str(config, "mode", "sql") === "ui" ? "ui" : "sql"}
                onPick={(mode) => patch({ mode })}
                options={DATABASE_MODES}
              />

              {str(config, "mode", "sql") === "ui" ? (
                <TableQueryFields
                  connectionId={str(config, "connection_id")}
                  config={config}
                  patch={patch}
                  onUseSql={(sql) => patch({ mode: "sql", sql })}
                />
              ) : (
                <Field>
                  <FieldLabel htmlFor="n-dbsql">SQL</FieldLabel>
                  <VarInput
                    id="n-dbsql"
                    multiline
                    rows={6}
                    groups={vars}
                    className="min-h-24"
                    placeholder="SELECT * FROM t WHERE year = '{{开始.year}}'"
                    value={str(config, "sql")}
                    onChange={(sql) => patch({ sql })}
                  />
                  <FieldDescription> {translate("host:m_6af8b56edf20")} </FieldDescription>
                </Field>
              )}





            </>
          )}

          {node.data.kind === "object" && (
            <>
              <Field>
                <FieldLabel htmlFor="n-endpoint">Endpoint</FieldLabel>
                <Input
                  id="n-endpoint"
                  className="figure"
                  placeholder={translate("host:m_b8b0f1255f3f")}
                  value={str(config, "endpoint_url")}
                  onChange={(e) => patch({ endpoint_url: e.target.value })}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field>
                  <FieldLabel htmlFor="n-bucket">Bucket</FieldLabel>
                  <Input
                    id="n-bucket"
                    className="figure"
                    value={str(config, "bucket")}
                    onChange={(e) => patch({ bucket: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="n-region">Region</FieldLabel>
                  <Input
                    id="n-region"
                    className="figure"
                    placeholder="cn-north-1"
                    value={str(config, "region")}
                    onChange={(e) => patch({ region: e.target.value })}
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="n-key">{translate("host:m_24d429b681f5")}</FieldLabel>
                <VarInput
                  id="n-key"
                  groups={vars}
                  placeholder={translate("host:m_9b5290dcb12c")}
                  value={str(config, "key")}
                  onChange={(key) => patch({ key })}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field>
                  <FieldLabel htmlFor="n-ak">Access Key</FieldLabel>
                  <Input
                    id="n-ak"
                    className="figure"
                    value={str(config, "access_key_id")}
                    onChange={(e) => patch({ access_key_id: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="n-sk">Secret Key</FieldLabel>
                  <VarInput
                    id="n-sk"
                    groups={vars}
                    placeholder="{{secret.oss_sk}}"
                    value={str(config, "secret_access_key")}
                    onChange={(secret_access_key) => patch({ secret_access_key })}
                  />
                </Field>
              </div>
              <FileFormatFields config={config} patch={patch} />
            </>
          )}

          {node.data.kind === "file" && (
            <>
              <Field>
                <FieldLabel htmlFor="n-fileurl">{translate("host:m_37aac5b4e639")}</FieldLabel>
                <VarInput
                  id="n-fileurl"
                  groups={vars}
                  placeholder={translate("host:m_2a8a081ad8a3")}
                  value={str(config, "url")}
                  onChange={(url) => patch({ url })}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="n-filepath">{translate("host:m_f89291b102fb")}</FieldLabel>
                <Input
                  id="n-filepath"
                  className="figure"
                  placeholder="inbox/2026-09.csv"
                  value={str(config, "path")}
                  onChange={(e) => patch({ path: e.target.value })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_3193cd05fee2")} <span className="figure">..</span>{" "}
                  {translate("host:m_05dbbc81b1eb")}{" "}
                </FieldDescription>
              </Field>
              <FileFormatFields config={config} patch={patch} />
            </>
          )}

          {node.data.kind === "notify" && (
            <>
              <Field>
                <FieldLabel htmlFor="n-channel">{translate("host:m_c35ffb529d5d")}</FieldLabel>
                <Select
                  value={str(config, "channel", "custom")}
                  onValueChange={(v) => patch({ channel: v })}
                >
                  <SelectTrigger id="n-channel">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">{translate("host:m_798d5a370157")}</SelectItem>
                    <SelectItem value="wecom">{translate("host:m_f3943a7b3681")}</SelectItem>
                    <SelectItem value="dingtalk">{translate("host:m_27389885c97c")}</SelectItem>
                    <SelectItem value="feishu">{translate("host:m_7e4419d1de25")}</SelectItem>
                    <SelectItem value="slack">Slack</SelectItem>
                  </SelectContent>
                </Select>
                <FieldDescription>{translate("host:m_a9732d3a0544")}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="n-hookurl">{translate("host:m_658c62655296")}</FieldLabel>
                <VarInput
                  id="n-hookurl"
                  grow
                  groups={vars}
                  placeholder="https://qyapi.weixin.qq.com/…/send?key={{secret.wecom_key}}"
                  value={str(config, "url")}
                  onChange={(url) => patch({ url })}
                />
              </Field>
              <Field>
                <FieldLabel>{translate("host:m_cea1aafe9416")}</FieldLabel>
                <KeyValueEditor
                  value={(config.headers ?? {}) as Record<string, string>}
                  onChange={(v) => patch({ headers: v })}
                  keyPlaceholder="Authorization"
                  valuePlaceholder="Bearer {{secret.名字}}"
                  vars={vars}
                />
                <FieldDescription> {translate("host:m_c59130eb3432")} </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="n-msg">{translate("host:m_50d4b51a494a")}</FieldLabel>
                <div className="flex flex-wrap gap-1.5 pb-1">
                  <span className="text-muted-foreground self-center text-xs">
                    {translate("host:m_64011d720f8c")}
                  </span>
                  {NOTIFY_TEMPLATES.map((t) => (
                    <Button
                      key={t.key}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs"
                      title={t.hint}


                      onClick={() => patch({ template: t.body, channel: t.channel })}
                    >
                      {localizedRecordField(t, "label", uiLocale)}
                    </Button>
                  ))}
                </div>
                <Textarea
                  id="n-msg"
                  rows={4}
                  className="figure resize-y"
                  placeholder={translate("host:m_b26bc7c8b992")}
                  value={str(config, "template")}
                  onChange={(e) => patch({ template: e.target.value })}
                />
                <FieldDescription>
                  {" "}
                  {translate("host:m_804ccfb039ef")} <b className="font-medium">Jinja2</b>
                  {translate("host:m_b900a747acd7")} <span className="figure">{"{{ count }}"}</span>
                  、<span className="figure">{"{{ rows }}"}</span>{" "}
                  {translate("host:m_7717992aea1d")}{" "}
                  <span className="figure">{translate("host:m_de46ffbb3b58")}</span>
                  {translate("host:m_f031bd80eae8")}{" "}
                  <span className="figure">{"{{ run.name }}"}</span>、
                  <span className="figure">{"{{ run.run_id }}"}</span>、
                  <span className="figure">{"{{ run.started_at }}"}</span>、
                  <span className="figure">{"{{ run.url }}"}</span>{" "}
                  {translate("host:m_758e48836cb2")} <span className="figure">steps</span>{" "}
                  {translate("host:m_67ae0f52b043")}{" "}
                  <span className="figure">{translate("host:m_99cdde58b9b7")}</span>。
                </FieldDescription>
              </Field>
            </>
          )}

          {node.data.kind === "land" && (
            <LandFields
              key={node.id}
              config={config}
              patch={patch}
              workflowId={workflowId}
              nodeId={node.id}
              inputNodes={inputNodes}
            />
          )}

          {node.data.kind === "write" && (
            <>
              <Field>
                <FieldLabel>{translate("host:m_0b4ee8a0cf04")}</FieldLabel>
                <Select
                  value={str(config, "connection_id") || undefined}
                  onValueChange={(v) => patch({ connection_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={translate("host:m_dfec09c4f1d2")} />
                  </SelectTrigger>
                  <SelectContent>
                    {(connections.data ?? []).map((item) => (
                      <SelectItem
                        key={item.spec.id}
                        value={item.spec.id}
                        disabled={item.spec.read_only}
                      >
                        {localizedRecordField(item.spec, "name", uiLocale)}
                        {item.spec.read_only ? translate("host:m_a447abddb436") : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription> {translate("host:m_27fa51b17288")} </FieldDescription>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field>
                  <FieldLabel htmlFor="n-wtable">{translate("host:m_d225bb3fe5ee")}</FieldLabel>
                  <Input
                    id="n-wtable"
                    className="figure"
                    value={str(config, "table")}
                    onChange={(e) => patch({ table: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="n-wschema">Schema</FieldLabel>
                  <Input
                    id="n-wschema"
                    className="figure"
                    placeholder={translate("host:m_17c23b9ad2ab")}
                    value={str(config, "schema_name")}
                    onChange={(e) => patch({ schema_name: e.target.value })}
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="n-wmode">{translate("host:m_fb0413772e2f")}</FieldLabel>
                <Select
                  value={str(config, "mode", "append")}
                  onValueChange={(v) => patch({ mode: v })}
                >
                  <SelectTrigger id="n-wmode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="append">{translate("host:m_d91017c932b5")}</SelectItem>
                    <SelectItem value="upsert">{translate("host:m_a9fdf68cc429")}</SelectItem>
                    <SelectItem value="replace">{translate("host:m_7caf26dcb717")}</SelectItem>
                  </SelectContent>
                </Select>
                <FieldDescription> {translate("host:m_a3f228b0ebea")} </FieldDescription>
              </Field>
              {str(config, "mode", "append") === "upsert" ? (
                <Field>
                  <FieldLabel htmlFor="n-wpk">{translate("host:m_61b2c43cd5b3")}</FieldLabel>
                  <Input
                    id="n-wpk"
                    className="figure"
                    placeholder={translate("host:m_5a5e0819b890")}
                    value={((config.primary_key ?? []) as string[]).join(", ")}
                    onChange={(e) =>
                      patch({
                        primary_key: e.target.value
                          .split(",")
                          .map((x) => x.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                  <FieldDescription> {translate("host:m_7ce612235087")} </FieldDescription>
                </Field>
              ) : null}
            </>
          )}
        </FieldGroup>
      )}
    </div>
  );
}





interface ConditionRow {
  left: string;
  operator: string;
  right: string;
}

const OPERATORS: { value: string; label: string; needsRight: boolean }[] = [
  {
    value: "not_empty",
    get label() {
      return translate("host:m_1a160efcb337");
    },
    needsRight: false,
  },
  {
    value: "empty",
    get label() {
      return translate("host:m_6f0db35f5cdb");
    },
    needsRight: false,
  },
  {
    value: "eq",
    get label() {
      return translate("host:m_4bc69a0562ff");
    },
    needsRight: true,
  },
  {
    value: "ne",
    get label() {
      return translate("host:m_9678e3a7cb3c");
    },
    needsRight: true,
  },
  {
    value: "contains",
    get label() {
      return translate("host:m_107319b8b39d");
    },
    needsRight: true,
  },
  {
    value: "not_contains",
    get label() {
      return translate("host:m_5f60ffcf600a");
    },
    needsRight: true,
  },
  {
    value: "gt",
    get label() {
      return translate("host:m_b4614ab230a5");
    },
    needsRight: true,
  },
  {
    value: "gte",
    get label() {
      return translate("host:m_e1feef07d1b8");
    },
    needsRight: true,
  },
  {
    value: "lt",
    get label() {
      return translate("host:m_a39accd3595f");
    },
    needsRight: true,
  },
  {
    value: "lte",
    get label() {
      return translate("host:m_035d78382d6f");
    },
    needsRight: true,
  },
];

function ConditionEditor({
  vars,
  conditions,
  logic,
  onChange,
}: {
  vars: VarGroup[];
  conditions: ConditionRow[];
  logic: string;
  onChange: (conditions: ConditionRow[], logic: string) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const update = (index: number, part: Partial<ConditionRow>) =>
    onChange(
      conditions.map((row, i) => (i === index ? { ...row, ...part } : row)),
      logic,
    );

  return (
    <Field>
      <FieldLabel>{translate("host:m_af704ba2526c")}</FieldLabel>
      <div className="space-y-2">
        {conditions.map((row, index) => {
          const needsRight = OPERATORS.find((o) => o.value === row.operator)?.needsRight ?? true;
          return (
            <div key={index} className="space-y-1.5 rounded-sm border p-2">
              {index > 0 ? (
                <Select value={logic} onValueChange={(v) => onChange(conditions, v)}>
                  <SelectTrigger size="sm" className="w-20">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="and">{translate("host:m_8913b8b6e1ef")}</SelectItem>
                    <SelectItem value="or">{translate("host:m_5b7bbecff860")}</SelectItem>
                  </SelectContent>
                </Select>
              ) : null}
              <div className="flex items-center gap-1.5">
                <VarInput
                  className="h-8 flex-1"
                  groups={vars}
                  placeholder={translate("host:m_0d7949a0350f")}
                  value={row.left}
                  onChange={(left) => update(index, { left })}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 shrink-0"
                  aria-label={translate("host:m_96d7b159d24e")}
                  onClick={() =>
                    onChange(
                      conditions.filter((_, i) => i !== index),
                      logic,
                    )
                  }
                >
                  <X />
                </Button>
              </div>
              <div className="flex items-center gap-1.5">
                <Select value={row.operator} onValueChange={(v) => update(index, { operator: v })}>
                  <SelectTrigger size="sm" className={needsRight ? "w-[45%]" : "flex-1"}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OPERATORS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {localizedRecordField(o, "label", uiLocale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {needsRight ? (
                  <Input
                    className="figure h-8 flex-1"
                    placeholder={translate("host:m_cda1d55c5231")}
                    value={row.right}
                    onChange={(e) => update(index, { right: e.target.value })}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => onChange([...conditions, { left: "", operator: "eq", right: "" }], logic)}
        >
          <Plus /> {translate("host:m_236878c0b380")}{" "}
        </Button>
      </div>
      <FieldDescription>
        {" "}
        {translate("host:m_8ae99de8d4f7")}{" "}
        <span className="figure">{translate("host:m_62824d79585b")}</span>{" "}
        {translate("host:m_f0586aa73038")}{" "}
        <span className="figure">{translate("host:m_bff1816cf31f")}</span>{" "}
        {translate("host:m_5d00c068bb82")} <br /> {translate("host:m_18fc76db4080")}{" "}
        <span className="figure">{translate("host:m_91153238c6a3")}</span>{" "}
        {translate("host:m_338b8039964f")}{" "}
      </FieldDescription>
    </Field>
  );
}





interface RenameRow {
  source: string;
  target: string;
}

function RenameEditor({
  rules,
  keepUnmapped,
  onChange,
}: {
  rules: RenameRow[];
  keepUnmapped: boolean;
  onChange: (rules: RenameRow[], keepUnmapped: boolean) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const update = (index: number, part: Partial<RenameRow>) =>
    onChange(
      rules.map((row, i) => (i === index ? { ...row, ...part } : row)),
      keepUnmapped,
    );

  return (
    <>
      <Field>
        <FieldLabel>{translate("host:m_379b38ac7cd5")}</FieldLabel>
        <div className="space-y-1.5">
          {rules.map((row, index) => (
            <div key={index} className="flex items-center gap-1.5">
              <Input
                className="figure h-8 flex-1"
                placeholder="Entity"
                value={row.source}
                onChange={(e) => update(index, { source: e.target.value })}
              />
              <span className="text-muted-foreground shrink-0 text-xs">→</span>
              <Input
                className="figure h-8 flex-1"
                placeholder="entity_id"
                value={row.target}
                onChange={(e) => update(index, { target: e.target.value })}
              />
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground size-8 shrink-0"
                aria-label={translate("host:m_9e52809e2542")}
                onClick={() =>
                  onChange(
                    rules.filter((_, i) => i !== index),
                    keepUnmapped,
                  )
                }
              >
                <X />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => onChange([...rules, { source: "", target: "" }], keepUnmapped)}
          >
            <Plus /> {translate("host:m_99049e59a6e8")}{" "}
          </Button>
        </div>
        <FieldDescription> {translate("host:m_b1962f2d63fc")} </FieldDescription>
      </Field>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="keep-unmapped">{translate("host:m_1338a4131194")}</FieldLabel>
        <Switch
          id="keep-unmapped"
          checked={keepUnmapped}
          onCheckedChange={(v) => onChange(rules, v)}
        />
      </Field>
    </>
  );
}


function FileFormatFields({
  config,
  patch,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const format = str(config, "format", "csv");
  return (
    <>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="n-format">{translate("host:m_0e8b1c78c5f3")}</FieldLabel>
        <Select value={format} onValueChange={(v) => patch({ format: v })}>
          <SelectTrigger id="n-format" className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="csv">CSV</SelectItem>
            <SelectItem value="json">JSON</SelectItem>
            <SelectItem value="jsonl">JSON Lines</SelectItem>
            <SelectItem value="parquet">Parquet</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {format === "csv" ? (
        <div className="grid grid-cols-2 gap-2">
          <Field>
            <FieldLabel htmlFor="n-delim">{translate("host:m_0415f31a96cd")}</FieldLabel>
            <Input
              id="n-delim"
              className="figure"
              value={str(config, "delimiter", ",")}
              onChange={(e) => patch({ delimiter: e.target.value || "," })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="n-enc">{translate("host:m_e66883ffd17e")}</FieldLabel>
            <Input
              id="n-enc"
              className="figure"
              placeholder="utf-8 / gbk"
              value={str(config, "encoding", "utf-8")}
              onChange={(e) => patch({ encoding: e.target.value || "utf-8" })}
            />
          </Field>
        </div>
      ) : null}
      {format === "json" ? (
        <Field>
          <FieldLabel htmlFor="n-jsonpath">{translate("host:m_97700fabfbc3")}</FieldLabel>

          <PathField
            id="n-jsonpath"
            want="rows"
            workflowId={null}
            value={str(config, "items_path", "$")}
            onChange={(items_path) => patch({ items_path })}
          />
        </Field>
      ) : null}
    </>
  );
}













function WaitFields({
  config,
  patch,
  workflowId,
  nodeId,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
  workflowId: string | null;
  nodeId: string;
}) {
  const { locale: uiLocale } = useLocale();

  const on = Boolean(config.ready_path);
  return (
    <>
      <Field orientation="horizontal">
        <Switch
          id="n-wait"
          checked={on}
          onCheckedChange={(checked) =>

            patch(
              checked
                ? { ready_path: "$.data", method: "GET", page_param: "" }
                : { ready_path: "" },
            )
          }
        />
        <FieldLabel htmlFor="n-wait">{translate("host:m_d8f059a2d1f5")}</FieldLabel>
      </Field>
      <FieldDescription className="-mt-2">
        {" "}
        {translate("host:m_ce133abadeff")}{" "}
        <span className="figure">{translate("host:m_e65d182ba6dd")}</span>{" "}
        {translate("host:m_d94633a29e30")}{" "}
      </FieldDescription>
      {on ? (
        <>
          <Field>
            <FieldLabel htmlFor="n-ready-flag">{translate("host:m_97112dc3bd5c")}</FieldLabel>
            <PathField
              id="n-ready-flag"
              want="flag"
              workflowId={workflowId}
              nodeId={nodeId}
              value={str(config, "ready_path", "$.data")}
              onChange={(ready_path) => patch({ ready_path })}
            />
            <FieldDescription>
              {" "}
              {translate("host:m_876566ef3ab7")}
              <b className="font-medium">{translate("host:m_2f45795e8d12")}</b>
              {translate("host:m_25afd9f23600")}{" "}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="n-success-flag">{translate("host:m_21cbe6d88c4b")}</FieldLabel>
            <PathField
              id="n-success-flag"
              want="flag"
              workflowId={workflowId}
              nodeId={nodeId}
              value={str(config, "success_path", "$.status")}
              onChange={(success_path) => patch({ success_path })}
            />
            <FieldDescription>
              {" "}
              {translate("host:m_96e2e7470673")} <span className="figure">false</span>{" "}
              {translate("host:m_2796d889ead3")}{" "}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="n-message">{translate("host:m_6d2a90b78d3b")}</FieldLabel>
            <PathField
              id="n-message"
              want="value"
              workflowId={workflowId}
              nodeId={nodeId}
              value={str(config, "message_path", "$.message")}
              onChange={(message_path) => patch({ message_path })}
            />
            <FieldDescription>{translate("host:m_5bddf473c9cb")}</FieldDescription>
          </Field>
          <WaitBudgetFields config={config} patch={patch} />
        </>
      ) : null}
    </>
  );
}


function WaitBudgetFields({
  config,
  patch,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const timeout = Number(config.timeout_seconds ?? 86400);
  const interval = Number(config.interval_seconds ?? 10);
  return (
    <>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="n-wait-timeout">{translate("host:m_523db149433f")}</FieldLabel>
        <Input
          id="n-wait-timeout"
          type="number"
          className="figure w-24"
          min={0.1}
          max={168}
          step={0.5}
          value={String(Number((timeout / 3600).toFixed(2)))}
          onChange={(e) =>
            patch({
              timeout_seconds: Math.round(
                Math.min(168, Math.max(0.01, Number(e.target.value) || 24)) * 3600,
              ),
            })
          }
        />
        <span className="text-muted-foreground text-xs">{translate("host:m_3b6fefc50feb")}</span>
      </Field>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="n-wait-interval">{translate("host:m_ffc4b0f8841e")}</FieldLabel>
        <Input
          id="n-wait-interval"
          type="number"
          className="figure w-24"
          min={1}
          max={600}
          value={String(interval)}
          onChange={(e) =>
            patch({ interval_seconds: Math.min(600, Math.max(1, Number(e.target.value) || 10)) })
          }
        />
        <span className="text-muted-foreground text-xs">{translate("host:m_9dcdc2b289b9")}</span>
      </Field>
      <FieldDescription className="-mt-2"> {translate("host:m_b7235d9f1d76")} </FieldDescription>
    </>
  );
}







function AdvancedFields({
  node,
  onChange,
  description,
}: {
  node: { id: string; data: FlowNodeData };
  onChange: (id: string, part: Partial<FlowNodeData>) => void;
  description: NodeDescription;
}) {
  const { locale: uiLocale } = useLocale();

  const retry = node.data.retry ?? {};
  const attempts = retry.attempts ?? 0;
  const timeout = node.data.request_timeout_seconds ?? 60;
  const repeatable = canRetry(description, node.data.config);

  return (
    <FieldGroup>
      <Field>
        <FieldLabel>{translate("host:m_9cbf945e2191")}</FieldLabel>
        <div className="flex gap-1">
          {(
            [
              [0, translate("host:m_4e89cef21281")],
              [3, translate("host:m_32eec4cf1fc8")],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              disabled={!repeatable && value > 0}
              variant={attempts > 0 === value > 0 ? "default" : "outline"}
              className="h-7 flex-1 text-xs"
              onClick={() =>
                onChange(node.id, {
                  retry: value === 0 ? undefined : { attempts: 3, interval_seconds: 2 },
                })
              }
            >
              {label}
            </Button>
          ))}
        </div>
        {repeatable ? (
          <FieldDescription>
            {" "}
            {translate("host:m_fc36bd135a9b")}
            <b>{translate("host:m_b0847d629e3a")}</b> {translate("host:m_8589e259e553")}{" "}
          </FieldDescription>
        ) : (

          <FieldDescription className="text-destructive">
            {" "}
            {translate("host:m_d88976783583")}{" "}
            {attempts > 0 ? (
              <>
                {" "}
                <b>
                  {translate("host:m_c1650aeff684")}
                  {attempts} {translate("host:m_7c9b06fa483d")}
                </b>{" "}
                {translate("host:m_0477cd74c4f8")}{" "}
              </>
            ) : null}
          </FieldDescription>
        )}
      </Field>

      {attempts > 0 && repeatable ? (
        <Field>
          <FieldLabel>{translate("host:m_49c0a1e5a569")}</FieldLabel>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              className="figure w-20"
              min={0.1}
              max={60}
              value={String(retry.interval_seconds ?? 2)}
              onChange={(e) =>
                onChange(node.id, {
                  retry: { attempts, interval_seconds: Number(e.target.value) || 2 },
                })
              }
            />
            <span className="text-muted-foreground text-xs">
              {translate("host:m_00aad8637a8a")}
            </span>
            <Input
              type="number"
              className="figure w-20"
              min={1}
              max={5}
              value={String(attempts)}
              onChange={(e) =>
                onChange(node.id, {
                  retry: {
                    attempts: Math.min(5, Math.max(1, Number(e.target.value) || 1)),
                    interval_seconds: retry.interval_seconds ?? 2,
                  },
                })
              }
            />
            <span className="text-muted-foreground text-xs">
              {translate("host:m_172fb7e67b9b")}
            </span>
          </div>
          <FieldDescription> {translate("host:m_f4e815f2f9cc")} </FieldDescription>
        </Field>
      ) : null}

      <Field>
        <FieldLabel>{translate("host:m_654c77bac636")}</FieldLabel>
        <div className="flex gap-1">
          <Button size="sm" variant="default" className="h-7 flex-1 text-xs">
            {" "}
            {translate("host:m_af003ed55afb")}{" "}
          </Button>


          <Button size="sm" variant="outline" disabled className="h-7 flex-1 text-xs">
            {" "}
            {translate("host:m_5c624bb4d408")}{" "}
          </Button>
        </div>
        <FieldDescription> {translate("host:m_93659fc91464")} </FieldDescription>
      </Field>

      <Field orientation="horizontal">
        <FieldLabel htmlFor="n-req-timeout">{translate("host:m_371421489825")}</FieldLabel>
        <Input
          id="n-req-timeout"
          type="number"
          className="figure w-24"
          min={0}
          max={3600}
          value={String(timeout)}
          onChange={(e) =>
            onChange(node.id, { request_timeout_seconds: Math.max(0, Number(e.target.value) || 0) })
          }
        />
        <span className="text-muted-foreground text-xs">{translate("host:m_9dcdc2b289b9")}</span>
      </Field>
      <FieldDescription className="-mt-2">
        <b>{translate("host:m_91d74de32e61")}</b>
        {translate("host:m_d119491884db")}{" "}
      </FieldDescription>
    </FieldGroup>
  );
}















function ToolFields({
  config,
  patch,
  vars,
  workflowId,
  nodeId,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
  vars: VarGroup[];
  workflowId: string | null;
  nodeId: string;
}) {
  const { locale: uiLocale } = useLocale();

  const capabilities = useCapabilities();
  const providerId = str(config, "provider_id");
  const pinned = Number(config.provider_version ?? 0);


  const detail = useCapability(providerId || null, pinned);
  const tools = detail.data?.tools ?? [];
  const toolName = str(config, "tool_name");
  const tool = tools.find((item) => item.name === toolName);
  const latest = capabilities.data?.find((item) => item.id === providerId)?.latest_version ?? 0;
  const parameters = (config.parameters ?? {}) as Record<string, unknown>;

  const setParam = (name: string, value: string) =>
    patch({ parameters: { ...parameters, [name]: value } });

  return (
    <>
      <Field>
        <FieldLabel htmlFor="n-cap">{translate("host:m_5c5374dd958b")}</FieldLabel>
        <Select
          value={providerId || undefined}
          onValueChange={(id) => {


            const target = (capabilities.data ?? []).find((item) => item.id === id);
            patch({
              provider_id: id,
              provider_version: target?.latest_version ?? 0,
              tool_name: "",
              parameters: {},
            });
          }}
        >
          <SelectTrigger id="n-cap">
            <SelectValue placeholder={translate("host:m_3bf97a635680")} />
          </SelectTrigger>
          <SelectContent>
            {(capabilities.data ?? []).map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {localizedRecordField(item, "label", uiLocale)}
                {translate("host:m_c2387b5bde7d")} {item.latest_version}{" "}
                {translate("host:m_c78955bfe294")} {item.tool_count}{" "}
                {translate("host:m_0f788eb1d97c")}{" "}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription> {translate("host:m_4c321e1e6f94")} </FieldDescription>
      </Field>

      {providerId ? (
        <Field>
          <FieldLabel htmlFor="n-tool">{translate("host:m_5ca6730d4415")}</FieldLabel>
          <Select
            value={toolName || undefined}
            onValueChange={(name) => patch({ tool_name: name, parameters: {} })}
          >
            <SelectTrigger id="n-tool">
              <SelectValue
                placeholder={
                  tools.length ? translate("host:m_8bcf34c47665") : translate("host:m_cc956c885a2a")
                }
              />
            </SelectTrigger>
            <SelectContent>
              {tools.map((item) => (
                <SelectItem key={item.name} value={item.name}>
                  {item.label || item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {tool?.description ? (
            <FieldDescription>
              {localizedRecordField(tool, "description", uiLocale)}
            </FieldDescription>
          ) : null}
        </Field>
      ) : null}

      {providerId ? (
        <Field orientation="horizontal">
          <FieldLabel htmlFor="n-capver">{translate("host:m_a7ffefb82569")}</FieldLabel>
          <Input
            id="n-capver"
            type="number"
            className="figure w-24"
            min={1}
            value={pinned || ""}
            onChange={(e) => patch({ provider_version: Number(e.target.value) || 0 })}
          />
        </Field>
      ) : null}

      {providerId && latest > 0 && pinned > 0 && pinned < latest ? (
        <FieldDescription className="text-muted-foreground">
          {" "}
          {translate("host:m_1d7d2ee8c8c9")} {latest} {translate("host:m_36b24b1f3d45")} {pinned}{" "}
          {translate("host:m_d8e12d0cbd67")}{" "}
          <b className="font-medium">{translate("host:m_276af3a64d4e")}</b>{" "}
          {translate("host:m_3571efe2e30c")}{" "}
        </FieldDescription>
      ) : null}

      {tool && (tool.params ?? []).length > 0 ? (
        <Field>
          <FieldLabel>{translate("host:m_9634fb0832be")}</FieldLabel>
          <div className="space-y-2">
            {(tool.params ?? []).map((param) => (
              <div key={param.name} className="grid grid-cols-[8rem_1fr] items-start gap-2">
                <label
                  className="text-muted-foreground truncate pt-1.5 text-xs"
                  title={param.description || param.name}
                >
                  {param.label || param.name}
                  {param.required ? <span className="text-destructive ml-0.5">*</span> : null}
                </label>
                {(param.options ?? []).length > 0 ? (
                  <Select
                    value={String(parameters[param.name] ?? "")}
                    onValueChange={(value) => setParam(param.name, value)}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder={translate("host:m_0e864871105b")} />
                    </SelectTrigger>
                    <SelectContent>
                      {(param.options ?? []).map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label || option.value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <VarInput
                    grow
                    groups={vars}
                    value={String(parameters[param.name] ?? "")}
                    onChange={(value) => setParam(param.name, value)}
                  />
                )}
              </div>
            ))}
          </div>
          <FieldDescription>
            {" "}
            {translate("host:m_e42ae2fe44e5")}{" "}
            <span className="figure">{translate("host:m_a8cf23492946")}</span>
            {translate("host:m_2d4791915751")}{" "}
          </FieldDescription>
        </Field>
      ) : null}

      {tool ? (
        <Field>
          <FieldLabel htmlFor="n-toolitems">{translate("host:m_7c3eab6f2f91")}</FieldLabel>
          <PathField
            id="n-toolitems"
            want="rows"
            workflowId={workflowId}
            nodeId={nodeId}
            value={str(config, "items_path")}
            onChange={(items_path) => patch({ items_path })}
          />
          <FieldDescription> {translate("host:m_a85bc1c53e05")} </FieldDescription>
        </Field>
      ) : null}

      <FieldDescription> {translate("host:m_7fd4ebba0523")} </FieldDescription>
    </>
  );
}

function ScriptFields({
  config,
  patch,
}: {
  config: Record<string, unknown>;
  patch: (part: Record<string, unknown>) => void;
}) {
  useLocale();

  const change = useCodeChange();
  const resources = useCodeResources();
  const scripts = (resources.data ?? []).filter((item) => item.kind === "script");
  const script = str(config, "script");
  const source = str(config, "source");

  return (
    <>
      <Field>
        <FieldLabel htmlFor="n-script">{translate("host:m_5d4f709636ee")}</FieldLabel>
        <Select
          value={script || undefined}
          onValueChange={async (code) => {
            patch({ script: code, source: "" });


            const document = await fetchResource(
              change.spaceId,
              change.current?.id ?? null,
              "script",
              code,
            ).catch(() => null);
            const definition = document?.definition as ScriptDefinition | null | undefined;
            if (definition)
              patch({
                script: code,
                source: definition.code ?? "",
                timeout_seconds: definition.timeout_seconds ?? 30,
                memory_mb: definition.memory_mb ?? 256,
              });
          }}
        >
          <SelectTrigger id="n-script">
            <SelectValue placeholder={translate("host:m_af222ea10a4b")} />
          </SelectTrigger>
          <SelectContent>
            {scripts.map((item) => (
              <SelectItem key={item.code} value={item.code}>
                {item.name} <span className="figure text-muted-foreground">{item.code}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>
          {translate("common:codeRepo.workflow.scriptHint")}{" "}
          <span className="figure">handle(rows)</span> {translate("host:m_2624bfdb94c5")}{" "}
          <Link href="/code" className="text-primary underline underline-offset-2">
            {translate("common:codeRepo.workflow.openCode")}
          </Link>
        </FieldDescription>
      </Field>

      {source ? (
        <pre
          aria-label={translate("host:m_5d4f709636ee")}
          className="figure bg-muted/40 max-h-60 overflow-auto rounded-sm border p-2 text-[11px] whitespace-pre"
        >
          {source}
        </pre>
      ) : null}

      <FieldDescription> {translate("host:m_2a35c2759bea")} </FieldDescription>
    </>
  );
}


function VersionConfig({
  config,
  description,
  onApply,
}: {
  config: Record<string, unknown>;
  description: NodeDescription;
  onApply: (config: Record<string, unknown>) => void;
}) {
  const { locale: uiLocale } = useLocale();

  const initial = JSON.stringify(config, null, 2);
  const [text, setText] = useState(initial);
  const [error, setError] = useState("");
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="version-config">
          {translate("host:m_842ec4336bab")}
          {description.version} · JSON）
        </FieldLabel>
        <Textarea
          id="version-config"
          className="min-h-60 font-mono"
          value={text}
          aria-invalid={!!error}
          aria-describedby="version-config-help"
          onChange={(event) => {
            setText(event.target.value);
            setError("");
          }}
        />
        <FieldDescription id="version-config-help">
          {text !== initial ? translate("host:m_3d75a4f07c06") : translate("host:m_a3b6d83aae86")}
        </FieldDescription>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button
          size="sm"
          disabled={text === initial}
          onClick={() => {
            try {
              onApply(parseNodeConfig(text));
            } catch {
              setError(translate("host:m_c7f2ba750ea5"));
            }
          }}
        >
          {" "}
          {translate("host:m_670f0a1d31c0")}{" "}
        </Button>
      </Field>
      <details>
        <summary className="cursor-pointer text-sm">{translate("host:m_0fdabdc9102c")}</summary>
        <pre className="mt-2 overflow-auto text-xs whitespace-pre-wrap">
          {JSON.stringify(description.config_schema, null, 2)}
        </pre>
      </details>
    </FieldGroup>
  );
}
