"use client";

import { useEffect, useState } from "react";
import {
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { useSpace } from "@/components/space-provider";
import { api, ApiError } from "./api";
import { queueDownload } from "./download-center";
import { setDisplayTimezone } from "./format";
import { inSpace } from "./space-scope";
import { workflowInScope } from "./workflow-folders";
import type {
  Capability,
  DownloadItem,
  CapabilityDraft,
  CapabilitySummary,
  CapabilityUsage,
  CapabilityVersion,
  PluginUpload,
  RefreshResult,
  SandboxHealth,
  ToolResult,
  ToolTrial,
  CompiledSteps,
  FlowCheck,
  SemanticModelCheck,
  SemanticModelCheckRequest,
  Job,
  JobPage,
  ColumnCondition,
  CompiledSelect,
  SelectPlan,
  DebugPage,
  DebugStats,
  CredentialSecret,
  CredentialSummary,
  StorageOverview,
  AnalyticsOut,
  AnalyticsSave,
  SessionPolicyOut,
  SessionPolicySave,
  SignupPolicyOut,
  SignupPolicySave,
  SignupStatus,
  LegalStatus,
  StorageQuotaOut,
  StorageQuotaSave,
  UploadCommit,
  UploadDiff,
  UploadJob,
  UploadPreview,
  VariableGroupOut,
  VariableGroupSave,
  VariableOut,
  VariableSave,
  CredentialCreate,
  CredentialUpdate,
  CredentialVersionSummary,
  DebugRequest,
  ErrorHandler,
  TransformStep,
  ClientSummary,
  ConnectionCheck,
  ConnectionKindInfo,
  ConnectionSpec,
  ConnectionSummary,
  CollectionBuildJob,
  CollectionJobRecord,
  CollectionPublishedRevision,
  CollectionRefreshRequest,
  CollectionSnapshotRecord,
  CollectionStatus,
  DatasetCollectionRecord,
  DatasetSpec,
  FlowRunResult,
  FlowSpec,
  NodeDescription,
  RunRecord,
  RunRequest,
  WorkflowSummary,
  WorkflowVersionSummary,
  OidcPreset,
  OidcProbe,
  OidcProviderOut,
  OidcProviderUpsert,
  OutboundPolicyOut,
  OutboundPolicySave,
  ProviderOut,
  PurgedVersion,
  PurgeResult,
  SqlHistoryEntry,
  SqlCount,
  SqlRequest,
  SqlResult,
  SqlSchema,
  SchemaRef,
  SqlValidation,
  SyncRunSummary,
  LicenseSave,
  LicenseStatus,
  SystemBrandingOut,
  SystemBrandingSave,
  SystemTimezoneOut,
  SystemTimezoneSave,
  TableDetail,
  TablePreview,
  TableRef,
  VersionSummary,
  WhoAmI,
} from "./contracts.gen";

export function useOutboundPolicy() {
  return useQuery({
    queryKey: ["outbound-policy"],
    queryFn: ({ signal }) => api.get<OutboundPolicyOut>("/admin/outbound-policy", signal),
  });
}

export function useSaveOutboundPolicy() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: OutboundPolicySave) =>
      api.put<OutboundPolicyOut>("/admin/outbound-policy", payload),
    onSuccess: (saved) => client.setQueryData(["outbound-policy"], saved),
  });
}

export function useLicense() {
  return useQuery({
    queryKey: ["license"],
    queryFn: ({ signal }) => api.get<LicenseStatus>("/license", signal),
  });
}

export function useSaveLicense() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: LicenseSave) => api.put<LicenseStatus>("/license", payload),
    onSuccess: (saved) => client.setQueryData(["license"], saved),
  });
}

export function useSystemTimezone() {
  return useQuery({
    queryKey: ["system-timezone"],
    queryFn: ({ signal }) => api.get<SystemTimezoneOut>("/system-timezone", signal),
  });
}

export function useSaveSystemTimezone() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SystemTimezoneSave) =>
      api.put<SystemTimezoneOut>("/system-timezone", payload),
    onSuccess: (saved) => {



      if (saved.timezone) setDisplayTimezone(saved.timezone);
      client.setQueryData(["system-timezone"], saved);
    },
  });
}

export function useSystemBranding() {
  return useQuery({
    queryKey: ["system-branding"],

    queryFn: ({ signal }) => api.get<SystemBrandingOut>("/system-branding", signal),
    staleTime: 5 * 60_000,
  });
}

export function useSaveSystemBranding() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SystemBrandingSave) =>
      api.put<SystemBrandingOut>("/system-branding", payload),
    onSuccess: (saved) => client.setQueryData(["system-branding"], saved),
  });
}

export function useUploadCustomLogo() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api.put<SystemBrandingOut>("/system-branding/custom-logo", form);
    },
    onSuccess: (saved) => client.setQueryData(["system-branding"], saved),
  });
}

export function useDeleteCustomLogo() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<SystemBrandingOut>("/system-branding/custom-logo"),
    onSuccess: (saved) => client.setQueryData(["system-branding"], saved),
  });
}










function refreshSpaceResource(client: QueryClient, own: "connections" | "credentials") {
  void client.invalidateQueries({ queryKey: [own] });
  void client.invalidateQueries({ queryKey: ["spaces"] });
}

export function useConnections(options?: {
  allSpaces?: boolean;
  scope?: "space" | "platform";
  spaceId?: string;
}) {
  const allSpaces = options?.allSpaces ?? false;
  const current = useSpace().current?.id;
  return useQuery({
    queryKey: ["connections"],
    queryFn: () => api.get<ConnectionSummary[]>("/connections"),
    select: (list) =>
      options?.scope === "platform"
        ? list.filter((c) => !c.spec.space_id)
        : options?.scope === "space"
          ? list.filter((c) => c.spec.space_id === options.spaceId)
          : allSpaces
            ? list
            : list.filter((c) => inSpace(c.spec.space_id, current)),
  });
}







export function useConnectionKinds() {
  return useQuery({
    queryKey: ["connection-kinds"],
    queryFn: () => api.get<ConnectionKindInfo[]>("/connections/kinds"),
    staleTime: Infinity,
  });
}


export function useDuckdbFiles(enabled: boolean) {
  return useQuery({
    queryKey: ["duckdb-files"],
    queryFn: () => api.get<string[]>("/connections/duckdb-files"),
    enabled,
  });
}

export function useSaveConnection() {
  const client = useQueryClient();
  return useMutation({


    mutationFn: ({ spec, create }: { spec: ConnectionSpec; create?: boolean }) =>
      api.put<ConnectionSpec>(
        `/connections/${encodeURIComponent(spec.id)}${create ? "?create=true" : ""}`,
        spec,
      ),
    onSuccess: () => refreshSpaceResource(client, "connections"),
  });
}







export function useCheckDraftConnection() {
  return useMutation({
    mutationFn: (spec: ConnectionSpec) => api.post<ConnectionCheck>("/connections/check", spec),
  });
}

export function useDeleteConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/connections/${id}`),
    onSuccess: () => refreshSpaceResource(client, "connections"),
  });
}


export function useCheckConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<ConnectionCheck>(`/connections/${id}/check`),
    onSettled: () => void client.invalidateQueries({ queryKey: ["connections"] }),
  });
}







export function useTablePreview(connectionId: string | null, plan: SelectPlan | null) {
  return useQuery({
    queryKey: ["table-preview", connectionId, plan],
    queryFn: () => api.post<TablePreview>(`/connections/${connectionId}/preview`, plan),
    enabled: Boolean(connectionId && plan?.table),
  });
}

export function useConnectionTables(connectionId: string | null, schema = "") {
  return useQuery({
    queryKey: ["connection-tables", connectionId, schema],
    queryFn: () =>
      api.get<TableRef[]>(
        `/connections/${connectionId}/tables${schema ? `?schema=${encodeURIComponent(schema)}` : ""}`,
      ),
    enabled: Boolean(connectionId),
  });
}





export function useCatalogSchemas(base: string | null) {
  return useQuery({
    queryKey: ["catalog-schemas", base],
    queryFn: () => api.get<SchemaRef[]>(`${base}/schemas`),
    enabled: Boolean(base),
    retry: false,
  });
}

export function useCatalogTables(base: string | null, schema = "") {
  return useQuery({
    queryKey: ["catalog-tables", base, schema],
    queryFn: () =>
      api.get<TableRef[]>(`${base}/tables${schema ? `?schema=${encodeURIComponent(schema)}` : ""}`),
    enabled: Boolean(base),
  });
}


export function useConnectionSchemas(connectionId: string | null) {
  return useQuery({
    queryKey: ["connection-schemas", connectionId],
    queryFn: () =>
      api.get<SchemaRef[]>(`/connections/${encodeURIComponent(connectionId!)}/schemas`),
    enabled: Boolean(connectionId),
    retry: false,
  });
}







export function useCompiledSelect(connectionId: string | null, plan: SelectPlan | null) {
  return useQuery({
    queryKey: ["compile-select", connectionId, plan],
    queryFn: () => api.post<CompiledSelect>(`/connections/${connectionId}/compile`, plan),
    enabled: Boolean(connectionId && plan?.table),
    placeholderData: (previous) => previous,
  });
}

export function useTableDetail(
  connectionId: string | null,
  table: string | null,
  schema = "",
  options?: { sample?: boolean },
) {
  const sample = options?.sample ?? true;
  return useQuery({
    queryKey: sample
      ? ["connection-table", connectionId, schema, table]
      : ["connection-table", connectionId, schema, table, "columns-only"],
    queryFn: () => {
      const params = new URLSearchParams();
      if (schema) params.set("schema", schema);
      if (!sample) params.set("sample", "false");
      const qs = params.toString();
      return api.get<TableDetail>(
        `/connections/${connectionId}/tables/${encodeURIComponent(table!)}${qs ? `?${qs}` : ""}`,
      );
    },
    enabled: Boolean(connectionId && table),
  });
}








export function useDatasets(options?: {
  uploadedOnly?: boolean;
  allSpaces?: boolean;

  includeInternal?: boolean;
}) {
  const uploadedOnly = options?.uploadedOnly ?? false;
  const allSpaces = options?.allSpaces ?? false;
  const includeInternal = options?.includeInternal ?? false;
  const current = useSpace().current?.id;
  return useQuery({

    queryKey: ["datasets", includeInternal ? { uploadedOnly, includeInternal } : { uploadedOnly }],
    queryFn: () => {
      const query = new URLSearchParams();
      if (uploadedOnly) query.set("uploaded_only", "true");
      if (includeInternal) query.set("include_internal", "true");
      return api.get<DatasetSpec[]>(`/datasets${query.size ? `?${query}` : ""}`);
    },
    select: (list) => (allSpaces ? list : list.filter((d) => inSpace(d.space_id, current))),
  });
}


export function useShareDataset() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<DatasetSpec>(`/datasets/${encodeURIComponent(id)}/share`),
    onSuccess: () => {
      for (const key of ["datasets", "dataset-assets", "factory-metadata", "dataset-collections"])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
}

export function useDeleteDataset() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/datasets/${id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["datasets"] });
      void client.invalidateQueries({ queryKey: ["dataset-assets"] });
      void client.invalidateQueries({ queryKey: ["schema"] });
    },
  });
}




export function useDatasetCollections() {
  const current = useSpace().current?.id;
  return useQuery({
    queryKey: ["dataset-collections"],
    queryFn: () => api.get<DatasetCollectionRecord[]>("/dataset-collections"),
    select: (list) => list.filter((c) => inSpace(c.draft.space_id, current)),
  });
}





export function useDatasetCollection(id: string | null) {
  return useQuery({
    queryKey: ["dataset-collections", "detail", id],
    queryFn: () =>
      api.get<DatasetCollectionRecord>(`/dataset-collections/${encodeURIComponent(id!)}`),
    enabled: Boolean(id),
    retry: false,
  });
}









export function useStageCollectionUpload(collectionId: string) {
  return useMutation({
    mutationKey: ["collection-upload", collectionId],
    mutationFn: ({ file, spaceId }: { file: File; spaceId?: string | null }) => {
      const form = new FormData();
      form.append("file", file);
      if (spaceId) form.append("space_id", spaceId);
      return api.post<{ upload_id: string }>("/dataset-collections/uploads", form);
    },
  });
}





export function useEnqueueRefresh() {
  return useMutation({
    mutationFn: ({
      collectionId,
      tables,
      retryOf,
    }: {
      collectionId: string;
      tables?: string[] | null;
      retryOf?: string;
    }) =>
      api.post<{ job_id: string }>(
        `/dataset-collections/${encodeURIComponent(collectionId)}/refresh`,
        {
          tables: tables ?? null,
          retry_of: retryOf ?? null,
        } satisfies CollectionRefreshRequest,
      ),
  });
}

export function useCancelCollectionBuild() {
  return useMutation({
    mutationFn: (jobId: string) =>
      api.post<CollectionJobRecord>(
        `/dataset-collections/jobs/${encodeURIComponent(jobId)}/cancel`,
      ),
  });
}



async function noneIfMissing<T>(request: Promise<T>, none: T): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return none;
    throw error;
  }
}

export function useCollectionSnapshots(id: string | null) {
  return useQuery({
    queryKey: ["collection-snapshots", id],
    queryFn: () =>
      noneIfMissing(
        api.get<CollectionSnapshotRecord[]>(
          `/dataset-collections/${encodeURIComponent(id!)}/snapshots`,
        ),
        [],
      ),
    enabled: Boolean(id),
  });
}





export function useActiveCollectionBuild(id: string | null) {
  return useQuery({
    queryKey: ["collection-active-build", id],
    queryFn: () =>
      noneIfMissing(
        api.get<CollectionBuildJob | null>(
          `/dataset-collections/${encodeURIComponent(id!)}/active-job`,
        ),
        null,
      ),
    enabled: Boolean(id),

    refetchInterval: (q) => (q.state.data ? 2000 : 15000),
  });
}

export function useCollectionRevisions(id: string | null) {
  return useQuery({
    queryKey: ["collection-revisions", id],
    queryFn: () =>
      api.get<CollectionPublishedRevision[]>(
        `/dataset-collections/${encodeURIComponent(id!)}/revisions`,
      ),
    enabled: Boolean(id),
  });
}


export function useCollectionStatuses() {
  return useQuery({
    queryKey: ["collection-statuses"],
    queryFn: () => api.get<CollectionStatus[]>("/dataset-collections/status"),
    refetchInterval: (q) => (q.state.data?.some((s) => s.active) ? 3000 : false),
  });
}






export function useCollectionJob(jobId: string | null) {
  return useQuery({
    queryKey: ["collection-job", jobId],
    queryFn: () => api.get<CollectionJobRecord>(`/dataset-collections/jobs/${jobId}`),
    enabled: Boolean(jobId),
    refetchInterval: (q) =>
      q.state.data && ["success", "failed", "cancelled"].includes(q.state.data.status)
        ? false
        : 800,
  });
}



export function useVersions(sourceId: string | null) {
  return useQuery({
    queryKey: ["versions", sourceId],
    queryFn: () => api.get<VersionSummary[]>(`/datasets/${sourceId}/versions`),
    enabled: Boolean(sourceId),
  });
}

export function useActivateVersion(sourceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (versionId: string) =>
      api.post<unknown>(`/datasets/${sourceId}/versions/${versionId}/activate`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["versions", sourceId] });
      void client.invalidateQueries({ queryKey: ["sources"] });
    },
  });
}







export function usePurgePreview(sourceId: string | null) {
  return useMutation({
    mutationFn: () => api.post<PurgeResult>(`/datasets/${sourceId}/purge?dry_run=true`),
  });
}

export function usePurgeVersions(sourceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PurgeResult>(`/datasets/${sourceId}/purge`),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["versions", sourceId] }),
  });
}

export function useDeleteVersion(sourceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (versionId: string) =>
      api.delete<PurgedVersion>(`/datasets/${sourceId}/versions/${versionId}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["versions", sourceId] });
      void client.invalidateQueries({ queryKey: ["sources"] });
    },
  });
}



export function useRuns(sourceId?: string | null) {
  const suffix = sourceId ? `?source_id=${encodeURIComponent(sourceId)}` : "";
  return useQuery({
    queryKey: ["runs", sourceId ?? "all"],
    queryFn: () => api.get<SyncRunSummary[]>(`/admin/runs${suffix}`),
  });
}



export function useOidcProviders() {
  return useQuery({
    queryKey: ["oidc-providers"],
    queryFn: () => api.get<OidcProviderOut[]>("/admin/oidc-providers"),
  });
}


export function useOidcPresets() {
  return useQuery({
    queryKey: ["oidc-presets"],
    queryFn: () => api.get<OidcPreset[]>("/admin/oidc-presets"),
    staleTime: Infinity,
  });
}


export function useCheckOidcProvider() {
  return useMutation({
    mutationFn: (payload: OidcProviderUpsert) =>
      api.post<OidcProbe>("/admin/oidc-providers/check", payload),
  });
}

export function useSaveOidcProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: OidcProviderUpsert) =>
      api.put<OidcProviderOut>(`/admin/oidc-providers/${encodeURIComponent(payload.id)}`, payload),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["oidc-providers"] });

      void client.invalidateQueries({ queryKey: ["login-providers"] });
    },
  });
}

export function useDeleteOidcProvider() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/admin/oidc-providers/${encodeURIComponent(id)}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["oidc-providers"] });
      void client.invalidateQueries({ queryKey: ["login-providers"] });
    },
  });
}

export function useApiClients() {
  return useQuery({
    queryKey: ["clients"],
    queryFn: () => api.get<ClientSummary[]>("/admin/clients"),
  });
}

export function useLoginProviders() {
  return useQuery({
    queryKey: ["login-providers"],
    queryFn: () => api.get<ProviderOut[]>("/auth/providers"),
    retry: false,
  });
}

export function useWhoAmI() {
  return useQuery({
    queryKey: ["whoami"],

    queryFn: () => api.get<WhoAmI>("/auth/me"),
  });
}


export function useSessionPolicy() {
  return useQuery({
    queryKey: ["session-policy"],
    queryFn: ({ signal }) => api.get<SessionPolicyOut>("/admin/session-policy", signal),
  });
}

export function useSaveSessionPolicy() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SessionPolicySave) =>
      api.put<SessionPolicyOut>("/admin/session-policy", payload),
    onSuccess: (saved) => client.setQueryData(["session-policy"], saved),
  });
}


export function useSignupPolicy() {
  return useQuery({
    queryKey: ["signup-policy"],
    queryFn: ({ signal }) => api.get<SignupPolicyOut>("/admin/signup-policy", signal),
  });
}

export function useSaveSignupPolicy() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: SignupPolicySave) =>
      api.put<SignupPolicyOut>("/admin/signup-policy", payload),
    onSuccess: (saved) => client.setQueryData(["signup-policy"], saved),
  });
}


export function useSignupStatus() {
  return useQuery({
    queryKey: ["signup-status"],
    queryFn: ({ signal }) => api.get<SignupStatus>("/auth/signup", signal),
    retry: false,
  });
}


export function useLegal() {
  return useQuery({
    queryKey: ["legal"],
    queryFn: ({ signal }) => api.get<LegalStatus>("/auth/legal", signal),
    retry: false,
  });
}


export function useLegalPending() {
  return useQuery({
    queryKey: ["legal-pending"],
    queryFn: ({ signal }) => api.get<LegalStatus>("/auth/legal/pending", signal),
    retry: false,
  });
}




export function useSqlSchema(version: string | null) {
  const suffix = version ? `?version=${encodeURIComponent(version)}` : "";
  return useQuery({
    queryKey: ["sql-schema", version],
    queryFn: () => api.get<SqlSchema>(`/sql/schema${suffix}`),
    retry: false,
  });
}

export function useSqlHistory() {
  return useQuery({
    queryKey: ["sql-history"],
    queryFn: () => api.get<SqlHistoryEntry[]>("/sql/history"),
    retry: false,
  });
}







export function useRunSql() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: SqlRequest) => api.post<SqlResult>("/sql", request),

    onSettled: () => void client.invalidateQueries({ queryKey: ["sql-history"] }),
  });
}


export function useSqlCount() {
  return useMutation({
    mutationFn: (request: SqlRequest) => api.post<SqlCount>("/sql/count", request),
  });
}

export function useValidateSql() {
  return useMutation({
    mutationFn: (request: SqlRequest) => api.post<SqlValidation>("/sql/validate", request),
  });
}



export function useNodeCatalog() {
  return useQuery({
    queryKey: ["flow-node-types"],
    queryFn: () => api.get<NodeDescription[]>("/flows/node-types"),
  });
}





export function useWorkflows(options?: { allSpaces?: boolean; spaceId?: string }) {
  const allSpaces = options?.allSpaces ?? false;
  const current = useSpace().current?.id;
  const spaceId = options?.spaceId ?? current;
  return useQuery({
    queryKey: ["workflows"],
    queryFn: () => api.get<WorkflowSummary[]>("/flows"),
    select: (list) => (allSpaces ? list : workflowInScope(list, "space", spaceId)),
  });
}

export function useDeleteWorkflow() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/flows/${id}`),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["workflows"] }),
  });
}





export function useDraft(workflowId: string | null) {
  return useQuery({
    queryKey: ["workflow-draft", workflowId],
    queryFn: () => api.get<FlowSpec>(`/flows/${workflowId}/draft`),
    enabled: Boolean(workflowId),

    staleTime: Infinity,
    refetchOnMount: false,
  });
}


export function useWorkflowVersions(workflowId: string | null) {
  return useQuery({
    queryKey: ["workflow-versions", workflowId],
    queryFn: () => api.get<WorkflowVersionSummary[]>(`/flows/${workflowId}/versions`),
    enabled: Boolean(workflowId),
  });
}




export function useSetWorkflowEnabled() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.put<WorkflowSummary>(`/flows/${encodeURIComponent(id)}/enabled`, { enabled }),
    onSettled: () => void client.invalidateQueries({ queryKey: ["workflows"] }),
  });
}


export function useRunWorkflow(workflowId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: RunRequest) =>
      api.post<FlowRunResult>(`/flows/${workflowId}/run`, payload),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["workflow-runs"] });
      void client.invalidateQueries({ queryKey: ["workflows"] });
      void client.invalidateQueries({ queryKey: ["versions"] });
    },
  });
}






export function useRunAdhoc() {
  return useMutation({
    mutationFn: ({ spec, until }: { spec: FlowSpec; until?: string | null }) =>
      api.post<FlowRunResult>(
        `/flows/run${until ? `?until=${encodeURIComponent(until)}` : ""}`,
        spec,
      ),
  });
}








export function useFlowCheck(spec: FlowSpec | null) {
  return useQuery({
    queryKey: ["flow-check", spec],
    queryFn: () => api.post<FlowCheck>("/flows/check", spec),
    enabled: spec !== null,
    placeholderData: (previous) => previous,
  });
}





export function useSemanticModelCheck(
  native: SemanticModelCheckRequest["native"],
  bindings: SemanticModelCheckRequest["bindings"] | undefined,
  enabled: boolean,
  spaceId?: string | null,
) {
  const [input, setInput] = useState<SemanticModelCheckRequest>({
    native,
    bindings: bindings ?? {},
    space_id: spaceId,
  });
  useEffect(() => {
    const timer = setTimeout(
      () => setInput({ native, bindings: bindings ?? {}, space_id: spaceId }),
      400,
    );
    return () => clearTimeout(timer);
  }, [native, bindings, spaceId]);
  return useQuery({
    queryKey: ["semantic-model-check", input],
    queryFn: () => api.post<SemanticModelCheck>("/semantic-models/check", input),
    enabled,
    placeholderData: (previous) => previous,
  });
}









export function useCompiledSteps(steps: TransformStep[] | null) {
  return useQuery({
    queryKey: ["compile-steps", steps],
    queryFn: () => api.post<CompiledSteps>("/flows/transform/compile", { mode: "steps", steps }),
    enabled: steps !== null,
    placeholderData: (previous) => previous,
  });
}









export function useCancelRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.post<RunRecord>(`/flows/runs/${runId}/cancel`, {}),
    onSettled: (_data, _error, runId) => {
      void client.invalidateQueries({ queryKey: ["workflow-runs"] });


      void client.invalidateQueries({ queryKey: ["workflow-run", runId] });
    },
  });
}


export function useDebugNode(workflowId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: DebugRequest) =>
      api.post<RunRecord>(`/flows/${workflowId}/debug`, payload),
    onSettled: () => void client.invalidateQueries({ queryKey: ["flow-debug", workflowId] }),
  });
}


export function useDebugCached(workflowId: string | null) {
  return useQuery({
    queryKey: ["flow-debug", workflowId],
    queryFn: () => api.get<string[]>(`/flows/${workflowId}/debug`),
    enabled: Boolean(workflowId),
  });
}

export function useClearDebugCache(workflowId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<void>(`/flows/${workflowId}/debug`),
    onSettled: () => void client.invalidateQueries({ queryKey: ["flow-debug", workflowId] }),
  });
}












export interface NodeView {
  search: string;
  filters: ColumnCondition[];
  sort: string;
  direction: "asc" | "desc";
}

export const EMPTY_VIEW: NodeView = { search: "", filters: [], sort: "", direction: "asc" };

function viewParams(view: NodeView): string {
  const params = new URLSearchParams();
  if (view.search) params.set("search", view.search);


  if (view.filters.length) params.set("filters", JSON.stringify(view.filters));
  if (view.sort) {
    params.set("sort", view.sort);
    params.set("direction", view.direction);
  }
  return params.toString();
}

export function useNodeData(
  workflowId: string | null,
  nodeId: string | null,
  {
    offset,
    limit,
    runToken,
    view,
  }: { offset: number; limit: number; runToken: string; view: NodeView },
) {
  const query = viewParams(view);
  return useQuery({
    queryKey: ["flow-node-data", workflowId, nodeId, offset, limit, runToken, query],
    queryFn: () =>
      api.get<DebugPage>(
        `/flows/${workflowId}/debug/${encodeURIComponent(nodeId!)}/data` +
          `?offset=${offset}&limit=${limit}${query ? `&${query}` : ""}`,
      ),
    enabled: Boolean(workflowId && nodeId),
    placeholderData: (previous) => previous,
  });
}








export function useNodeShape(workflowId: string | null, nodeId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["flow-node-shape", workflowId, nodeId],
    queryFn: () =>
      api.get<DebugPage>(
        `/flows/${workflowId}/debug/${encodeURIComponent(nodeId!)}/data?offset=0&limit=1`,
      ),
    enabled: Boolean(enabled && workflowId && nodeId),
  });
}


export function useNodeStats(
  workflowId: string | null,
  nodeId: string | null,
  { enabled, runToken, view }: { enabled: boolean; runToken: string; view: NodeView },
) {

  const query = viewParams({ ...view, sort: "" });
  return useQuery({
    queryKey: ["flow-node-stats", workflowId, nodeId, runToken, query],
    queryFn: () =>
      api.get<DebugStats>(
        `/flows/${workflowId}/debug/${encodeURIComponent(nodeId!)}/stats${query ? `?${query}` : ""}`,
      ),
    enabled: Boolean(enabled && workflowId && nodeId),
  });
}







export function downloadNodeData(
  workflowId: string,
  nodeId: string,
  format: "csv" | "xlsx",
  view: NodeView,
) {


  const query = viewParams(view);
  return queueDownload(
    api.post<DownloadItem>(
      `/flows/${workflowId}/debug/${encodeURIComponent(nodeId)}/download` +
        `?format=${format}${query ? `&${query}` : ""}`,
    ),
  );
}




export function useStorage() {
  return useQuery({
    queryKey: ["platform-storage"],
    queryFn: () => api.get<StorageOverview>("/platform/storage"),
  });
}


export function useStorageQuota() {
  return useQuery({
    queryKey: ["storage-quota"],
    queryFn: ({ signal }) => api.get<StorageQuotaOut>("/admin/storage-quota", signal),
  });
}

export function useSaveStorageQuota() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: StorageQuotaSave) =>
      api.put<StorageQuotaOut>("/admin/storage-quota", payload),
    onSuccess: (saved) => client.setQueryData(["storage-quota"], saved),
  });
}


export function useVersionTables(dataset: string | null, version: string | null) {
  return useQuery({
    queryKey: ["version-tables", dataset, version],
    queryFn: () => api.get<TableRef[]>(`/platform/storage/${dataset}/versions/${version}/tables`),
    enabled: Boolean(dataset && version),
  });
}







export function useVersionTableDetail(
  dataset: string | null,
  version: string | null,
  table: string | null,
  limit?: number,
  full?: boolean,
) {
  return useQuery({
    queryKey: ["version-table", dataset, version, table, limit, full],
    queryFn: () => {
      const params = new URLSearchParams();
      if (limit) params.set("limit", String(limit));
      if (full) params.set("full", "true");
      const qs = params.toString();
      return api.get<TableDetail>(
        `/platform/storage/${dataset}/versions/${version}/tables/${encodeURIComponent(table!)}` +
          (qs ? `?${qs}` : ""),
      );
    },
    enabled: Boolean(dataset && version && table),
  });
}










export function usePreviewUpload() {
  return useMutation({
    mutationFn: ({
      file,
      spaceId,
      datasetId,
    }: {
      file: File;
      spaceId?: string | null;
      datasetId?: string | null;
    }) => {
      const form = new FormData();
      form.append("file", file);
      if (spaceId) form.append("space_id", spaceId);
      if (datasetId) form.append("dataset_id", datasetId);
      return api.post<UploadPreview>("/uploads/preview", form);
    },
  });
}









export function useUploadDiff() {
  return useMutation({
    mutationFn: ({ file, payload }: { file: File; payload: UploadCommit }) => {
      const form = new FormData();
      form.append("file", file);
      form.append("payload", JSON.stringify(payload));
      return api.post<UploadDiff>("/uploads/diff", form);
    },
  });
}


export function useCommitUpload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, payload }: { file: File; payload: UploadCommit }) => {
      const form = new FormData();
      form.append("file", file);
      form.append("payload", JSON.stringify(payload));
      return api.post<UploadJob>("/uploads", form);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["datasets"] });
      void client.invalidateQueries({ queryKey: ["dataset-assets"] });
      void client.invalidateQueries({ queryKey: ["platform-storage"] });
    },
  });
}


export function useUploadJob(jobId: string | null) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["upload-job", jobId],
    queryFn: () => api.get<UploadJob>(`/uploads/${jobId}`),
    enabled: Boolean(jobId),
    refetchInterval: (q) =>
      q.state.data && ["success", "failed", "skipped"].includes(q.state.data.status) ? false : 800,
  });





  const status = query.data?.status;
  useEffect(() => {
    if (status !== "success") return;
    void client.invalidateQueries({ queryKey: ["versions"] });
    void client.invalidateQueries({ queryKey: ["version-table"] });
    void client.invalidateQueries({ queryKey: ["datasets"] });
    void client.invalidateQueries({ queryKey: ["platform-storage"] });
  }, [status, client]);

  return query;
}




export function useCredentials(options?: {
  allSpaces?: boolean;
  scope?: "space" | "platform";
  spaceId?: string;
}) {
  const allSpaces = options?.allSpaces ?? false;
  const current = useSpace().current?.id;
  return useQuery({
    queryKey: ["credentials"],
    queryFn: () => api.get<CredentialSummary[]>("/credentials"),
    select: (list) =>
      options?.scope === "platform"
        ? list.filter((c) => !c.space_id)
        : options?.scope === "space"
          ? list.filter((c) => c.space_id === options.spaceId)
          : allSpaces
            ? list
            : list.filter((c) => inSpace(c.space_id, current)),
  });
}





export function useCreateCredential() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: CredentialCreate) => api.post<CredentialSummary>("/credentials", payload),
    onSuccess: () => refreshSpaceResource(client, "credentials"),
  });
}

export function useUpdateCredential() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: CredentialUpdate }) =>
      api.put<CredentialSummary>(`/credentials/${encodeURIComponent(id)}`, payload),
    onSuccess: () => refreshSpaceResource(client, "credentials"),
  });
}

export function useDeleteCredential() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/credentials/${encodeURIComponent(id)}`),
    onSuccess: () => refreshSpaceResource(client, "credentials"),
  });
}







export function useCredentialGrant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      spaceId,
      granted,
      reason = "",
    }: {
      id: string;
      spaceId: string;
      granted: boolean;
      reason?: string;
    }) => {
      const path = `/credentials/${encodeURIComponent(id)}/spaces/${encodeURIComponent(spaceId)}`;
      return granted ? api.put<void>(path, { reason }) : api.delete<void>(path);
    },
    onSuccess: () => refreshSpaceResource(client, "credentials"),
  });
}


export function useCredentialVersions(id: string | null) {
  return useQuery({
    queryKey: ["credential-versions", id],
    queryFn: () =>
      api.get<CredentialVersionSummary[]>(`/credentials/${encodeURIComponent(id!)}/versions`),
    enabled: Boolean(id),
  });
}








export function useRevealCredential() {
  return useMutation({
    mutationFn: ({ id, version, reason }: { id: string; version: number; reason: string }) =>
      api.post<CredentialSecret>(
        `/credentials/${encodeURIComponent(id)}/versions/${version}/reveal`,
        { reason },
      ),
  });
}






export function useVariables(spaceId?: string | null) {
  const workspace = useSpace().current?.id;
  const current = spaceId === undefined ? workspace : (spaceId ?? undefined);
  return useQuery({
    queryKey: ["variables"],
    queryFn: () => api.get<VariableOut[]>("/variables"),
    select: (list) => list.filter((v) => v.scope !== "space" || inSpace(v.space_id, current)),
  });
}

export function useVariableGroups(spaceId?: string | null) {
  const workspace = useSpace().current?.id;
  const current = spaceId === undefined ? workspace : (spaceId ?? undefined);
  return useQuery({
    queryKey: ["variable-groups"],
    queryFn: () => api.get<VariableGroupOut[]>("/variables/groups"),
    select: (list) => list.filter((g) => g.scope !== "space" || inSpace(g.space_id, current)),
  });
}

export function useSaveVariableGroup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: VariableGroupSave) =>
      api.post<VariableGroupOut>("/variables/groups", payload),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["variable-groups"] }),
  });
}

export function useDeleteVariableGroup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/variables/groups/${encodeURIComponent(id)}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["variable-groups"] });
      void client.invalidateQueries({ queryKey: ["variables"] });
    },
  });
}

export function useSaveVariable() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      groupId,
      payload,
      variableId,
    }: {
      groupId: string;
      payload: VariableSave;
      variableId?: string;
    }) =>
      api.put<VariableOut>(
        `/variables/groups/${encodeURIComponent(groupId)}/items/${encodeURIComponent(payload.name)}` +
          (variableId ? `?variable_id=${encodeURIComponent(variableId)}` : ""),
        payload,
      ),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["variables"] }),
  });
}

export function useDeleteVariable() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/variables/items/${encodeURIComponent(id)}`),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["variables"] }),
  });
}


export type ChangeRef = { spaceId: string; id: string };



export function useTestErrorHandler() {
  return useMutation({
    mutationFn: ({
      workflowId,
      handler,
      change,
    }: {
      workflowId: string;
      handler: ErrorHandler;
      change?: ChangeRef | null;
    }) =>
      api.post<{ status: string }>(
        change
          ? `/spaces/${encodeURIComponent(change.spaceId)}/code/changes/${encodeURIComponent(change.id)}/workflows/${encodeURIComponent(workflowId)}/error-handlers/test`
          : `/flows/${encodeURIComponent(workflowId)}/error-handlers/test`,
        handler,
      ),
  });
}

export function useWorkflowRuns(workflowId?: string | null, limit = 50) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (workflowId) query.set("workflow_id", workflowId);
  return useQuery({
    queryKey: ["workflow-runs", workflowId ?? "all"],
    queryFn: () => api.get<RunRecord[]>(`/flows/runs?${query}`),
  });
}









export function useJobs(bucket: "active" | "done", kind?: Job["kind"]) {
  const query = new URLSearchParams({ bucket });
  if (kind) query.set("kind", kind);
  return useQuery({
    queryKey: ["jobs", bucket, kind ?? "all"],
    queryFn: () => api.get<JobPage>(`/jobs?${query}`),
    refetchInterval: bucket === "active" ? 2000 : false,
  });
}





export function useCancelJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id }: { kind: Job["kind"]; id: string }) =>
      api.post<Job>(`/jobs/${kind}/${id}/cancel`, {}),
    onSettled: (_data, _error, { kind, id }) => {
      void client.invalidateQueries({ queryKey: ["jobs"] });
      void client.invalidateQueries({ queryKey: ["workflow-runs"] });

      if (kind === "workflow") void client.invalidateQueries({ queryKey: ["workflow-run", id] });
    },
  });
}


export const TERMINAL_RUN_STATUSES = ["success", "failed", "cancelled"];









export function useRunDetail(runId: string | null, poll = false) {
  return useQuery({
    queryKey: ["workflow-run", runId],
    queryFn: () => api.get<RunRecord>(`/flows/runs/${runId}`),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status ?? "";
      if (!poll || TERMINAL_RUN_STATUSES.includes(status)) return false;

      return status === "waiting" ? 15_000 : 1000;
    },
  });
}









export function useCapabilities() {
  return useQuery({
    queryKey: ["capabilities"],
    queryFn: () => api.get<CapabilitySummary[]>("/capabilities"),
  });
}

export function useCapability(providerId: string | null, version = 0) {
  return useQuery({
    queryKey: ["capability", providerId, version],
    queryFn: () =>
      api.get<Capability>(
        `/capabilities/${encodeURIComponent(providerId!)}${version ? `?version=${version}` : ""}`,
      ),
    enabled: Boolean(providerId),
  });
}







export function useCapabilityUsages(providerId: string | null) {
  return useQuery({
    queryKey: ["capability-usages", providerId],
    queryFn: () =>
      api.get<CapabilityUsage[]>(`/capabilities/${encodeURIComponent(providerId!)}/usages`),
    enabled: Boolean(providerId),
  });
}

export function useCapabilityVersions(providerId: string | null) {
  return useQuery({
    queryKey: ["capability-versions", providerId],
    queryFn: () =>
      api.get<CapabilityVersion[]>(`/capabilities/${encodeURIComponent(providerId!)}/versions`),
    enabled: Boolean(providerId),
  });
}








export function useCapabilityHealth() {
  return useQuery({
    queryKey: ["capability-health"],
    queryFn: () => api.get<SandboxHealth>("/capabilities/health"),
    staleTime: 60_000,
  });
}

function invalidateCapability(client: ReturnType<typeof useQueryClient>, id?: string) {
  void client.invalidateQueries({ queryKey: ["capabilities"] });
  if (id) {
    void client.invalidateQueries({ queryKey: ["capability", id] });
    void client.invalidateQueries({ queryKey: ["capability-versions", id] });
  }
}

export function useCreateCapability() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (draft: CapabilityDraft) => api.post<Capability>("/capabilities", draft),
    onSettled: (data) => invalidateCapability(client, data?.id),
  });
}

export function useUpdateCapability() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, draft }: { id: string; draft: CapabilityDraft }) =>
      api.put<Capability>(`/capabilities/${encodeURIComponent(id)}`, draft),
    onSettled: (_data, _error, variables) => invalidateCapability(client, variables.id),
  });
}

export function useRefreshCapability() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<RefreshResult>(`/capabilities/${encodeURIComponent(id)}/refresh`),
    onSettled: (_data, _error, id) => invalidateCapability(client, id),
  });
}

export function useDeleteCapability() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/capabilities/${encodeURIComponent(id)}`),
    onSettled: () => invalidateCapability(client),
  });
}


export function useTryTool() {
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: ToolTrial }) =>
      api.post<ToolResult>(`/capabilities/${encodeURIComponent(id)}/try`, payload),
  });
}







export function useUploadPlugin() {
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api.post<PluginUpload>("/capabilities/packages", form);
    },
  });
}

export function useAnalyticsSettings() {
  return useQuery({
    queryKey: ["analytics-settings"],
    queryFn: ({ signal }) => api.get<AnalyticsOut>("/admin/analytics", signal),
  });
}

export function useSaveAnalyticsSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: AnalyticsSave) => api.put<AnalyticsOut>("/admin/analytics", payload),
    onSuccess: (saved) => {
      client.setQueryData(["analytics-settings"], saved);
      void client.invalidateQueries({ queryKey: ["analytics-config"] });
    },
  });
}
