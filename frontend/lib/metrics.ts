



import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSpace } from "@/components/space-provider";
import { api } from "@/lib/api";
import type {
  CodeApplyRecord,
  MetricBinding as RawBinding,
  MetricCodeFile,
  MetricCodeProblem,
  MetricDefinitionDiff,
  MetricDomainOut as RawDomain,
  MetricDomainSave,
  MetricFeature,
  MetricOwnerHandover,
  MetricPatch,
  MetricRegister,
  MetricRevisionOut,
  MetricStatusChange,
  MetricSummary,
  MetricUsage,
  MetricView as RawView,
  NativeQueryResult,
  SemanticModelMetadata,
  SpacePerson,
  UnregisteredMeasure,
} from "@/lib/contracts.gen";
import { mt } from "@/lib/metric-text";


type Full<T> = { [K in keyof T]-?: Exclude<T[K], undefined> };
export type MetricBinding = Full<RawBinding>;
export type MetricView = Omit<Full<RawView>, "binding"> & { binding: MetricBinding | null };
export type MetricDomainOut = Full<RawDomain>;

export type MetricStatus = MetricSummary["status"];
export type MetricKind = NonNullable<MetricSummary["kind"]>;
export type CompareType = NonNullable<MetricSummary["compare_type"]>;
export type ValueType = NonNullable<MetricSummary["value_type"]>;
export type MetricFilter = {
  q?: string;
  status?: MetricStatus;
  kind?: MetricKind;
  domain?: string;
  compare_type?: CompareType;
  value_type?: ValueType;
  featured?: boolean;
  lost?: boolean;
};

const KEY = ["metrics"] as const;

function qs(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v) as [string, string][];
  return entries.length ? `?${new URLSearchParams(entries)}` : "";
}





export function useMetricSpace(): string | undefined {
  return useSpace().current?.id;
}

export function useMetricList(filter: MetricFilter) {
  const space_id = useMetricSpace();
  return useQuery({
    queryKey: [...KEY, "list", space_id, filter],
    queryFn: ({ signal }) =>
      api.get<MetricSummary[]>(
        `/metrics${qs({
          ...filter,
          space_id,
          featured: filter.featured ? "true" : undefined,
          lost: filter.lost ? "true" : undefined,
        })}`,
        signal,
      ),
  });
}

export function useMetric(id: string | null) {
  return useQuery({
    queryKey: [...KEY, "one", id],
    queryFn: ({ signal }) => api.get<MetricView>(`/metrics/${encodeURIComponent(id!)}`, signal),
    enabled: Boolean(id),
  });
}

export function useUnregistered(enabled: boolean) {
  const space_id = useMetricSpace();
  return useQuery({
    queryKey: [...KEY, "unregistered", space_id],
    queryFn: ({ signal }) =>
      api.get<UnregisteredMeasure[]>(`/metrics/unregistered${qs({ space_id })}`, signal),
    enabled,
  });
}

export function useMetricUsage(id: string | null) {
  return useQuery({
    queryKey: [...KEY, "usage", id],
    queryFn: ({ signal }) =>
      api.get<MetricUsage>(`/metrics/${encodeURIComponent(id!)}/usage`, signal),
    enabled: Boolean(id),
  });
}

export function useMetricRevisions(id: string | null) {
  return useQuery({
    queryKey: [...KEY, "revisions", id],
    queryFn: ({ signal }) =>
      api.get<MetricRevisionOut[]>(`/metrics/${encodeURIComponent(id!)}/revisions`, signal),
    enabled: Boolean(id),
  });
}

export function useMetricDefinition(id: string | null) {
  return useQuery({
    queryKey: [...KEY, "definition", id],
    queryFn: ({ signal }) =>
      api.get<MetricDefinitionDiff>(`/metrics/${encodeURIComponent(id!)}/definition`, signal),
    enabled: Boolean(id),
  });
}





export function useDomains(space?: string | null) {
  const current = useMetricSpace();
  const space_id = space === undefined ? current : (space ?? undefined);
  return useQuery({
    queryKey: [...KEY, "domains", space_id],
    queryFn: ({ signal }) =>
      api.get<MetricDomainOut[]>(`/metric-domains${qs({ space_id })}`, signal),
  });
}


export const domainsOf = (domains: MetricDomainOut[], space: string | null) =>
  domains.filter((d) => (d.space_id ?? null) === space);


export const peopleKey = (space: string | null) => [...KEY, "people", space] as const;
export const peopleSearch = (space: string | null) => (q: string, signal?: AbortSignal) =>
  api.get<SpacePerson[]>(`/metrics/people${qs({ q, space_id: space ?? undefined })}`, signal);


function useRefresh() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: KEY });
    void client.invalidateQueries({ queryKey: ["schema"] });
  };
}

export function useMetricWrites() {
  const refresh = useRefresh();
  const register = useMutation({
    mutationFn: (body: MetricRegister) => api.post<MetricView[]>("/metrics", body),
    onSuccess: refresh,
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: MetricPatch }) =>
      api.request<MetricView>(`/metrics/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const status = useMutation({
    mutationFn: ({ id, body }: { id: string; body: MetricStatusChange }) =>
      api.post<MetricView>(`/metrics/${encodeURIComponent(id)}/status`, body),
    onSuccess: refresh,
  });
  const feature = useMutation({
    mutationFn: ({ id, body }: { id: string; body: MetricFeature }) =>
      api.post<MetricView>(`/metrics/${encodeURIComponent(id)}/featured`, body),
    onSuccess: refresh,
  });
  const domains = useMutation({

    mutationFn: ({ body, space }: { body: MetricDomainSave; space: string | null }) =>
      api.put<MetricDomainOut[]>(`/metric-domains${qs({ space_id: space ?? undefined })}`, body),
    onSuccess: refresh,
  });
  const handover = useMutation({
    mutationFn: ({ id, body }: { id: string; body: MetricOwnerHandover }) =>
      api.post<MetricView>(`/metrics/${encodeURIComponent(id)}/owner`, body),
    onSuccess: refresh,
  });
  return { register, patch, status, feature, domains, handover };
}




export function useMetricCode(modelId: string | null) {
  return useQuery({
    queryKey: [...KEY, "code", modelId],
    enabled: !!modelId,
    queryFn: ({ signal }) =>
      api.get<MetricCodeFile>(`/metric-code/${encodeURIComponent(modelId!)}`, signal),
  });
}

export function useMetricCodeWrites(modelId: string) {
  const refresh = useRefresh();
  const path = `/metric-code/${encodeURIComponent(modelId)}`;
  const check = useMutation({
    mutationFn: (text: string) => api.post<MetricCodeProblem[]>(`${path}/check`, { text }),
  });
  const save = useMutation({
    mutationFn: (body: { text: string; base: Record<string, string>; key: string }) =>
      api.post<CodeApplyRecord>(path, {
        text: body.text,
        base: body.base,
        idempotency_key: body.key,
      }),
    onSuccess: refresh,
  });
  const exportFile = useMutation({
    mutationFn: () => api.post<CodeApplyRecord | null>(`${path}/export`, {}),
    onSuccess: refresh,
  });
  return { check, save, exportFile };
}

export const metricCodeHref = (modelId: string) =>
  `/metrics/code?model=${encodeURIComponent(modelId)}`;

export const STATUS_ORDER: MetricStatus[] = ["certified", "review", "draft", "deprecated"];
export const KINDS: MetricKind[] = ["atomic", "derived", "composite", "custom"];

export function statusLabel(status: MetricStatus): string {
  return {
    certified: mt.certified(),
    review: mt.review(),
    draft: mt.draft(),
    deprecated: mt.deprecated(),
  }[status];
}

export const COMPARE_TYPES: CompareType[] = ["normal", "yoy", "mom"];
export const VALUE_TYPES: ValueType[] = ["number", "percent"];


export function compareLabel(type: CompareType): string {
  return { normal: mt.compareNormal(), yoy: mt.compareYoy(), mom: mt.compareMom() }[type];
}

export function valueTypeLabel(type: ValueType): string {
  return { number: mt.valueNumber(), percent: mt.valuePercent() }[type];
}


export function englishTitle(title: string): string {
  const text = title.trim();
  return /^[A-Za-z0-9][A-Za-z0-9 .,%&()/'+_:-]*$/.test(text) ? text : "";
}





export function metricNames(
  metric: { name: string; name_en?: string | null },
  locale: string,
): { primary: string; secondary: string } {
  const en = metric.name_en?.trim() ?? "";
  if (locale === "en" && en) return { primary: en, secondary: metric.name };
  return { primary: metric.name, secondary: en };
}

export function kindLabel(kind: MetricKind | null | undefined): string {
  if (!kind) return mt.lost();
  return {
    atomic: mt.atomic(),
    derived: mt.derived(),
    composite: mt.composite(),
    custom: mt.custom(),
  }[kind];
}


export function statusTone(status: MetricStatus): string {
  return {
    certified: "border-emerald-600/30 bg-emerald-600/10 text-emerald-700 dark:text-emerald-400",
    review: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    draft: "border-border bg-muted text-muted-foreground",
    deprecated: "border-border bg-transparent text-muted-foreground line-through",
  }[status];
}

export const metricHref = (id: string) => `/metrics/view?id=${encodeURIComponent(id)}`;


export function domainTree(domains: MetricDomainOut[]) {
  const roots = domains.filter((d) => !d.parent_id);
  return roots.map((root) => ({
    root,
    children: domains.filter((d) => d.parent_id === root.id),
  }));
}

export function domainPath(domains: MetricDomainOut[], id: string | null | undefined): string {
  const found = domains.find((d) => d.id === id);
  if (!found) return "";
  const parent = domains.find((d) => d.id === found.parent_id);
  return parent ? `${parent.name} / ${found.name}` : found.name;
}



export type TrendPoint = { month: string; value: string | null };


export function lastTwelveMonths(today = new Date()): [string, string] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const start = new Date(today.getFullYear(), today.getMonth() - 11, 1);
  return [
    `${start.getFullYear()}-${pad(start.getMonth() + 1)}-01`,
    `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`,
  ];
}





export function useMetricTrend(metric: MetricView | undefined) {
  const binding = metric?.binding;
  const enabled = Boolean(binding?.view && binding.field && !metric?.lost);
  return useQuery({
    queryKey: [...KEY, "trend", metric?.id, binding?.release_id],
    enabled,
    retry: false,
    queryFn: async ({ signal }): Promise<TrendPoint[] | null> => {
      const view = binding!.view!;
      const meta = await api.get<SemanticModelMetadata>(
        `/schema?${new URLSearchParams({ model_id: metric!.model_id, view })}`,
        signal,
      );
      const time = meta.members[0]?.dimensions.find((d) => d.type === "time");
      if (!time) return null;
      const measure = `${view}.${binding!.field}`;
      const dimension = `${view}.${time.name}`;
      const result = await api.post<NativeQueryResult>(
        "/query",
        {
          model_id: metric!.model_id,
          view,
          query: {
            measures: [measure],
            timeDimensions: [{ dimension, granularity: "month", dateRange: lastTwelveMonths() }],
            order: [[dimension, "asc"]],
            limit: 24,
          },
        },
        signal,
      );
      const key = `${dimension}.month`;
      return result.data.map((row) => ({
        month: String(row[key] ?? row[dimension] ?? "").slice(0, 7),
        value: row[measure] == null ? null : String(row[measure]),
      }));
    },
  });
}
