import { translate } from "@/i18n/runtime";

import { api } from "./api";
import {
  baseOf,
  deleteResource,
  fetchResource,
  saveResource,
  type CurrentChange,
} from "./code-change";
import type { FlowSpec, WorkflowDefinition, WorkflowSummary } from "./contracts.gen";
import { applyChange } from "./apply-host";
import { NO_APPLY, stashSaveMode } from "./code-apply";
import { putStash } from "./code-stash";







export const seedSpec = (): FlowSpec => ({
  nodes: [
    {
      id: "start",
      kind: "start",
      label: translate("host:m_d2bb025a2e51"),
      config: { params: {} },
      position: { x: 260, y: 40 },
    },
    {
      id: "end",
      kind: "end",
      label: translate("host:m_c7b24e7997e9"),
      config: { note: "" },
      position: { x: 260, y: 300 },
    },
  ],
  edges: [{ source: "start", target: "end" }],
});






export function legacyDefinition(
  meta: WorkflowSummary | undefined,
  id: string,
  spec: FlowSpec,
): WorkflowDefinition {
  return {
    name: meta?.name ?? id,
    description: meta?.description ?? "",
    schedule: meta?.schedule ?? null,
    error_handlers: meta?.error_handlers ?? [],
    lane: meta?.lane ?? "",
    timeout_seconds: meta?.timeout_seconds ?? 0,
    spec,
  };
}

async function target(change: CurrentChange, name: string) {
  return change.current ?? change.create(translate("common:codeRepo.change.autoTitle", { name }));
}


const direct = (change: CurrentChange, code: string) =>
  stashSaveMode(change.apply ?? NO_APPLY, "workflow", code) === "stash";





export async function createWorkflow(
  change: CurrentChange,
  code: string,
  name: string,
): Promise<string | null> {
  if (direct(change, code)) {
    await putStash(change.spaceId, "workflow", code, {
      definition: { name, spec: seedSpec() },
      base: {},
      expected_revision: null,
    });
    return null;
  }
  const into = await target(change, name);
  await saveResource(change.spaceId, into.id, "workflow", code, {
    definition: { name, spec: seedSpec() },
    base: {},
  });
  await change.refresh();
  return into.title;
}


export async function renameWorkflow(
  change: CurrentChange,
  workflow: Pick<WorkflowSummary, "id" | "name"> & Partial<WorkflowSummary>,
  name: string,
): Promise<string | null> {
  if (direct(change, workflow.id)) {
    await applyChange({
      spaceId: change.spaceId,
      kind: "workflow",
      code: workflow.id,
      name,
      review: !!change.apply?.review,
      edit: (definition) => ({ ...definition, name }),
      legacy: async () =>
        legacyDefinition(
          workflow as WorkflowSummary,
          workflow.id,
          await api.get<FlowSpec>(`/flows/${encodeURIComponent(workflow.id)}/draft`),
        ) as unknown as Record<string, unknown>,
    });
    await change.refresh();
    return null;
  }
  const into = await target(change, workflow.name);
  const document = await fetchResource(change.spaceId, into.id, "workflow", workflow.id);
  const definition = document
    ? document.definition
    : legacyDefinition(
        workflow as WorkflowSummary,
        workflow.id,
        await api.get<FlowSpec>(`/flows/${encodeURIComponent(workflow.id)}/draft`),
      );
  if (!definition) throw new Error(translate("common:codeRepo.reports.renameUnavailable"));
  await saveResource(change.spaceId, into.id, "workflow", workflow.id, {
    definition: { ...definition, name },
    base: baseOf(document),
  });
  await change.refresh();
  return into.title;
}


export async function deleteWorkflow(
  change: CurrentChange,
  workflow: Pick<WorkflowSummary, "id" | "name">,
): Promise<string | null> {
  if (direct(change, workflow.id)) {
    await applyChange({
      spaceId: change.spaceId,
      kind: "workflow",
      code: workflow.id,
      name: workflow.name,
      review: !!change.apply?.review,
    });
    await change.refresh();
    return null;
  }
  const into = await target(change, workflow.name);
  const document = await fetchResource(change.spaceId, into.id, "workflow", workflow.id);
  if (!document)
    throw new Error(
      translate("common:codeRepo.platform.factory.notFound", { name: workflow.name }),
    );
  await deleteResource(change.spaceId, into.id, "workflow", workflow.id, baseOf(document));
  await change.refresh();
  return into.title;
}
